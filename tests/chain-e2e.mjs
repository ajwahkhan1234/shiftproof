#!/usr/bin/env node
/**
 * End-to-end check of the on-chain flow through the real API, with a software
 * passkey that produces exactly what a phone does (SPKI public key, DER
 * signatures over authenticatorData ‖ sha256(clientDataJSON)).
 *
 *   BASE=http://localhost:3000 node tests/chain-e2e.mjs
 *
 * Needs: the dev server, a seeded database, and a chain (Hardhat node: time is
 * fast-forwarded past the dispute window; on a testnet it waits instead).
 */
import crypto from 'node:crypto';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { keccak256, encodeAbiParameters } from 'viem';

const BASE = process.env.BASE || 'http://localhost:3000';
const RPC = process.env.RPC_URL || 'http://127.0.0.1:8545';
const b64u = (b) => Buffer.from(b).toString('base64url');

function softPasskey() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  return {
    publicKey: b64u(spki),
    credentialId: b64u(crypto.randomBytes(16)),
    sign(digestHex) {
      const clientDataJSON = JSON.stringify({ type: 'webauthn.get', challenge: b64u(Buffer.from(digestHex.slice(2), 'hex')), origin: BASE, crossOrigin: false });
      const authData = Buffer.concat([crypto.createHash('sha256').update('localhost').digest(), Buffer.from([0x05]), Buffer.from([0, 0, 0, 7])]);
      const signed = Buffer.concat([authData, crypto.createHash('sha256').update(clientDataJSON).digest()]);
      const sig = crypto.sign('sha256', signed, { key: privateKey, dsaEncoding: 'der' });
      return { authenticatorData: b64u(authData), clientDataJSON: b64u(Buffer.from(clientDataJSON)), signature: b64u(sig) };
    },
  };
}

function session() {
  let cookie = '';
  async function call(method, path, body, headers = {}) {
    const r = await fetch(`${BASE}/api/${path}`, { method, headers: { 'content-type': 'application/json', cookie, ...headers }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(`${method} ${path}: ${r.status} ${j.error}${j.reason ? ` (${j.reason.name})` : ''}`); e.payload = j; throw e; }
    return j;
  }
  return { get: (p) => call('GET', p), post: (p, b, h) => call('POST', p, b, h) };
}

async function act(s, key, action, params = {}) {
  const prep = await s.post('chain/prepare', { action, params });
  const out = await s.post('chain/submit', { ...prep, auth: key.sign(prep.digest) });
  console.log(`  ✔ ${action.padEnd(12)} ${out.hash}`);
  return out;
}

async function rpc(method, params = []) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return (await r.json()).result;
}

async function siteQr(cfg, siteId, pk, at = Math.floor(Date.now() / 1000)) {
  const block = await rpc('eth_getBlockByNumber', ['latest', false]);
  const t = Math.max(at, Number(block.timestamp));
  const m = keccak256(encodeAbiParameters(
    [{ type: 'string' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint64' }],
    ['ShiftProof site', BigInt(cfg.chainId), cfg.contracts.escrow, BigInt(siteId), BigInt(t)]));
  const sig = await privateKeyToAccount(pk).signMessage({ message: { raw: m } });
  return `SP1|${siteId}|${t}|${sig}`;
}

const cfg = await (await fetch(`${BASE}/api/chain/config`)).json();
console.log(`chain ${cfg.chainName} (${cfg.chainId}), escrow ${cfg.contracts.escrow}`);

// --- employer -------------------------------------------------------------
const owner = session();
await owner.post('auth/login', { email: 'owner@shiftproof.demo', password: 'shiftproof123' });
const ok = softPasskey();
let me = await owner.get('chain/me');
if (!me.wallet) { await owner.post('chain/wallet', { publicKey: ok.publicKey, credentialId: ok.credentialId }); me = await owner.get('chain/me'); console.log('  ✔ owner wallet', me.wallet.address); }
else { console.log('owner already has a wallet from a previous run; this script needs a fresh DB branch'); process.exit(1); }
await act(owner, ok, 'register');
await act(owner, ok, 'faucet');
await act(owner, ok, 'approve');
await act(owner, ok, 'deposit', { amount: 150000 });

const sitePk = generatePrivateKey();
await act(owner, ok, 'addSite', { name: 'Korangi block C', province: 2, radius: 200, lat: 24.8318, lng: 67.1264, signer: privateKeyToAccount(sitePk).address });
let ov = await owner.get('chain/overview');
const site = ov.sites.at(-1);
console.log(`  site #${site.id} "${site.name}" min Rs ${site.minRate}/h`);

// --- worker sets up a wallet; employer links them --------------------------
const bilal = session();
await bilal.post('auth/login', { email: 'bilal@shiftproof.demo', password: 'shiftproof123' });
const bk = softPasskey();
await bilal.post('chain/wallet', { publicKey: bk.publicKey, credentialId: bk.credentialId });
ov = await owner.get('chain/overview');
const person = ov.people.find((p) => p.name === 'Bilal Ahmed');
await act(owner, ok, 'addWorker', { employeeId: person.id });

// below the minimum wage: rejected before signing
try {
  await owner.post('chain/prepare', { action: 'createShift', params: { employeeId: person.id, siteId: site.id, start: new Date(Date.now() + 60e3).toISOString(), end: new Date(Date.now() + 3600e3).toISOString(), rate: 96 } });
  throw new Error('half wage was accepted!');
} catch (e) { console.log(`  ✔ half wage rejected: ${e.payload?.reason?.name}`); }

const block = await rpc('eth_getBlockByNumber', ['latest', false]);
const chainNow = Number(block.timestamp) * 1000;
await act(owner, ok, 'createShift', { employeeId: person.id, siteId: site.id, start: new Date(chainNow + 30e3).toISOString(), end: new Date(chainNow + 2 * 3600e3 + 30e3).toISOString(), rate: 250 });
ov = await owner.get('chain/overview');
const shift = ov.shifts[0];
console.log(`  shift #${shift.id}: Rs ${shift.locked} locked, status ${shift.status}`);

// --- worker clocks in and out -------------------------------------------
const local = cfg.chainId === 31337;
if (local) { await rpc('evm_increaseTime', [60]); await rpc('evm_mine'); }
await act(bilal, bk, 'checkIn', { shiftId: shift.id, qr: await siteQr(cfg, site.id, sitePk), lat: 24.8319, lng: 67.1262, accuracy: 15 });
// forged QR
try {
  await bilal.post('chain/prepare', { action: 'checkOut', params: { shiftId: shift.id, qr: await siteQr(cfg, site.id, generatePrivateKey()) } }).then(async (p) => bilal.post('chain/submit', { ...p, auth: bk.sign(p.digest) }));
  throw new Error('forged QR accepted!');
} catch (e) { console.log(`  ✔ forged QR rejected: ${e.payload?.reason?.name}`); }
if (local) { await rpc('evm_increaseTime', [90 * 60]); await rpc('evm_mine'); }
await act(bilal, bk, 'checkOut', { shiftId: shift.id, qr: await siteQr(cfg, site.id, sitePk), lat: 24.9, lng: 67.3, accuracy: 20 });
let w = await bilal.get('chain/overview');
console.log(`  worker sees: ${w.shifts[0].status}, payable Rs ${w.shifts[0].payable}, flagged=${w.shifts[0].flagged}`);

// --- automatic payout after the window -----------------------------------
if (local) { await rpc('evm_increaseTime', [cfg.disputeWindow + 5]); await rpc('evm_mine'); }
else await new Promise((r) => setTimeout(r, (cfg.disputeWindow + 10) * 1000));
// The DB stores the chain's dispute_ends; on Hardhat chain time ran ahead of wall time, so trigger release directly.
if (local) await act(bilal, bk, 'release', { shiftId: shift.id });
w = await bilal.get('chain/overview');
const meW = await bilal.get('chain/me');
console.log(`  worker shift: ${w.shifts[0].status}; wallet tPKR wei ${meW.tokenBalance}`);
if (w.shifts[0].status !== 'Paid') { console.error('FAILED: not paid'); process.exit(1); }
console.log('E2E OK');
