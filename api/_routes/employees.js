/**
 * Employee records.
 *
 * Salary is admin-only on the way in and on the way out: an employee reading
 * their own record gets SELF_EMPLOYEE_FIELDS, which has no monthly_salary
 * column in it at all, and a PATCH from an employee can only touch a fixed
 * allow-list of personal and bank fields.
 */
import { db, loadSettings, FULL_EMPLOYEE_FIELDS, audit } from '../_lib/db.js';
import { isAdmin, canSeeFinance, hashSecret, validatePassword } from '../_lib/auth.js';
import {
  ok, created, badRequest, forbidden, notFound, readBody, query, methodNotAllowed, requireUser,
} from '../_lib/http.js';
import { deriveRates, withAdjustment } from '../_lib/payroll.js';
import { todayIn, asDateString, addDays, periodForDate } from '../_lib/time.js';
import { buildSettlementFor } from '../_lib/settle.js';
import { finalPayOptions, finalPeriodOf, periodArgs } from '../_lib/offboard.js';
import { coverOnJoin } from '../_lib/backfill.js';

const AVATAR_COLORS = [
  '#003FCF', '#0F1E42', '#2FB65E', '#E08A00', '#0EA5A5', '#4F46E5', '#DB2777', '#7C3AED',
];

/** Fields an employee may change about themselves. Salary is not among them. */
const SELF_EDITABLE = new Set([
  'city_location', 'residential_address', 'phone', 'govt_id_number',
  'bank_name', 'bank_branch', 'account_holder', 'account_number', 'routing_number',
  'iban', 'swift_code', 'account_type', 'account_currency', 'payment_method', 'lat', 'lng',
  'auto_clock_out',
]);

/** Fields an admin may change. */
const ADMIN_EDITABLE = new Set([
  ...SELF_EDITABLE,
  'name', 'email', 'role', 'classification', 'role_title', 'monthly_salary',
  'currency', 'break_minutes', 'is_active', 'payment_notes', 'avatar_color',
  'flat_period_pay', 'own_invoicing',
  'split_shift', 'core_start', 'core_end', 'shift_hours',
]);

/**
 * Fields nobody may set on anybody else, whatever their role.
 *
 * The automatic clock-out ends a person's own working day. Letting an admin set
 * one on someone else would be a different feature with a different meaning, so
 * it is refused rather than quietly ignored.
 */
const SELF_ONLY = new Set(['auto_clock_out']);

/**
 * Strip the self-only fields from anybody else's record.
 *
 * Hiding the control in the browser is not the same as not sending the value:
 * the payload behind the team list is one `fetch` away from anyone who knows
 * the URL. The field simply does not leave the server for a record that is not
 * the requester's own.
 */
function withoutSelfOnly(row, userId) {
  if (!row || row.id === userId) return row;
  const out = { ...row };
  for (const key of SELF_ONLY) delete out[key];
  return out;
}

/** Set by an admin through `password`, never written directly from the body. */
const PASSWORD_FIELD = 'password';

const CAMEL_TO_SNAKE = {
  cityLocation: 'city_location', residentialAddress: 'residential_address',
  govtIdNumber: 'govt_id_number', bankName: 'bank_name', bankBranch: 'bank_branch',
  accountHolder: 'account_holder', accountNumber: 'account_number',
  routingNumber: 'routing_number', swiftCode: 'swift_code', accountType: 'account_type',
  accountCurrency: 'account_currency', paymentMethod: 'payment_method',
  paymentNotes: 'payment_notes', roleTitle: 'role_title', monthlySalary: 'monthly_salary',
  breakMinutes: 'break_minutes', isActive: 'is_active', avatarColor: 'avatar_color',
  empCode: 'emp_code', flatPeriodPay: 'flat_period_pay',
  autoClockOut: 'auto_clock_out', ownInvoicing: 'own_invoicing',
  splitShift: 'split_shift', coreStart: 'core_start', coreEnd: 'core_end',
  shiftHours: 'shift_hours',
};

function normaliseKeys(body) {
  const out = {};
  for (const [k, v] of Object.entries(body || {})) {
    out[CAMEL_TO_SNAKE[k] || k] = v;
  }
  return out;
}

async function nextEmpCode(sql) {
  const [row] = await sql`
    SELECT emp_code FROM employees
     WHERE emp_code ~ '^PP-[0-9]+$'
     ORDER BY (regexp_replace(emp_code, '\\D', '', 'g'))::int DESC LIMIT 1`;
  const last = row ? parseInt(row.emp_code.replace(/\D/g, ''), 10) : 840;
  return `PP-${last + 1}`;
}

export async function collection(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST'])) return;
  const user = await requireUser(req, res);
  if (!user) return;
  const sql = db();

  // ---- List ---------------------------------------------------------------
  if (req.method === 'GET') {
    const includeInactive = query(req).includeInactive === '1';

    if (!canSeeFinance(user)) {
      // Employees see a directory: names and roles, no pay, no bank details.
      const rows = await sql`
        SELECT id, emp_code, name, role, role_title, classification, city_location,
               avatar_color, is_active,
               (SELECT extract(epoch from a.updated_at)::bigint
                  FROM employee_avatars a WHERE a.employee_id = employees.id) AS avatar_version
          FROM employees
         WHERE is_active = TRUE AND is_activated = TRUE
         ORDER BY name`;
      return ok(res, { employees: rows, scope: 'directory' });
    }

    const rows = includeInactive
      ? await sql`SELECT id, emp_code, name, email, role, classification, role_title,
             monthly_salary, flat_period_pay, own_invoicing, currency, city_location, lat, lng,
             residential_address, govt_id_number, phone, bank_name, bank_branch,
             account_holder, account_number, routing_number, iban, swift_code,
             account_type, account_currency, payment_method, payment_notes,
             break_minutes, avatar_color, auto_clock_out, is_activated, is_active, created_at,
             split_shift, core_start::text, core_end::text, shift_hours,
             revoked_at, last_working_day::text, final_period_start::text, purge_after::text,
             (pin_hash IS NOT NULL) AS has_pin,
             (SELECT extract(epoch from a.updated_at)::bigint
                FROM employee_avatars a WHERE a.employee_id = employees.id) AS avatar_version
           FROM employees ORDER BY is_active DESC, name`
      : await sql`SELECT id, emp_code, name, email, role, classification, role_title,
             monthly_salary, flat_period_pay, own_invoicing, currency, city_location, lat, lng,
             residential_address, govt_id_number, phone, bank_name, bank_branch,
             account_holder, account_number, routing_number, iban, swift_code,
             account_type, account_currency, payment_method, payment_notes,
             break_minutes, avatar_color, auto_clock_out, is_activated, is_active, created_at,
             split_shift, core_start::text, core_end::text, shift_hours,
             (pin_hash IS NOT NULL) AS has_pin,
             (SELECT extract(epoch from a.updated_at)::bigint
                FROM employee_avatars a WHERE a.employee_id = employees.id) AS avatar_version
           FROM employees WHERE is_active = TRUE ORDER BY name`;

    const settings = await loadSettings();
    const { schedule, payroll } = settings;
    // Former team: which payout their final payment is in, and where it stands.
    const former = rows.filter((r) => r.revoked_at);
    if (former.length) {
      const stl = await sql`
        SELECT employee_id, period_start::text AS start, status, total_amount::float AS total
          FROM settlements WHERE employee_id = ANY(${former.map((r) => r.id)})`;
      for (const r of former) {
        const fp = finalPeriodOf(r, settings);
        if (!fp) continue;
        const s = stl.find((x) => x.employee_id === r.id && x.start === fp.start);
        r.final_payout = { label: fp.label, start: fp.start,
          status: s?.status || 'draft', total: s ? s.total : null };
      }
    }
    const employees = rows.map((r) => withoutSelfOnly({
      ...r,
      rates: deriveRates(r.monthly_salary, schedule, payroll, r.flat_period_pay),
    }, user.sub));
    return ok(res, { employees, scope: 'full' });
  }

  // ---- Create (admin only) ------------------------------------------------
  if (!isAdmin(user)) return forbidden(res, 'Only an admin can create accounts.');

  const body = normaliseKeys(await readBody(req));
  const name = String(body.name || '').trim();
  const email = String(body.email || '').trim().toLowerCase();

  if (!name) return badRequest(res, 'A name is required.');
  if (!email || !email.includes('@')) return badRequest(res, 'A valid email is required.');

  const role = ['employee', 'admin', 'ceo'].includes(body.role) ? body.role : 'employee';

  // A CEO or an operator-admin is not paid through ShiftProof, so there is no
  // contract pay to gate on. Only an employee's account needs one set up front.
  const paidRole = role === 'employee';
  const salary = Number(body.monthly_salary ?? 0);
  if (paidRole && (!Number.isFinite(salary) || salary <= 0)) {
    return badRequest(res, 'Set the contract pay before creating the account.');
  }
  if (!Number.isFinite(salary) || salary < 0) {
    return badRequest(res, 'Contract pay must be a number.');
  }

  // An account can be handed over with a password instead of an onboarding
  // link. That skips the whole personal-and-bank-details form, which a CEO who
  // is never paid through the system has no reason to fill in.
  const directPassword = String(body.password || '').trim();
  if (directPassword) {
    const pwError = validatePassword(directPassword);
    if (pwError) return badRequest(res, pwError);
  }

  const [existing] = await sql`SELECT id FROM employees WHERE lower(email) = ${email}`;
  if (existing) return badRequest(res, 'Someone with that email already exists.');

  const classification = ['junior', 'senior', 'other'].includes(body.classification)
    ? body.classification : (paidRole ? 'junior' : 'other');
  const empCode = body.emp_code || await nextEmpCode(sql);
  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];

  const settings = await loadSettings();
  const { schedule, payroll } = settings;

  // Someone added today starts today unless told otherwise. Without this their
  // account reads as every earlier day of the period missed.
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.start_date || ''))
    ? body.start_date : todayIn(schedule.timezone);

  const [row] = await sql`
    INSERT INTO employees (emp_code, name, email, role, classification, role_title,
                           monthly_salary, flat_period_pay, own_invoicing, currency, break_minutes,
                           city_location, payment_notes, avatar_color, password_hash,
                           is_activated, is_active, start_date)
    VALUES (${empCode}, ${name}, ${email}, ${role}, ${classification},
            ${body.role_title || defaultTitle(role)}, ${salary},
            ${Number(body.flat_period_pay) > 0 ? Number(body.flat_period_pay) : null},
            ${body.own_invoicing === true || body.own_invoicing === 'true'},
            ${body.currency || 'USD'},
            ${Number(body.break_minutes) || 40}, ${body.city_location || null},
            ${body.payment_notes || null}, ${color},
            ${directPassword ? hashSecret(directPassword) : null},
            ${Boolean(directPassword)}, TRUE, ${startDate})
    RETURNING id, emp_code, name, email, role, classification, role_title,
              monthly_salary, flat_period_pay, own_invoicing, currency, is_activated, is_active,
              avatar_color`;

  // An account created with a password is live straight away, so it gets its
  // coverage now rather than waiting for an onboarding step that never comes.
  let covered = null;
  if (directPassword) {
    try {
      const [full] = await sql`SELECT * FROM employees WHERE id = ${row.id}`;
      covered = await coverOnJoin(full, settings, user);
    } catch (err) {
      console.error('Shift coverage failed for', row.id, err);
    }
  }

  await audit(user, 'employee.created', 'employee', row.id, {
    name, role, salary, viaPassword: Boolean(directPassword),
    coveredShifts: covered?.created || 0,
  });

  return created(res, {
    covered,
    employee: { ...row, rates: deriveRates(row.monthly_salary, schedule, payroll, row.flat_period_pay) },
    needsInvite: !directPassword,
  });
}

function defaultTitle(role) {
  return { ceo: 'Chief Executive', admin: 'Administrator' }[role] || null;
}

export async function detail(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'PATCH', 'DELETE'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const sql = db();
  const id = req.params.id;
  const isSelf = id === user.sub;

  if (!isSelf && !canSeeFinance(user)) {
    return forbidden(res, 'You can only view your own record.');
  }

  // ---- Read ---------------------------------------------------------------
  if (req.method === 'GET') {
    const [row] = isSelf && !canSeeFinance(user)
      ? await sql`SELECT id, emp_code, name, email, role, classification, role_title,
             city_location, lat, lng, residential_address, govt_id_number, phone,
             bank_name, bank_branch, account_holder, account_number, routing_number,
             iban, swift_code, account_type, account_currency, payment_method,
             break_minutes, avatar_color, auto_clock_out, is_activated, is_active, created_at,
             split_shift, core_start::text, core_end::text, shift_hours,
             (pin_hash IS NOT NULL) AS has_pin
           FROM employees WHERE id = ${id}`
      : await sql`SELECT id, emp_code, name, email, role, classification, role_title,
             monthly_salary, flat_period_pay, own_invoicing, currency, city_location, lat, lng,
             residential_address, govt_id_number, phone, bank_name, bank_branch,
             account_holder, account_number, routing_number, iban, swift_code,
             account_type, account_currency, payment_method, payment_notes,
             break_minutes, avatar_color, auto_clock_out, is_activated, is_active, created_at,
             split_shift, core_start::text, core_end::text, shift_hours,
             (pin_hash IS NOT NULL) AS has_pin,
             (SELECT extract(epoch from a.updated_at)::bigint
                FROM employee_avatars a WHERE a.employee_id = employees.id) AS avatar_version
           FROM employees WHERE id = ${id}`;

    if (!row) return notFound(res, 'No such employee.');
    if (row.monthly_salary !== undefined) {
      const { schedule, payroll } = await loadSettings();
      row.rates = deriveRates(row.monthly_salary, schedule, payroll, row.flat_period_pay);
    }
    return ok(res, { employee: withoutSelfOnly(row, user.sub) });
  }

  // ---- Remove or deactivate ------------------------------------------------
  //
  // An account that was never claimed has no shifts, no settlements and no
  // history worth keeping, so it is genuinely deleted — otherwise a mistyped
  // invite would sit in the team list as "not claimed" forever with no way to
  // clear it. Anything that has been used is deactivated instead, because its
  // timesheets are evidence behind payments already made.
  if (req.method === 'DELETE') {
    if (!isAdmin(user)) return forbidden(res, 'Only an admin can remove an account.');
    if (isSelf) return badRequest(res, 'You cannot remove your own account.');

    const [target] = await sql`
      SELECT id, name, is_activated FROM employees WHERE id = ${id}`;
    if (!target) return notFound(res, 'No such employee.');

    const [{ shifts }] = await sql`
      SELECT count(*)::int AS shifts FROM time_entries WHERE employee_id = ${id}`;
    const [{ settled }] = await sql`
      SELECT count(*)::int AS settled FROM settlements WHERE employee_id = ${id}`;

    const disposable = !target.is_activated && shifts === 0 && settled === 0;

    if (disposable) {
      // Invites, documents and the rest cascade from the foreign keys.
      await sql`DELETE FROM employees WHERE id = ${id}`;
      await audit(user, 'employee.removed', 'employee', id, { name: target.name });
      return ok(res, {
        ok: true,
        removed: true,
        message: `${target.name} has been removed.`,
      });
    }

    await sql`UPDATE employees SET is_active = FALSE, updated_at = now() WHERE id = ${id}`;
    await audit(user, 'employee.deactivated', 'employee', id,
      { name: target.name, shifts, settled });
    return ok(res, {
      ok: true,
      removed: false,
      message: `${target.name} has been deactivated. Their ${shifts} recorded `
        + 'shift(s) are kept, because pay has been calculated from them.',
    });
  }

  // ---- Update -------------------------------------------------------------
  const body = normaliseKeys(await readBody(req));
  const allowed = isAdmin(user) ? ADMIN_EDITABLE : SELF_EDITABLE;
  if (!isAdmin(user) && !isSelf) return forbidden(res, 'You can only edit your own record.');

  const updates = {};
  for (const [k, v] of Object.entries(body)) {
    if (!allowed.has(k)) continue;
    // Being an admin does not help here: these belong to the person whose
    // record it is.
    if (SELF_ONLY.has(k) && !isSelf) {
      return forbidden(res, 'Only you can set your own automatic clock-out.');
    }
    updates[k] = v;
  }

  // An admin can set a password directly — for accounts handed over without an
  // onboarding link, and to reset one that has been forgotten.
  if (isAdmin(user) && body[PASSWORD_FIELD]) {
    const pwError = validatePassword(body[PASSWORD_FIELD]);
    if (pwError) return badRequest(res, pwError);
    updates.password_hash = hashSecret(body[PASSWORD_FIELD]);
    updates.is_activated = true;
  }

  if (!Object.keys(updates).length) return badRequest(res, 'Nothing to update.');

  if (updates.monthly_salary !== undefined) {
    const n = Number(updates.monthly_salary);
    if (!Number.isFinite(n) || n < 0) return badRequest(res, 'Contract pay must be a number.');
    updates.monthly_salary = n;
  }
  if (updates.flat_period_pay !== undefined) {
    // Empty clears the override and puts the person back on the formula.
    const raw = updates.flat_period_pay;
    if (raw === '' || raw === null) {
      updates.flat_period_pay = null;
    } else {
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) {
        return badRequest(res, 'The flat amount must be a number.');
      }
      updates.flat_period_pay = n || null;
    }
  }
  if (updates.own_invoicing !== undefined) updates.own_invoicing = updates.own_invoicing === true;
  if (updates.split_shift !== undefined) updates.split_shift = updates.split_shift === true;
  for (const key of ['core_start', 'core_end']) {
    if (updates[key] === undefined) continue;
    const raw = String(updates[key] ?? '').trim();
    if (!raw) updates[key] = null;
    else if (/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) updates[key] = raw;
    else return badRequest(res, 'Give the core hours as times, like 09:00 and 13:00.');
  }
  if (updates.core_start && updates.core_end && updates.core_end <= updates.core_start) {
    return badRequest(res, 'The core window has to end after it starts.');
  }
  if (updates.shift_hours !== undefined) {
    const raw = updates.shift_hours;
    if (raw === '' || raw === null) updates.shift_hours = null;
    else {
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0 || n > 16) {
        return badRequest(res, 'Hours a day must be between 0 and 16.');
      }
      updates.shift_hours = n;
    }
  }
  if (updates.role && !['employee', 'admin', 'ceo'].includes(updates.role)) {
    return badRequest(res, 'Unknown role.');
  }
  if (updates.auto_clock_out !== undefined) {
    // Empty turns it off and puts the person back to closing their own shift.
    const raw = String(updates.auto_clock_out ?? '').trim();
    if (!raw) updates.auto_clock_out = null;
    else if (/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) updates.auto_clock_out = raw;
    else return badRequest(res, 'Give the automatic clock-out as a time, like 17:00.');
  }

  // Built as a parameterised UPDATE. Column names come only from the allow-list
  // above — never from the request — and every value is a bound parameter.
  const keys = Object.keys(updates);
  const setSql = keys.map((k, i) => `${k} = $${i + 1}`).join(', ');
  const values = keys.map((k) => updates[k]);
  const rows = await sql(
    `UPDATE employees SET ${setSql}, updated_at = now() WHERE id = $${keys.length + 1}
      RETURNING id, emp_code, name, email, role, classification, role_title, is_active,
                auto_clock_out`,
    [...values, id]
  );
  if (!rows.length) return notFound(res, 'No such employee.');

  await audit(user, 'employee.updated', 'employee', id, { fields: keys });
  return ok(res, { employee: withoutSelfOnly(rows[0], user.sub) });
}

// ---------------------------------------------------------------------------
// Revoking access
// ---------------------------------------------------------------------------

/**
 * GET  ?id=&lastWorkingDay=  the choices for the final payment, each priced
 * POST { employeeId, lastWorkingDay, finalPeriodStart, finalAmount? }  revoke now
 *
 * The account stops working immediately. The record is kept for good — it
 * moves to Former team and is never deleted.
 */
export async function revoke(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST'])) return;
  const user = await requireUser(req, res, 'admin');
  if (!user) return;

  const sql = db();
  const settings = await loadSettings();
  const today = todayIn(settings.schedule.timezone);
  const input = req.method === 'GET' ? query(req) : await readBody(req);
  const id = input.employeeId || input.id;

  if (!id) return badRequest(res, 'Whose access is being revoked?');
  if (id === user.sub) return badRequest(res, 'You cannot revoke your own access.');

  const [employee] = await sql`SELECT * FROM employees WHERE id = ${id}`;
  if (!employee) return notFound(res, 'No such employee.');

  // Unless told otherwise, the last day they actually clocked in.
  let lastDay = /^\d{4}-\d{2}-\d{2}$/.test(String(input.lastWorkingDay || ''))
    ? input.lastWorkingDay : null;
  if (!lastDay) {
    const [last] = await sql`
      SELECT max(work_date)::text AS day FROM time_entries
       WHERE employee_id = ${id} AND clock_in IS NOT NULL AND work_date <= ${today}`;
    lastDay = last?.day || today;
  }
  if (lastDay > today) return badRequest(res, 'The last working day cannot be in the future.');
  const startDate = asDateString(employee.start_date);
  if (startDate && lastDay < startDate) {
    return badRequest(res, 'The last working day is before they started.');
  }

  // Every earlier week not yet paid can be rolled into one final payment.
  const existing = await sql`
    SELECT period_start::text AS start, status FROM settlements WHERE employee_id = ${id}`;
  const statusAt = new Map(existing.map((r) => [r.start, r.status]));
  const { options, lastPaid } = finalPayOptions(
    lastDay, settings, (start) => statusAt.get(start) || null, startDate
  );

  const paid = employee.role !== 'ceo' && Number(employee.monthly_salary) > 0;
  const args = periodArgs(settings);

  // Price a choice with the same engine that will pay it — afresh, even for a
  // week that is approved, because choosing it reopens that week.
  const price = (o) => buildSettlementFor({
    employee: { ...employee, last_working_day: lastDay, final_period_start: o.folds ? o.start : null },
    period: periodForDate(o.start, ...args),
    settings,
    asOfDate: addDays(today, 1),
    live: true,
  });

  if (req.method === 'GET') {
    if (paid) {
      for (const o of options) {
        const s = await price(o);
        o.amount = s.totalAmount;
        o.presentDays = s.presentDays;
        o.absentDays = s.absentDays;
        o.extraDays = s.finalPay?.extraDays || 0;
      }
    }
    return ok(res, {
      lastWorkingDay: lastDay,
      currency: settings.payroll.currency,
      paid,
      options,
      lastPaid,
      // All-in-one by default: the earliest unpaid week, carrying the rest.
      suggested: options[0].start,
    });
  }

  // ---- Revoke --------------------------------------------------------------
  const chosen = input.finalPeriodStart
    ? options.find((o) => o.start === input.finalPeriodStart)
    : options[0];
  if (!chosen) return badRequest(res, 'That is not one of the payouts on offer.');

  let finalAmount = null;
  if (input.finalAmount !== undefined && input.finalAmount !== null && input.finalAmount !== '') {
    finalAmount = Math.round(Number(input.finalAmount) * 100) / 100;
    if (!Number.isFinite(finalAmount) || finalAmount < 0) {
      return badRequest(res, 'The final amount must be a number, zero or more.');
    }
  }
  const foldInto = chosen.folds ? chosen.start : null;

  await sql`
    UPDATE employees SET
      is_active = FALSE,
      revoked_at = now(),
      last_working_day = ${lastDay},
      final_period_start = ${foldInto},
      purge_after = NULL,
      updated_at = now()
     WHERE id = ${id}`;
  // An onboarding link still in somebody's inbox is a way back in.
  await sql`
    UPDATE invites SET revoked_at = now()
     WHERE employee_id = ${id} AND used_at IS NULL AND revoked_at IS NULL`;

  // The week the final payment is booked in takes on new days, so an
  // approval of the old, shorter amount no longer stands.
  const chosenPeriod = periodForDate(chosen.start, ...args);
  const reopened = chosen.status === 'approved';
  if (reopened) {
    await sql`
      UPDATE settlements SET status = 'draft', approved_by = NULL, approved_at = NULL,
             updated_at = now()
       WHERE employee_id = ${id} AND period_start = ${chosenPeriod.start}
         AND period_end = ${chosenPeriod.end} AND status = 'approved'`;
  }

  // An amount chosen by hand is held as an adjustment on that payout, so the
  // working behind it stays visible next to what is actually paid.
  let computed = null;
  if (paid && finalAmount !== null) {
    const fresh = await price(chosen);
    computed = Math.round((fresh.totalAmount - (fresh.adjustment || 0)) * 100) / 100;
    const adjustment = Math.round((finalAmount - computed) * 100) / 100;
    const note = 'Final payment set when access was revoked';
    const final = withAdjustment(fresh, adjustment, note);
    await sql`
      INSERT INTO settlements (
        employee_id, period_start, period_end, guaranteed_amount, absent_days,
        absence_deduction, weekend_hours, weekend_amount, adjustment, adjustment_note,
        total_amount, hourly_rate, status, invoice_number, snapshot)
      VALUES (
        ${id}, ${chosenPeriod.start}, ${chosenPeriod.end}, ${final.guaranteedAmount},
        ${final.absentDays}, ${final.absenceDeduction}, ${final.weekendHours},
        ${final.weekendAmount}, ${adjustment}, ${note}, ${final.totalAmount},
        ${final.rates.hourlyRate}, 'draft', ${fresh.invoiceNumber}, ${JSON.stringify(final)}::jsonb)
      ON CONFLICT (employee_id, period_start, period_end) DO UPDATE SET
        guaranteed_amount = EXCLUDED.guaranteed_amount,
        absent_days       = EXCLUDED.absent_days,
        absence_deduction = EXCLUDED.absence_deduction,
        weekend_hours     = EXCLUDED.weekend_hours,
        weekend_amount    = EXCLUDED.weekend_amount,
        adjustment        = EXCLUDED.adjustment,
        adjustment_note   = EXCLUDED.adjustment_note,
        total_amount      = EXCLUDED.total_amount,
        hourly_rate       = EXCLUDED.hourly_rate,
        status            = 'draft',
        approved_by       = NULL,
        approved_at       = NULL,
        snapshot          = EXCLUDED.snapshot,
        updated_at        = now()
      WHERE settlements.status <> 'paid'`;
  }

  await audit(user, 'employee.revoked', 'employee', id, {
    name: employee.name, lastWorkingDay: lastDay, finalPeriodStart: foldInto,
    finalPeriod: chosen.label, periodsCovered: chosen.periods,
    reopenedApproval: reopened, finalAmount, computedAmount: computed,
  });

  return ok(res, {
    ok: true,
    message: `${employee.name}'s access is revoked and they have moved to Former team. `
      + (paid ? `Their final payment is in ${chosen.label}`
        + (chosen.periods > 1 ? `, covering everything up to ${lastDay}.` : '.') : '')
      + (reopened ? ' That week was approved before, so approve it again.' : ''),
  });
}

/** Undo a revoke. */

export async function restore(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  const user = await requireUser(req, res, 'admin');
  if (!user) return;

  const sql = db();
  const { employeeId } = await readBody(req);
  const [row] = await sql`
    UPDATE employees SET
      is_active = TRUE, revoked_at = NULL, last_working_day = NULL,
      final_period_start = NULL, purge_after = NULL, updated_at = now()
     WHERE id = ${employeeId} AND revoked_at IS NOT NULL
    RETURNING id, name`;
  if (!row) return notFound(res, 'There is no revoked account like that.');

  await audit(user, 'employee.restored', 'employee', row.id, { name: row.name });
  return ok(res, { ok: true, message: `${row.name}'s access is restored.` });
}
