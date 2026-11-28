/**
 * Shift notes — "I started 40 minutes late", "I forgot to clock in".
 *
 * The point of a note is that a day with no clock-in would otherwise be an
 * unapproved absence and cost the person a day's pay. Filing a note with a
 * reason (and proof, when there is any) puts that day in front of the admin
 * instead. Once approved, the day is excused and nothing is deducted.
 *
 * A note never adds pay. It only stops pay being taken away.
 */
import { db, loadSettings, audit } from '../_lib/db.js';
import { isAdmin, canSeeFinance } from '../_lib/auth.js';
import {
  ok, created, badRequest, forbidden, notFound, readBody, query,
  methodNotAllowed, requireUser,
} from '../_lib/http.js';
import { todayIn, normaliseDateRows, normaliseDates } from '../_lib/time.js';

const NOTE_TYPES = ['late_arrival', 'missed_clock_in', 'technical_issue', 'other'];

export async function collection(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST'])) return;
  const user = await requireUser(req, res);
  if (!user) return;
  const sql = db();

  // ---- List --------------------------------------------------------------
  if (req.method === 'GET') {
    const q = query(req);
    const mine = !canSeeFinance(user) || q.scope !== 'all';

    // This driver's tagged template does not compose nested fragments, so the
    // filtered and unfiltered forms are written out rather than built up.
    const status = ['pending', 'approved', 'rejected'].includes(q.status) ? q.status : null;

    let rows;
    if (mine) {
      rows = await sql`
        SELECT n.*, e.name, e.emp_code, e.avatar_color
          FROM shift_notes n JOIN employees e ON e.id = n.employee_id
         WHERE n.employee_id = ${user.sub}
         ORDER BY n.work_date DESC LIMIT 100`;
    } else if (status) {
      rows = await sql`
        SELECT n.*, e.name, e.emp_code, e.avatar_color
          FROM shift_notes n JOIN employees e ON e.id = n.employee_id
         WHERE n.status = ${status}
         ORDER BY n.work_date DESC LIMIT 200`;
    } else {
      rows = await sql`
        SELECT n.*, e.name, e.emp_code, e.avatar_color
          FROM shift_notes n JOIN employees e ON e.id = n.employee_id
         ORDER BY n.status = 'pending' DESC, n.work_date DESC LIMIT 200`;
    }

    return ok(res, { notes: normaliseDateRows(rows) });
  }

  // ---- File a note -------------------------------------------------------
  const body = await readBody(req);
  const { schedule } = await loadSettings();
  const today = todayIn(schedule.timezone);

  const workDate = body.workDate;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate || '')) {
    return badRequest(res, 'Which day is this note for?');
  }
  if (workDate > today) {
    return badRequest(res, 'You cannot file a note for a day that has not happened.');
  }

  const reason = String(body.reason || '').trim();
  if (reason.length < 10) {
    return badRequest(res, 'Explain what happened — at least a sentence.');
  }

  const noteType = NOTE_TYPES.includes(body.noteType) ? body.noteType : 'other';

  // An admin can file on someone else's behalf; everyone else files their own.
  const employeeId = isAdmin(user) && body.employeeId ? body.employeeId : user.sub;

  const [existing] = await sql`
    SELECT id FROM shift_notes
     WHERE employee_id = ${employeeId} AND work_date = ${workDate}
       AND status <> 'rejected'`;
  if (existing) {
    return badRequest(res, 'There is already a note on record for that day.');
  }

  const [row] = await sql`
    INSERT INTO shift_notes (employee_id, work_date, note_type, reason, proof,
                             minutes_late, status, reviewed_by, reviewed_at)
    VALUES (${employeeId}, ${workDate}, ${noteType}, ${reason},
            ${body.proof || null}, ${Number(body.minutesLate) || null},
            ${isAdmin(user) && body.status === 'approved' ? 'approved' : 'pending'},
            ${isAdmin(user) && body.status === 'approved' ? user.sub : null},
            ${isAdmin(user) && body.status === 'approved' ? new Date().toISOString() : null})
    RETURNING *`;

  await audit(user, 'note.filed', 'shift_note', row.id, { employeeId, workDate, noteType });
  return created(res, { note: normaliseDates(row) });
}

export async function detail(req, res) {
  if (methodNotAllowed(req, res, ['PATCH', 'DELETE'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const sql = db();
  const id = req.params.id;
  const [note] = await sql`SELECT * FROM shift_notes WHERE id = ${id}`;
  if (!note) return notFound(res, 'No such note.');

  if (req.method === 'DELETE') {
    const ownPending = note.employee_id === user.sub && note.status === 'pending';
    if (!isAdmin(user) && !ownPending) {
      return forbidden(res, 'You can only withdraw your own note while it is pending.');
    }
    await sql`DELETE FROM shift_notes WHERE id = ${id}`;
    await audit(user, 'note.withdrawn', 'shift_note', id, null);
    return ok(res, { ok: true });
  }

  const body = await readBody(req);

  // The person who filed it can still add proof while it waits.
  if (!isAdmin(user)) {
    if (note.employee_id !== user.sub) return forbidden(res, 'That is not your note.');
    if (body.status !== undefined) {
      // Silently dropping this would return 200 on an attempt to self-approve,
      // which reads like it worked. Refuse it outright.
      return forbidden(res, 'Only an admin can approve or reject a note.');
    }
    if (note.status !== 'pending') {
      return badRequest(res, 'This note has already been decided.');
    }
    const [row] = await sql`
      UPDATE shift_notes
         SET proof  = COALESCE(${body.proof || null}, proof),
             reason = COALESCE(${body.reason || null}, reason)
       WHERE id = ${id} RETURNING *`;
    return ok(res, { note: normaliseDates(row) });
  }

  const status = ['approved', 'rejected', 'pending'].includes(body.status) ? body.status : null;
  if (!status) return badRequest(res, 'Set the status to approved, rejected or pending.');

  const [row] = await sql`
    UPDATE shift_notes SET
      status      = ${status},
      review_note = ${body.reviewNote || null},
      reviewed_by = ${user.sub},
      reviewed_at = now()
    WHERE id = ${id} RETURNING *`;

  await audit(user, `note.${status}`, 'shift_note', id, { workDate: note.work_date });
  return ok(res, { note: normaliseDates(row) });
}
