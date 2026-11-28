/**
 * Neon Postgres access.
 *
 * Uses the HTTP driver, which is the right fit for serverless: no connection
 * pool to keep warm, one round trip per query. `sql` is a tagged template, so
 * every interpolated value is a bound parameter — never string-concatenated.
 */
import { neon } from '@neondatabase/serverless';
import { DEFAULT_SCHEDULE, DEFAULT_PAYROLL } from './payroll.js';

let _sql = null;

export function db() {
  if (!_sql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not configured');
    _sql = neon(url);
  }
  return _sql;
}

// A note on DATE columns, because it costs money to get wrong:
// this driver returns a Postgres DATE as a JS Date built at local midnight, and
// its documented `types` option is not consulted on the HTTP query path — we
// tested it, the parser is never called. So dates are normalised in code
// instead, via normaliseDates()/asDateString() in ./time.js, which every route
// applies before returning rows and the settlement engine applies on the way in.

/** Load org settings, merged over defaults so a missing key can never crash a page. */
export async function loadSettings() {
  const sql = db();
  const rows = await sql`SELECT key, value FROM app_settings`;
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    schedule: { ...DEFAULT_SCHEDULE, ...(map.schedule || {}) },
    payroll: { ...DEFAULT_PAYROLL, ...(map.payroll || {}) },
    // Shift coverage for people who joined after the work started.
    coverage: {
      enabled: false,
      startDate: null,
      endDate: null,
      ...(map.coverage || {}),
    },
    company: {
      name: 'ShiftProof',
      legalName: '',
      address: '',
      billingEmail: '',
      ceoEmail: '',
      ceoName: '',
      ...(map.company || {}),
    },
  };
}

export async function saveSetting(key, value) {
  const sql = db();
  await sql`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (${key}, ${JSON.stringify(value)}::jsonb, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
}

/** Columns an employee is allowed to see about themselves or others. */
export const PUBLIC_EMPLOYEE_FIELDS = `
  id, emp_code, name, email, role, classification, role_title,
  city_location, lat, lng, avatar_color, is_activated, is_active, break_minutes`;

/** Everything except credentials. Admin/CEO only — includes pay and bank details. */
export const FULL_EMPLOYEE_FIELDS = `
  id, emp_code, name, email, role, classification, role_title,
  monthly_salary, currency, city_location, lat, lng, residential_address,
  govt_id_number, phone, bank_name, bank_branch, account_holder, account_number,
  routing_number, iban, swift_code, account_type, account_currency,
  payment_method, payment_notes, break_minutes, avatar_color,
  is_activated, is_active, created_at,
  (pin_hash IS NOT NULL) AS has_pin`;

/** An employee's own record: personal + bank details, but never the salary. */
export const SELF_EMPLOYEE_FIELDS = `
  id, emp_code, name, email, role, classification, role_title,
  city_location, lat, lng, residential_address, govt_id_number, phone,
  bank_name, bank_branch, account_holder, account_number, routing_number,
  iban, swift_code, account_type, account_currency, payment_method,
  break_minutes, avatar_color, is_activated, is_active, created_at,
  auto_clock_out,
  (pin_hash IS NOT NULL) AS has_pin`;

export async function audit(actor, action, targetType, targetId, detail) {
  try {
    const sql = db();
    await sql`
      INSERT INTO audit_log (actor_id, actor_name, action, target_type, target_id, detail)
      VALUES (${actor?.id || null}, ${actor?.name || 'system'}, ${action},
              ${targetType || null}, ${targetId ? String(targetId) : null},
              ${detail ? JSON.stringify(detail) : null}::jsonb)`;
  } catch {
    // An audit failure must never break the operation it was recording.
  }
}
