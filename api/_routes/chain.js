/**
 * ShiftProof routes: passkey wallets, the escrow, sites, shifts, disputes.
 *
 * Flow for every on-chain action:
 *   1. POST chain/prepare  { action, params }  -> { wallet, target, data, digest }
 *   2. the browser signs `digest` with the passkey (fingerprint / face unlock)
 *   3. POST chain/submit   { ...prepared, auth } -> relayer pays gas, returns tx
 * The server decides the calldata from the action; the contract checks every
 * rule again, so nothing here is the security boundary — it is the UX.
 */
import { ok, badRequest, forbidden, json, readBody, requireUser, query, clientIp, methodNotAllowed } from '../_lib/http.js';
import { db } from '../_lib/db.js';
import {
  ONCHAIN, publicConfig, ADDR, PROVINCES, ChainError, ensureWallet, passkeyCoords, encodeCall,
  walletDigest, relay, employerState, tokenBalance, allowance, syncChain, lc, rupees, txUrl,
  addressUrl, reasonHash, rupeesToWei, isAddress, getAddress, minRate, send, relayer, arbiterClient,
  escrowAbi, readShift, upsertShift, STATUS, simulateAs, pub,
} from '../_lib/chain/index.js';
import { keccak256, toHex } from 'viem';

function fail(res, err) {
  if (err instanceof ChainError) return json(res, err.status, { error: err.message, reason: err.info });
  throw err;
}

const needOnchain = (res) => {
  if (!ONCHAIN) { json(res, 404, { error: 'On-chain mode is off on this deployment.' }); return false; }
  return true;
};

const isEmployerRole = (u) => u.role === 'admin' || u.role === 'ceo';

async function myWallet(userId) {
  const [w] = await db()`SELECT * FROM chain_wallets WHERE employee_id = ${userId}`;
  return w || null;
}

// --------------------------------------------------------------------- config
export async function config(req, res) {
  return ok(res, publicConfig());
}

// --------------------------------------------------------------------- wallet
/** POST { publicKey (SPKI, base64url), credentialId } — link a passkey wallet to this account. */
export async function wallet(req, res) {
  if (!needOnchain(res)) return;
  const user = await requireUser(req, res);
  if (!user) return;
  if (req.method === 'GET') return ok(res, { wallet: await myWallet(user.sub) });
  if (req.method !== 'POST') return methodNotAllowed(req, res, ['GET', 'POST']);

  const body = await readBody(req);
  if (!body.publicKey || !body.credentialId) return badRequest(res, 'A passkey public key is required.');
  let coords;
  try { coords = passkeyCoords(body.publicKey); } catch { return badRequest(res, 'That passkey could not be read.'); }
  try {
    const existing = await myWallet(user.sub);
    if (existing) return ok(res, { wallet: existing, created: false });
    const w = await ensureWallet(coords);
    const sql = db();
    await sql`
      INSERT INTO chain_wallets (address, employee_id, kind, qx, qy, credential_id)
      VALUES (${lc(w.address)}, ${user.sub}, 'passkey', ${coords.qx}, ${coords.qy}, ${String(body.credentialId)})
      ON CONFLICT (address) DO NOTHING`;
    await sql`INSERT INTO audit_log (actor_id, action, target_type, target_id, detail)
      VALUES (${user.sub}, 'chain.wallet-created', 'employee', ${user.sub}, ${JSON.stringify({ address: w.address, tx: w.hash || null })}::jsonb)`.catch(() => {});
    return ok(res, { wallet: await myWallet(user.sub), created: w.created, tx: txUrl(w.hash) });
  } catch (err) { return fail(res, err); }
}

// --------------------------------------------------------------------- me
export async function me(req, res) {
  if (!needOnchain(res)) return;
  const user = await requireUser(req, res);
  if (!user) return;
  const w = await myWallet(user.sub);
  if (!w) return ok(res, { wallet: null, config: publicConfig() });
  const [bal, emp, allow] = await Promise.all([tokenBalance(w.address), employerState(w.address), allowance(w.address)]);
  return ok(res, {
    config: publicConfig(),
    wallet: { address: w.address, credentialId: w.credential_id, url: addressUrl(w.address) },
    tokenBalance: bal,
    employer: emp,
    approved: allow > 10n ** 30n,
  });
}

// --------------------------------------------------------------------- prepare
const H = 3600;

function hav(lat1, lng1, lat2, lng2) {
  const R = 6371000, r = (d) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Rounded (~100 m) location hash: proves *roughly where* without putting coordinates on-chain. */
const geoHashOf = (lat, lng) => (lat == null || lng == null
  ? '0x' + '0'.repeat(64)
  : keccak256(toHex(`${Number(lat).toFixed(3)},${Number(lng).toFixed(3)}`)));

async function buildAction(user, w, action, p) {
  const sql = db();
  const employerOnly = () => { if (!isEmployerRole(user)) throw new ChainError({ name: 'Forbidden', message: 'Only the employer can do that.' }, 403); };
  const amount = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0 || n > 10_000_000) throw new ChainError({ name: 'BadAmount', message: 'Enter an amount in rupees.' }, 400);
    return rupeesToWei(String(n));
  };
  const shiftId = () => {
    const n = Number(p.shiftId);
    if (!Number.isInteger(n) || n < 0) throw new ChainError({ name: 'BadShift', message: 'Unknown shift.' }, 400);
    return BigInt(n);
  };
  const extra = {};
  let call;
  switch (action) {
    case 'faucet': call = encodeCall('token', 'faucet', []); break;
    case 'approve': employerOnly(); call = encodeCall('token', 'approve', [ADDR.escrow, 2n ** 256n - 1n]); break;
    case 'register': employerOnly(); call = encodeCall('escrow', 'registerEmployer', []); break;
    case 'deposit': employerOnly(); call = encodeCall('escrow', 'deposit', [amount(p.amount)]); break;
    case 'withdraw': employerOnly(); call = encodeCall('escrow', 'withdraw', [amount(p.amount)]); break;
    case 'addWorker': {
      employerOnly();
      const [ww] = await sql`SELECT address FROM chain_wallets WHERE employee_id = ${p.employeeId}`;
      if (!ww) throw new ChainError({ name: 'NoWallet', message: 'That person has not set up their passkey wallet yet.' }, 400);
      call = encodeCall('escrow', 'addWorker', [getAddress(ww.address)]);
      break;
    }
    case 'addSite': {
      employerOnly();
      if (!isAddress(p.signer || '')) throw new ChainError({ name: 'BadSigner', message: 'Pair a site device first.' }, 400);
      const province = Number(p.province);
      if (!PROVINCES.some((x) => x.id === province)) throw new ChainError({ name: 'BadProvince', message: 'Pick a province.' }, 400);
      call = encodeCall('escrow', 'addSite', [getAddress(p.signer), geoHashOf(p.lat, p.lng), province]);
      break;
    }
    case 'createShift': {
      employerOnly();
      const [ww] = await sql`SELECT address FROM chain_wallets WHERE employee_id = ${p.employeeId}`;
      if (!ww) throw new ChainError({ name: 'NoWallet', message: 'That person has not set up their passkey wallet yet.' }, 400);
      const [site] = await sql`SELECT * FROM chain_sites WHERE site_id = ${Number(p.siteId)} AND employer = ${lc(w.address)}`;
      if (!site) throw new ChainError({ name: 'WrongSite', message: 'Pick one of your sites.' }, 400);
      const start = Math.floor(new Date(p.start).getTime() / 1000);
      const end = Math.floor(new Date(p.end).getTime() / 1000);
      if (!start || !end || end <= start) throw new ChainError({ name: 'BadTimes', message: 'The shift must end after it starts.' }, 400);
      const rate = rupeesToWei(String(Number(p.rate)));
      // Checked here for a friendly message; the contract enforces it regardless.
      const min = BigInt(await minRate(site.province));
      if (rate < min) {
        throw new ChainError({ name: 'BelowMinimumWage', message: `Rs ${p.rate}/h is below the ${PROVINCES.find((x) => x.id === site.province)?.name} minimum of Rs ${rupees(min)}/h.` }, 422);
      }
      call = encodeCall('escrow', 'createShift', [getAddress(ww.address), BigInt(site.site_id), BigInt(start), BigInt(end), rate]);
      break;
    }
    case 'cancelShift': employerOnly(); call = encodeCall('escrow', 'cancelShift', [shiftId()]); break;
    case 'release': call = encodeCall('escrow', 'release', [shiftId()]); break;
    case 'dispute': {
      const text = String(p.reason || '').trim().slice(0, 2000);
      if (text.length < 5) throw new ChainError({ name: 'NoReason', message: 'Say what went wrong.' }, 400);
      extra.reasonHash = reasonHash(`${p.shiftId}:${text}`);
      call = encodeCall('escrow', 'dispute', [shiftId(), extra.reasonHash]);
      break;
    }
    case 'checkIn':
    case 'checkOut': {
      const id = shiftId();
      const [s] = await sql`SELECT cs.*, si.lat AS slat, si.lng AS slng, si.radius_m FROM chain_shifts cs
        LEFT JOIN chain_sites si ON si.site_id = cs.site_id WHERE cs.shift_id = ${Number(id)}`;
      if (!s || s.worker !== lc(w.address)) throw new ChainError({ name: 'NotShiftWorker', message: 'This is not your shift.' }, 403);
      const qr = parseSiteQr(p.qr);
      if (!qr || qr.siteId !== s.site_id) throw new ChainError({ name: 'WrongSite', message: 'That QR code belongs to a different site.' }, 400);
      let geoOk = false;
      let distance = null;
      if (p.lat != null && p.lng != null && s.slat != null) {
        distance = Math.round(hav(Number(p.lat), Number(p.lng), s.slat, s.slng));
        geoOk = distance <= (s.radius_m || 150) + Math.min(Number(p.accuracy) || 0, 100);
      }
      extra.geo = { ok: geoOk, distance };
      call = encodeCall('escrow', action, [id, BigInt(qr.siteTime), qr.sig, geoHashOf(p.lat, p.lng), geoOk]);
      break;
    }
    default:
      throw new ChainError({ name: 'UnknownAction', message: 'Unknown action.' }, 400);
  }
  return { ...call, extra };
}

/** "SP1|<siteId>|<siteTime>|<sig>" — what the site display encodes in its QR. */
export function parseSiteQr(text) {
  const m = String(text || '').trim().match(/^SP1\|(\d+)\|(\d+)\|(0x[0-9a-fA-F]{130})$/);
  return m ? { siteId: Number(m[1]), siteTime: Number(m[2]), sig: m[3] } : null;
}

export async function prepare(req, res) {
  if (!needOnchain(res)) return;
  if (req.method !== 'POST') return methodNotAllowed(req, res, ['POST']);
  const user = await requireUser(req, res);
  if (!user) return;
  const w = await myWallet(user.sub);
  if (!w) return badRequest(res, 'Set up your passkey wallet first.');
  const { action, params = {} } = await readBody(req);
  try {
    const built = await buildAction(user, w, action, params);
    const digest = await walletDigest(getAddress(w.address), built.target, built.data);
    return ok(res, { action, params, wallet: w.address, credentialId: w.credential_id, target: built.target, data: built.data, digest, extra: built.extra });
  } catch (err) { return fail(res, err); }
}

// --------------------------------------------------------------------- submit
export async function submit(req, res) {
  if (!needOnchain(res)) return;
  if (req.method !== 'POST') return methodNotAllowed(req, res, ['POST']);
  const user = await requireUser(req, res);
  if (!user) return;
  const w = await myWallet(user.sub);
  const body = await readBody(req);
  if (!w || lc(body.wallet) !== w.address) return forbidden(res, 'That is not your wallet.');
  if (!body.auth) return badRequest(res, 'The passkey signature is missing.');
  try {
    const out = await relay({ wallet: w.address, target: body.target, data: body.data, auth: body.auth, ip: clientIp(req) });
    await afterAction(user, w, body.action, body.params || {}, body.extra || {}, out.hash);
    return ok(res, out);
  } catch (err) { return fail(res, err); }
}

/** Off-chain bookkeeping once a transaction has landed. */
async function afterAction(user, w, action, p, extra, hash) {
  const sql = db();
  if (action === 'addSite') {
    await syncChain();
    await sql`UPDATE chain_sites SET name = ${String(p.name || 'Work site').slice(0, 80)},
        lat = ${p.lat == null ? null : Number(p.lat)}, lng = ${p.lng == null ? null : Number(p.lng)},
        radius_m = ${Math.max(30, Math.min(2000, Number(p.radius) || 150))}
      WHERE signer = ${lc(p.signer)} AND employer = ${lc(w.address)}`;
  }
  if (action === 'dispute' && extra.reasonHash) {
    await sql`INSERT INTO chain_disputes (reason_hash, shift_id, raised_by, reason)
      VALUES (${extra.reasonHash}, ${Number(p.shiftId)}, ${w.address}, ${String(p.reason).slice(0, 2000)})
      ON CONFLICT DO NOTHING`;
  }
  await sql`INSERT INTO audit_log (actor_id, action, target_type, target_id, detail)
    VALUES (${user.sub}, ${'chain.' + action}, 'chain', ${user.sub}, ${JSON.stringify({ tx: hash })}::jsonb)`.catch(() => {});
}

// --------------------------------------------------------------------- dashboards
function shiftRow(s, names) {
  const now = Date.now();
  return {
    id: Number(s.shift_id),
    worker: s.worker,
    workerName: names[s.worker]?.name || (s.worker.slice(0, 6) + '…' + s.worker.slice(-4)),
    avatarColor: names[s.worker]?.avatar_color || null,
    siteId: s.site_id,
    siteName: s.site_name || `Site ${s.site_id}`,
    start: s.starts_at, end: s.ends_at,
    rate: rupees(s.rate), locked: rupees(s.locked), payable: s.payable == null ? null : rupees(s.payable),
    status: s.status, flagged: s.flagged,
    checkIn: s.check_in, checkOut: s.check_out, disputeEnds: s.dispute_ends,
    releaseDue: s.status === 'CheckedOut' && s.dispute_ends && new Date(s.dispute_ends).getTime() <= now,
    tx: {
      created: txUrl(s.created_tx), checkIn: txUrl(s.check_in_tx), checkOut: txUrl(s.check_out_tx),
      release: txUrl(s.release_tx), dispute: txUrl(s.dispute_tx),
    },
    txHash: { created: s.created_tx, checkIn: s.check_in_tx, checkOut: s.check_out_tx, release: s.release_tx },
    dispute: s.dispute_reason || null,
  };
}

async function nameMap() {
  const rows = await db()`SELECT w.address, COALESCE(e.name, w.guest_name) AS name, e.avatar_color, e.id AS employee_id
    FROM chain_wallets w LEFT JOIN employees e ON e.id = w.employee_id`;
  return Object.fromEntries(rows.map((r) => [r.address, r]));
}

export async function overview(req, res) {
  if (!needOnchain(res)) return;
  const user = await requireUser(req, res);
  if (!user) return;
  await syncChain().catch(() => {});
  await releaseDue().catch(() => {});
  const sql = db();
  const w = await myWallet(user.sub);
  const names = await nameMap();

  if (!isEmployerRole(user)) {
    const shifts = w ? await sql`
      SELECT cs.*, si.name AS site_name, si.lat AS site_lat, si.lng AS site_lng, si.radius_m,
        (SELECT reason FROM chain_disputes d WHERE d.shift_id = cs.shift_id LIMIT 1) AS dispute_reason
      FROM chain_shifts cs LEFT JOIN chain_sites si ON si.site_id = cs.site_id
      WHERE cs.worker = ${w.address} ORDER BY cs.starts_at DESC LIMIT 60` : [];
    return ok(res, {
      role: 'worker',
      shifts: shifts.map((s) => ({ ...shiftRow(s, names), site: { lat: s.site_lat, lng: s.site_lng, radius: s.radius_m } })),
    });
  }

  const employer = w ? lc(w.address) : null;
  const [shifts, sites, people, linked, feed] = await Promise.all([
    employer ? sql`
      SELECT cs.*, si.name AS site_name,
        (SELECT reason FROM chain_disputes d WHERE d.shift_id = cs.shift_id LIMIT 1) AS dispute_reason
      FROM chain_shifts cs LEFT JOIN chain_sites si ON si.site_id = cs.site_id
      WHERE cs.employer = ${employer} ORDER BY cs.starts_at DESC LIMIT 200` : [],
    employer ? sql`SELECT * FROM chain_sites WHERE employer = ${employer} ORDER BY site_id` : [],
    sql`SELECT e.id, e.name, e.emp_code, e.role, e.role_title, e.avatar_color, w.address
      FROM employees e LEFT JOIN chain_wallets w ON w.employee_id = e.id
      WHERE e.is_active ORDER BY e.name`,
    employer ? sql`SELECT DISTINCT args->>'worker' AS worker FROM chain_events
      WHERE name = 'WorkerAdded' AND lower(args->>'employer') = ${employer}` : [],
    employer ? sql`SELECT ce.* FROM chain_events ce
      LEFT JOIN chain_shifts cs ON cs.shift_id = ce.shift_id
      WHERE NOT COALESCE(cs.is_demo, false)
        AND (cs.employer = ${employer} OR lower(ce.args->>'employer') = ${employer})
      ORDER BY ce.block_number DESC, ce.log_index DESC LIMIT 25` : [],
  ]);
  const linkedSet = new Set(linked.map((r) => lc(r.worker)));
  return ok(res, {
    role: 'employer',
    employer,
    shifts: shifts.map((s) => shiftRow(s, names)),
    sites: sites.map((s) => ({ id: s.site_id, name: s.name, lat: s.lat, lng: s.lng, radius: s.radius_m,
      province: s.province, provinceName: PROVINCES.find((p) => p.id === s.province)?.name, signer: s.signer,
      minRate: PROVINCES.find((p) => p.id === s.province)?.hourly })),
    people: people.map((p) => ({ id: p.id, name: p.name, code: p.emp_code, role: p.role, title: p.role_title,
      avatarColor: p.avatar_color, wallet: p.address, linked: p.address ? linkedSet.has(p.address) : false })),
    feed: feed.map((e) => ({ name: e.name, args: e.args, shiftId: e.shift_id, tx: txUrl(e.tx_hash), hash: e.tx_hash, block: Number(e.block_number), at: e.created_at,
      who: names[lc(e.args?.worker)]?.name || null })),
  });
}

// --------------------------------------------------------------------- automatic payout
/** Release every shift whose dispute window has passed. Anyone may; the relayer does. */
export async function releaseDue({ includeDemo = true } = {}) {
  const sql = db();
  const due = await sql`SELECT shift_id FROM chain_shifts
    WHERE status = 'CheckedOut' AND dispute_ends <= now() AND (${includeDemo} OR NOT is_demo)
    ORDER BY dispute_ends LIMIT 25`;
  const done = [];
  for (const { shift_id } of due) {
    try {
      const hash = await send(relayer(), { address: ADDR.escrow, abi: escrowAbi, functionName: 'release', args: [BigInt(shift_id)] });
      done.push({ id: Number(shift_id), hash });
    } catch (err) {
      if (err instanceof ChainError && err.info.name === 'WrongStatus') await upsertShift(shift_id).catch(() => {});
    }
  }
  if (done.length) await syncChain();
  return done;
}

export async function sync(req, res) {
  if (!needOnchain(res)) return;
  const q = query(req);
  const cronOk = process.env.CRON_SECRET && req.headers.authorization === `Bearer ${process.env.CRON_SECRET}`;
  if (!cronOk) { const user = await requireUser(req, res); if (!user) return; }
  const result = await syncChain();
  const released = q.release === '0' ? [] : await releaseDue();
  return ok(res, { ...result, released });
}

// --------------------------------------------------------------------- arbiter
function arbiterOk(req, res) {
  const pass = process.env.ARBITER_PASSCODE;
  if (!pass || req.headers['x-arbiter-passcode'] !== pass) { json(res, 401, { error: 'Arbiter passcode required.' }); return false; }
  return true;
}

export async function arbiterDisputes(req, res) {
  if (!needOnchain(res) || !arbiterOk(req, res)) return;
  await syncChain().catch(() => {});
  const names = await nameMap();
  const rows = await db()`
    SELECT cs.*, si.name AS site_name,
      (SELECT reason FROM chain_disputes d WHERE d.shift_id = cs.shift_id LIMIT 1) AS dispute_reason,
      (SELECT raised_by FROM chain_disputes d WHERE d.shift_id = cs.shift_id LIMIT 1) AS raised_by
    FROM chain_shifts cs LEFT JOIN chain_sites si ON si.site_id = cs.site_id
    WHERE cs.status IN ('Disputed','Resolved') ORDER BY cs.updated_at DESC LIMIT 50`;
  return ok(res, {
    arbiter: ADDR.arbiter, arbiterUrl: addressUrl(ADDR.arbiter),
    disputes: rows.map((s) => ({ ...shiftRow(s, names), raisedBy: s.raised_by === s.worker ? 'worker' : s.raised_by ? 'employer' : null,
      employerName: names[s.employer]?.name || null })),
  });
}

export async function arbiterResolve(req, res) {
  if (!needOnchain(res) || !arbiterOk(req, res)) return;
  if (req.method !== 'POST') return methodNotAllowed(req, res, ['POST']);
  const { shiftId, workerAmount } = await readBody(req);
  try {
    const s = await readShift(shiftId);
    const amt = rupeesToWei(String(Number(workerAmount) || 0));
    if (amt > s.locked) throw new ChainError({ name: 'AmountTooHigh', message: `At most Rs ${rupees(s.locked)} is locked for this shift.` }, 400);
    const hash = await send(arbiterClient(), { address: ADDR.escrow, abi: escrowAbi, functionName: 'resolve', args: [BigInt(shiftId), amt] });
    await syncChain();
    return ok(res, { hash, url: txUrl(hash) });
  } catch (err) { return fail(res, err); }
}

// --------------------------------------------------------------------- what would the contract say?
/** POST { from, kind, fn, args } — dry-run for the "Theft blocked" demos. Never sends. */
export async function simulate(req, res) {
  if (!needOnchain(res)) return;
  const user = await requireUser(req, res);
  if (!user) return;
  const w = await myWallet(user.sub);
  const { action } = await readBody(req);
  if (!w) return badRequest(res, 'Set up your passkey wallet first.');
  const tries = {
    stealLocked: async () => {
      const e = await employerState(w.address);
      return simulateAs(getAddress(w.address), 'escrow', 'withdraw', [BigInt(e.balance) + BigInt(e.locked) + 1n]);
    },
  };
  if (!tries[action]) return badRequest(res, 'Unknown simulation.');
  return ok(res, await tries[action]());
}

export { STATUS, pub };
