// Payday Panic chain client: the guest's browser key, a background job queue
// for real transactions, and the ledger the HUD shows.
//
// The game never waits on the chain. Every call goes into a queue that runs
// in the background; if the API or chain is down, jobs stay queued (also across
// reloads) and the HUD says "offline – will sync".
import { generatePrivateKey, privateKeyToAccount, getAddress } from '/js/vendor/chain.js';

const LS = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: memory only */ } },
};

const listeners = new Set();
export const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (type, data) => { for (const fn of listeners) { try { fn(type, data); } catch (e) { console.error(e); } } };

export const G = {
  cfg: LS.get('pp_cfg'),
  account: null,
  owner: null,
  player: LS.get('pp_player'),
  balance: LS.get('pp_balance', 0),
  shifts: [],
  online: null, // null = unknown, true, false
  offlineReason: '',
  queue: LS.get('pp_queue', []),
  runs: LS.get('pp_runs', {}),
  ledger: LS.get('pp_ledger', []),
  chainOffset: 0,
  busy: false,
  partyId: null,
};

const save = () => {
  LS.set('pp_queue', G.queue);
  LS.set('pp_runs', G.runs);
  LS.set('pp_ledger', G.ledger.slice(0, 60));
  LS.set('pp_player', G.player);
  LS.set('pp_balance', G.balance);
};

// ------------------------------------------------------------------ key + auth
function loadKey() {
  let pk = LS.get('pp_guest_key');
  if (!pk || !/^0x[0-9a-f]{64}$/i.test(pk)) {
    pk = generatePrivateKey();
    LS.set('pp_guest_key', pk);
  }
  G.account = privateKeyToAccount(pk);
  G.owner = G.account.address;
  if (G.player && G.player.owner && G.player.owner !== G.owner) G.player = null;
}

let auth = null;
async function authHeaders() {
  const ts = Math.floor(Date.now() / 1000);
  if (!auth || ts - auth.ts > 3 * 3600) {
    const sig = await G.account.signMessage({ message: `Payday Panic guest ${getAddress(G.owner)} ${ts}` });
    auth = { ts, h: { 'x-guest-owner': G.owner, 'x-guest-ts': String(ts), 'x-guest-sig': sig } };
  }
  return auth.h;
}

class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `HTTP ${status}`);
    this.status = status;
    this.reason = body?.reason || null;
    this.offline = status === 0 || status >= 500;
  }
}

export async function api(path, body) {
  let r;
  try {
    r = await fetch(`/api/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(await authHeaders()) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, { error: 'No connection' });
  }
  let j = {};
  try { j = await r.json(); } catch { /* not json */ }
  if (!r.ok) throw new ApiError(r.status, j);
  return j;
}

function setOnline(v, reason = '') {
  if (G.online !== v || G.offlineReason !== reason) {
    G.online = v;
    G.offlineReason = reason;
    emit('status');
  }
}

// ------------------------------------------------------------------ ledger
const uid = () => Math.random().toString(36).slice(2, 10);
function ledgerAdd(entry) {
  const e = { id: uid(), at: Date.now(), state: 'queued', ...entry };
  G.ledger.unshift(e);
  G.ledger = G.ledger.slice(0, 60);
  save();
  emit('ledger');
  return e.id;
}
function ledgerSet(id, patch) {
  const e = G.ledger.find((x) => x.id === id);
  if (e) Object.assign(e, patch);
  save();
  emit('ledger');
}
export const txLink = (hash) => (G.cfg?.explorer && hash ? `${G.cfg.explorer}/tx/${hash}` : null);
export const shortHash = (h) => (h ? `${h.slice(0, 6)}…${h.slice(-4)}` : '');

// ------------------------------------------------------------------ queue
function enqueue(job) {
  const j = { id: uid(), tries: 0, notBefore: 0, ...job };
  G.queue.push(j);
  save();
  emit('queue');
  kick();
  return j;
}

/** Runs are one level attempt (or one party shift) and hold its shift id once created. */
export function newRun(level, extra = {}) {
  const key = uid();
  G.runs[key] = { key, level, shiftId: null, createdAt: Date.now(), ...extra };
  save();
  return key;
}

function ready(job, now) {
  if (job.notBefore && job.notBefore > now) return false;
  if (job.hold && job.hold > now) return false;
  if (job.run) {
    const run = G.runs[job.run];
    if (!run) return false;
    if (job.t !== 'level' && run.shiftId == null) return false;
    // keep each run's jobs in order
    const first = G.queue.find((q) => q.run === job.run);
    if (first && first.id !== job.id) return false;
  }
  return true;
}

let timer = null;
function kick(delay = 0) {
  clearTimeout(timer);
  timer = setTimeout(pump, delay);
}

async function pump() {
  if (G.busy) return;
  const now = Date.now();
  const job = G.queue.find((j) => ready(j, now));
  if (!job) {
    const next = G.queue.map((j) => Math.max(j.notBefore || 0, j.hold || 0)).filter((t) => t > now).sort((a, b) => a - b)[0];
    kick(next ? Math.min(next - now + 50, 5000) : 2000);
    return;
  }
  G.busy = true;
  emit('queue');
  try {
    await runJob(job);
    G.queue = G.queue.filter((j) => j.id !== job.id);
    setOnline(true);
  } catch (err) {
    if (err instanceof ApiError && (err.offline || err.status === 429)) {
      job.tries++;
      job.notBefore = Date.now() + Math.min(30000, 3000 * job.tries);
      setOnline(false, err.reason?.name === 'OnchainOff' ? 'on-chain mode off' : err.status === 429 ? 'rate limited' : 'offline');
      if (job.ledger) ledgerSet(job.ledger, { state: 'queued', note: 'offline – will sync' });
    } else {
      // The contract (or the server) said no: drop the job, show why.
      G.queue = G.queue.filter((j) => j.id !== job.id);
      const reason = err.reason || { name: 'Error', message: err.message };
      const benign = handleBenign(job, reason);
      if (!benign && job.ledger) ledgerSet(job.ledger, { state: 'failed', note: `${reason.name}: ${reason.message}` });
      if (!benign) emit('error', { job, reason });
      if (job.t === 'trick') emit('trick', { level: job.level, run: job.run, error: reason });
    }
  } finally {
    G.busy = false;
    save();
    emit('queue');
    kick(50);
  }
}

function handleBenign(job, reason) {
  // Someone (the relayer fallback) already released it, or a duplicate check-in.
  if (job.t === 'release' && reason.name === 'WrongStatus') {
    if (job.ledger) ledgerSet(job.ledger, { state: 'done', note: 'already paid out' });
    refresh();
    return true;
  }
  return false;
}

async function runJob(job) {
  if (job.ledger) ledgerSet(job.ledger, { state: 'sending', note: '' });
  if (job.t === 'guest') {
    const out = await api('game/guest', { name: job.name, partyId: job.partyId || null });
    G.player = { ...out.player, owner: G.owner };
    if (job.ledger && out.created) ledgerSet(job.ledger, { state: 'done', hash: out.player.walletTx, label: 'Wallet created' });
    else if (job.ledger) ledgerSet(job.ledger, { state: 'done', note: 'welcome back', hash: out.player.walletTx });
    if (out.created && out.player.linkTx) ledgerAdd({ label: 'Linked to employer', sub: 'addWorker', state: 'done', hash: out.player.linkTx });
    emit('player');
    return;
  }
  if (job.t === 'level') {
    const out = await api('game/level', { level: job.level });
    const run = G.runs[job.run];
    run.shiftId = out.shiftId;
    run.locked = out.locked;
    run.end = out.end;
    ledgerSet(job.ledger, { state: 'done', hash: out.hash, amount: out.locked, sub: `createShift #${out.shiftId}` });
    emit('tx', { kind: 'lock', run: job.run, out });
    return;
  }
  if (job.t === 'act') {
    const run = G.runs[job.run];
    let qr = job.qr;
    if (!qr) {
      const proof = await api('game/proof');
      qr = proof.qr;
      job.qr = qr;
    }
    const prep = await api('game/prepare', { action: job.action, shiftId: run.shiftId, qr, lat: job.lat, lng: job.lng, accuracy: job.accuracy });
    const signature = await G.account.signMessage({ message: { raw: prep.digest } });
    const out = await api('game/submit', { target: prep.target, data: prep.data, signature });
    const landedAt = Math.floor(Date.now() / 1000);
    if (out.blockTime) G.chainOffset = out.blockTime - Date.now() / 1000;
    run[job.action] = out.hash;
    if (out.shift) run.shift = out.shift;
    const siteTime = Number(qr.split('|')[2]);
    ledgerSet(job.ledger, {
      state: 'done', hash: out.hash,
      amount: job.action === 'checkOut' ? out.shift?.payable : null,
      sub: `${job.action} #${run.shiftId}`,
      siteTime, landedAt,
    });
    emit('tx', { kind: job.action, run: job.run, out, siteTime });
    if (job.action === 'checkOut' && out.shift?.disputeEnds) scheduleRelease(out.shift.id, out.shift.disputeEnds, run.level);
    refresh();
    return;
  }
  if (job.t === 'release') {
    const out = await api('game/prepare', { action: 'release', shiftId: job.shiftId });
    const signature = await G.account.signMessage({ message: { raw: out.digest } });
    const sent = await api('game/submit', { target: out.target, data: out.data, signature });
    ledgerSet(job.ledger, { state: 'done', hash: sent.hash, amount: sent.shift?.payable, sub: `release #${job.shiftId}` });
    emit('tx', { kind: 'release', shiftId: job.shiftId, out: sent });
    refresh();
    return;
  }
  if (job.t === 'trick') {
    const run = G.runs[job.run];
    const out = await api('game/trick', { level: job.level, shiftId: run?.shiftId ?? null });
    emit('trick', { level: job.level, run: job.run, out });
  }
}

function scheduleRelease(shiftId, disputeEnds, level) {
  if (G.queue.some((j) => j.t === 'release' && j.shiftId === shiftId)) return;
  const wallAt = (disputeEnds - G.chainOffset) * 1000 + 1500;
  const ledger = ledgerAdd({ label: 'Pay released', sub: `release #${shiftId}`, level, state: 'waiting', note: 'after the 2-min dispute window', releaseAt: wallAt });
  enqueue({ t: 'release', shiftId, notBefore: wallAt, ledger });
}

// ------------------------------------------------------------------ public API
const LEVEL_LABEL = { 1: 'L1 Kiln', 2: 'L2 Karachi', 3: 'L3 Factory', 4: 'L4 Village' };

export function ensurePlayer(name, partyId = null) {
  if (G.player?.address && !partyId) return;
  if (G.queue.some((j) => j.t === 'guest')) return;
  const ledger = G.player?.address ? null : ledgerAdd({ label: 'Guest wallet', sub: 'ShiftWallet', state: 'queued' });
  enqueue({ t: 'guest', name, partyId, ledger });
}

/** Level start: the demo employer locks this level's pay in escrow. */
export function startLevel(level) {
  const run = newRun(level);
  const ledger = ledgerAdd({ label: 'Pay locked', level, tag: LEVEL_LABEL[level], sub: 'createShift', state: 'queued' });
  enqueue({ t: 'level', run, level, ledger });
  return run;
}

/**
 * Scan the site QR (solo: the game's site proof). The proof is fetched NOW so
 * the site time is the moment you stood at the clock; `holdMs` keeps it on the
 * phone first (no signal), then it is submitted with that earlier time.
 */
export async function clock(runKey, action, { holdMs = 0, qr = null, geo = null } = {}) {
  const run = G.runs[runKey];
  const label = action === 'checkIn' ? 'Clocked in' : 'Clocked out';
  const ledger = ledgerAdd({ label, level: run?.level, tag: LEVEL_LABEL[run?.level], sub: action, state: holdMs ? 'held' : 'queued', note: holdMs ? 'no signal – proof saved on phone' : '' });
  let proof = qr;
  if (!proof) {
    try { proof = (await api('game/proof')).qr; } catch { proof = null; }
  }
  const siteTime = proof ? Number(proof.split('|')[2]) : null;
  if (siteTime) ledgerSet(ledger, { siteTime });
  enqueue({ t: 'act', run: runKey, action, qr: proof, hold: holdMs ? Date.now() + holdMs : 0, ledger, ...(geo || {}) });
  return { siteTime };
}

export function trick(runKey, level) {
  enqueue({ t: 'trick', run: runKey, level });
}

export function pendingCount() {
  return G.queue.filter((j) => j.t !== 'trick').length;
}

let refreshing = null;
export function refresh() {
  refreshing ??= (async () => {
    if (!G.player?.address) return;
    try {
      const me = await api(G.partyId ? `game/me?party=${encodeURIComponent(G.partyId)}` : 'game/me');
      if (!me.player) return;
      G.chainOffset = me.chainNow - Date.now() / 1000;
      const before = G.balance;
      G.balance = me.balance;
      G.shifts = me.shifts;
      setOnline(true);
      for (const s of me.shifts) {
        if (s.releaseDue && !G.queue.some((j) => j.t === 'release' && j.shiftId === s.id)) {
          const ledger = ledgerAdd({ label: 'Pay released', sub: `release #${s.id}`, level: s.level, state: 'queued' });
          enqueue({ t: 'release', shiftId: s.id, ledger });
        }
        if (s.status === 'Paid' && s.tx.release) {
          // Mark any waiting release row as done (it may have been paid by the relayer fallback).
          const row = G.ledger.find((e) => e.sub === `release #${s.id}`);
          if (row && row.state !== 'done') ledgerSet(row.id, { state: 'done', hash: s.tx.release, amount: s.payable, note: '' });
          if (!row) ledgerAdd({ label: 'Pay released', sub: `release #${s.id}`, level: s.level, state: 'done', hash: s.tx.release, amount: s.payable, note: 'by relayer' });
        }
      }
      if (G.balance !== before) emit('balance', { before, after: G.balance });
      save();
      emit('shifts');
    } catch (err) {
      if (err.offline) setOnline(false, 'offline');
    } finally { refreshing = null; }
  })();
  return refreshing;
}

/** Shifts left checked-in by a closed tab get clocked out now. */
function resumeAbandoned() {
  const active = new Set(Object.values(G.runs).map((r) => r.shiftId));
  for (const s of G.shifts) {
    if (s.status === 'CheckedIn' && !s.partyId && !G.queue.some((j) => G.runs[j.run]?.shiftId === s.id)) {
      const run = newRun(s.level, { shiftId: s.id, resumed: true });
      if (active.has(s.id)) { /* still tracked */ }
      clock(run, 'checkOut');
    }
  }
}

export async function init({ partyId = null } = {}) {
  G.partyId = partyId;
  loadKey();
  try {
    const r = await fetch('/api/game/config');
    if (r.ok) { G.cfg = await r.json(); LS.set('pp_cfg', G.cfg); setOnline(Boolean(G.cfg.onchain), G.cfg.onchain ? '' : 'on-chain mode off'); }
    else setOnline(false, 'offline');
  } catch { setOnline(false, 'offline'); }
  // Drop jobs for a different deployment (e.g. the local chain was redeployed).
  const escrow = G.cfg?.contracts?.escrow;
  if (escrow && LS.get('pp_escrow') !== escrow) {
    G.queue = []; G.runs = {}; G.ledger = []; G.player = null; G.balance = 0;
    LS.set('pp_escrow', escrow);
    save();
  }
  if (!partyId) ensurePlayer(null);
  await refresh();
  if (!partyId) resumeAbandoned();
  setInterval(() => { if (document.visibilityState !== 'hidden') refresh(); }, 5000);
  kick(10);
  emit('status');
}
