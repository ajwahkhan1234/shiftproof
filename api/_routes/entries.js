/**
 * Timesheets — reading shift history and correcting it.
 *
 * Employees read only their own rows. Admins read anyone's, and are the only
 * ones who can change a recorded time, which is always written to the audit log.
 */
import { db, loadSettings, audit } from '../_lib/db.js';
import { isAdmin, canSeeFinance } from '../_lib/auth.js';
import {
  ok, badRequest, forbidden, notFound, readBody, query, methodNotAllowed, requireUser,
} from '../_lib/http.js';
import { computeShiftHours, assessLateness, scheduleFor } from '../_lib/payroll.js';
import { todayIn, zonedClock, isWeekendDate, normaliseDates } from '../_lib/time.js';

export async function collection(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const sql = db();
  const { schedule } = await loadSettings();

  if (req.method === 'GET') {
    const q = query(req);
    const from = /^\d{4}-\d{2}-\d{2}$/.test(q.from || '') ? q.from : '1970-01-01';
    const to = /^\d{4}-\d{2}-\d{2}$/.test(q.to || '') ? q.to : '2999-12-31';

    // An employee asking for someone else's timesheet is quietly given their own.
    const target = canSeeFinance(user) && q.employeeId ? q.employeeId : user.sub;
    const all = canSeeFinance(user) && q.employeeId === 'all';

    const rows = all
      ? await sql`
          SELECT t.*, e.name, e.emp_code, e.role_title, e.avatar_color
            FROM time_entries t JOIN employees e ON e.id = t.employee_id
           WHERE t.work_date BETWEEN ${from} AND ${to}
           ORDER BY t.work_date DESC, t.clock_in DESC`
      : await sql`
          SELECT t.*, e.name, e.emp_code, e.role_title, e.avatar_color
            FROM time_entries t JOIN employees e ON e.id = t.employee_id
           WHERE t.employee_id = ${target} AND t.work_date BETWEEN ${from} AND ${to}
           ORDER BY t.work_date DESC, t.clock_in DESC`;

    const entries = rows.map((r) => ({
      ...normaliseDates(r),
      clockInLabel: r.clock_in ? zonedClock(r.clock_in, schedule.timezone) : null,
      clockOutLabel: r.clock_out ? zonedClock(r.clock_out, schedule.timezone) : null,
      breakMinutes: Math.round((r.break_seconds || 0) / 60),
    }));

    const totals = entries.reduce(
      (acc, e) => {
        acc.hours += Number(e.paid_hours || 0);
        if (e.shift_type === 'weekend') acc.weekendHours += Number(e.paid_hours || 0);
        if (e.is_late) acc.lateDays += 1;
        return acc;
      },
      { hours: 0, weekendHours: 0, lateDays: 0 }
    );
    totals.hours = Math.round(totals.hours * 100) / 100;
    totals.weekendHours = Math.round(totals.weekendHours * 100) / 100;

    return ok(res, { entries, totals, timezone: schedule.timezone });
  }

  // ---- Manual entry (admin only) -----------------------------------------
  if (!isAdmin(user)) return forbidden(res, 'Only an admin can add a shift manually.');

  const body = await readBody(req);
  const { employeeId, workDate, clockIn, clockOut } = body;
  if (!employeeId || !workDate) return badRequest(res, 'Employee and date are required.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) return badRequest(res, 'Date must be YYYY-MM-DD.');

  const breakSeconds = Math.max(0, Math.round(Number(body.breakMinutes || 0) * 60));
  const hours = computeShiftHours(clockIn, clockOut, breakSeconds, schedule);
  const [person] = await sql`
    SELECT split_shift, core_start, core_end, shift_hours FROM employees WHERE id = ${employeeId}`;
  const earlier = person?.split_shift ? (await sql`
    SELECT clock_in FROM time_entries
     WHERE employee_id = ${employeeId} AND work_date = ${workDate}
       AND entry_type = 'shift' AND clock_in IS NOT NULL AND clock_in < ${clockIn || null}`)
    .map((r) => r.clock_in) : [];
  const late = clockIn && !isWeekendDate(workDate)
    ? assessLateness(clockIn, scheduleFor(person, schedule), earlier)
    : { isLate: false, lateMinutes: 0 };

  const [row] = await sql`
    INSERT INTO time_entries (employee_id, work_date, shift_type, entry_type,
                              clock_in, clock_out, break_seconds, gross_hours, paid_hours,
                              is_late, late_minutes, notes, source,
                              weekend_reason, weekend_proof, weekend_status, status_note)
    VALUES (${employeeId}, ${workDate},
            ${isWeekendDate(workDate) ? 'weekend' : 'weekday'}, 'shift',
            ${clockIn || null}, ${clockOut || null}, ${breakSeconds},
            ${hours.grossHours}, ${hours.paidHours},
            ${late.isLate}, ${late.lateMinutes}, ${body.notes || null}, 'manual',
            ${body.weekendReason || null}, ${body.weekendProof || null},
            ${isWeekendDate(workDate) ? 'pending' : null}, 'Added by admin')
    RETURNING *`;

  await audit(user, 'entry.created_manually', 'time_entry', row.id, { employeeId, workDate });
  return ok(res, { entry: normaliseDates(row) });
}

export async function detail(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'PATCH', 'DELETE'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const sql = db();
  const id = req.params.id;
  const { schedule } = await loadSettings();

  const [entry] = await sql`SELECT * FROM time_entries WHERE id = ${id}`;
  if (!entry) return notFound(res, 'No such shift.');

  const isOwn = entry.employee_id === user.sub;
  if (!isOwn && !canSeeFinance(user)) return forbidden(res, 'That is not your shift.');

  if (req.method === 'GET') {
    const breaks = await sql`
      SELECT started_at, ended_at, seconds FROM break_periods
       WHERE entry_id = ${id} ORDER BY started_at`;
    return ok(res, { entry: normaliseDates(entry), breaks });
  }

  if (req.method === 'DELETE') {
    if (!isAdmin(user)) return forbidden(res, 'Only an admin can delete a shift.');
    await sql`DELETE FROM time_entries WHERE id = ${id}`;
    await audit(user, 'entry.deleted', 'time_entry', id, { workDate: entry.work_date });
    return ok(res, { ok: true });
  }

  const body = await readBody(req);

  // An employee may annotate their own shift — a late reason, a note, weekend
  // proof — but may never move the recorded times.
  if (!isAdmin(user)) {
    if (!isOwn) return forbidden(res, 'That is not your shift.');
    const [row] = await sql`
      UPDATE time_entries
         SET late_reason   = COALESCE(${body.lateReason || null}, late_reason),
             notes         = COALESCE(${body.notes || null}, notes),
             weekend_proof = COALESCE(${body.weekendProof || null}, weekend_proof),
             updated_at    = now()
       WHERE id = ${id} RETURNING *`;
    return ok(res, { entry: row });
  }

  // Admin correction: recompute hours and lateness from the corrected times.
  const clockIn = body.clockIn !== undefined ? body.clockIn : entry.clock_in;
  const clockOut = body.clockOut !== undefined ? body.clockOut : entry.clock_out;
  const breakSeconds = body.breakMinutes !== undefined
    ? Math.max(0, Math.round(Number(body.breakMinutes) * 60))
    : entry.break_seconds;

  const hours = computeShiftHours(clockIn, clockOut, breakSeconds, schedule);
  const late = clockIn && entry.shift_type !== 'weekend'
    ? assessLateness(clockIn, schedule)
    : { isLate: entry.is_late, lateMinutes: entry.late_minutes };

  const [row] = await sql`
    UPDATE time_entries SET
      clock_in      = ${clockIn},
      clock_out     = ${clockOut},
      break_seconds = ${breakSeconds},
      gross_hours   = ${hours.grossHours},
      paid_hours    = ${hours.paidHours},
      is_late       = ${late.isLate},
      late_minutes  = ${late.lateMinutes},
      late_reason   = ${body.lateReason !== undefined ? body.lateReason : entry.late_reason},
      notes         = ${body.notes !== undefined ? body.notes : entry.notes},
      weekend_reason = ${body.weekendReason !== undefined ? body.weekendReason : entry.weekend_reason},
      weekend_proof  = ${body.weekendProof !== undefined ? body.weekendProof : entry.weekend_proof},
      status_note   = 'Corrected by admin',
      updated_at    = now()
    WHERE id = ${id} RETURNING *`;

  await audit(user, 'entry.corrected', 'time_entry', id, {
    before: { clockIn: entry.clock_in, clockOut: entry.clock_out, hours: entry.paid_hours },
    after: { clockIn, clockOut, hours: hours.paidHours },
  });
  return ok(res, { entry: normaliseDates(row) });
}
