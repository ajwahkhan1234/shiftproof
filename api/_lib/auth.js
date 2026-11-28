/**
 * Credentials, sessions and role checks.
 *
 * Hashing is node's built-in scrypt — no native dependency to build on Vercel.
 * Sessions are HMAC-signed cookies (stateless); there is no session table to
 * keep clean.
 *
 * PIN handling deserves a note. A 4–6 digit PIN is far too small a space to
 * identify someone by scanning bcrypt hashes, so each PIN carries two values:
 *   pin_lookup = HMAC-SHA256(pin, APP_SECRET)  — deterministic, uniquely indexed,
 *                lets one keypad entry resolve to exactly one employee in O(1)
 *   pin_hash   = scrypt(pin)                   — what actually verifies the PIN
 * The HMAC is keyed by a server-only secret, so it is not a guessable digest of
 * the digits, and the unique index guarantees no two people can share a PIN.
 */
import crypto from 'node:crypto';

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keylen: 64 };
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours

function secret() {
  const s = process.env.APP_SECRET;
  if (!s || s.length < 16) throw new Error('APP_SECRET is not configured');
  return s;
}

// ---------------------------------------------------------------------------
// Password / PIN hashing
// ---------------------------------------------------------------------------

export function hashSecret(plain) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(plain), salt, SCRYPT_PARAMS.keylen, SCRYPT_PARAMS);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

export function verifySecret(plain, stored) {
  if (!stored) return false;
  const [scheme, saltHex, keyHex] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltHex || !keyHex) return false;
  const key = crypto.scryptSync(
    String(plain), Buffer.from(saltHex, 'hex'), SCRYPT_PARAMS.keylen, SCRYPT_PARAMS
  );
  const expected = Buffer.from(keyHex, 'hex');
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}

/** Keyed, deterministic PIN index. See the note at the top of this file. */
export function pinLookup(pin) {
  return crypto.createHmac('sha256', secret()).update(`pin:${String(pin)}`).digest('hex');
}

export function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

function sign(payloadB64) {
  return crypto.createHmac('sha256', secret()).update(payloadB64).digest('base64url');
}

export function createSessionToken(employee) {
  const payload = {
    sub: employee.id,
    code: employee.emp_code,
    name: employee.name,
    role: employee.role,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${b64}.${sign(b64)}`;
}

export function readSessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const [b64, sig] = token.split('.');
  if (!b64 || !sig) return null;
  const expected = sign(b64);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export const SESSION_COOKIE = 'pp_session';

export function sessionCookie(token, maxAgeSeconds = SESSION_TTL_SECONDS) {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (process.env.VERCEL) parts.push('Secure');
  return parts.join('; ');
}

export function clearCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function readCookies(req) {
  const header = req.headers?.cookie || '';
  const out = {};
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    out[pair.slice(0, idx).trim()] = decodeURIComponent(pair.slice(idx + 1).trim());
  }
  return out;
}

/** The signed-in user for this request, or null. */
export function currentUser(req) {
  return readSessionToken(readCookies(req)[SESSION_COOKIE]);
}

// ---------------------------------------------------------------------------
// Role checks
// ---------------------------------------------------------------------------

export const isAdmin = (user) => user?.role === 'admin';
export const isCeo = (user) => user?.role === 'ceo';
/** Admin and CEO both see money; only admin can change it. */
export const canSeeFinance = (user) => isAdmin(user) || isCeo(user);

/** Validate a PIN's shape before it ever reaches the database. */
export function validatePin(pin) {
  const s = String(pin || '');
  if (!/^\d{4,6}$/.test(s)) return 'PIN must be 4 to 6 digits.';
  if (/^(\d)\1+$/.test(s)) return 'PIN cannot be the same digit repeated.';
  if ('0123456789'.includes(s) || '9876543210'.includes(s)) {
    return 'PIN cannot be a run of consecutive digits.';
  }
  return null;
}

export function validatePassword(password) {
  const s = String(password || '');
  if (s.length < 8) return 'Password must be at least 8 characters.';
  if (!/[A-Za-z]/.test(s) || !/\d/.test(s)) {
    return 'Password must contain both a letter and a number.';
  }
  return null;
}
