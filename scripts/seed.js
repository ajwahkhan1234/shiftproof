#!/usr/bin/env node
/**
 * Demo data. Optional, and never run automatically.
 *
 *   node --env-file=.env.local scripts/seed.js
 *
 * Creates a site manager (admin), an owner (CEO), five workers with PINs, and two weeks of
 * plausible shift history so every screen has something real to show. Refuses
 * to run against a database that already has people in it.
 */
import crypto from 'node:crypto';
import pg from 'pg';

const url = process.env.DATABASE_URL;
const secret = process.env.APP_SECRET;
if (!url || !secret) {
  console.error('DATABASE_URL and APP_SECRET must both be set.');
  process.exit(1);
}

const scrypt = (plain) => {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(plain), salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
};
const lookup = (pin) =>
  crypto.createHmac('sha256', secret).update(`pin:${pin}`).digest('hex');

// Fictional crew for the ShiftProof demo (a Karachi construction contractor).
const PEOPLE = [
  { code: 'SP-101', name: 'Bilal Ahmed',     email: 'bilal@shiftproof.demo',   title: 'Mason',            cls: 'senior', pay: 52000, pin: '4821', city: 'Karachi, Pakistan', colour: '#0054D0' },
  { code: 'SP-102', name: 'Rukhsana Bibi',   email: 'rukhsana@shiftproof.demo',title: 'Site helper',      cls: 'junior', pay: 40000, pin: '7314', city: 'Karachi, Pakistan', colour: '#0E8A6A' },
  { code: 'SP-103', name: 'Zubair Hussain',  email: 'zubair@shiftproof.demo',  title: 'Steel fixer',      cls: 'senior', pay: 48000, pin: '9052', city: 'Karachi, Pakistan', colour: '#B4532B' },
  { code: 'SP-104', name: 'Shazia Parveen',  email: 'shazia@shiftproof.demo',  title: 'Electrician',      cls: 'senior', pay: 55000, pin: '2607', city: 'Karachi, Pakistan', colour: '#7A3FC2' },
  { code: 'SP-105', name: 'Asif Ali',        email: 'asif@shiftproof.demo',    title: 'Labourer',         cls: 'junior', pay: 40000, pin: '5193', city: 'Karachi, Pakistan', colour: '#C2410C' },
];

const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();

const { rows: [{ count }] } = await client.query('SELECT count(*)::int AS count FROM employees');
if (count > 0) {
  console.error(`This database already has ${count} people in it. Refusing to seed.`);
  await client.end();
  process.exit(1);
}

// --- organisation settings ------------------------------------------------
await client.query(
  `INSERT INTO app_settings (key, value) VALUES
     ('schedule', $1::jsonb), ('payroll', $2::jsonb), ('company', $3::jsonb)
   ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
  [JSON.stringify({ timezone: 'Asia/Karachi', workStart: '09:00', workEnd: '17:00', workDays: [1, 2, 3, 4, 5, 6], breakMinutes: 60 }),
   JSON.stringify({ currency: 'PKR', periodMode: 'semi-monthly' }),
   JSON.stringify({ name: 'Noor Builders', legalName: 'Noor Builders (Pvt) Ltd', address: 'Plot 12, Korangi Industrial Area\nKarachi', ceoName: 'Kamran Sheikh' })]
);

// --- accounts --------------------------------------------------------------
await client.query(
  `INSERT INTO employees (emp_code, name, email, role, role_title, classification,
                          password_hash, is_activated, avatar_color)
   VALUES ('SP-ADMIN', 'Sana Qureshi', 'admin@shiftproof.demo', 'admin', 'Site manager',
           'other', $1, TRUE, '#012255')`,
  [scrypt('shiftproof123')]
);

await client.query(
  `INSERT INTO employees (emp_code, name, email, role, role_title, classification,
                          password_hash, is_activated, avatar_color)
   VALUES ('SP-OWNER', 'Kamran Sheikh', 'owner@shiftproof.demo', 'ceo', 'Owner, Noor Builders',
           'other', $1, TRUE, '#0054D0')`,
  [scrypt('shiftproof123')]
);

const ids = {};
for (const p of PEOPLE) {
  const { rows: [row] } = await client.query(
    `INSERT INTO employees (emp_code, name, email, role, role_title, classification,
       monthly_salary, currency, password_hash, pin_hash, pin_lookup, city_location,
       bank_name, bank_branch, account_holder, account_number, iban, swift_code,
       account_currency, is_activated, avatar_color)
     VALUES ($1,$2,$3,'employee',$4,$5,$6,'PKR',$7,$8,$9,$10,
             'Meezan Bank Ltd','Main Branch',$2,$11,$12,'MEZNPKKA','PKR',TRUE,$13)
     RETURNING id`,
    [p.code, p.name, p.email, p.title, p.cls, p.pay, scrypt('shiftproof123'),
      scrypt(p.pin), lookup(p.pin), p.city,
      `03290${Math.floor(100000 + Math.random() * 899999)}`,
      `PK33MEZN000${Math.floor(1000000000000 + Math.random() * 8999999999999)}`,
      p.colour]
  );
  ids[p.code] = row.id;
}

// --- shift history ---------------------------------------------------------
// Built in the schedule timezone so late/on-time reads correctly on the roster.
const TZ = 'Asia/Karachi';
const todayPT = new Date().toLocaleDateString('en-CA', { timeZone: TZ });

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
    for (const part of parts) got[part.type] = Number(part.value);
    const shown = Date.UTC(got.year, got.month - 1, got.day,
      got.hour === 24 ? 0 : got.hour, got.minute);
    const drift = Date.UTC(y, mo - 1, d, hh, mm) - shown;
    if (drift === 0) break;
    guess += drift;
  }
  return new Date(guess);
}

function addDays(dateString, days) {
  const [y, m, d] = dateString.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

let shifts = 0;
for (let back = 16; back >= 1; back -= 1) {
  const date = addDays(todayPT, -back);
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
  if (dow === 0 || dow === 6) continue; // weekends are seeded separately

  for (const p of PEOPLE) {
    if (Math.random() < 0.07) continue; // the occasional absence

    const late = Math.random() < 0.2;
    const startMin = 30 + (late ? 15 + Math.floor(Math.random() * 40) : Math.floor(Math.random() * 8));
    const inAt = instant(date, 9, startMin);
    const outAt = instant(date, 17, Math.floor(Math.random() * 40));
    const breakSecs = (35 + Math.floor(Math.random() * 15)) * 60;
    const gross = (outAt - inAt) / 3600000;
    const paid = Math.max(0, gross - breakSecs / 3600);

    await client.query(
      `INSERT INTO time_entries (employee_id, work_date, shift_type, clock_in, clock_out,
         break_seconds, gross_hours, paid_hours, is_late, late_minutes,
         city_location, source, status_note)
       VALUES ($1,$2,'weekday',$3,$4,$5,$6,$7,$8,$9,$10,'pin','Shift complete')`,
      [ids[p.code], date, inAt, outAt, breakSecs, gross.toFixed(3), paid.toFixed(3),
        startMin > 40, startMin > 40 ? startMin - 40 : 0, p.city]
    );
    shifts += 1;
  }
}

// One approved weekend shift and one still awaiting a decision.
const lastSat = (() => {
  let d = todayPT;
  for (let i = 0; i < 8; i += 1) {
    if (new Date(`${d}T12:00:00Z`).getUTCDay() === 6) return d;
    d = addDays(d, -1);
  }
  return addDays(todayPT, -1);
})();

await client.query(
  `INSERT INTO time_entries (employee_id, work_date, shift_type, clock_in, clock_out,
     break_seconds, gross_hours, paid_hours, weekend_reason, weekend_proof,
     weekend_status, source, status_note)
   VALUES ($1,$2,'weekend',$3,$4,0,5,5,
     'Concrete pour for the slab could not wait until Monday',
     'Supervisor Sana Qureshi on site, pour log signed',
     'approved','pin','Weekend shift approved')`,
  [ids['SP-103'], lastSat, instant(lastSat, 11, 0), instant(lastSat, 16, 0)]
);

await client.query(
  `INSERT INTO time_entries (employee_id, work_date, shift_type, clock_in, clock_out,
     break_seconds, gross_hours, paid_hours, weekend_reason, weekend_proof,
     weekend_status, source, status_note)
   VALUES ($1,$2,'weekend',$3,$4,0,3.5,3.5,
     'Clearing scaffolding before the inspection',
     'Photos sent to the site group',
     'pending','pin','Weekend shift — awaiting approval')`,
  [ids['SP-102'], lastSat, instant(lastSat, 13, 0), instant(lastSat, 16, 30)]
);

// A live shift, so today's roster is not empty
await client.query(
  `INSERT INTO time_entries (employee_id, work_date, shift_type, clock_in,
     break_seconds, source, status_note)
   VALUES ($1,$2,'weekday',$3,0,'pin','Shift in progress')`,
  [ids['SP-101'], todayPT, instant(todayPT, 9, 34)]
);

await client.query(
  `INSERT INTO time_entries (employee_id, work_date, shift_type, clock_in,
     break_seconds, break_open_at, source, status_note)
   VALUES ($1,$2,'weekday',$3,0,$4,'pin','On break')`,
  [ids['SP-102'], todayPT, instant(todayPT, 9, 28), instant(todayPT, 12, 15)]
);

// A leave request waiting on the admin
await client.query(
  `INSERT INTO leaves (employee_id, start_date, end_date, leave_type, reason, is_paid, status)
   VALUES ($1, $2, $2, 'sick', 'Fever, will be back tomorrow', TRUE, 'pending')`,
  [ids['SP-105'], addDays(todayPT, 1)]
);

await client.end();

console.log(`Seeded ${PEOPLE.length} contractors, an admin, a CEO and ${shifts} shifts.`);
console.log('');
console.log('  Admin  admin@shiftproof.demo / shiftproof123');
console.log('  Owner  owner@shiftproof.demo / shiftproof123');
console.log('  PINs   ' + PEOPLE.map((p) => `${p.name.split(' ')[0]} ${p.pin}`).join(', '));
console.log('');
console.log('Change these passwords before using this for real.');
