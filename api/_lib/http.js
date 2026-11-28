/**
 * Request/response helpers shared by every endpoint.
 */
import { currentUser, isAdmin, canSeeFinance } from './auth.js';

export function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export const ok = (res, body = {}) => json(res, 200, body);
export const created = (res, body = {}) => json(res, 201, body);
export const badRequest = (res, message, extra) => json(res, 400, { error: message, ...extra });
export const unauthorized = (res, message = 'Sign in required.') => json(res, 401, { error: message });
export const forbidden = (res, message = 'You do not have access to this.') =>
  json(res, 403, { error: message });
export const notFound = (res, message = 'Not found.') => json(res, 404, { error: message });
export const serverError = (res, err) => {
  console.error(err);
  return json(res, 500, { error: 'Something went wrong on our side.' });
};

/** Parse a JSON body whether or not the platform already did it for us. */
export async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.length) {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return {}; }
}

export function query(req) {
  if (req.query) return req.query;
  const url = new URL(req.url, 'http://localhost');
  return Object.fromEntries(url.searchParams.entries());
}

export function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

/** Reject anything but the listed methods. Returns true when it has responded. */
export function methodNotAllowed(req, res, allowed) {
  if (allowed.includes(req.method)) return false;
  res.setHeader('Allow', allowed.join(', '));
  json(res, 405, { error: `Method ${req.method} not allowed.` });
  return true;
}

/**
 * Guard an endpoint. Returns the user, or null after having sent the response.
 *
 *   const user = await requireUser(req, res);            // any signed-in user
 *   const user = await requireUser(req, res, 'admin');   // admin only
 *   const user = await requireUser(req, res, 'finance'); // admin or CEO
 *
 * The session cookie proves *who* is asking; the database decides what they may
 * do. Trusting the role inside the cookie meant a promotion did nothing until
 * the person happened to sign in again — they were told "admin access required"
 * while the admin who promoted them could see the new role on screen — and a
 * deactivated account kept working until its token expired. One indexed lookup
 * by primary key is a small price for permissions that are actually current.
 */
export async function requireUser(req, res, level = 'any') {
  const token = currentUser(req);
  if (!token) { unauthorized(res); return null; }

  const { db } = await import('./db.js');
  const sql = db();
  const [row] = await sql`
    SELECT id, name, emp_code, role, is_active, is_activated
      FROM employees WHERE id = ${token.sub}`;

  if (!row) { unauthorized(res, 'This account no longer exists.'); return null; }
  if (!row.is_active) { forbidden(res, 'This account has been deactivated.'); return null; }

  const user = {
    ...token,
    role: row.role,
    name: row.name,
    empCode: row.emp_code,
    isActivated: row.is_activated,
  };

  if (level === 'admin' && !isAdmin(user)) { forbidden(res, 'Admin access required.'); return null; }
  if (level === 'finance' && !canSeeFinance(user)) {
    forbidden(res, 'Financial access required.');
    return null;
  }
  return user;
}

/** Wrap a handler so an unexpected throw becomes a 500 instead of a hang. */
export function handler(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (!res.writableEnded) serverError(res, err);
    }
  };
}
