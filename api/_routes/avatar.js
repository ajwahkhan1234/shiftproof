/**
 * Profile photos.
 *
 * The image is served from its own URL rather than embedded in JSON, so the
 * browser caches it the way it caches any other image — a roster of ten people
 * fetches ten small images once, not ten copies of base64 on every poll.
 *
 * The URL carries a version stamp, so a changed photo appears immediately while
 * an unchanged one is never re-fetched.
 */
import { db, audit } from '../_lib/db.js';
import { isAdmin } from '../_lib/auth.js';
import {
  ok, badRequest, forbidden, notFound, readBody, query, methodNotAllowed, requireUser, json,
} from '../_lib/http.js';

const MAX_BYTES = 400_000;   // after the browser has squared and shrunk it
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * GET /api/avatar?id=<employee>
 *
 * Returns the image itself. Signed-in only — a team directory photo is not
 * public — but visible to any colleague, unlike an identity document.
 */
export async function serve(req, res) {
  if (methodNotAllowed(req, res, ['GET'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const id = query(req).id || user.sub;
  const sql = db();
  const [row] = await sql`
    SELECT mime, data, updated_at FROM employee_avatars WHERE employee_id = ${id}`;

  if (!row) return notFound(res, 'No photo on file.');

  const buffer = Buffer.from(row.data, 'base64');
  res.statusCode = 200;
  res.setHeader('Content-Type', row.mime);
  res.setHeader('Content-Length', buffer.length);
  // Safe to cache hard: the URL changes whenever the photo does.
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.end(buffer);
}

/**
 * POST   /api/auth/avatar   upload (yours, or anyone's if you are an admin)
 * DELETE /api/auth/avatar   remove
 * GET    /api/auth/avatar   whether one is on file
 */
export async function manage(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST', 'DELETE'])) return;
  const user = await requireUser(req, res);
  if (!user) return;
  const sql = db();

  if (req.method === 'GET') {
    const [row] = await sql`
      SELECT size_bytes, updated_at FROM employee_avatars WHERE employee_id = ${user.sub}`;
    return ok(res, {
      hasAvatar: Boolean(row),
      sizeBytes: row?.size_bytes || 0,
      version: row ? new Date(row.updated_at).getTime() : null,
    });
  }

  const body = req.method === 'POST' ? await readBody(req) : {};
  const target = isAdmin(user) && body.employeeId ? body.employeeId : user.sub;

  if (req.method === 'DELETE') {
    const q = query(req);
    const removeFrom = isAdmin(user) && q.employeeId ? q.employeeId : user.sub;
    await sql`DELETE FROM employee_avatars WHERE employee_id = ${removeFrom}`;
    await audit(user, 'avatar.removed', 'employee', removeFrom, null);
    return ok(res, { ok: true, hasAvatar: false });
  }

  const match = /^data:([^;,]+);base64,(.+)$/s.exec(String(body.dataUrl || ''));
  if (!match) return badRequest(res, 'That file could not be read. Try a JPG or PNG.');

  const [, mime, base64] = match;
  if (!ALLOWED_MIME.includes(mime)) return badRequest(res, 'Use a JPG, PNG or WebP photo.');

  const sizeBytes = Math.floor((base64.length * 3) / 4);
  if (sizeBytes > MAX_BYTES) {
    return badRequest(res, 'That photo is too large even after shrinking. Try another one.');
  }

  const [row] = await sql`
    INSERT INTO employee_avatars (employee_id, mime, size_bytes, data, updated_at)
    VALUES (${target}, ${mime}, ${sizeBytes}, ${base64}, now())
    ON CONFLICT (employee_id) DO UPDATE
      SET mime = EXCLUDED.mime, size_bytes = EXCLUDED.size_bytes,
          data = EXCLUDED.data, updated_at = now()
    RETURNING updated_at`;

  await audit(user, 'avatar.uploaded', 'employee', target, { sizeBytes });

  return ok(res, {
    ok: true,
    hasAvatar: true,
    version: new Date(row.updated_at).getTime(),
    message: target === user.sub ? 'Your photo is set.' : 'Photo set.',
  });
}
