/**
 * Encryption for credentials we must be able to read back.
 *
 * Passwords and PINs are hashed, because nothing ever needs the original. A
 * mail password is different: to send as someone, their SMTP token has to be
 * handed to the mail server in the clear, so it has to be reversible.
 *
 * AES-256-GCM with a key derived from APP_SECRET. GCM authenticates as well as
 * encrypts, so a tampered ciphertext fails to decrypt rather than producing
 * plausible rubbish. Rotating APP_SECRET makes stored tokens unreadable — the
 * person re-enters theirs, which is the right failure for a credential store.
 */
import crypto from 'node:crypto';

const ALGO = 'aes-256-gcm';
let cachedKey = null;

function key() {
  if (cachedKey) return cachedKey;
  const secret = process.env.APP_SECRET;
  if (!secret || secret.length < 16) throw new Error('APP_SECRET is not configured');
  // A fixed salt is fine here: the secret is already high-entropy, and this
  // only needs to be a stable 32-byte key, not a password stretch.
  cachedKey = crypto.scryptSync(secret, 'paypoint.credentials.v1', 32);
  return cachedKey;
}

/** Returns 'v1.<iv>.<tag>.<ciphertext>', all base64url. */
export function encryptSecret(plain) {
  if (plain === null || plain === undefined || plain === '') return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    enc.toString('base64url'),
  ].join('.');
}

/** Returns the plaintext, or null if it cannot be read. Never throws. */
export function decryptSecret(payload) {
  if (!payload) return null;
  try {
    const [version, ivB64, tagB64, dataB64] = String(payload).split('.');
    if (version !== 'v1') return null;
    const decipher = crypto.createDecipheriv(ALGO, key(), Buffer.from(ivB64, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    // Wrong key, or tampered ciphertext. Treat it as "not set".
    return null;
  }
}

/** A masked hint, so the UI can show that something is stored without showing it. */
export function maskSecret(plain) {
  const s = String(plain || '');
  if (s.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(12, s.length - 4))}${s.slice(-4)}`;
}
