/**
 * Identity documents.
 *
 * Every employee must have one complete set on file before their account is
 * usable: a passport (both pages) or a CNIC (front and back). One or the other,
 * not both.
 *
 * Who can see an image: the person it belongs to, an admin, and the CEO. Nobody
 * else, ever — these are passport and national ID scans, and they are the most
 * sensitive thing in the database. The list endpoint returns metadata only;
 * fetching the image itself is a separate, deliberate request.
 */
import { db, audit } from '../_lib/db.js';
import { isAdmin, canSeeFinance } from '../_lib/auth.js';
import {
  ok, created, badRequest, forbidden, notFound, readBody, query,
  methodNotAllowed, requireUser,
} from '../_lib/http.js';

/** The pages that make a set complete. */
export const DOC_SETS = {
  passport: ['page1', 'page2'],
  cnic: ['front', 'back'],
};

const MAX_BYTES = 1_600_000;   // after client-side compression; the platform caps the body
// PDFs are accepted as-is — they cannot be re-encoded in the browser the way a
// photo can, so the size limit is the only guard on them.
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

/** Does this employee have at least one complete set? */
export function hasCompleteSet(docs) {
  return Object.entries(DOC_SETS).some(([type, pages]) =>
    pages.every((page) => docs.some((d) => d.doc_type === type && d.page === page)));
}

/** Which set is complete, and what is missing from a partial one. */
export function documentStatus(docs) {
  const detail = {};
  for (const [type, pages] of Object.entries(DOC_SETS)) {
    const have = pages.filter((p) => docs.some((d) => d.doc_type === type && d.page === p));
    detail[type] = { have, missing: pages.filter((p) => !have.includes(p)), complete: have.length === pages.length };
  }
  return {
    complete: hasCompleteSet(docs),
    detail,
    count: docs.length,
  };
}

export async function collection(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST'])) return;
  const user = await requireUser(req, res);
  if (!user) return;
  const sql = db();

  // ---- List (metadata only) ----------------------------------------------
  if (req.method === 'GET') {
    const q = query(req);
    const target = q.employeeId && canSeeFinance(user) ? q.employeeId : user.sub;
    if (q.employeeId && q.employeeId !== user.sub && !canSeeFinance(user)) {
      return forbidden(res, 'You can only see your own documents.');
    }

    // Deliberately no `data` column: an image is fetched one at a time.
    const rows = await sql`
      SELECT id, employee_id, doc_type, page, mime, size_bytes, uploaded_at
        FROM employee_documents
       WHERE employee_id = ${target}
       ORDER BY doc_type, page`;

    return ok(res, { documents: rows, status: documentStatus(rows) });
  }

  // ---- Upload -------------------------------------------------------------
  const body = await readBody(req);
  const docType = body.docType;
  const page = body.page;

  if (!DOC_SETS[docType]) return badRequest(res, 'Choose a passport or a CNIC.');
  if (!DOC_SETS[docType].includes(page)) {
    return badRequest(res, `A ${docType} has these pages: ${DOC_SETS[docType].join(', ')}.`);
  }

  // An admin may upload on someone's behalf; everyone else uploads their own.
  const target = isAdmin(user) && body.employeeId ? body.employeeId : user.sub;

  const dataUrl = String(body.dataUrl || '');
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl);
  if (!match) return badRequest(res, 'That file could not be read. Try a JPG or PNG photo.');

  const [, mime, base64] = match;
  if (!ALLOWED_MIME.includes(mime)) {
    return badRequest(res, 'Upload a photo or a PDF — JPG, PNG, WebP or PDF.');
  }

  const sizeBytes = Math.floor((base64.length * 3) / 4);
  if (sizeBytes > MAX_BYTES) {
    return badRequest(res,
      `That file is ${(sizeBytes / 1_000_000).toFixed(1)}MB, which is too large. `
      + (mime === 'application/pdf'
        ? 'Export the PDF at a lower quality, or upload a photo of the page instead.'
        : 'Take the photo again, or crop it tighter.'));
  }

  const [row] = await sql`
    INSERT INTO employee_documents (employee_id, doc_type, page, mime, size_bytes, data)
    VALUES (${target}, ${docType}, ${page}, ${mime}, ${sizeBytes}, ${base64})
    ON CONFLICT (employee_id, doc_type, page) DO UPDATE
      SET mime = EXCLUDED.mime, size_bytes = EXCLUDED.size_bytes,
          data = EXCLUDED.data, uploaded_at = now()
    RETURNING id, employee_id, doc_type, page, mime, size_bytes, uploaded_at`;

  const all = await sql`
    SELECT doc_type, page FROM employee_documents WHERE employee_id = ${target}`;

  await audit(user, 'document.uploaded', 'employee', target, { docType, page, sizeBytes });
  return created(res, { document: row, status: documentStatus(all) });
}

/** One image. Separate from the list so images are never fetched by accident. */
export async function detail(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'DELETE'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const sql = db();
  const [doc] = await sql`SELECT * FROM employee_documents WHERE id = ${req.params.id}`;
  if (!doc) return notFound(res, 'No such document.');

  const isOwn = doc.employee_id === user.sub;
  if (!isOwn && !canSeeFinance(user)) {
    return forbidden(res, 'You can only see your own documents.');
  }

  if (req.method === 'DELETE') {
    // Once it is on file, only an admin removes it — otherwise the requirement
    // could be satisfied at onboarding and quietly undone afterwards.
    if (!isAdmin(user)) return forbidden(res, 'Only an admin can remove a document.');
    await sql`DELETE FROM employee_documents WHERE id = ${doc.id}`;
    await audit(user, 'document.deleted', 'employee', doc.employee_id,
      { docType: doc.doc_type, page: doc.page });
    return ok(res, { ok: true });
  }

  if (!isOwn) {
    await audit(user, 'document.viewed', 'employee', doc.employee_id,
      { docType: doc.doc_type, page: doc.page });
  }

  return ok(res, {
    document: {
      id: doc.id,
      docType: doc.doc_type,
      page: doc.page,
      mime: doc.mime,
      sizeBytes: doc.size_bytes,
      uploadedAt: doc.uploaded_at,
      dataUrl: `data:${doc.mime};base64,${doc.data}`,
    },
  });
}
