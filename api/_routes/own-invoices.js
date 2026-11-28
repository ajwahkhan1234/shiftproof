/**
 * Invoices a person raises themselves.
 *
 * Some contractors bill through their own invoicing tool and are paid through
 * that tool's payment link, not from the statement ShiftProof generates. For them
 * an admin switches on `own_invoicing`, and they add each invoice here: which
 * period it covers, its number and amount, and the link that pays it.
 *
 * This records the bill and where to pay it. It never changes the payout
 * ShiftProof computes for the period — the admin still approves and marks that
 * paid on Team payout, where the link is shown next to it.
 */
import { db, audit } from '../_lib/db.js';
import { isAdmin, canSeeFinance } from '../_lib/auth.js';
import {
  ok, created, badRequest, forbidden, notFound, readBody, query,
  methodNotAllowed, requireUser,
} from '../_lib/http.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// DATE columns are read as text: the driver turns them into midnight-UTC
// timestamps that land a day early once they reach the browser.
const SELECT_FIELDS = `
  o.id, o.employee_id, o.period_start::text AS period_start,
  o.period_end::text AS period_end, o.invoice_number, o.amount, o.currency,
  o.invoice_url, o.note, o.created_at, o.updated_at,
  o.file_name, o.file_mime, o.file_size,
  e.name, e.emp_code, e.avatar_color, s.status AS settlement_status`;

// The sender picks their own dates, which need not line up with a pay period,
// so the payout an invoice belongs to is the latest one its dates overlap.
const FROM = `
  FROM own_invoices o
  JOIN employees e ON e.id = o.employee_id
  LEFT JOIN LATERAL (
    SELECT status FROM settlements
     WHERE employee_id = o.employee_id
       AND period_start <= o.period_end AND period_end >= o.period_start
     ORDER BY period_start DESC LIMIT 1
  ) s ON TRUE`;

/** Only a real web address is stored: it is rendered as a link others click. */
function cleanUrl(raw) {
  const text = String(raw || '').trim();
  if (!text || text.length > 2000) return null;
  try {
    const url = new URL(text);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

// Photos are compressed in the browser before they get here; a PDF arrives as
// it is. Either way the request body has to fit the platform's 4.5MB cap once
// base64 has added its third.
const MAX_FILE_BYTES = 3_000_000;
const FILE_TYPES = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf',
};

/**
 * An attached invoice file, from a data URL. Returns [file, error], where file
 * is undefined when nothing was sent (keep what is there) and null when the
 * sender asked to remove it.
 */
function readFile(body) {
  if (body.removeFile === true) return [null, null];
  if (!body.file) return [undefined, null];

  const match = /^data:([^;,]+);base64,(.+)$/s.exec(String(body.file.dataUrl || ''));
  if (!match) return [undefined, 'That file could not be read. Attach a photo or a PDF.'];
  const [, mime, base64] = match;
  if (!FILE_TYPES[mime]) return [undefined, 'Attach a photo or a PDF — JPG, PNG, WebP or PDF.'];

  const size = Math.floor((base64.length * 3) / 4);
  if (size > MAX_FILE_BYTES) {
    return [undefined, `That file is ${(size / 1_000_000).toFixed(1)}MB; the most is 3MB. `
      + 'Export the PDF at a lower quality, or attach a photo of it.'];
  }

  // The name is only ever shown and offered as a download name, never used as a path.
  const name = String(body.file.name || '').replace(/[^\w.\- ()]+/g, '_').slice(0, 120)
    || `invoice.${FILE_TYPES[mime]}`;
  return [{ name, mime, size, data: base64 }, null];
}

/** Validate the fields shared by adding and editing. Returns [values, error]. */
function readFields(body) {
  // The link is optional when the invoice is attached as a file instead, so a
  // blank box is allowed here; whether the invoice has one or the other is
  // checked once the file is known.
  const rawUrl = String(body.invoiceUrl || '').trim();
  const url = rawUrl ? cleanUrl(rawUrl) : null;
  if (rawUrl && !url) return [null, 'The invoice link must be a full address starting with https://'];

  if (!DATE.test(body.periodStart || '') || !DATE.test(body.periodEnd || '')
    || body.periodEnd < body.periodStart) {
    return [null, 'Pick the dates this invoice covers, from and to.'];
  }
  const days = (Date.parse(body.periodEnd) - Date.parse(body.periodStart)) / 86400000;
  if (days > 366) return [null, 'One invoice can cover at most a year.'];

  let amount = null;
  if (body.amount !== undefined && body.amount !== null && String(body.amount).trim() !== '') {
    amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount < 0) return [null, 'The amount must be a number.'];
  }

  return [{
    periodStart: body.periodStart,
    periodEnd: body.periodEnd,
    invoiceNumber: String(body.invoiceNumber || '').trim().slice(0, 80) || null,
    amount,
    currency: String(body.currency || 'USD').trim().toUpperCase().slice(0, 8) || 'USD',
    url,
    note: String(body.note || '').trim().slice(0, 500) || null,
  }, null];
}

export async function collection(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST'])) return;
  const user = await requireUser(req, res);
  if (!user) return;
  const sql = db();

  // ---- List --------------------------------------------------------------
  if (req.method === 'GET') {
    const q = query(req);
    const all = canSeeFinance(user) && q.scope === 'all';
    const periodOk = DATE.test(q.periodStart || '') && DATE.test(q.periodEnd || '');

    let rows;
    if (all && periodOk) {
      rows = await sql(`SELECT ${SELECT_FIELDS} ${FROM}
         WHERE o.period_start <= $2 AND o.period_end >= $1
         ORDER BY o.period_end DESC, o.created_at DESC`, [q.periodStart, q.periodEnd]);
    } else if (all) {
      rows = await sql(`SELECT ${SELECT_FIELDS} ${FROM}
         ORDER BY o.period_start DESC, o.created_at DESC LIMIT 200`);
    } else {
      rows = await sql(`SELECT ${SELECT_FIELDS} ${FROM}
         WHERE o.employee_id = $1
         ORDER BY o.period_start DESC, o.created_at DESC LIMIT 100`, [user.sub]);
    }
    return ok(res, { invoices: rows });
  }

  // ---- Add one -----------------------------------------------------------
  const body = await readBody(req);
  const [me] = await sql`SELECT own_invoicing FROM employees WHERE id = ${user.sub}`;
  if (!me?.own_invoicing) {
    return forbidden(res, 'Your invoices are generated for you. Ask an admin if you '
      + 'need to send your own.');
  }

  const [f, error] = readFields(body);
  if (error) return badRequest(res, error);
  const [file, fileError] = readFile(body);
  if (fileError) return badRequest(res, fileError);
  if (!f.url && !file) {
    return badRequest(res, 'Add the invoice link, attach the invoice as a photo or PDF, or both.');
  }

  const [row] = await sql`
    INSERT INTO own_invoices (employee_id, period_start, period_end, invoice_number,
                              amount, currency, invoice_url, note,
                              file_name, file_mime, file_size, file_data)
    VALUES (${user.sub}, ${f.periodStart}, ${f.periodEnd}, ${f.invoiceNumber},
            ${f.amount}, ${f.currency}, ${f.url}, ${f.note},
            ${file?.name ?? null}, ${file?.mime ?? null}, ${file?.size ?? null},
            ${file?.data ?? null})
    RETURNING id`;

  await audit(user, 'own-invoice.added', 'own_invoice', row.id, {
    period: `${f.periodStart}..${f.periodEnd}`, number: f.invoiceNumber, amount: f.amount,
    file: file ? { name: file.name, size: file.size } : null,
  });
  return created(res, { id: row.id });
}

export async function detail(req, res) {
  if (methodNotAllowed(req, res, ['PATCH', 'DELETE'])) return;
  const user = await requireUser(req, res);
  if (!user) return;
  const sql = db();

  const [existing] = await sql(`SELECT ${SELECT_FIELDS} ${FROM} WHERE o.id = $1`,
    [req.params.id]);
  if (!existing) return notFound(res, 'No such invoice.');

  const mine = existing.employee_id === user.sub;
  if (!mine && !isAdmin(user)) return forbidden(res, 'This is not your invoice.');

  // Once the period is paid the invoice is the record of what was paid
  // against, so its owner can no longer change or withdraw it. An admin can.
  if (existing.settlement_status === 'paid' && !isAdmin(user)) {
    return forbidden(res, 'This period has been paid, so its invoice can no longer be changed.');
  }

  if (req.method === 'DELETE') {
    await sql`DELETE FROM own_invoices WHERE id = ${existing.id}`;
    await audit(user, 'own-invoice.removed', 'own_invoice', existing.id, {
      employee: existing.name, number: existing.invoice_number, url: existing.invoice_url,
    });
    return ok(res, { ok: true });
  }

  const body = await readBody(req);
  const [f, error] = readFields(body);
  if (error) return badRequest(res, error);
  const [file, fileError] = readFile(body);
  if (fileError) return badRequest(res, fileError);

  const keepsFile = file === undefined && Boolean(existing.file_name);
  if (!f.url && !file && !keepsFile) {
    return badRequest(res, 'Add the invoice link, attach the invoice as a photo or PDF, or both.');
  }

  if (file === undefined) {
    await sql`
      UPDATE own_invoices
         SET period_start = ${f.periodStart}, period_end = ${f.periodEnd},
             invoice_number = ${f.invoiceNumber}, amount = ${f.amount},
             currency = ${f.currency}, invoice_url = ${f.url}, note = ${f.note},
             updated_at = now()
       WHERE id = ${existing.id}`;
  } else {
    await sql`
      UPDATE own_invoices
         SET period_start = ${f.periodStart}, period_end = ${f.periodEnd},
             invoice_number = ${f.invoiceNumber}, amount = ${f.amount},
             currency = ${f.currency}, invoice_url = ${f.url}, note = ${f.note},
             file_name = ${file?.name ?? null}, file_mime = ${file?.mime ?? null},
             file_size = ${file?.size ?? null}, file_data = ${file?.data ?? null},
             updated_at = now()
       WHERE id = ${existing.id}`;
  }

  await audit(user, 'own-invoice.updated', 'own_invoice', existing.id, {
    period: `${f.periodStart}..${f.periodEnd}`, number: f.invoiceNumber, amount: f.amount,
    file: file === undefined ? 'unchanged' : file ? { name: file.name, size: file.size } : 'removed',
  });
  return ok(res, { ok: true });
}

/**
 * The attached file itself, served as the file so it opens in a browser tab
 * from a plain link. Only image and PDF types are ever stored, so nothing
 * served here can run script on this origin.
 */
export async function file(req, res) {
  if (methodNotAllowed(req, res, ['GET'])) return;
  const user = await requireUser(req, res);
  if (!user) return;
  const sql = db();

  const [row] = await sql`
    SELECT employee_id, file_name, file_mime, file_data
      FROM own_invoices WHERE id = ${req.params.id}`;
  if (!row || !row.file_data) return notFound(res, 'This invoice has no file attached.');
  if (row.employee_id !== user.sub && !canSeeFinance(user)) {
    return forbidden(res, 'This is not your invoice.');
  }
  if (!FILE_TYPES[row.file_mime]) return notFound(res, 'This invoice has no file attached.');

  const bytes = Buffer.from(row.file_data, 'base64');
  res.statusCode = 200;
  res.setHeader('Content-Type', row.file_mime);
  res.setHeader('Content-Length', bytes.length);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition',
    `${req.query?.download ? 'attachment' : 'inline'}; filename="${row.file_name.replace(/"/g, '')}"`);
  res.end(bytes);
}
