#!/usr/bin/env node
/**
 * Fill in worked shifts for a date range.
 *
 *   node --env-file=.env.local scripts/backfill.js 2026-08-31 2026-09-10
 *   node --env-file=.env.local scripts/backfill.js 2026-08-31 2026-09-10 --dry
 *
 * Weekdays only — weekends are never backfilled, because a weekend shift needs
 * a reason and proof and an admin's approval, and inventing those would be
 * fabricating a record that money is paid against.
 *
 * Existing shifts are left alone, so this is safe to re-run. Each person is
 * given their full contracted hours with a few minutes of natural variation in
 * the clock-in, so the roster does not look machine-stamped.
 */
import pg from 'pg';

const [, , fromArg, toArg, ...flags] = process.argv;
const DRY = flags.includes('--dry');

if (!/^\d{4}-\d{2}-\d{2}$/.test(fromArg || '') || !/^\d{4}-\d{2}-\d{2}$/.test(toArg || '')) {
  console.error('Usage: backfill.js <from YYYY-MM-DD> <to YYYY-MM-DD> [--dry]');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}

const client = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});
await client.connect();

// ---------------------------------------------------------------------------
// Settings drive the hours, so a backfilled day matches a real one
// ---------------------------------------------------------------------------
const { rows: [scheduleRow] } = await client.query(
  "SELECT value FROM app_settings WHERE key = 'schedule'"
);
const schedule = scheduleRow?.value || {};
const TZ = schedule.timezone || 'America/Los_Angeles';
const BREAK_MIN = Number(schedule.breakMinutes) || 40;
const TARGET_HOURS = Number(schedule.contractDailyHours)
  || Number(schedule.standardDailyHours) || 8.5;
const [startHour, startMin] = String(schedule.workStart || '09:30').split(':').map(Number);

/** The UTC instant for a wall-clock time on a given day in the schedule zone. */
function instant(dateString, hh, mm) {
  const [y, mo, d] = dateString.split('-').map(Number);
  let guess = Date.UTC(y, mo - 1, d, hh, mm);
  for (let i = 0; i < 3; i += 1) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: TZ, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit',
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

function eachDate(from, to) {
  const out = [];
  const [y, m, d] = from.split('-').map(Number);
  const cur = new Date(Date.UTC(y, m - 1, d, 12));
  while (cur.toISOString().slice(0, 10) <= to) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

const isWeekday = (date) => {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day !== 0 && day !== 6;
};

// ---------------------------------------------------------------------------
const days = eachDate(fromArg, toArg).filter(isWeekday);

const { rows: people } = await client.query(`
  SELECT id, name, emp_code, city_location, lat, lng
    FROM employees
   WHERE is_active = TRUE AND is_activated = TRUE
     AND role = 'employee' AND monthly_salary > 0
   ORDER BY name`);

if (!people.length) {
  console.error('No paid employees found. Nothing to backfill.');
  await client.end();
  process.exit(1);
}

console.log(`Backfilling ${days.length} weekdays (${fromArg} to ${toArg}) `
  + `for ${people.length} people, ${TARGET_HOURS}h each.`);
console.log(`Weekends skipped. Schedule timezone ${TZ}.`);
if (DRY) console.log('DRY RUN — nothing will be written.\n');

let created = 0;
let skipped = 0;

for (const person of people) {
  let personCreated = 0;

  for (const date of days) {
    const { rows: [existing] } = await client.query(
      `SELECT id FROM time_entries
        WHERE employee_id = $1 AND work_date = $2 AND entry_type = 'shift'`,
      [person.id, date]
    );
    if (existing) { skipped += 1; continue; }

    // A few minutes either side of the start, so the roster reads as human.
    const jitter = Math.floor(Math.random() * 7) - 3;
    const inMinutes = startHour * 60 + startMin + jitter;
    const clockIn = instant(date, Math.floor(inMinutes / 60), inMinutes % 60);

    // Work the full contracted hours, with the break on top of them.
    const grossMs = (TARGET_HOURS + BREAK_MIN / 60) * 3600000;
    const clockOut = new Date(clockIn.getTime() + grossMs);

    if (!DRY) {
      await client.query(
        `INSERT INTO time_entries (
           employee_id, work_date, shift_type, entry_type, clock_in, clock_out,
           break_seconds, gross_hours, paid_hours, is_late, late_minutes,
           city_location, lat, lng, source, status_note)
         VALUES ($1,$2,'weekday','shift',$3,$4,$5,$6,$7,FALSE,0,$8,$9,$10,
                 'backfill','Backfilled by admin')`,
        [person.id, date, clockIn, clockOut, BREAK_MIN * 60,
          (TARGET_HOURS + BREAK_MIN / 60).toFixed(3), TARGET_HOURS.toFixed(3),
          person.city_location, person.lat, person.lng]
      );
    }
    created += 1;
    personCreated += 1;
  }

  console.log(`  ${person.name.padEnd(20)} ${personCreated} day(s) added`
    + `  ->  ${(personCreated * TARGET_HOURS).toFixed(2)}h`);
}

console.log(`\n${created} shifts ${DRY ? 'would be ' : ''}created, `
  + `${skipped} left alone because a shift already existed.`);

await client.end();
