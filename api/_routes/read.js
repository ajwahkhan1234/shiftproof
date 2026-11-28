/**
 * Read-only API for outside tools (spreadsheets, dashboards, scripts).
 *
 * No session cookie: the caller presents READ_API_KEY as `Authorization:
 * Bearer <key>`, an `x-api-key` header, or `?key=` for tools that can only
 * fetch a URL. GET only, and it reuses the executive summary so the numbers
 * always match the CEO screen — minus bank details, which never leave via a
 * shared key.
 */
import crypto from 'node:crypto';
import { json, query, methodNotAllowed } from '../_lib/http.js';
import { buildSummary } from './ceo.js';

function presentedKey(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return req.headers['x-api-key'] || query(req).key || '';
}

function validKey(req) {
  const expected = process.env.READ_API_KEY;
  if (!expected) return false;
  const a = Buffer.from(String(presentedKey(req)));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function summary(req, res) {
  if (methodNotAllowed(req, res, ['GET'])) return;
  if (!validKey(req)) return json(res, 401, { error: 'A valid API key is required.' });

  const data = await buildSummary(query(req).offset);
  data.rows = data.rows.map(({ wire, ...row }) => row);
  return json(res, 200, data);
}
