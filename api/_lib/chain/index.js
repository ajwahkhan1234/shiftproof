/**
 * ShiftProof chain layer: config, clients, the gas relayer and the sync job.
 *
 * Workers and employers sign with a passkey (or, for party/game guests, a key
 * kept in the browser). The relayer below submits their signed call through
 * their ShiftWallet and pays the gas, so nobody needs the chain's native coin.
 * The relayer only ever sponsors calls into ShiftProof's own contracts, and
 * every call is simulated first so a rejected action costs nothing and comes
 * back with the contract's real reason.
 *
 * Secrets (relayer, arbiter, demo-employer keys) come from the environment only.
 */
import {
  createPublicClient, createWalletClient, http, encodeFunctionData, decodeFunctionData,
  decodeErrorResult, decodeEventLog, getAddress, isAddress, keccak256, toHex, formatEther,
  parseEther, zeroAddress,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { avalancheFuji, baseSepolia, hardhat } from 'viem/chains';
import { escrowAbi, tokenAbi, walletAbi, factoryAbi } from './abi.js';
import { DEPLOYMENT } from './deployment.js';
import { db } from '../db.js';

const ONCHAIN_ENV = ['on', '1', 'true', 'yes'].includes(String(process.env.ONCHAIN_MODE || '').toLowerCase());
// A build that still carries the local Hardhat deployment can't reach that chain from Vercel.
export const ONCHAIN = ONCHAIN_ENV && (DEPLOYMENT.chainId !== 31337 || /127\.0\.0\.1|localhost/.test(process.env.RPC_URL || 'http://127.0.0.1'));

const CHAINS = { 43113: avalancheFuji, 84532: baseSepolia, 31337: hardhat };
export const chain = CHAINS[DEPLOYMENT.chainId] || baseSepolia;
const EXPLORERS = { 43113: 'https://testnet.snowtrace.io', 84532: 'https://base-sepolia.blockscout.com' };
export const EXPLORER = EXPLORERS[DEPLOYMENT.chainId] || null;
export const ADDR = {
  token: DEPLOYMENT.token,
  escrow: DEPLOYMENT.escrow,
  factory: DEPLOYMENT.factory,
  demoEmployer: DEPLOYMENT.demoEmployer,
  arbiter: DEPLOYMENT.arbiter,
};
export const PROVINCES = DEPLOYMENT.provinces;
export const STATUS = ['None', 'Scheduled', 'CheckedIn', 'CheckedOut', 'Disputed', 'Paid', 'Resolved', 'Cancelled'];

const DEFAULT_RPC = { 43113: 'https://api.avax-test.network/ext/bc/C/rpc', 84532: 'https://sepolia.base.org', 31337: 'http://127.0.0.1:8545' };
const rpc = process.env.RPC_URL || DEFAULT_RPC[DEPLOYMENT.chainId];
export const pub = createPublicClient({ chain, transport: http(rpc, { retryCount: 2 }) });

function signer(envName) {
  const k = process.env[envName];
  if (!k) return null;
  return createWalletClient({ chain, transport: http(rpc), account: privateKeyToAccount(k) });
}
let _relayer, _arbiter, _demo;
export const relayer = () => (_relayer ??= signer('RELAYER_KEY'));
export const arbiterClient = () => (_arbiter ??= signer('ARBITER_KEY'));
export const demoEmployer = () => (_demo ??= signer('DEMO_EMPLOYER_KEY'));

export const lc = (a) => String(a || '').toLowerCase();
export const rupees = (wei) => Number(formatEther(BigInt(wei ?? 0)));
export const txUrl = (hash) => (EXPLORER && hash ? `${EXPLORER}/tx/${hash}` : null);
export const addressUrl = (a) => (EXPLORER && a ? `${EXPLORER}/address/${a}` : null);

export function publicConfig() {
  return {
    onchain: ONCHAIN,
    chainId: DEPLOYMENT.chainId,
    chainName: chain.name,
    explorer: EXPLORER,
    disputeWindow: DEPLOYMENT.disputeWindow,
    maxProofAgeHours: 12,
    contracts: { ...ADDR },
    provinces: PROVINCES,
    relayerReady: Boolean(process.env.RELAYER_KEY),
  };
}

// ---------------------------------------------------------------------------
// Readable reasons for every custom error the contracts can raise
// ---------------------------------------------------------------------------
const REASONS = {
  AlreadyRegistered: 'This wallet is already registered as an employer.',
  NotEmployer: 'Only the employer can do that.',
  NotArbiter: 'Only the arbiter can do that.',
  NotShiftWorker: 'Only the worker assigned to this shift can clock in or out of it.',
  NotParty: 'Only the employer or the worker on this shift can dispute it.',
  WorkerNotLinked: 'That worker is not linked to this employer yet.',
  WrongSite: 'That site does not belong to this employer.',
  BadTimes: 'Those times are not valid for this shift.',
  BelowMinimumWage: 'The rate is below the provincial minimum wage.',
  InsufficientUnlocked: 'Not enough unlocked balance. Locked pay can never be withdrawn.',
  WrongStatus: 'The shift is not in a state that allows this.',
  BadSiteSignature: 'The site QR code is not genuine for this site.',
  ProofExpired: 'That QR code is more than 12 hours old.',
  ProofFromFuture: 'That QR code is dated in the future.',
  ProofReused: 'That QR code was already used for this shift.',
  OutsideShiftWindow: 'This QR code was not scanned during the shift.',
  WindowOpen: 'The dispute window is still open.',
  WindowClosed: 'The dispute window has closed.',
  TooEarlyToCancel: 'A started shift can only be cancelled once a late offline check-in could no longer arrive.',
  AmountTooHigh: 'That is more than the locked amount.',
  ZeroAmount: 'Enter an amount above zero.',
  SameAsOwner: 'The arbiter must be a different address.',
  EnforcedPause: 'New deposits and shifts are paused. Pay release still works.',
  FaucetCooldown: 'Test rupees can be claimed once an hour.',
  BadSignature: 'The passkey signature did not verify.',
  ERC20InsufficientBalance: 'Not enough tPKR in this wallet.',
  ERC20InsufficientAllowance: 'The escrow is not approved to move this wallet\'s tPKR.',
};

/** Turn any revert into { name, message, args } using every ShiftProof ABI. */
export function explainRevert(err) {
  let data = null;
  for (let e = err; e && !data; e = e.cause) {
    if (typeof e.data === 'string' && e.data.startsWith('0x')) data = e.data;
    else if (e.data?.data && typeof e.data.data === 'string') data = e.data.data;
    else if (typeof e.raw === 'string') data = e.raw;
  }
  if (!data) {
    const m = String(err?.shortMessage || err?.message || err).match(/reverted with the following signature:\s*\n?\s*(0x[0-9a-f]+)/i);
    if (m) data = m[1];
  }
  if (data && data !== '0x') {
    for (const abi of [escrowAbi, tokenAbi, walletAbi]) {
      try {
        const d = decodeErrorResult({ abi, data });
        return { name: d.errorName, message: REASONS[d.errorName] || d.errorName, args: (d.args || []).map(String) };
      } catch { /* try next */ }
    }
  }
  const named = String(err?.shortMessage || err?.message || '').match(/Error:\s*(\w+)\(/);
  if (named) return { name: named[1], message: REASONS[named[1]] || named[1], args: [] };
  return { name: 'Unknown', message: err?.shortMessage || 'The transaction was rejected.', args: [] };
}

export class ChainError extends Error {
  constructor(info, status = 422) {
    super(info.message);
    this.info = info;
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// WebAuthn assertion → the struct ShiftWallet.execute verifies
// ---------------------------------------------------------------------------
const P256_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
const b64 = (s) => Buffer.from(String(s), 'base64url');

function derToRS(der) {
  // SEQUENCE { INTEGER r, INTEGER s }
  let i = 2;
  if (der[1] & 0x80) i = 2 + (der[1] & 0x7f);
  const read = () => {
    if (der[i] !== 0x02) throw new Error('bad DER');
    const len = der[i + 1];
    const v = der.subarray(i + 2, i + 2 + len);
    i += 2 + len;
    return BigInt('0x' + Buffer.from(v).toString('hex'));
  };
  const r = read();
  let s = read();
  if (s > P256_N / 2n) s = P256_N - s; // the verifier requires low-s
  return { r: toHex(r, { size: 32 }), s: toHex(s, { size: 32 }) };
}

export function encodeAssertion(a) {
  const clientDataJSON = b64(a.clientDataJSON).toString('utf8');
  const { r, s } = derToRS(b64(a.signature));
  return {
    r, s,
    challengeIndex: BigInt(clientDataJSON.indexOf('"challenge":"')),
    typeIndex: BigInt(clientDataJSON.indexOf('"type":"webauthn.get"')),
    authenticatorData: toHex(b64(a.authenticatorData)),
    clientDataJSON,
  };
}

/** Uncompressed SPKI P-256 public key (from getPublicKey()) → qx, qy. */
export function passkeyCoords(spkiB64url) {
  const spki = b64(spkiB64url);
  const raw = spki.subarray(spki.length - 64);
  return { qx: toHex(raw.subarray(0, 32)), qy: toHex(raw.subarray(32)) };
}

// ---------------------------------------------------------------------------
// Wallets
// ---------------------------------------------------------------------------
const ZERO32 = '0x' + '0'.repeat(64);

export async function walletAddressFor({ qx = ZERO32, qy = ZERO32, keyOwner = zeroAddress }) {
  return pub.readContract({ address: ADDR.factory, abi: factoryAbi, functionName: 'walletAddress', args: [qx, qy, keyOwner] });
}

/** Deploys the wallet if needed (relayer pays). Returns its address. */
export async function ensureWallet({ qx = ZERO32, qy = ZERO32, keyOwner = zeroAddress }) {
  const address = await walletAddressFor({ qx, qy, keyOwner });
  const code = await pub.getCode({ address });
  if (code && code !== '0x') return { address, created: false };
  const hash = await send(relayer(), { address: ADDR.factory, abi: factoryAbi, functionName: 'createWallet', args: [qx, qy, keyOwner] });
  return { address, created: true, hash };
}

// ---------------------------------------------------------------------------
// What the relayer is willing to sponsor
// ---------------------------------------------------------------------------
const ALLOWED = {
  token: new Set(['faucet', 'approve']),
  escrow: new Set(['registerEmployer', 'addWorker', 'addSite', 'deposit', 'withdraw', 'createShift',
    'cancelShift', 'checkIn', 'checkOut', 'release', 'dispute', 'closeWithoutCheckout']),
};

export function inspectCall(target, data) {
  const t = lc(target);
  const kind = t === lc(ADDR.escrow) ? 'escrow' : t === lc(ADDR.token) ? 'token' : null;
  if (!kind) throw new ChainError({ name: 'NotSponsored', message: 'ShiftProof only sponsors calls to its own contracts.' }, 403);
  const decoded = decodeFunctionData({ abi: kind === 'escrow' ? escrowAbi : tokenAbi, data });
  if (!ALLOWED[kind].has(decoded.functionName)) {
    throw new ChainError({ name: 'NotSponsored', message: `${decoded.functionName} is not sponsored.` }, 403);
  }
  if (decoded.functionName === 'approve' && lc(decoded.args[0]) !== lc(ADDR.escrow)) {
    throw new ChainError({ name: 'NotSponsored', message: 'Approvals are only sponsored for the escrow.' }, 403);
  }
  return { kind, fn: decoded.functionName, args: decoded.args };
}

/** Build calldata for one allow-listed call. */
export function encodeCall(kind, fn, args) {
  const abi = kind === 'token' ? tokenAbi : escrowAbi;
  const address = kind === 'token' ? ADDR.token : ADDR.escrow;
  const data = encodeFunctionData({ abi, functionName: fn, args });
  inspectCall(address, data);
  return { target: address, data };
}

export async function walletNonce(address) {
  return pub.readContract({ address, abi: walletAbi, functionName: 'nonce' });
}

/** The exact 32 bytes the owner must sign for this call. */
export async function walletDigest(wallet, target, data) {
  return pub.readContract({ address: wallet, abi: walletAbi, functionName: 'digest', args: [target, data] });
}

// ---------------------------------------------------------------------------
// Rate limits on sponsored gas (so nobody can drain the sponsor)
// ---------------------------------------------------------------------------
const LIMITS = {
  perWallet: Number(process.env.RELAY_PER_WALLET_10MIN || 40),
  perIp: Number(process.env.RELAY_PER_IP_10MIN || 120),
  perDay: Number(process.env.RELAY_PER_DAY || 5000),
};

export async function checkRateLimit(wallet, ip) {
  const sql = db();
  const [r] = await sql`
    SELECT
      count(*) FILTER (WHERE wallet = ${lc(wallet)} AND created_at > now() - interval '10 minutes')::int AS w,
      count(*) FILTER (WHERE ip = ${ip || ''} AND created_at > now() - interval '10 minutes')::int AS i,
      count(*) FILTER (WHERE created_at > now() - interval '1 day')::int AS d
    FROM chain_relays WHERE created_at > now() - interval '1 day'`;
  if (r.w >= LIMITS.perWallet) throw new ChainError({ name: 'RateLimited', message: 'Too many actions from this wallet. Try again in a few minutes.' }, 429);
  if (ip && r.i >= LIMITS.perIp) throw new ChainError({ name: 'RateLimited', message: 'Too many actions from this network. Try again in a few minutes.' }, 429);
  if (r.d >= LIMITS.perDay) throw new ChainError({ name: 'RateLimited', message: 'Today\'s sponsored-gas budget is used up.' }, 429);
}

async function logRelay(wallet, ip, action, hash) {
  await db()`INSERT INTO chain_relays (wallet, ip, action, tx_hash) VALUES (${lc(wallet)}, ${ip || ''}, ${action}, ${hash || null})`;
}

// ---------------------------------------------------------------------------
// Sending: simulate first, retry on nonce races, wait for the receipt
// ---------------------------------------------------------------------------
export async function send(client, call, { wait = true } = {}) {
  if (!client) throw new ChainError({ name: 'NotConfigured', message: 'The chain relayer is not configured on this deployment.' }, 503);
  let request;
  try {
    ({ request } = await pub.simulateContract({ ...call, account: client.account }));
  } catch (err) {
    throw new ChainError(explainRevert(err));
  }
  let lastErr;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const nonce = await pub.getTransactionCount({ address: client.account.address, blockTag: 'pending' });
      const hash = await client.writeContract({ ...request, nonce });
      if (wait) {
        const rc = await pub.waitForTransactionReceipt({ hash, timeout: 45_000 });
        if (rc.status !== 'success') throw new ChainError({ name: 'Reverted', message: 'The transaction reverted on-chain.' });
      }
      return hash;
    } catch (err) {
      lastErr = err;
      const msg = String(err?.details || err?.shortMessage || err?.message || '');
      if (!/nonce|replacement|already known|underpriced/i.test(msg)) break;
      await new Promise((r) => setTimeout(r, 250 + Math.random() * 750 * (attempt + 1)));
    }
  }
  if (lastErr instanceof ChainError) throw lastErr;
  throw new ChainError({ name: 'SendFailed', message: lastErr?.shortMessage || 'Could not send the transaction.' }, 502);
}

/**
 * Submit an owner-signed call through a ShiftWallet. `auth` is a browser
 * WebAuthn assertion; `signature` is a local-key signature (guests).
 */
export async function relay({ wallet, target, data, auth, signature, ip }) {
  if (!isAddress(wallet)) throw new ChainError({ name: 'BadWallet', message: 'Unknown wallet.' }, 400);
  const call = inspectCall(target, data);
  await checkRateLimit(wallet, ip);
  const tx = auth
    ? { address: getAddress(wallet), abi: walletAbi, functionName: 'execute', args: [getAddress(target), data, encodeAssertion(auth)] }
    : { address: getAddress(wallet), abi: walletAbi, functionName: 'executeWithKey', args: [getAddress(target), data, signature] };
  const hash = await send(relayer(), tx);
  await logRelay(wallet, ip, call.fn, hash);
  await syncChain().catch(() => {});
  return { hash, fn: call.fn, url: txUrl(hash) };
}

/** Run a call as if `from` sent it, and return the contract's verdict. Costs nothing. */
export async function simulateAs(from, kind, fn, args) {
  const abi = kind === 'token' ? tokenAbi : escrowAbi;
  const address = kind === 'token' ? ADDR.token : ADDR.escrow;
  try {
    await pub.simulateContract({ address, abi, functionName: fn, args, account: from });
    return { ok: true };
  } catch (err) {
    return { ok: false, ...explainRevert(err) };
  }
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------
export async function employerState(address) {
  const [registered, balance, locked] = await pub.readContract({ address: ADDR.escrow, abi: escrowAbi, functionName: 'employers', args: [address] });
  return { registered, balance: balance.toString(), locked: locked.toString() };
}

export async function tokenBalance(address) {
  return (await pub.readContract({ address: ADDR.token, abi: tokenAbi, functionName: 'balanceOf', args: [address] })).toString();
}

export async function allowance(owner) {
  return pub.readContract({ address: ADDR.token, abi: tokenAbi, functionName: 'allowance', args: [owner, ADDR.escrow] });
}

export async function readShift(id) {
  return pub.readContract({ address: ADDR.escrow, abi: escrowAbi, functionName: 'getShift', args: [BigInt(id)] });
}

export async function minRate(province) {
  return (await pub.readContract({ address: ADDR.escrow, abi: escrowAbi, functionName: 'minHourlyRate', args: [Number(province)] })).toString();
}

export const reasonHash = (text) => keccak256(toHex(String(text)));
export { parseEther, getAddress, isAddress, zeroAddress };

// ---------------------------------------------------------------------------
// Sync job: copy contract events into the database. The chain always wins:
// every shift an event touches is re-read from the contract and overwritten.
// ---------------------------------------------------------------------------
const TX_COLUMN = {
  ShiftCreated: 'created_tx', CheckedIn: 'check_in_tx', CheckedOut: 'check_out_tx',
  Released: 'release_tx', Resolved: 'release_tx', Disputed: 'dispute_tx',
};
const ts = (n) => (Number(n) ? new Date(Number(n) * 1000).toISOString() : null);

export async function upsertShift(id) {
  const s = await readShift(id);
  const sql = db();
  const status = STATUS[Number(s.status)];
  const isDemo = lc(s.employer) === lc(ADDR.demoEmployer);
  await sql`
    INSERT INTO chain_shifts (shift_id, employer, worker, site_id, starts_at, ends_at, rate, locked, payable,
      status, check_in, check_out, dispute_ends, flagged, is_demo, updated_at)
    VALUES (${Number(id)}, ${lc(s.employer)}, ${lc(s.worker)}, ${Number(s.siteId)}, ${ts(s.start)}, ${ts(s.end)},
      ${s.rate.toString()}, ${s.locked.toString()}, ${s.payable_.toString()}, ${status}, ${ts(s.checkIn)},
      ${ts(s.checkOut)}, ${ts(s.disputeEnds)}, ${s.flagged}, ${isDemo}, now())
    ON CONFLICT (shift_id) DO UPDATE SET
      payable = EXCLUDED.payable, status = EXCLUDED.status, check_in = EXCLUDED.check_in,
      check_out = EXCLUDED.check_out, dispute_ends = EXCLUDED.dispute_ends, flagged = EXCLUDED.flagged,
      updated_at = now()`;
}

async function setTx(id, txCol, txHash) {
  const sql = db();
  // column comes from the fixed TX_COLUMN map, never from input
  if (txCol === 'created_tx') await sql`UPDATE chain_shifts SET created_tx = ${txHash} WHERE shift_id = ${id}`;
  if (txCol === 'check_in_tx') await sql`UPDATE chain_shifts SET check_in_tx = ${txHash} WHERE shift_id = ${id}`;
  if (txCol === 'check_out_tx') await sql`UPDATE chain_shifts SET check_out_tx = ${txHash} WHERE shift_id = ${id}`;
  if (txCol === 'release_tx') await sql`UPDATE chain_shifts SET release_tx = ${txHash} WHERE shift_id = ${id}`;
  if (txCol === 'dispute_tx') await sql`UPDATE chain_shifts SET dispute_tx = ${txHash} WHERE shift_id = ${id}`;
}

// One sync at a time per instance. A caller that arrives while a sync is
// running waits for it and then runs its own, so a block it just mined is
// never missed by joining a sync that started earlier.
let syncTail = Promise.resolve();
export function syncChain() {
  const run = syncTail.catch(() => {}).then(() => doSync());
  syncTail = run;
  return run;
}

async function doSync() {
  const sql = db();
  const key = `escrow:${lc(ADDR.escrow)}`;
  const [row] = await sql`SELECT last_block FROM chain_sync WHERE key = ${key}`;
  let from = BigInt(row ? Number(row.last_block) + 1 : DEPLOYMENT.startBlock);
  const latest = await pub.getBlockNumber();
  let processed = 0;
  while (from <= latest) {
    const to = from + 1999n > latest ? latest : from + 1999n;
    const logs = await pub.getLogs({ address: ADDR.escrow, fromBlock: from, toBlock: to });
    const touched = new Map();
    for (const log of logs) {
      let ev;
      try { ev = decodeEventLog({ abi: escrowAbi, data: log.data, topics: log.topics }); } catch { continue; }
      const args = JSON.parse(JSON.stringify(ev.args, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
      const shiftId = args.shiftId != null ? Number(args.shiftId) : null;
      await sql`
        INSERT INTO chain_events (tx_hash, log_index, block_number, name, args, shift_id)
        VALUES (${log.transactionHash}, ${Number(log.logIndex)}, ${Number(log.blockNumber)}, ${ev.eventName},
          ${JSON.stringify(args)}::jsonb, ${shiftId})
        ON CONFLICT DO NOTHING`;
      if (shiftId != null) {
        const list = touched.get(shiftId) || [];
        list.push([TX_COLUMN[ev.eventName], log.transactionHash]);
        touched.set(shiftId, list);
      }
      if (ev.eventName === 'SiteAdded') {
        await sql`
          INSERT INTO chain_sites (site_id, name, province, signer, employer, geo_hash, is_demo)
          VALUES (${Number(args.siteId)}, ${'Site ' + args.siteId}, ${Number(args.province)}, ${lc(args.signer)},
            ${lc(args.employer)}, ${args.geoHash}, ${lc(args.employer) === lc(ADDR.demoEmployer)})
          ON CONFLICT (site_id) DO UPDATE SET signer = EXCLUDED.signer, employer = EXCLUDED.employer`;
      }
      processed++;
    }
    for (const [id, txs] of touched) {
      await upsertShift(id);
      for (const [col, hash] of txs) if (col) await setTx(id, col, hash);
    }
    await sql`
      INSERT INTO chain_sync (key, last_block, updated_at) VALUES (${key}, ${Number(to)}, now())
      ON CONFLICT (key) DO UPDATE SET last_block = EXCLUDED.last_block, updated_at = now()`;
    from = to + 1n;
  }
  return { processed, latest: Number(latest) };
}

export { escrowAbi, tokenAbi, walletAbi, factoryAbi, parseEther as rupeesToWei };
