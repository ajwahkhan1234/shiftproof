#!/usr/bin/env node
/**
 * Fills a fresh deployment with a realistic on-chain demo, through the real API:
 * the owner's escrow, two Karachi sites, five linked workers, and shifts in every
 * state (paid, payout pending, on site, flagged, disputed, scheduled).
 *
 *   BASE=http://localhost:3000 node --env-file=.env.local tests/demo-chain.mjs
 *
 * Works on Hardhat and on Base Sepolia (real time; it waits ~2.5 min for the
 * dispute window once). Soft passkeys are saved to .demo-keys.json (gitignored)
 * so the demo accounts can keep acting later; site keys too.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { keccak256, encodeAbiParameters } from 'viem';

const BASE = process.env.BASE || 'http://localhost:3000';
const KEYFILE = process.env.KEYFILE || '.demo-keys.json';
const b64u = (b) => Buffer.from(b).toString('base64url');
const keys = fs.existsSync(KEYFILE) ? JSON.parse(fs.readFileSync(KEYFILE, 'utf8')) : {};
const save = () => fs.writeFileSync(KEYFILE, JSON.stringify(keys, null, 2), { mode: 0o600 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function softPasskey(name) {
  if (!keys[name]) {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    keys[name] = {
      pkcs8: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
      spki: b64u(publicKey.export({ format: 'der', type: 'spki' })),
      credentialId: b64u(crypto.randomBytes(16)),
    };
    save();
  }
  const k = keys[name];
  const privateKey = crypto.createPrivateKey({ key: Buffer.from(k.pkcs8, 'base64'), format: 'der', type: 'pkcs8' });
  const host = new URL(BASE).hostname;
  return {
    publicKey: k.spki, credentialId: k.credentialId,
    sign(digestHex) {
      const clientDataJSON = JSON.stringify({ type: 'webauthn.get', challenge: b64u(Buffer.from(digestHex.slice(2), 'hex')), origin: BASE, crossOrigin: false });
      const authData = Buffer.concat([crypto.createHash('sha256').update(host).digest(), Buffer.from([0x05]), Buffer.from([0, 0, 0, 1])]);
      const sig = crypto.sign('sha256', Buffer.concat([authData, crypto.createHash('sha256').update(clientDataJSON).digest()]), { key: privateKey, dsaEncoding: 'der' });
      return { authenticatorData: b64u(authData), clientDataJSON: b64u(Buffer.from(clientDataJSON)), signature: b64u(sig) };
    },
  };
}

function session() {
  let cookie = '';
  async function call(method, path, body) {
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`${BASE}/api/${path}`, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
      const set = r.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const j = await r.json().catch(() => ({}));
      if (r.ok) return j;
      if (r.status >= 500 && i < 2) { await sleep(1500); continue; }
      const e = new Error(`${method} ${path}: ${r.status} ${j.error}${j.reason ? ` (${j.reason.name})` : ''}`); e.payload = j; throw e;
    }
  }
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b) };
}

async function act(s, key, action, params = {}) {
  const prep = await s.post('chain/prepare', { action, params });
  const out = await s.post('chain/submit', { ...prep, auth: key.sign(prep.digest) });
  console.log(`  ✔ ${action.padEnd(12)} ${params.shiftId ?? ''} ${out.url || out.hash}`);
  return out;
}

const cfg = await (await fetch(`${BASE}/api/chain/config`)).json();
console.log(`chain ${cfg.chainName} (${cfg.chainId})`);

function qr(siteId, pk, t) {
  const m = keccak256(encodeAbiParameters(
    [{ type: 'string' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint64' }],
    ['ShiftProof site', BigInt(cfg.chainId), cfg.contracts.escrow, BigInt(siteId), BigInt(t)]));
  return privateKeyToAccount(pk).signMessage({ message: { raw: m } }).then((sig) => `SP1|${siteId}|${t}|${sig}`);
}

// ---------------------------------------------------------------- owner + escrow
const owner = session();
await owner.post('auth/login', { email: 'owner@shiftproof.demo', password: 'shiftproof123' });
const ok = softPasskey('owner');
let me = await owner.get('chain/me');
if (!me.wallet) { await owner.post('chain/wallet', { publicKey: ok.publicKey, credentialId: ok.credentialId }); me = await owner.get('chain/me'); }
console.log('owner wallet', me.wallet.address);
if (!me.employer.registered) await act(owner, ok, 'register');
if (BigInt(me.tokenBalance) === 0n && BigInt(me.employer.balance) === 0n) await act(owner, ok, 'faucet');
if (!me.approved) await act(owner, ok, 'approve');
me = await owner.get('chain/me');
if (BigInt(me.employer.balance) + BigInt(me.employer.locked) < 10n ** 22n) await act(owner, ok, 'deposit', { amount: 200000 });

// ---------------------------------------------------------------- sites
let ov = await owner.get('chain/overview');
const SITES = [
  { key: 'site:korangi', name: 'Korangi block C', province: 2, lat: 24.8318, lng: 67.1264, radius: 200 },
  { key: 'site:clifton', name: 'Clifton tower, level 9', province: 2, lat: 24.8138, lng: 67.0300, radius: 150 },
];
for (const s of SITES) {
  keys[s.key] ??= generatePrivateKey(); save();
  const signer = privateKeyToAccount(keys[s.key]).address.toLowerCase();
  if (!ov.sites.some((x) => x.signer === signer)) await act(owner, ok, 'addSite', { ...s, signer });
}
ov = await owner.get('chain/overview');
const siteOf = (key) => ov.sites.find((x) => x.signer === privateKeyToAccount(keys[key]).address.toLowerCase());

// ---------------------------------------------------------------- workers
const CREW = [
  ['Bilal Ahmed', 'bilal'], ['Rukhsana Bibi', 'rukhsana'], ['Zubair Hussain', 'zubair'], ['Shazia Parveen', 'shazia'], ['Asif Ali', 'asif'],
];
const crew = {};
for (const [name, handle] of CREW) {
  const s = session();
  await s.post('auth/login', { email: `${handle}@shiftproof.demo`, password: 'shiftproof123' });
  const k = softPasskey(handle);
  const m = await s.get('chain/me');
  if (!m.wallet) await s.post('chain/wallet', { publicKey: k.publicKey, credentialId: k.credentialId });
  crew[handle] = { s, k, name };
}
ov = await owner.get('chain/overview');
for (const p of ov.people.filter((x) => x.role === 'employee' && x.wallet && !x.linked)) await act(owner, ok, 'addWorker', { employeeId: p.id });
ov = await owner.get('chain/overview');
const idOf = (name) => ov.people.find((p) => p.name === name).id;

// ---------------------------------------------------------------- shifts
const now = Math.floor(Date.now() / 1000);
const iso = (t) => new Date(t * 1000).toISOString();
const korangi = siteOf('site:korangi');
const clifton = siteOf('site:clifton');
const near = { lat: 24.8317, lng: 67.1266, accuracy: 12 };
const far = { lat: 24.9056, lng: 67.0822, accuracy: 25 }; // ~11 km away

async function shift(handle, site, startOff, endOff, rate) {
  const before = (await owner.get('chain/overview')).shifts.map((s) => s.id);
  await act(owner, ok, 'createShift', { employeeId: idOf(crew[handle].name), siteId: site.id, start: iso(now + startOff), end: iso(now + endOff), rate });
  const after = (await owner.get('chain/overview')).shifts;
  return after.find((s) => !before.includes(s.id)).id;
}
const H = 3600;
// Finished shifts (signal-proof: site-signed times hours ago are still accepted)
const paid1 = await shift('bilal', korangi, -9 * H, -1 * H, 250);
const paid2 = await shift('zubair', korangi, -9 * H, -1 * H, 231);
const partial = await shift('asif', korangi, -8.5 * H, -0.5 * H, 193);
const disputed = await shift('rukhsana', clifton, -7 * H, -1 * H, 210);
const pending = await shift('shazia', clifton, -6 * H, -10 * 60, 260);
// Live now
const live1 = await shift('bilal', korangi, -2 * H, 6 * H, 250);
const live2 = await shift('zubair', korangi, -1.5 * H, 6.5 * H, 231);
const flaggedLive = await shift('asif', korangi, -1 * H, 7 * H, 193);
// Tomorrow
await shift('rukhsana', clifton, 22 * H, 30 * H, 210);
await shift('shazia', clifton, 22 * H, 30 * H, 260);

const sitePk = { [korangi.id]: keys['site:korangi'], [clifton.id]: keys['site:clifton'] };
async function inOut(handle, id, site, tin, tout, posIn = near, posOut = near) {
  const { s, k } = crew[handle];
  await act(s, k, 'checkIn', { shiftId: id, qr: await qr(site.id, sitePk[site.id], now + tin), ...posIn });
  if (tout != null) await act(s, k, 'checkOut', { shiftId: id, qr: await qr(site.id, sitePk[site.id], now + tout), ...posOut });
}
await inOut('bilal', paid1, korangi, -9 * H + 120, -1 * H - 60);
await inOut('zubair', paid2, korangi, -9 * H + 300, -1 * H);
await inOut('asif', partial, korangi, -7.5 * H, -1 * H, far, near); // an hour late, flagged
await inOut('rukhsana', disputed, clifton, -7 * H + 60, -1 * H);

console.log('  waiting for the dispute window before raising the dispute and releasing…');
await act(owner, ok, 'dispute', { shiftId: disputed, reason: 'Left the site at 3pm for an hour; the supervisor saw the scaffolding crew working without her.' });
await sleep((cfg.disputeWindow + 15) * 1000);
for (const id of [paid1, paid2, partial]) {
  try { await act(crew.bilal.s, crew.bilal.k, 'release', { shiftId: id }); } catch (e) { console.log('  (already released)', e.message); }
}
// Freshly finished — inside its window when the screenshots are taken
await inOut('shazia', pending, clifton, -6 * H + 30, -12 * 60);
await inOut('bilal', live1, korangi, -2 * H + 90, null);
await inOut('zubair', live2, korangi, -1.5 * H + 200, null);
await inOut('asif', flaggedLive, korangi, -1 * H + 30, null, far);
console.log('demo ready');
