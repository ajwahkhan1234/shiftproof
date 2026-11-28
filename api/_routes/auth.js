/**
 * Sign-in, first-run setup, and invite-only onboarding.
 *
 * Rule 2.1 of the spec lives here: nobody creates their own account and nobody
 * sets or sees their own salary. The onboarding endpoint accepts personal and
 * bank details only — a `monthly_salary` in the request body is ignored, not
 * rejected, so a tampered form silently changes nothing.
 */
import { db, loadSettings, SELF_EMPLOYEE_FIELDS, audit } from '../_lib/db.js';
import {
  hashSecret, verifySecret, pinLookup, createSessionToken, sessionCookie, clearCookie,
  currentUser, validatePin, validatePassword, randomToken,
} from '../_lib/auth.js';
import {
  ok, badRequest, unauthorized, forbidden, notFound, readBody, query, methodNotAllowed,
  requireUser,
} from '../_lib/http.js';
import { deriveRates } from '../_lib/payroll.js';
import { DOC_SETS, hasCompleteSet, documentStatus } from './documents.js';
import { coverOnJoin } from '../_lib/backfill.js';

const AVATAR_COLORS = [
  '#003FCF', '#0F1E42', '#2FB65E', '#E08A00', '#0EA5A5', '#4F46E5', '#DB2777', '#7C3AED',
];

export async function login(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  const { email, password } = await readBody(req);
  if (!email || !password) return badRequest(res, 'Email and password are required.');

  const sql = db();
  const [emp] = await sql`
    SELECT id, emp_code, name, email, role, password_hash, is_activated, is_active
      FROM employees WHERE lower(email) = lower(${String(email).trim()})`;

  // Same message either way — never reveal whether an address is registered.
  const invalid = () => unauthorized(res, 'That email and password do not match.');
  if (!emp || !emp.password_hash) return invalid();
  if (!verifySecret(password, emp.password_hash)) return invalid();
  if (!emp.is_active) return unauthorized(res, 'This account has been deactivated.');
  if (!emp.is_activated) {
    return unauthorized(res, 'This account has not been set up yet. Use your onboarding link.');
  }

  res.setHeader('Set-Cookie', sessionCookie(createSessionToken(emp)));
  await audit(emp, 'auth.login', 'employee', emp.id, null);
  return ok(res, { user: { id: emp.id, name: emp.name, role: emp.role, empCode: emp.emp_code } });
}

export async function logout(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  res.setHeader('Set-Cookie', clearCookie());
  return ok(res, { ok: true });
}

/** The signed-in user, their own record, and the org settings the UI needs. */
export async function me(req, res) {
  if (methodNotAllowed(req, res, ['GET'])) return;
  const user = currentUser(req);
  if (!user) return unauthorized(res);

  const sql = db();
  const [row] = await sql`
    SELECT id, emp_code, name, email, role, classification, role_title,
           city_location, lat, lng, residential_address, govt_id_number, phone,
           bank_name, bank_branch, account_holder, account_number, routing_number,
           iban, swift_code, account_type, account_currency, payment_method,
           break_minutes, avatar_color, auto_clock_out, own_invoicing, is_activated, is_active, created_at,
           split_shift, core_start::text, core_end::text, shift_hours,
           (pin_hash IS NOT NULL) AS has_pin,
           (SELECT extract(epoch from a.updated_at)::bigint
              FROM employee_avatars a WHERE a.employee_id = employees.id) AS avatar_version
      FROM employees WHERE id = ${user.sub}`;
  if (!row) return unauthorized(res, 'This account no longer exists.');
  // Deactivation has to bite here too, not only on the guarded endpoints — this
  // is what the app calls on load, so without it a deactivated person still gets
  // a working shell and only meets the wall one screen later.
  if (!row.is_active) return forbidden(res, 'This account has been deactivated.');

  const settings = await loadSettings();

  // Anyone on a contract gets their derived figures, so the compensation card
  // can show the arithmetic. Note what is absent: monthly_salary itself is
  // never returned here, only what is computed from it.
  const [pay] = await sql`SELECT monthly_salary, flat_period_pay FROM employees WHERE id = ${user.sub}`;
  const rates = Number(pay?.monthly_salary) > 0
    ? deriveRates(pay.monthly_salary, settings.schedule, settings.payroll, pay.flat_period_pay)
    : null;

  return ok(res, { user: row, rates, settings });
}

/** First-run bootstrap: create the very first admin when the org is empty. */
export async function setup(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST'])) return;
  const sql = db();
  const [{ count }] = await sql`SELECT count(*)::int AS count FROM employees`;

  if (req.method === 'GET') return ok(res, { needsSetup: count === 0 });
  if (count > 0) return badRequest(res, 'ShiftProof has already been set up.');

  const { name, email, password } = await readBody(req);
  if (!name || !email || !password) {
    return badRequest(res, 'Name, email and password are required.');
  }
  const pwError = validatePassword(password);
  if (pwError) return badRequest(res, pwError);

  const [emp] = await sql`
    INSERT INTO employees (emp_code, name, email, role, role_title, classification,
                           password_hash, is_activated, is_active, avatar_color)
    VALUES ('PP-ADMIN', ${String(name).trim()}, ${String(email).trim().toLowerCase()},
            'admin', 'Administrator', 'other', ${hashSecret(password)}, TRUE, TRUE, '#003FCF')
    RETURNING id, emp_code, name, email, role`;

  res.setHeader('Set-Cookie', sessionCookie(createSessionToken(emp)));
  await audit(emp, 'setup.admin_created', 'employee', emp.id, null);
  return ok(res, { user: emp });
}

/**
 * Read an invite. Returns the name/role the admin already set so the form can
 * be pre-filled — and deliberately no pay information at all.
 */
export async function readInvite(req, res) {
  if (methodNotAllowed(req, res, ['GET'])) return;
  const { token } = query(req);
  if (!token) return badRequest(res, 'This link is missing its token.');

  const sql = db();
  const [invite] = await sql`
    SELECT i.token, i.expires_at, i.used_at, i.revoked_at,
           e.id AS employee_id, e.name, e.email, e.emp_code, e.role_title, e.classification
      FROM invites i JOIN employees e ON e.id = i.employee_id
     WHERE i.token = ${token}`;

  if (!invite) return notFound(res, 'This onboarding link is not valid.');
  if (invite.revoked_at) return badRequest(res, 'This onboarding link has been revoked.');
  if (invite.used_at) return badRequest(res, 'This onboarding link has already been used.');
  if (new Date(invite.expires_at) < new Date()) {
    return badRequest(res, 'This onboarding link has expired. Ask your admin for a new one.');
  }

  return ok(res, {
    invite: {
      name: invite.name,
      email: invite.email,
      empCode: invite.emp_code,
      roleTitle: invite.role_title,
      classification: invite.classification,
      expiresAt: invite.expires_at,
    },
  });
}

/** Complete onboarding: credentials + PIN + personal and bank details. */
export async function onboard(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  const body = await readBody(req);
  const { token, password, pin } = body;
  if (!token) return badRequest(res, 'This link is missing its token.');

  const pwError = validatePassword(password);
  if (pwError) return badRequest(res, pwError);
  const pinError = validatePin(pin);
  if (pinError) return badRequest(res, pinError);

  const sql = db();
  const [invite] = await sql`
    SELECT i.token, i.expires_at, i.used_at, i.revoked_at, i.employee_id
      FROM invites i WHERE i.token = ${token}`;
  if (!invite) return notFound(res, 'This onboarding link is not valid.');
  if (invite.revoked_at || invite.used_at) return badRequest(res, 'This link is no longer usable.');
  if (new Date(invite.expires_at) < new Date()) return badRequest(res, 'This link has expired.');

  // Identity documents are part of onboarding, not an afterthought: the account
  // is not activated until a complete set is on file. They arrive with this
  // request so a half-finished upload cannot leave an activated account with
  // no ID against it.
  const docs = Array.isArray(body.documents) ? body.documents : [];
  const docError = validateDocumentSet(docs);
  if (docError) return badRequest(res, docError);

  // A PIN must identify exactly one person, so collisions are rejected up front.
  const lookup = pinLookup(pin);
  const [clash] = await sql`
    SELECT id FROM employees WHERE pin_lookup = ${lookup} AND id <> ${invite.employee_id}`;
  if (clash) return badRequest(res, 'That PIN is already taken. Please choose a different one.');

  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];

  // Note the absence of monthly_salary: it is set by the admin and never here.
  const [emp] = await sql`
    UPDATE employees SET
      password_hash       = ${hashSecret(password)},
      pin_hash            = ${hashSecret(pin)},
      pin_lookup          = ${lookup},
      pin_failed_attempts = 0,
      pin_locked_until    = NULL,
      city_location       = ${body.cityLocation || null},
      residential_address = ${body.residentialAddress || null},
      govt_id_number      = ${body.govtIdNumber || null},
      phone               = ${body.phone || null},
      bank_name           = ${body.bankName || null},
      bank_branch         = ${body.bankBranch || null},
      account_holder      = ${body.accountHolder || null},
      account_number      = ${body.accountNumber || null},
      routing_number      = ${body.routingNumber || null},
      iban                = ${body.iban || null},
      swift_code          = ${body.swiftCode || null},
      account_type        = ${body.accountType || 'Current'},
      account_currency    = ${body.accountCurrency || 'PKR'},
      payment_method      = ${body.paymentMethod || 'Bank Wire Transfer'},
      avatar_color        = COALESCE(avatar_color, ${color}),
      is_activated        = TRUE,
      updated_at          = now()
    WHERE id = ${invite.employee_id}
    RETURNING id, emp_code, name, email, role`;

  for (const doc of docs) {
    const match = /^data:([^;,]+);base64,(.+)$/s.exec(doc.dataUrl);
    if (!match) continue;
    const [, mime, base64] = match;
    await sql`
      INSERT INTO employee_documents (employee_id, doc_type, page, mime, size_bytes, data)
      VALUES (${invite.employee_id}, ${doc.docType}, ${doc.page}, ${mime},
              ${Math.floor((base64.length * 3) / 4)}, ${base64})
      ON CONFLICT (employee_id, doc_type, page) DO UPDATE
        SET mime = EXCLUDED.mime, size_bytes = EXCLUDED.size_bytes,
            data = EXCLUDED.data, uploaded_at = now()`;
  }

  await sql`UPDATE invites SET used_at = now() WHERE token = ${token}`;

  // Cover the working days since the coverage start date, so someone joining
  // mid-period is not treated as absent for every day before they had an
  // account. Never allowed to break onboarding if it fails.
  let covered = null;
  try {
    const settings = await loadSettings();
    const [full] = await sql`SELECT * FROM employees WHERE id = ${emp.id}`;
    covered = await coverOnJoin(full, settings, emp);
  } catch (err) {
    console.error('Shift coverage failed for', emp.id, err);
  }

  res.setHeader('Set-Cookie', sessionCookie(createSessionToken(emp)));
  await audit(emp, 'onboard.completed', 'employee', emp.id,
    covered ? { coveredShifts: covered.created } : null);
  return ok(res, { user: emp, covered });
}

export async function changePassword(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const { currentPassword, newPassword } = await readBody(req);
  const pwError = validatePassword(newPassword);
  if (pwError) return badRequest(res, pwError);

  const sql = db();
  const [row] = await sql`SELECT password_hash FROM employees WHERE id = ${user.sub}`;
  if (!verifySecret(currentPassword, row?.password_hash)) {
    return badRequest(res, 'Your current password is not correct.');
  }
  await sql`
    UPDATE employees SET password_hash = ${hashSecret(newPassword)}, updated_at = now()
     WHERE id = ${user.sub}`;
  await audit(user, 'auth.password_changed', 'employee', user.sub, null);
  return ok(res, { ok: true });
}

/** Change your own PIN. Requires your password, so a borrowed session cannot do it. */
export async function setOwnPin(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const { password, pin } = await readBody(req);
  const pinError = validatePin(pin);
  if (pinError) return badRequest(res, pinError);

  const sql = db();
  const [row] = await sql`SELECT password_hash FROM employees WHERE id = ${user.sub}`;
  if (!verifySecret(password, row?.password_hash)) {
    return badRequest(res, 'Your password is not correct.');
  }

  const lookup = pinLookup(pin);
  const [clash] = await sql`
    SELECT id FROM employees WHERE pin_lookup = ${lookup} AND id <> ${user.sub}`;
  if (clash) return badRequest(res, 'That PIN is already taken. Please choose a different one.');

  await sql`
    UPDATE employees
       SET pin_hash = ${hashSecret(pin)}, pin_lookup = ${lookup},
           pin_failed_attempts = 0, pin_locked_until = NULL, updated_at = now()
     WHERE id = ${user.sub}`;
  await audit(user, 'auth.pin_changed', 'employee', user.sub, null);
  return ok(res, { ok: true });
}

/** One complete set, and nothing malformed. */
function validateDocumentSet(docs) {
  if (!docs.length) {
    return 'Upload your ID: both passport pages, or the front and back of your CNIC.';
  }
  for (const doc of docs) {
    if (!DOC_SETS[doc.docType]) return 'Choose a passport or a CNIC.';
    if (!DOC_SETS[doc.docType].includes(doc.page)) return 'That is not a page of that document.';
    if (!/^data:(image\/(jpeg|png|webp)|application\/pdf);base64,/.test(String(doc.dataUrl || ''))) {
      return 'Upload photos or a PDF — JPG, PNG, WebP or PDF.';
    }
    if (String(doc.dataUrl).length > 2_200_000) {
      return 'One of those images is too large. Take the photo again, or crop it tighter.';
    }
  }
  if (!hasCompleteSet(docs.map((d) => ({ doc_type: d.docType, page: d.page })))) {
    return 'A full set is needed: both passport pages, or the front and back of your CNIC.';
  }
  return null;
}

/** Whether this person still owes us an ID, for the account screen to nag about. */
export async function myDocumentStatus(req, res) {
  if (methodNotAllowed(req, res, ['GET'])) return;
  const user = await requireUser(req, res);
  if (!user) return;
  const sql = db();
  const rows = await sql`
    SELECT doc_type, page FROM employee_documents WHERE employee_id = ${user.sub}`;
  return ok(res, { status: documentStatus(rows) });
}

export { randomToken, SELF_EMPLOYEE_FIELDS };
