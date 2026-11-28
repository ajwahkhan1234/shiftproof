/**
 * Payday Panic helpers: guest wallets, the demo employer's actions, the solo
 * game's site, and the "Theft blocked" dry runs.
 *
 * Everything here acts ONLY as the demo employer (a separate, pre-funded EOA),
 * on demo sites it registered, for guest wallets created here. No route that
 * uses these helpers can read or touch a real employer, site or worker.
 */
import { decodeEventLog, parseEther, verifyMessage, keccak256, toHex, getAddress, isAddress, encodeAbiParameters } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { db } from '../db.js';
import { DEPLOYMENT } from '../chain/deployment.js';
import {
  ADDR, ChainError, demoEmployer, relayer, send, ensureWallet, syncChain, pub, escrowAbi,
  readShift, simulateAs, employerState, lc, rupees, rupeesToWei, txUrl, STATUS, upsertShift,
} from '../chain/index.js';

export const SINDH = 2;
/** Rs per hour for game and party shifts. Above every provincial minimum (Sindh: Rs 193/h). */
export const GAME_RATE_RS = Number(process.env.GAME_RATE_RS || 2400);
export const LEVEL_SHIFT_SECONDS = 4 * 60;
export const MAX_PARTY_GUESTS = 80;
export const SOLO_GUESTS_PER_IP_HOUR = Number(process.env.GAME_GUESTS_PER_IP_HOUR || 10);
const ZERO32 = '0x' + '0'.repeat(64);

// ---------------------------------------------------------------- guest auth
/**
 * Every guest request carries a signature from the browser-held key over
 * "Payday Panic guest <owner> <ts>". It proves the caller holds the key that
 * owns the wallet, so nobody can start shifts on someone else's guest wallet.
 */
export const authMessage = (owner, ts) => `Payday Panic guest ${getAddress(owner)} ${ts}`;

export async function guestAuth(req) {
  const owner = req.headers['x-guest-owner'];
  const ts = Number(req.headers['x-guest-ts']);
  const sig = req.headers['x-guest-sig'];
  if (!owner || !isAddress(owner) || !ts || !sig) throw new ChainError({ name: 'NoGuest', message: 'Missing guest signature.' }, 401);
  if (Math.abs(Date.now() / 1000 - ts) > 12 * 3600) throw new ChainError({ name: 'StaleGuest', message: 'Guest signature expired. Reload the page.' }, 401);
  let good = false;
  try { good = await verifyMessage({ address: getAddress(owner), message: authMessage(owner, ts), signature: sig }); } catch { good = false; }
  if (!good) throw new ChainError({ name: 'BadGuest', message: 'Guest signature did not verify.' }, 401);
  return lc(owner);
}

export async function playerByOwner(owner) {
  const [p] = await db()`SELECT * FROM game_players WHERE key_owner = ${lc(owner)}`;
  return p || null;
}

// ---------------------------------------------------------------- demo employer queue
// One process sends demo-employer transactions one at a time, so two phones
// joining at once don't race for the same nonce (send() still retries if two
// serverless instances collide).
let demoChain = Promise.resolve();
function demoSerial(fn) {
  const run = demoChain.then(fn, fn);
  demoChain = run.catch(() => {});
  return run;
}

/**
 * The demo employer is a plain EOA and pays its own gas. Party mode sends two
 * transactions per guest, so when it runs low the relayer (the gas sponsor)
 * tops it up. Amounts are in ETH and configurable.
 */
const TOPUP_BELOW = parseEther(process.env.DEMO_TOPUP_BELOW_ETH || '0.0005');
const TOPUP_AMOUNT = parseEther(process.env.DEMO_TOPUP_ETH || '0.005');
async function topUpDemo() {
  const demo = demoEmployer();
  const rel = relayer();
  if (!demo || !rel) return;
  const bal = await pub.getBalance({ address: demo.account.address });
  if (bal >= TOPUP_BELOW) return;
  const relBal = await pub.getBalance({ address: rel.account.address });
  if (relBal < TOPUP_AMOUNT * 4n) return; // never drain the sponsor
  try {
    const nonce = await pub.getTransactionCount({ address: rel.account.address, blockTag: 'pending' });
    const hash = await rel.sendTransaction({ to: demo.account.address, value: TOPUP_AMOUNT, nonce });
    await pub.waitForTransactionReceipt({ hash, timeout: 45_000 });
  } catch (err) { console.warn('demo employer top-up failed', err?.shortMessage || err); }
}

/** Send as the demo employer and return { hash, events } with decoded escrow events. */
export function sendDemo(fn, args) {
  return demoSerial(async () => {
    await topUpDemo();
    const hash = await send(demoEmployer(), { address: ADDR.escrow, abi: escrowAbi, functionName: fn, args });
    const rc = await pub.getTransactionReceipt({ hash });
    const events = [];
    for (const log of rc.logs) {
      if (lc(log.address) !== lc(ADDR.escrow)) continue;
      try { events.push(decodeEventLog({ abi: escrowAbi, data: log.data, topics: log.topics })); } catch { /* not ours */ }
    }
    return { hash, events };
  });
}

// ---------------------------------------------------------------- guests
const ADJ = ['Turbo', 'Brave', 'Lucky', 'Mighty', 'Swift', 'Clever', 'Sunny', 'Cosmic', 'Rapid', 'Jolly', 'Pixel', 'Steady', 'Bold', 'Zippy', 'Neon'];
const NOUN = ['Mason', 'Welder', 'Rickshaw', 'Chaiwala', 'Tiger', 'Falcon', 'Riveter', 'Builder', 'Mango', 'Comet', 'Hammer', 'Kite', 'Shaheen', 'Sparrow', 'Crane'];
export const funName = () => `${ADJ[Math.floor(Math.random() * ADJ.length)]} ${NOUN[Math.floor(Math.random() * NOUN.length)]}`;
export function cleanName(n) {
  const s = String(n || '').replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 18);
  return s.length >= 2 ? s : null;
}

/**
 * Create (or return) the guest's wallet: the relayer deploys a ShiftWallet owned
 * by the browser key, and the demo employer links it with addWorker.
 */
export async function ensureGuest({ owner, name, ip, partyId = null }) {
  const sql = db();
  const existing = await playerByOwner(owner);
  if (existing) {
    if (name && cleanName(name) && cleanName(name) !== existing.name) {
      await sql`UPDATE game_players SET name = ${cleanName(name)} WHERE address = ${existing.address}`;
      await sql`UPDATE chain_wallets SET guest_name = ${cleanName(name)} WHERE address = ${existing.address}`;
      existing.name = cleanName(name);
    }
    if (!existing.link_tx) await linkGuest(existing.address);
    return { player: await playerByOwner(owner), created: false };
  }
  if (!partyId) {
    const [r] = await sql`SELECT count(*)::int AS n FROM game_players WHERE ip = ${ip || ''} AND party_id IS NULL AND created_at > now() - interval '1 hour'`;
    if (r.n >= SOLO_GUESTS_PER_IP_HOUR) throw new ChainError({ name: 'RateLimited', message: 'Too many new players from this network. Try again in an hour.' }, 429);
  }
  const w = await ensureWallet({ keyOwner: getAddress(owner) });
  const address = lc(w.address);
  const nm = cleanName(name) || funName();
  await sql`INSERT INTO chain_wallets (address, kind, key_owner, guest_name, is_guest)
    VALUES (${address}, 'key', ${lc(owner)}, ${nm}, true) ON CONFLICT (address) DO NOTHING`;
  await sql`INSERT INTO game_players (address, key_owner, name, ip, party_id, wallet_tx)
    VALUES (${address}, ${lc(owner)}, ${nm}, ${ip || ''}, ${partyId}, ${w.hash || null}) ON CONFLICT (address) DO NOTHING`;
  await linkGuest(address);
  return { player: await playerByOwner(owner), created: true };
}

async function linkGuest(address) {
  const linked = await pub.readContract({ address: ADDR.escrow, abi: escrowAbi, functionName: 'isWorkerOf', args: [ADDR.demoEmployer, getAddress(address)] });
  let hash = 'linked';
  if (!linked) ({ hash } = await sendDemo('addWorker', [getAddress(address)]));
  await db()`UPDATE game_players SET link_tx = ${hash} WHERE address = ${address}`;
  return hash;
}

// ---------------------------------------------------------------- sites
export const siteMessage = (siteId, siteTime) => keccak256(encodeAbiParameters(
  [{ type: 'string' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint64' }],
  ['ShiftProof site', BigInt(DEPLOYMENT.chainId), ADDR.escrow, BigInt(siteId), BigInt(siteTime)],
));

/**
 * The solo game's site key lives on the server. For a real work site the key
 * stays on the supervisor's device and never reaches the server — but in SOLO
 * play the "site" is the game itself, so a server-held demo key is the honest
 * equivalent. It can only sign for the demo game site, which only the demo
 * employer's demo shifts use.
 */
function gameSiteAccount() {
  let k = process.env.GAME_SITE_KEY;
  if (!k) {
    // Without a configured key, use a per-process one (proofs still verify; the
    // site is re-registered if the process restarts).
    globalThis.__ppGameKey ??= generatePrivateKey();
    k = globalThis.__ppGameKey;
  }
  return privateKeyToAccount(k);
}

export async function kvGet(key) {
  const [r] = await db()`SELECT value FROM game_kv WHERE key = ${key}`;
  return r ? r.value : null;
}
export async function kvSet(key, value) {
  await db()`INSERT INTO game_kv (key, value, updated_at) VALUES (${key}, ${JSON.stringify(value)}::jsonb, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
}

/** Register the demo game site on first use and remember its id. */
let siteBusy = null;
export async function gameSite() {
  const acct = gameSiteAccount();
  const key = `game_site:${lc(ADDR.escrow)}:${lc(acct.address)}`;
  const known = await kvGet(key);
  if (known && Number.isInteger(known.siteId)) return { siteId: known.siteId, signer: acct.address, account: acct };
  siteBusy ??= (async () => {
    const geoHash = keccak256(toHex('payday-panic:game'));
    const { hash, events } = await sendDemo('addSite', [acct.address, geoHash, SINDH]);
    const ev = events.find((e) => e.eventName === 'SiteAdded');
    const siteId = Number(ev.args.siteId);
    await kvSet(key, { siteId, tx: hash });
    await syncChain().catch(() => {});
    await db()`UPDATE chain_sites SET name = 'Payday Panic (game)', is_demo = true WHERE site_id = ${siteId}`.catch(() => {});
    return siteId;
  })().finally(() => { siteBusy = null; });
  const siteId = await siteBusy;
  return { siteId, signer: acct.address, account: acct };
}

/** A fresh signed site proof for the solo game: "SP1|site|time|sig". */
export async function gameProof() {
  const { siteId, account } = await gameSite();
  const siteTime = Math.floor(Date.now() / 1000);
  const sig = await account.signMessage({ message: { raw: siteMessage(siteId, siteTime) } });
  return { siteId, siteTime, sig, qr: `SP1|${siteId}|${siteTime}|${sig}` };
}

/** Party sites: the presenter's browser holds the key; we only register its address. */
export async function addPartySite(signer) {
  const { hash, events } = await sendDemo('addSite', [getAddress(signer), keccak256(toHex('payday-panic:party')), SINDH]);
  const ev = events.find((e) => e.eventName === 'SiteAdded');
  return { siteId: Number(ev.args.siteId), hash };
}

// ---------------------------------------------------------------- shifts
export const chainNow = async () => Number((await pub.getBlock({ blockTag: 'latest' })).timestamp);

/** Demo employer locks a shift's pay in escrow for a guest. Real transaction. */
export async function createGuestShift({ address, siteId, start, end, level = null, partyId = null }) {
  const rate = rupeesToWei(String(GAME_RATE_RS));
  const { hash, events } = await sendDemo('createShift', [getAddress(address), BigInt(siteId), BigInt(start), BigInt(end), rate]);
  const ev = events.find((e) => e.eventName === 'ShiftCreated');
  const shiftId = Number(ev.args.shiftId);
  await db()`INSERT INTO game_shifts (shift_id, address, level, party_id, escrow, created_tx)
    VALUES (${shiftId}, ${lc(address)}, ${level}, ${partyId}, ${lc(ADDR.escrow)}, ${hash}) ON CONFLICT (shift_id) DO NOTHING`;
  await syncChain().catch(() => {});
  return { shiftId, hash, url: txUrl(hash), locked: rupees(ev.args.locked), rate: GAME_RATE_RS, start, end };
}

/** A shift a guest may act on: demo employer's, and theirs. */
export async function guestShift(shiftId, address) {
  const id = Number(shiftId);
  if (!Number.isInteger(id) || id < 0) throw new ChainError({ name: 'BadShift', message: 'Unknown shift.' }, 400);
  const [g] = await db()`SELECT * FROM game_shifts WHERE shift_id = ${id} AND escrow = ${lc(ADDR.escrow)}`;
  if (!g || g.address !== lc(address)) throw new ChainError({ name: 'NotShiftWorker', message: 'This is not your shift.' }, 403);
  const s = await readShift(id);
  if (lc(s.employer) !== lc(ADDR.demoEmployer)) throw new ChainError({ name: 'NotDemo', message: 'Not a game shift.' }, 403);
  return { row: g, chain: s };
}

export function shiftView(s, id) {
  return {
    id: Number(id),
    status: STATUS[Number(s.status)],
    start: Number(s.start), end: Number(s.end),
    checkIn: Number(s.checkIn) || null, checkOut: Number(s.checkOut) || null,
    disputeEnds: Number(s.disputeEnds) || null,
    rate: rupees(s.rate), locked: rupees(s.locked), payable: rupees(s.payable_),
    flagged: s.flagged, siteId: Number(s.siteId),
  };
}

/**
 * Release demo shifts whose dispute window is over. `release` has no employer
 * check — anyone may call it — so the relayer does, for guests who left.
 * Sends without waiting so a whole party pays out within one poll.
 */
const inflight = new Map();
export async function releaseDemo(shiftIds, { minAgeSec = 0 } = {}) {
  if (!shiftIds.length) return [];
  const now = await chainNow();
  const done = [];
  for (const id of shiftIds.slice(0, 40)) {
    if (inflight.has(id) && Date.now() - inflight.get(id) < 30_000) continue;
    const s = await readShift(id);
    if (Number(s.status) !== 3 || lc(s.employer) !== lc(ADDR.demoEmployer)) continue;
    if (Number(s.disputeEnds) + minAgeSec > now) continue;
    try {
      inflight.set(id, Date.now());
      const hash = await send(relayer(), { address: ADDR.escrow, abi: escrowAbi, functionName: 'release', args: [BigInt(id)] }, { wait: false });
      done.push({ id, hash });
    } catch (err) {
      inflight.delete(id);
      if (err instanceof ChainError && err.info.name === 'WrongStatus') await upsertShift(id).catch(() => {});
    }
  }
  return done;
}

// ---------------------------------------------------------------- tricks (never sent)
const forgedSig = async () => privateKeyToAccount(generatePrivateKey()).signMessage({ message: 'not the site' });

/**
 * Each trick is a real eth_call as the demo employer (or as a guest's wallet
 * for the fake QR). The contract's own custom error comes back; nothing is
 * sent and no gas is spent.
 */
export const TRICKS = {
  forge: {
    title: 'Forge the ledger',
    boss: 'Munshi rewrites your clock-out time',
    async run({ shift }) {
      if (!shift) return null;
      const now = await chainNow();
      return {
        call: `checkOut(shift #${shift.id}) as the employer`,
        result: await simulateAs(ADDR.demoEmployer, 'escrow', 'checkOut', [BigInt(shift.id), BigInt(now), await forgedSig(), ZERO32, true]),
        why: 'Only the worker on the shift can write a check-out, once. There is no edit function at all.',
      };
    },
  },
  steal: {
    title: 'Take the locked wages',
    boss: 'Boss empties the wage pot',
    async run() {
      const e = await employerState(ADDR.demoEmployer);
      const amount = BigInt(e.balance) + BigInt(e.locked);
      return {
        call: `withdraw(Rs ${Math.round(rupees(amount)).toLocaleString('en-PK')}) incl. Rs ${Math.round(rupees(e.locked)).toLocaleString('en-PK')} locked`,
        result: await simulateAs(ADDR.demoEmployer, 'escrow', 'withdraw', [amount]),
        why: 'Locked pay belongs to the shifts. Only the unlocked balance can ever leave.',
      };
    },
  },
  halfwage: {
    title: 'Half the minimum wage',
    boss: 'Offers Rs 96/h "take it or leave it"',
    async run({ worker, siteId }) {
      if (!worker || siteId == null) return null;
      const min = await pub.readContract({ address: ADDR.escrow, abi: escrowAbi, functionName: 'minHourlyRate', args: [SINDH] });
      const now = await chainNow();
      return {
        call: `createShift(rate Rs ${rupees(min / 2n)}/h) — Sindh minimum is Rs ${rupees(min)}/h`,
        result: await simulateAs(ADDR.demoEmployer, 'escrow', 'createShift', [getAddress(worker), BigInt(siteId), BigInt(now + 60), BigInt(now + 3600), min / 2n]),
        why: 'The contract reads the provincial minimum itself. A rate below it cannot be locked.',
      };
    },
  },
  cancel: {
    title: 'Cancel after check-in',
    boss: 'Cancels your shift once you have started',
    async run({ checkedIn, shift }) {
      const target = checkedIn || shift;
      if (!target) return null;
      return {
        call: `cancelShift(shift #${target.id}) — status ${target.status}`,
        result: await simulateAs(ADDR.demoEmployer, 'escrow', 'cancelShift', [BigInt(target.id)]),
        why: 'Once a worker has checked in, the shift cannot be cancelled. Its pay stays locked for them.',
      };
    },
  },
  fakeqr: {
    title: 'Fake QR code',
    boss: 'Prints his own clock-in QR',
    async run({ scheduled, checkedIn }) {
      const now = await chainNow();
      const sig = await forgedSig();
      if (scheduled) {
        return {
          call: `checkIn(shift #${scheduled.id}) with a QR signed by a fake device`,
          result: await simulateAs(getAddress(scheduled.worker), 'escrow', 'checkIn', [BigInt(scheduled.id), BigInt(Math.min(now, scheduled.end - 1)), sig, ZERO32, true]),
          why: 'Every QR is signed by the registered site device. A forged code is rejected on-chain.',
        };
      }
      if (checkedIn) {
        return {
          call: `checkOut(shift #${checkedIn.id}) with a QR signed by a fake device`,
          result: await simulateAs(getAddress(checkedIn.worker), 'escrow', 'checkOut', [BigInt(checkedIn.id), BigInt(Math.max(now, checkedIn.checkIn + 1)), sig, ZERO32, true]),
          why: 'Every QR is signed by the registered site device. A forged code is rejected on-chain.',
        };
      }
      return null;
    },
  },
};

export { ADDR, DEPLOYMENT, rupees, txUrl, lc, readShift, STATUS, syncChain, chainNow as blockTime };
