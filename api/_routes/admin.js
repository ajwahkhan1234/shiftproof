/**
 * Admin tooling: invites, PIN resets, weekend approvals, settings, audit trail.
 */
import { db, loadSettings, saveSetting, audit } from '../_lib/db.js';
import { randomToken, hashSecret, pinLookup, validatePin } from '../_lib/auth.js';
import {
  ok, badRequest, notFound, readBody, query, methodNotAllowed, requireUser,
} from '../_lib/http.js';
import { DEFAULT_SCHEDULE, DEFAULT_PAYROLL } from '../_lib/payroll.js';
import { normaliseDates, todayIn } from '../_lib/time.js';
import { coverShifts } from '../_lib/backfill.js';

const INVITE_TTL_DAYS = 7;

/** Issue a single-use, expiring onboarding link for an employee. */
export async function issueInvite(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST'])) return;
  const user = await requireUser(req, res, 'admin');
  if (!user) return;
  const sql = db();

  if (req.method === 'GET') {
    const rows = await sql`
      SELECT i.token, i.expires_at, i.used_at, i.revoked_at, i.created_at,
             e.id AS employee_id, e.name, e.emp_code, e.email, e.is_activated
        FROM invites i JOIN employees e ON e.id = i.employee_id
       ORDER BY i.created_at DESC LIMIT 100`;
    return ok(res, { invites: rows, baseUrl: process.env.PUBLIC_BASE_URL || '' });
  }

  const { employeeId, revokeToken } = await readBody(req);

  if (revokeToken) {
    const [invite] = await sql`
      SELECT i.employee_id, e.name, e.is_activated
        FROM invites i JOIN employees e ON e.id = i.employee_id
       WHERE i.token = ${revokeToken}`;

    await sql`UPDATE invites SET revoked_at = now() WHERE token = ${revokeToken}`;
    await audit(user, 'invite.revoked', 'invite', revokeToken, null);

    // Revoking a link does not remove the account it was for — that account is
    // still sitting in the team list unclaimed. Say so, so it is not a surprise.
    return ok(res, {
      ok: true,
      employeeId: invite?.employee_id || null,
      employeeName: invite?.name || null,
      stillUnclaimed: Boolean(invite && !invite.is_activated),
    });
  }

  if (!employeeId) return badRequest(res, 'Which employee is this link for?');

  const [emp] = await sql`
    SELECT id, name, emp_code, email, is_activated FROM employees WHERE id = ${employeeId}`;
  if (!emp) return notFound(res, 'No such employee.');
  if (emp.is_activated) {
    return badRequest(res, `${emp.name} has already completed onboarding.`);
  }

  // Only one live link per person — issuing a new one retires the old.
  await sql`
    UPDATE invites SET revoked_at = now()
     WHERE employee_id = ${employeeId} AND used_at IS NULL AND revoked_at IS NULL`;

  const token = randomToken(24);
  const expires = new Date(Date.now() + INVITE_TTL_DAYS * 86400000).toISOString();

  await sql`
    INSERT INTO invites (token, employee_id, created_by, expires_at)
    VALUES (${token}, ${employeeId}, ${user.sub}, ${expires})`;

  const base = process.env.PUBLIC_BASE_URL || '';
  await audit(user, 'invite.issued', 'employee', employeeId, { expires });

  return ok(res, {
    invite: {
      token,
      url: `${base}/onboard.html?token=${token}`,
      path: `/onboard.html?token=${token}`,
      expiresAt: expires,
      employee: { id: emp.id, name: emp.name, empCode: emp.emp_code, email: emp.email },
    },
  });
}

/**
 * Reset a forgotten PIN. Only an admin can do this, per spec 3.3 — the new PIN
 * is shown once, here, and never stored in readable form.
 */
export async function resetPin(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  const user = await requireUser(req, res, 'admin');
  if (!user) return;

  const sql = db();
  const { employeeId, pin, unlock } = await readBody(req);
  if (!employeeId) return badRequest(res, 'Which employee?');

  const [emp] = await sql`SELECT id, name FROM employees WHERE id = ${employeeId}`;
  if (!emp) return notFound(res, 'No such employee.');

  if (unlock && !pin) {
    await sql`
      UPDATE employees SET pin_failed_attempts = 0, pin_locked_until = NULL, updated_at = now()
       WHERE id = ${employeeId}`;
    await audit(user, 'pin.unlocked', 'employee', employeeId, null);
    return ok(res, { ok: true, message: `${emp.name}'s PIN is unlocked.` });
  }

  const newPin = String(pin || Math.floor(1000 + Math.random() * 9000));
  const pinError = validatePin(newPin);
  if (pinError) return badRequest(res, pinError);

  const lookup = pinLookup(newPin);
  const [clash] = await sql`
    SELECT id FROM employees WHERE pin_lookup = ${lookup} AND id <> ${employeeId}`;
  if (clash) return badRequest(res, 'That PIN is already taken by someone else.');

  await sql`
    UPDATE employees SET pin_hash = ${hashSecret(newPin)}, pin_lookup = ${lookup},
           pin_failed_attempts = 0, pin_locked_until = NULL, updated_at = now()
     WHERE id = ${employeeId}`;

  await audit(user, 'pin.reset', 'employee', employeeId, null);
  return ok(res, {
    ok: true,
    pin: newPin,
    message: `New PIN for ${emp.name}. Share it with them now — it is not shown again.`,
  });
}

/** Weekend shifts awaiting review, and the approve/reject action. */
export async function weekend(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST'])) return;
  const user = await requireUser(req, res, 'finance');
  if (!user) return;
  const sql = db();

  if (req.method === 'GET') {
    const status = ['pending', 'approved', 'rejected'].includes(query(req).status)
      ? query(req).status : 'pending';
    const rows = await sql`
      SELECT t.id, t.work_date, t.clock_in, t.clock_out, t.paid_hours, t.break_seconds,
             t.weekend_reason, t.weekend_proof, t.weekend_status, t.weekend_review_note,
             t.weekend_reviewed_at,
             e.id AS employee_id, e.name, e.emp_code, e.role_title, e.avatar_color,
             e.monthly_salary, e.flat_period_pay
        FROM time_entries t JOIN employees e ON e.id = t.employee_id
       WHERE t.shift_type = 'weekend' AND COALESCE(t.weekend_status, 'pending') = ${status}
       ORDER BY t.work_date DESC`;

    const { schedule, payroll } = await loadSettings();
    const { deriveRates } = await import('../_lib/payroll.js');
    const shifts = rows.map((r) => {
      const rates = deriveRates(r.monthly_salary, schedule, payroll, r.flat_period_pay);
      const { monthly_salary, flat_period_pay, ...rest } = r;
      return {
        ...normaliseDates(rest),
        hourlyRate: rates.hourlyRate,
        amount: Math.round(Number(r.paid_hours || 0) * rates.hourlyRate * 100) / 100,
        breakMinutes: Math.round((r.break_seconds || 0) / 60),
      };
    });
    return ok(res, { shifts, status });
  }

  if (user.role !== 'admin') {
    return badRequest(res, 'Only an admin can approve weekend pay.');
  }

  const { entryId, decision, note } = await readBody(req);
  if (!entryId) return badRequest(res, 'Which shift?');
  if (!['approved', 'rejected', 'pending'].includes(decision)) {
    return badRequest(res, 'Decision must be approved, rejected or pending.');
  }

  const [entry] = await sql`
    SELECT id, employee_id, work_date, paid_hours, shift_type, weekend_proof
      FROM time_entries WHERE id = ${entryId}`;
  if (!entry) return notFound(res, 'No such shift.');
  if (entry.shift_type !== 'weekend') return badRequest(res, 'That is not a weekend shift.');
  if (decision === 'approved' && !entry.weekend_proof) {
    return badRequest(res, 'This shift has no proof attached yet, so it cannot be approved.');
  }

  const [row] = await sql`
    UPDATE time_entries SET
      weekend_status      = ${decision},
      weekend_review_note = ${note || null},
      weekend_reviewed_by = ${user.sub},
      weekend_reviewed_at = now(),
      updated_at          = now()
    WHERE id = ${entryId} RETURNING *`;

  await audit(user, `weekend.${decision}`, 'time_entry', entryId, {
    workDate: entry.work_date, hours: entry.paid_hours,
  });
  return ok(res, { entry: normaliseDates(row) });
}

/** Read or update organisation settings. */
export async function settings(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'PUT'])) return;
  const user = await requireUser(req, res, req.method === 'GET' ? 'any' : 'admin');
  if (!user) return;

  if (req.method === 'GET') {
    const current = await loadSettings();
    return ok(res, { settings: current, defaults: {
      schedule: DEFAULT_SCHEDULE, payroll: DEFAULT_PAYROLL,
    } });
  }

  const body = await readBody(req);
  const current = await loadSettings();

  if (body.schedule) {
    const next = { ...current.schedule, ...body.schedule };
    if (!/^\d{2}:\d{2}$/.test(next.workStart) || !/^\d{2}:\d{2}$/.test(next.workEnd)) {
      return badRequest(res, 'Work start and end must look like 09:30.');
    }
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: next.timezone });
    } catch {
      return badRequest(res, `'${next.timezone}' is not a timezone this server recognises.`);
    }
    // Keep the window-derived figures consistent with the window and break.
    // contractDailyHours is deliberately left alone: it is an explicit override
    // and must not be recomputed away when the window changes.
    const [sh, sm] = next.workStart.split(':').map(Number);
    const [eh, em] = next.workEnd.split(':').map(Number);
    const gross = ((eh * 60 + em) - (sh * 60 + sm)) / 60;
    const daily = next.breakPaid ? gross : gross - (Number(next.breakMinutes) || 0) / 60;
    next.standardDailyHours = Math.round(daily * 10000) / 10000;
    next.standardWeeklyHours =
      Math.round(daily * (next.workDays?.length || 5) * 10000) / 10000;

    const contract = Number(next.contractDailyHours);
    next.contractDailyHours = Number.isFinite(contract) && contract > 0
      ? Math.round(contract * 10000) / 10000
      : null;
    await saveSetting('schedule', next);
  }

  if (body.payroll) {
    const next = { ...current.payroll, ...body.payroll };
    if (!['weekly', 'biweekly', 'semi-monthly'].includes(next.periodMode)) {
      return badRequest(res, 'Pay periods are weekly, every two weeks, or twice a month.');
    }
    if (next.periodAnchor != null && next.periodAnchor !== ''
        && !/^\d{4}-\d{2}-\d{2}$/.test(String(next.periodAnchor))) {
      return badRequest(res, 'The first fortnight must start on a date like 2026-09-21.');
    }
    await saveSetting('payroll', next);
  }
  if (body.company) await saveSetting('company', { ...current.company, ...body.company });

  if (body.coverage) {
    const next = { ...current.coverage, ...body.coverage };
    for (const field of ['startDate', 'endDate']) {
      if (next[field] === '' || next[field] === null) next[field] = null;
      else if (!/^\d{4}-\d{2}-\d{2}$/.test(String(next[field]))) {
        return badRequest(res, 'Coverage dates must look like 2026-08-31.');
      }
    }
    if (next.enabled && !next.startDate) {
      return badRequest(res, 'Set the date coverage should start from.');
    }
    if (next.startDate && next.endDate && next.endDate < next.startDate) {
      return badRequest(res, 'The coverage end date cannot be before the start.');
    }
    await saveSetting('coverage', next);
  }

  await audit(user, 'settings.updated', 'settings', null, Object.keys(body));
  return ok(res, { settings: await loadSettings() });
}

export async function auditTrail(req, res) {
  if (methodNotAllowed(req, res, ['GET'])) return;
  const user = await requireUser(req, res, 'admin');
  if (!user) return;
  const sql = db();
  const rows = await sql`
    SELECT id, actor_name, action, target_type, target_id, detail, created_at
      FROM audit_log ORDER BY created_at DESC LIMIT 200`;
  return ok(res, { events: rows });
}


/**
 * Apply shift coverage to everyone now, rather than waiting for the next
 * person to join. Existing shifts are never touched.
 */
export async function coverEveryone(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  const user = await requireUser(req, res, 'admin');
  if (!user) return;

  const sql = db();
  const settings = await loadSettings();
  const body = await readBody(req);

  const from = body.from || settings.coverage?.startDate;
  const to = body.to || todayIn(settings.schedule.timezone);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(from || ''))) {
    return badRequest(res, 'Which date should coverage start from?');
  }
  if (from > to) return badRequest(res, 'The start date is after the end date.');

  const people = await sql`
    SELECT * FROM employees
     WHERE is_active = TRUE AND is_activated = TRUE
       AND role = 'employee' AND monthly_salary > 0
     ORDER BY name`;

  const results = [];
  for (const person of people) {
    const result = await coverShifts(person, { from, to, settings, actor: user });
    results.push({ name: person.name, ...result });
  }

  const created = results.reduce((sum, r) => sum + r.created, 0);
  return ok(res, {
    from,
    to,
    people: results,
    created,
    message: created
      ? `Filled in ${created} shift${created === 1 ? '' : 's'} across ${people.length} `
        + `${people.length === 1 ? 'person' : 'people'}.`
      : 'Everyone was already covered for those dates.',
  });
}
