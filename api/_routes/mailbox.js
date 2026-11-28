/**
 * Connecting your own mailbox.
 *
 * So an invoice arrives from the person who is owed the money, not from a
 * payroll robot. Works with any provider that offers SMTP submission:
 *
 *   Proton    smtp.protonmail.ch:587 — needs a business plan and an SMTP token
 *             from Settings > IMAP/SMTP. The Proton *login* password is
 *             rejected; only a token works, and only for a custom-domain address.
 *   Gmail     smtp.gmail.com:587 with an app password
 *   Outlook   smtp.office365.com:587
 *
 * The token is encrypted at rest and never sent back to the browser — the UI
 * only ever learns that one is stored.
 */
import { db, audit } from '../_lib/db.js';
import { encryptSecret, decryptSecret } from '../_lib/crypto.js';
import { MAIL_PROVIDERS, verifyPersonalMail } from '../_lib/mail.js';
import {
  ok, badRequest, methodNotAllowed, requireUser, readBody, json,
} from '../_lib/http.js';

export async function mailbox(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST', 'DELETE'])) return;
  const user = await requireUser(req, res);
  if (!user) return;
  const sql = db();

  // ---- What is connected --------------------------------------------------
  if (req.method === 'GET') {
    const [row] = await sql`
      SELECT mail_from_address, mail_smtp_host, mail_smtp_port, mail_smtp_user,
             mail_verified_at, (mail_smtp_secret IS NOT NULL) AS has_secret, email
        FROM employees WHERE id = ${user.sub}`;

    return ok(res, {
      providers: MAIL_PROVIDERS,
      accountEmail: row?.email || null,
      mailbox: {
        connected: Boolean(row?.mail_smtp_host && row?.has_secret),
        fromAddress: row?.mail_from_address || null,
        host: row?.mail_smtp_host || null,
        port: row?.mail_smtp_port || null,
        username: row?.mail_smtp_user || null,
        verifiedAt: row?.mail_verified_at || null,
      },
    });
  }

  // ---- Disconnect ---------------------------------------------------------
  if (req.method === 'DELETE') {
    await sql`
      UPDATE employees
         SET mail_from_address = NULL, mail_smtp_host = NULL, mail_smtp_port = NULL,
             mail_smtp_user = NULL, mail_smtp_secret = NULL, mail_verified_at = NULL,
             updated_at = now()
       WHERE id = ${user.sub}`;
    await audit(user, 'mailbox.disconnected', 'employee', user.sub, null);
    return ok(res, { ok: true, message: 'Your mailbox is disconnected. Invoices will be '
      + 'sent through the company instead, with your address as the reply-to.' });
  }

  // ---- Connect ------------------------------------------------------------
  const body = await readBody(req);
  const preset = MAIL_PROVIDERS[body.provider] || MAIL_PROVIDERS.other;

  const host = String(body.host || preset.host || '').trim();
  const port = Number(body.port || preset.port || 587);
  const username = String(body.username || '').trim();
  const fromAddress = String(body.fromAddress || username).trim();

  if (!host) return badRequest(res, 'Which mail server should this send through?');
  if (!username.includes('@')) return badRequest(res, 'The username is usually your full email address.');
  if (!fromAddress.includes('@')) return badRequest(res, 'Give the address invoices should come from.');
  if (!Number.isFinite(port) || port < 1 || port > 65535) {
    return badRequest(res, 'That is not a valid port. It is usually 587.');
  }

  // Keep the stored token when only the address or host is being corrected.
  let password = String(body.password || '');
  if (!password) {
    const [existing] = await sql`
      SELECT mail_smtp_secret FROM employees WHERE id = ${user.sub}`;
    password = decryptSecret(existing?.mail_smtp_secret) || '';
    if (!password) {
      return badRequest(res, 'Enter the app password or SMTP token for this mailbox.');
    }
  }

  // Prove it works before storing it, so a typo surfaces here rather than the
  // first time someone tries to send an invoice.
  const check = await verifyPersonalMail({ host, port, user: username, pass: password });
  if (!check.ok) {
    return json(res, 400, {
      error: check.reason,
      hint: preset.help,
    });
  }

  await sql`
    UPDATE employees SET
      mail_from_address = ${fromAddress},
      mail_smtp_host    = ${host},
      mail_smtp_port    = ${port},
      mail_smtp_user    = ${username},
      mail_smtp_secret  = ${encryptSecret(password)},
      mail_verified_at  = now(),
      updated_at        = now()
    WHERE id = ${user.sub}`;

  await audit(user, 'mailbox.connected', 'employee', user.sub, { host, fromAddress });

  return ok(res, {
    ok: true,
    mailbox: { connected: true, fromAddress, host, port, username, verifiedAt: new Date() },
    message: `Connected. Invoices will be sent from ${fromAddress}.`,
  });
}
