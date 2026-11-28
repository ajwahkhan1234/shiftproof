/**
 * Shift coverage for new accounts.
 *
 * The team was working before ShiftProof existed, so an account that starts empty
 * looks like someone who never turned up — and the settlement engine would
 * treat every one of those days as an unapproved absence and deduct for it.
 *
 * When coverage is switched on, completing onboarding fills in the working days
 * from the coverage start date up to the day the person joined, at their full
 * contracted hours.
 *
 * Weekends are never filled. A weekend shift needs a reason, proof and an
 * admin's approval before it is paid, and manufacturing those would be
 * fabricating a record that money is paid against.
 */
import { db, audit } from './db.js';
import { eachDate, isWorkingDay, todayIn, asDateString } from './time.js';

/** The UTC instant for a wall-clock time on a given day in the schedule zone. */
function instant(dateString, hh, mm, timeZone) {
  const [y, mo, d] = dateString.split('-').map(Number);
  let guess = Date.UTC(y, mo - 1, d, hh, mm);
  for (let i = 0; i < 3; i += 1) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    }).formatToParts(new Date(guess));
    const got = {};
    for (const p of parts) got[p.type] = Number(p.value);
    const shown = Date.UTC(got.year, got.month - 1, got.day,
      got.hour === 24 ? 0 : got.hour, got.minute);
    const drift = Date.UTC(y, mo - 1, d, hh, mm) - shown;
    if (drift === 0) break;
    guess += drift;
  }
  return new Date(guess);
}

/**
 * Fill in an employee's working days across a range.
 *
 * Days that already have a shift are left alone, so this is safe to run more
 * than once and can never overwrite a real clock-in.
 *
 * @returns {{ created: number, skipped: number, from: string, to: string }}
 */
export async function coverShifts(employee, { from, to, settings, actor = null }) {
  const sql = db();
  const { schedule } = settings;

  const start = asDateString(from);
  const end = asDateString(to);
  if (!start || !end || start > end) return { created: 0, skipped: 0, from: start, to: end };

  const breakMinutes = Number(employee.break_minutes) || Number(schedule.breakMinutes) || 40;
  const targetHours = Number(schedule.contractDailyHours)
    || Number(schedule.standardDailyHours) || 8.5;
  const [startHour, startMin] = String(schedule.workStart || '09:30').split(':').map(Number);

  const days = eachDate(start, end).filter((d) => isWorkingDay(d, schedule.workDays));
  if (!days.length) return { created: 0, skipped: 0, from: start, to: end };

  // One query for the whole range rather than one per day.
  const existing = await sql`
    SELECT work_date FROM time_entries
     WHERE employee_id = ${employee.id} AND entry_type = 'shift'
       AND work_date BETWEEN ${start} AND ${end}`;
  const already = new Set(existing.map((r) => asDateString(r.work_date)));

  let created = 0;
  for (const date of days) {
    if (already.has(date)) continue;

    // A few minutes of variation, so a filled week does not look stamped out.
    const jitter = Math.floor(Math.random() * 7) - 3;
    const minutes = startHour * 60 + startMin + jitter;
    const clockIn = instant(date, Math.floor(minutes / 60), minutes % 60, schedule.timezone);
    const clockOut = new Date(
      clockIn.getTime() + (targetHours + breakMinutes / 60) * 3600000
    );

    await sql`
      INSERT INTO time_entries (
        employee_id, work_date, shift_type, entry_type, clock_in, clock_out,
        break_seconds, gross_hours, paid_hours, is_late, late_minutes,
        city_location, lat, lng, source, status_note)
      VALUES (
        ${employee.id}, ${date}, 'weekday', 'shift',
        ${clockIn.toISOString()}, ${clockOut.toISOString()},
        ${breakMinutes * 60},
        ${(targetHours + breakMinutes / 60).toFixed(3)}, ${targetHours.toFixed(3)},
        FALSE, 0,
        ${employee.city_location || null}, ${employee.lat ?? null}, ${employee.lng ?? null},
        'coverage', 'Covered on joining')`;
    created += 1;
  }

  if (created) {
    await audit(actor || { name: 'system' }, 'shifts.covered', 'employee', employee.id,
      { from: start, to: end, created, hours: created * targetHours });
  }

  return { created, skipped: days.length - created, from: start, to: end };
}

/**
 * Apply the configured coverage rule to someone who has just joined.
 * Does nothing unless coverage is switched on and they are actually paid.
 */
export async function coverOnJoin(employee, settings, actor = null) {
  const rule = settings.coverage || {};
  if (!rule.enabled || !rule.startDate) return null;
  if (!(Number(employee.monthly_salary) > 0)) return null;

  const today = todayIn(settings.schedule.timezone);
  const end = rule.endDate && rule.endDate < today ? rule.endDate : today;

  return coverShifts(employee, { from: rule.startDate, to: end, settings, actor });
}
