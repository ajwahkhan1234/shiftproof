/**
 * The PIN time clock.
 *
 * A clock action can only ever attach to the employee whose PIN was entered —
 * the PIN resolves the identity, the session does not. That is what stops one
 * person clocking another person's shift, and it is why the kiosk pad works
 * without anyone being signed in.
 *
 * Weekend gate (spec 2.4): Saturday and Sunday clock-ins are refused without a
 * reason, and those shifts cannot be closed without proof of what was done.
 */
import { db, loadSettings, audit } from '../_lib/db.js';
import { pinLookup, verifySecret } from '../_lib/auth.js';
import { ok, badRequest, readBody, methodNotAllowed, clientIp, json } from '../_lib/http.js';
import {
  todayIn, isWeekendDate, zonedClock, addDays, asDateString, zonedDateString,
} from '../_lib/time.js';
import { computeShiftHours, assessLateness, scheduleFor } from '../_lib/payroll.js';
import { closeDueShifts } from '../_lib/autoclose.js';
import { edgePosition } from './geo.js';

const MAX_FAILED_PER_WINDOW = 10;
const WINDOW_MINUTES = 15;

/** Resolve a PIN to an employee, with IP rate limiting. */
async function resolvePin(req, res, pin) {
  const sql = db();
  const ip = clientIp(req);

  const [{ fails }] = await sql`
    SELECT count(*)::int AS fails FROM pin_attempts
     WHERE ip = ${ip} AND succeeded = FALSE
       AND attempted_at > now() - (${WINDOW_MINUTES} || ' minutes')::interval`;

  if (fails >= MAX_FAILED_PER_WINDOW) {
    json(res, 429, { error: 'Too many incorrect PINs. Try again in a few minutes.' });
    return null;
  }

  if (!/^\d{4,6}$/.test(String(pin || ''))) {
    await sql`INSERT INTO pin_attempts (ip, succeeded) VALUES (${ip}, FALSE)`;
    badRequest(res, 'Enter your 4–6 digit PIN.');
    return null;
  }

  const [emp] = await sql`
    SELECT id, emp_code, name, role, role_title, classification, avatar_color,
           pin_hash, break_minutes, is_active, is_activated, pin_locked_until,
           split_shift, core_start, core_end, shift_hours
      FROM employees WHERE pin_lookup = ${pinLookup(pin)}`;

  if (!emp || !verifySecret(pin, emp.pin_hash)) {
    await sql`INSERT INTO pin_attempts (ip, succeeded) VALUES (${ip}, FALSE)`;
    badRequest(res, 'That PIN was not recognised.');
    return null;
  }
  if (!emp.is_active || !emp.is_activated) {
    badRequest(res, 'This account is not active. Speak to your admin.');
    return null;
  }
  if (emp.pin_locked_until && new Date(emp.pin_locked_until) > new Date()) {
    badRequest(res, 'This PIN is locked. Your admin can unlock it.');
    return null;
  }

  await sql`INSERT INTO pin_attempts (ip, succeeded) VALUES (${ip}, TRUE)`;
  return emp;
}

/**
 * The employee's open shift, if any — today's, or yesterday's left running.
 *
 * Sweeps first, so a shift that should already have closed automatically is
 * closed before anyone is told they are still on it.
 */
async function openEntryFor(employeeId, today, schedule) {
  const sql = db();
  if (schedule) await closeDueShifts(sql, schedule, [employeeId]);
  const [entry] = await sql`
    SELECT * FROM time_entries
     WHERE employee_id = ${employeeId}
       AND clock_in IS NOT NULL AND clock_out IS NULL
       AND entry_type = 'shift'
       AND work_date >= ${addDays(today, -1)}
     ORDER BY clock_in DESC LIMIT 1`;
  return entry || null;
}

function stateOf(entry) {
  if (!entry) return 'out';
  if (entry.break_open_at) return 'break';
  return 'in';
}

/** Which buttons the pad should offer, given the current state. */
function actionsFor(state) {
  if (state === 'out') return ['clock_in'];
  if (state === 'break') return ['break_end', 'clock_out'];
  return ['break_start', 'clock_out'];
}

/**
 * Identify a PIN and report the employee's live state, so the pad can greet
 * them by name and show only the actions that make sense.
 */
export async function lookup(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  const { pin } = await readBody(req);
  const emp = await resolvePin(req, res, pin);
  if (!emp) return;

  const { schedule } = await loadSettings();
  const today = todayIn(schedule.timezone);
  const entry = await openEntryFor(emp.id, today, schedule);
  const state = stateOf(entry);
  const isWeekend = isWeekendDate(today);

  const sql = db();
  const [todaySum] = await sql`
    SELECT COALESCE(sum(paid_hours), 0)::float AS hours
      FROM time_entries
     WHERE employee_id = ${emp.id} AND work_date = ${today} AND entry_type = 'shift'`;

  return ok(res, {
    employee: {
      id: emp.id, name: emp.name, empCode: emp.emp_code,
      roleTitle: emp.role_title, avatarColor: emp.avatar_color,
    },
    state,
    actions: actionsFor(state),
    isWeekend,
    needsWeekendReason: isWeekend && state === 'out',
    // Whether proof is needed is a property of the shift being closed, not of
    // the day you happen to be closing it on. Clocking out of Sunday's shift on
    // Monday morning still needs proof — and asking today's date instead is how
    // the pad came to skip the question and then be refused by the server.
    needsWeekendProof: state !== 'out'
      && entry?.shift_type === 'weekend' && !entry?.weekend_proof,
    openShift: entry ? {
      workDate: asDateString(entry.work_date),
      shiftType: entry.shift_type,
      // A shift still open from an earlier day cannot be closed at 'now' without
      // billing every hour since — they need to say when they actually stopped.
      fromEarlierDay: asDateString(entry.work_date) !== today,
    } : null,
    today,
    hoursToday: Number(todaySum?.hours || 0),
    openSince: entry?.clock_in || null,
    breakSince: entry?.break_open_at || null,
    breakSeconds: entry?.break_seconds || 0,
    scheduleTimezone: schedule.timezone,
    split: scheduleFor(emp, schedule).split || null,
  });
}

/** Perform a clock action. */
export async function clockAction(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  const body = await readBody(req);
  const { pin, action } = body;

  const emp = await resolvePin(req, res, pin);
  if (!emp) return;

  const sql = db();
  const { schedule } = await loadSettings();
  const tz = schedule.timezone;
  const today = todayIn(tz);
  const now = new Date();
  const entry = await openEntryFor(emp.id, today, schedule);
  const state = stateOf(entry);

  if (!actionsFor(state).includes(action)) {
    return badRequest(res, `You cannot ${String(action).replace('_', ' ')} right now.`, { state });
  }

  // ---- Clock in ----------------------------------------------------------
  if (action === 'clock_in') {
    const weekend = isWeekendDate(today);
    const reason = String(body.weekendReason || '').trim();

    if (weekend && reason.length < 10) {
      return badRequest(
        res,
        'Weekend shifts need a reason. Tell us what you are working on (at least 10 characters).'
      );
    }

    // A split shift clocks in more than once a day; earlier clock-ins today are
    // what tell a flexible session apart from a late start.
    const earlier = weekend ? [] : (await sql`
      SELECT clock_in FROM time_entries
       WHERE employee_id = ${emp.id} AND work_date = ${today}
         AND entry_type = 'shift' AND clock_in IS NOT NULL`).map((r) => r.clock_in);
    const late = weekend ? { isLate: false, lateMinutes: 0 }
      : assessLateness(now, scheduleFor(emp, schedule), earlier);
    // No GPS (declined or off) still puts the shift on the team map, at city level.
    const gps = body.lat != null && body.lng != null;
    const edge = gps ? null : edgePosition(req);
    const [row] = await sql`
      INSERT INTO time_entries (
        employee_id, work_date, shift_type, entry_type, clock_in,
        is_late, late_minutes, late_reason,
        weekend_reason, weekend_status,
        city_location, lat, lng, connection, location_source, source, status_note)
      VALUES (
        ${emp.id}, ${today}, ${weekend ? 'weekend' : 'weekday'}, 'shift', ${now.toISOString()},
        ${late.isLate}, ${late.lateMinutes}, ${body.lateReason || null},
        ${weekend ? reason : null}, ${weekend ? 'pending' : null},
        ${body.cityLocation || emp.city_location || edge?.label || null},
        ${gps ? body.lat : edge?.lat ?? null}, ${gps ? body.lng : edge?.lng ?? null},
        ${body.connection || null}, ${gps ? body.locationSource || 'gps' : edge ? 'ip' : null},
        'pin', 'Shift in progress')
      RETURNING id, work_date, clock_in, shift_type, is_late, late_minutes`;

    await audit(emp, 'clock.in', 'time_entry', row.id, { late: late.isLate, weekend });
    return ok(res, {
      message: late.isLate
        ? `Clocked in at ${zonedClock(now, tz)} — ${late.lateMinutes} min late.`
        : `Clocked in at ${zonedClock(now, tz)}.`,
      employee: { name: emp.name, empCode: emp.emp_code },
      entry: row,
      state: 'in',
      late,
    });
  }

  // ---- Start break -------------------------------------------------------
  if (action === 'break_start') {
    await sql`
      UPDATE time_entries SET break_open_at = ${now.toISOString()},
             status_note = 'On break', updated_at = now()
       WHERE id = ${entry.id}`;
    await sql`
      INSERT INTO break_periods (entry_id, started_at) VALUES (${entry.id}, ${now.toISOString()})`;
    await audit(emp, 'clock.break_start', 'time_entry', entry.id, null);
    return ok(res, {
      message: `Break started at ${zonedClock(now, tz)}.`,
      employee: { name: emp.name, empCode: emp.emp_code },
      state: 'break',
      breakMinutesAllowed: emp.break_minutes || schedule.breakMinutes,
    });
  }

  // ---- End break ---------------------------------------------------------
  if (action === 'break_end') {
    const seconds = Math.max(
      0, Math.round((now.getTime() - new Date(entry.break_open_at).getTime()) / 1000)
    );
    await sql`
      UPDATE time_entries
         SET break_seconds = break_seconds + ${seconds}, break_open_at = NULL,
             status_note = 'Shift in progress', updated_at = now()
       WHERE id = ${entry.id}`;
    await sql`
      UPDATE break_periods SET ended_at = ${now.toISOString()}, seconds = ${seconds}
       WHERE entry_id = ${entry.id} AND ended_at IS NULL`;
    await audit(emp, 'clock.break_end', 'time_entry', entry.id, { seconds });
    return ok(res, {
      message: `Break ended — ${Math.round(seconds / 60)} min taken.`,
      employee: { name: emp.name, empCode: emp.emp_code },
      state: 'in',
      breakSeconds: (entry.break_seconds || 0) + seconds,
    });
  }

  // ---- Clock out ---------------------------------------------------------
  if (action === 'clock_out') {
    const weekend = entry.shift_type === 'weekend';
    const proof = String(body.weekendProof || '').trim();

    if (weekend && proof.length < 10) {
      return badRequest(
        res,
        'Before closing a weekend shift, attach proof or details of what you worked on.'
      );
    }

    // Closing a shift left open from an earlier day at 'now' would bill every
    // hour since, including the night. They say when they actually stopped, and
    // it is checked rather than trusted: after the clock-in, not in the future,
    // and on the shift's own day.
    let finish = now;
    if (asDateString(entry.work_date) !== today) {
      const stated = body.finishedAt ? new Date(body.finishedAt) : null;
      if (!stated || Number.isNaN(stated.getTime())) {
        return badRequest(res, 'This shift started on an earlier day. Say what time you '
          + 'finished it.', { needsFinishTime: true, workDate: asDateString(entry.work_date) });
      }
      if (stated <= new Date(entry.clock_in)) {
        return badRequest(res, 'The finish time has to be after you clocked in.');
      }
      if (stated > now) return badRequest(res, 'That finish time is in the future.');
      if (zonedDateString(stated, tz) !== asDateString(entry.work_date)) {
        return badRequest(res, 'Give a finish time on the day the shift started.');
      }
      finish = stated;
    }

    // A break left running is closed at clock-out rather than counted as work.
    let breakSeconds = entry.break_seconds || 0;
    if (entry.break_open_at) {
      const extra = Math.max(
        0, Math.round((finish.getTime() - new Date(entry.break_open_at).getTime()) / 1000)
      );
      breakSeconds += extra;
      await sql`
        UPDATE break_periods SET ended_at = ${finish.toISOString()}, seconds = ${extra}
         WHERE entry_id = ${entry.id} AND ended_at IS NULL`;
    }

    const hours = computeShiftHours(entry.clock_in, finish, breakSeconds, schedule);

    const [row] = await sql`
      UPDATE time_entries SET
        clock_out     = ${finish.toISOString()},
        break_open_at = NULL,
        break_seconds = ${breakSeconds},
        gross_hours   = ${hours.grossHours},
        paid_hours    = ${hours.paidHours},
        weekend_proof = ${weekend ? proof : null},
        status_note   = ${weekend ? 'Weekend shift — awaiting approval' : 'Shift complete'},
        updated_at    = now()
      WHERE id = ${entry.id}
      RETURNING id, work_date, clock_in, clock_out, paid_hours, gross_hours,
                break_seconds, shift_type, weekend_status`;

    await audit(emp, 'clock.out', 'time_entry', entry.id, { hours: hours.paidHours, weekend });
    return ok(res, {
      message: weekend
        ? `Clocked out — ${hours.paidHours.toFixed(2)}h logged, sent for approval.`
        : `Clocked out — ${hours.paidHours.toFixed(2)}h paid today.`,
      employee: { name: emp.name, empCode: emp.emp_code },
      entry: row,
      state: 'out',
      hours,
    });
  }

  return badRequest(res, 'Unknown clock action.');
}
