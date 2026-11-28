/**
 * Payday Panic: the solo arcade game (/play) and party mode (/party).
 *
 * Every clock-in, clock-out and payout here is a real transaction on the
 * ShiftProof contracts:
 *   - the DEMO employer (a separate pre-funded account) links guests and locks
 *     each shift's pay in escrow;
 *   - guests sign their own checkIn / checkOut / release in the browser with a
 *     local key, and the relayer submits them through the guest's ShiftWallet;
 *   - boss "tricks" are dry runs (eth_call) that return the contract's real
 *     custom error. They are never sent and cost no gas.
 *
 * Scope guard: these routes only ever act as the demo employer, on demo sites,
 * for guest wallets created here. Every shift id is checked against
 * game_shifts AND the chain (employer must be the demo employer).
 */
import { ok, badRequest, json, readBody, query, clientIp, methodNotAllowed } from '../_lib/http.js';
import { db } from '../_lib/db.js';
import {
  ONCHAIN, publicConfig, ChainError, encodeCall, inspectCall, walletDigest, relay, tokenBalance,
  getAddress, isAddress, readShift, upsertShift, pub, simulateAs,
} from '../_lib/chain/index.js';
import { parseSiteQr } from './chain.js';
import {
  ADDR, DEPLOYMENT, GAME_RATE_RS, LEVEL_SHIFT_SECONDS, MAX_PARTY_GUESTS, TRICKS, guestAuth, playerByOwner, ensureGuest,
  gameSite, gameProof, addPartySite, createGuestShift, guestShift, shiftView, releaseDemo, chainNow, rupees, txUrl, lc,
  syncChain, cleanName,
} from '../_lib/game/index.js';
import { keccak256, toHex } from 'viem';

function fail(res, err) {
  if (err instanceof ChainError) return json(res, err.status, { error: err.message, reason: err.info });
  console.error(err);
  const msg = String(err?.shortMessage || err?.message || '');
  if (/fetch failed|ECONNREFUSED|timed out|HTTP request failed/i.test(msg)) {
    return json(res, 503, { error: 'The chain is unreachable right now.', reason: { name: 'ChainOffline', message: 'The chain is unreachable right now.' } });
  }
  return json(res, 500, { error: 'Something went wrong on our side.' });
}

const needOnchain = (res) => {
  if (!ONCHAIN) { json(res, 503, { error: 'On-chain mode is off on this deployment.', reason: { name: 'OnchainOff', message: 'On-chain mode is off.' } }); return false; }
  return true;
};

const short = (h) => (h && h.length > 12 ? `${h.slice(0, 6)}…${h.slice(-4)}` : h || null);
const LEVEL_NAMES = ['Brick kiln', 'Karachi site', 'Factory', 'Village road'];

let lastSync = 0;
async function syncSoon(minGapMs = 1500) {
  if (Date.now() - lastSync < minGapMs) return;
  lastSync = Date.now();
  await syncChain().catch(() => {});
}

async function requireGuest(req, res) {
  try {
    const owner = await guestAuth(req);
    const player = await playerByOwner(owner);
    return { owner, player };
  } catch (err) { fail(res, err); return null; }
}

// =========================================================================
// SOLO GAME
// =========================================================================

/** GET game/config — chain info + game constants. Public. */
export async function gameConfig(req, res) {
  const cfg = publicConfig();
  return ok(res, {
    ...cfg,
    rate: GAME_RATE_RS,
    minRate: DEPLOYMENT.provinces.find((p) => p.id === 2)?.hourly,
    levelShiftSeconds: LEVEL_SHIFT_SECONDS,
    maxPartyGuests: MAX_PARTY_GUESTS,
  });
}

/** POST game/guest { name?, partyId? } — deploy + link the guest's wallet. */
export async function guest(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  if (!needOnchain(res)) return;
  const g = await requireGuest(req, res);
  if (!g) return;
  const body = await readBody(req);
  try {
    let partyId = null;
    if (body.partyId) {
      const [p] = await db()`SELECT * FROM party_sessions WHERE id = ${String(body.partyId)} AND escrow = ${lc(ADDR.escrow)}`;
      if (!p) return badRequest(res, 'That party does not exist.');
      partyId = p.id;
    }
    const { player, created } = await ensureGuest({ owner: g.owner, name: body.name, ip: clientIp(req), partyId });
    return ok(res, { player: playerView(player), created });
  } catch (err) { return fail(res, err); }
}

function playerView(p) {
  return p && {
    address: p.address, name: p.name,
    walletTx: p.wallet_tx, walletUrl: txUrl(p.wallet_tx),
    linkTx: p.link_tx && p.link_tx !== 'linked' ? p.link_tx : null,
    linkUrl: p.link_tx && p.link_tx !== 'linked' ? txUrl(p.link_tx) : null,
  };
}

async function shiftsFor(address, { partyId } = {}) {
  const sql = db();
  const rows = partyId
    ? await sql`SELECT cs.*, g.shift_id AS gid, g.level AS glevel, g.party_id AS gparty, g.created_tx AS gcreated FROM game_shifts g LEFT JOIN chain_shifts cs ON cs.shift_id = g.shift_id
        WHERE g.address = ${address} AND g.escrow = ${lc(ADDR.escrow)} AND g.party_id = ${partyId} ORDER BY g.shift_id DESC LIMIT 5`
    : await sql`SELECT cs.*, g.shift_id AS gid, g.level AS glevel, g.party_id AS gparty, g.created_tx AS gcreated FROM game_shifts g LEFT JOIN chain_shifts cs ON cs.shift_id = g.shift_id
        WHERE g.address = ${address} AND g.escrow = ${lc(ADDR.escrow)} ORDER BY g.shift_id DESC LIMIT 16`;
  return rows.map((r) => ({
    id: Number(r.gid), level: r.glevel, partyId: r.gparty,
    status: r.status || 'Scheduled',
    locked: r.locked != null ? rupees(r.locked) : null,
    payable: r.payable != null ? rupees(r.payable) : null,
    start: r.starts_at, end: r.ends_at, checkIn: r.check_in, checkOut: r.check_out,
    disputeEnds: r.dispute_ends ? Math.floor(new Date(r.dispute_ends).getTime() / 1000) : null,
    tx: {
      created: r.created_tx || r.gcreated, checkIn: r.check_in_tx, checkOut: r.check_out_tx, release: r.release_tx,
    },
  }));
}

/** GET game/me — the guest's wallet, tPKR balance and game shifts (with real tx hashes). */
export async function gameMe(req, res) {
  if (!needOnchain(res)) return;
  const g = await requireGuest(req, res);
  if (!g) return;
  if (!g.player) return ok(res, { player: null });
  try {
    await syncSoon();
    const q = query(req);
    let shifts = await shiftsFor(g.player.address, { partyId: q.party || null });
    const now = await chainNow();
    // Fallback payout: the guest's own browser normally signs `release`; if it
    // hasn't 30 s after the window closed (tab closed, offline), the relayer
    // does it. Anyone may call release.
    const due = shifts.filter((s) => s.status === 'CheckedOut' && s.disputeEnds && s.disputeEnds + 30 <= now).map((s) => s.id);
    if (due.length) {
      await releaseDemo(due);
    }
    const balance = await tokenBalance(getAddress(g.player.address));
    shifts = shifts.map((s) => ({ ...s, releaseDue: s.status === 'CheckedOut' && s.disputeEnds != null && s.disputeEnds <= now }));
    return ok(res, { player: playerView(g.player), balance: rupees(balance), chainNow: now, shifts });
  } catch (err) { return fail(res, err); }
}

/** POST game/level { level } — the demo employer locks this level's pay in escrow. */
export async function gameLevel(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  if (!needOnchain(res)) return;
  const g = await requireGuest(req, res);
  if (!g) return;
  if (!g.player) return badRequest(res, 'Create your guest wallet first.');
  const { level } = await readBody(req);
  const lvl = Number(level);
  if (!Number.isInteger(lvl) || lvl < 1 || lvl > 4) return badRequest(res, 'Unknown level.');
  try {
    const sql = db();
    const [r] = await sql`SELECT count(*)::int AS hour, count(*) FILTER (WHERE created_at > now() - interval '10 seconds')::int AS recent
      FROM game_shifts WHERE address = ${g.player.address} AND created_at > now() - interval '1 hour'`;
    if (r.recent >= 1 || r.hour >= 24) throw new ChainError({ name: 'RateLimited', message: 'Slow down — the boss can only lock so many shifts.' }, 429);
    const { siteId } = await gameSite();
    const start = Math.floor(Date.now() / 1000);
    const shift = await createGuestShift({ address: g.player.address, siteId, start, end: start + LEVEL_SHIFT_SECONDS, level: lvl });
    return ok(res, { ...shift, siteId, level: lvl, levelName: LEVEL_NAMES[lvl - 1] });
  } catch (err) { return fail(res, err); }
}

/** GET game/proof — a signed site proof for the solo game site (see gameSite()). */
export async function gameProofRoute(req, res) {
  if (!needOnchain(res)) return;
  const g = await requireGuest(req, res);
  if (!g) return;
  try { return ok(res, await gameProof()); } catch (err) { return fail(res, err); }
}

function hav(lat1, lng1, lat2, lng2) {
  const R = 6371000, r = (d) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
const geoHashOf = (lat, lng) => (lat == null || lng == null ? '0x' + '0'.repeat(64)
  : keccak256(toHex(`${Number(lat).toFixed(3)},${Number(lng).toFixed(3)}`)));

/**
 * POST game/prepare { action: checkIn|checkOut|release, shiftId, qr?, lat?, lng?, accuracy? }
 * → { target, data, digest } for the browser key to sign.
 */
export async function gamePrepare(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  if (!needOnchain(res)) return;
  const g = await requireGuest(req, res);
  if (!g) return;
  if (!g.player) return badRequest(res, 'Create your guest wallet first.');
  const p = await readBody(req);
  try {
    const { row, chain: s } = await guestShift(p.shiftId, g.player.address);
    const id = BigInt(row.shift_id);
    let call;
    const extra = {};
    if (p.action === 'release') {
      call = encodeCall('escrow', 'release', [id]);
    } else if (p.action === 'checkIn' || p.action === 'checkOut') {
      const qr = parseSiteQr(p.qr);
      if (!qr || qr.siteId !== Number(s.siteId)) throw new ChainError({ name: 'WrongSite', message: 'That QR code belongs to a different site.' }, 400);
      let geoOk;
      let geoHash;
      if (row.party_id) {
        // Party: compare the phone's location with where the presenter started the party.
        const [site] = await db()`SELECT lat, lng FROM chain_sites WHERE site_id = ${Number(s.siteId)} AND is_demo`;
        geoHash = geoHashOf(p.lat, p.lng);
        geoOk = false;
        if (site?.lat != null && p.lat != null && p.lng != null) {
          extra.distance = Math.round(hav(Number(p.lat), Number(p.lng), site.lat, site.lng));
          geoOk = extra.distance <= 300 + Math.min(Number(p.accuracy) || 0, 200);
        }
      } else {
        // Solo: the game itself is the site, so the location check is the
        // in-game one (the player stood at the time clock).
        geoHash = keccak256(toHex('payday-panic:game'));
        geoOk = true;
      }
      extra.geoOk = geoOk;
      extra.siteTime = qr.siteTime;
      call = encodeCall('escrow', p.action, [id, BigInt(qr.siteTime), qr.sig, geoHash, geoOk]);
    } else {
      return badRequest(res, 'Unknown action.');
    }
    const digest = await walletDigest(getAddress(g.player.address), call.target, call.data);
    return ok(res, { action: p.action, shiftId: Number(id), wallet: g.player.address, target: call.target, data: call.data, digest, extra });
  } catch (err) { return fail(res, err); }
}

/** POST game/submit { target, data, signature } — relayer submits the guest-signed call. */
export async function gameSubmit(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  if (!needOnchain(res)) return;
  const g = await requireGuest(req, res);
  if (!g) return;
  if (!g.player) return badRequest(res, 'Create your guest wallet first.');
  const b = await readBody(req);
  try {
    const call = inspectCall(b.target, b.data);
    if (call.kind !== 'escrow' || !['checkIn', 'checkOut', 'release'].includes(call.fn)) {
      throw new ChainError({ name: 'NotSponsored', message: 'Guests can only clock in, clock out and release.' }, 403);
    }
    await guestShift(call.args[0], g.player.address);
    if (typeof b.signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(b.signature)) return badRequest(res, 'Bad signature.');
    const out = await relay({ wallet: g.player.address, target: b.target, data: b.data, signature: b.signature, ip: clientIp(req) });
    await upsertShift(call.args[0]).catch(() => {});
    const s = shiftView(await readShift(call.args[0]), call.args[0]);
    let block = null;
    let blockTime = null;
    try {
      const rc = await pub.getTransactionReceipt({ hash: out.hash });
      block = Number(rc.blockNumber);
      blockTime = Number((await pub.getBlock({ blockNumber: rc.blockNumber })).timestamp);
    } catch { /* optional */ }
    return ok(res, { ...out, short: short(out.hash), shift: s, block, blockTime });
  } catch (err) { return fail(res, err); }
}

/** POST game/trick { level, shiftId } — the level's boss trick, as a dry run. */
export async function gameTrick(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  if (!needOnchain(res)) return;
  const g = await requireGuest(req, res);
  if (!g) return;
  if (!g.player) return badRequest(res, 'Create your guest wallet first.');
  const { level, shiftId } = await readBody(req);
  try {
    const { siteId } = await gameSite();
    let shift = null;
    if (shiftId != null) {
      const { chain: s } = await guestShift(shiftId, g.player.address);
      shift = { ...shiftView(s, shiftId), worker: g.player.address };
    }
    const lvl = Number(level);
    let out;
    if (lvl === 1) out = await TRICKS.forge.run({ shift });
    else if (lvl === 2) {
      // The thekedar vanishes. release() has no employer check: the only
      // thing between the worker and the pay is the dispute-window clock.
      if (!shift) out = null;
      else {
        const stranger = '0x000000000000000000000000000000000000dEaD';
        const r = await simulateAs(stranger, 'escrow', 'release', [BigInt(shift.id)]);
        out = {
          call: `release(shift #${shift.id}) sent by a stranger — no employer signature`,
          result: r,
          why: 'release() has no employer check. Once the 2-minute dispute window passes, anyone can pay you — the boss disappearing changes nothing.',
        };
      }
    } else if (lvl === 3) out = await TRICKS.halfwage.run({ worker: g.player.address, siteId });
    else if (lvl === 4) {
      out = {
        call: 'checkOut queued offline — submitted later with the earlier site time',
        result: { ok: true, name: 'OfflineProof', message: 'The site proof is valid for 12 hours. The contract records the time the site signed, not when the signal came back.' },
        why: 'No signal is no excuse: the proof is saved on the phone and syncs later.',
      };
    } else return badRequest(res, 'Unknown level.');
    if (!out) return badRequest(res, 'Start the level first.');
    return ok(res, out);
  } catch (err) { return fail(res, err); }
}

// =========================================================================
// PARTY MODE
// =========================================================================
function passOk(req, res) {
  const pass = process.env.PARTY_PASSCODE;
  if (!pass || String(req.headers['x-party-passcode'] || '') !== pass) {
    json(res, 401, { error: 'Party passcode required.' });
    return false;
  }
  return true;
}

const newId = () => {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return s;
};

async function getParty(id) {
  const [p] = await db()`SELECT * FROM party_sessions WHERE id = ${String(id || '')} AND escrow = ${lc(ADDR.escrow)}`;
  return p || null;
}

function partyView(p) {
  const now = Date.now();
  const starts = new Date(p.starts_at).getTime();
  const ends = new Date(p.ends_at).getTime();
  let phase = p.state;
  if (p.state === 'live') phase = now < starts ? 'lobby' : now < ends && !p.checkout_at ? 'shift' : 'checkout';
  return {
    id: p.id, siteId: p.site_id, signer: p.signer, siteTx: p.site_tx, siteUrl: txUrl(p.site_tx),
    startsAt: p.starts_at, endsAt: p.ends_at, checkoutAt: p.checkout_at, state: p.state, phase,
    maxGuests: p.max_guests, serverNow: new Date().toISOString(),
  };
}

/** POST party/verify — check the presenter passcode. */
export async function partyVerify(req, res) {
  if (!passOk(req, res)) return;
  return ok(res, { ok: true });
}

/**
 * POST party/start { signer, lobbyMinutes?, minutes?, lat?, lng? } (passcode)
 * The presenter's browser made the site key; only its address arrives here.
 */
export async function partyStart(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  if (!passOk(req, res) || !needOnchain(res)) return;
  const b = await readBody(req);
  if (!isAddress(b.signer || '')) return badRequest(res, 'The site device key is missing.');
  const lobby = Math.max(0, Math.min(15, Number(b.lobbyMinutes ?? 1)));
  const minutes = Math.max(1, Math.min(60, Number(b.minutes) || 5));
  try {
    const { siteId, hash } = await addPartySite(b.signer);
    await syncChain().catch(() => {});
    const sql = db();
    await sql`UPDATE chain_sites SET name = 'Payday Panic party', is_demo = true,
        lat = ${b.lat == null ? null : Number(b.lat)}, lng = ${b.lng == null ? null : Number(b.lng)}
      WHERE site_id = ${siteId} AND employer = ${lc(ADDR.demoEmployer)}`;
    const id = newId();
    const startsAt = new Date(Date.now() + lobby * 60_000);
    const endsAt = new Date(startsAt.getTime() + minutes * 60_000);
    await sql`INSERT INTO party_sessions (id, site_id, starts_at, ends_at, state, signer, escrow, site_tx, max_guests)
      VALUES (${id}, ${siteId}, ${startsAt.toISOString()}, ${endsAt.toISOString()}, 'live', ${lc(b.signer)}, ${lc(ADDR.escrow)}, ${hash}, ${MAX_PARTY_GUESTS})`;
    await sql`INSERT INTO game_log (party_id, kind, detail, tx_hash) VALUES (${id}, 'site', ${JSON.stringify({ siteId })}::jsonb, ${hash})`;
    return ok(res, { party: partyView(await getParty(id)) });
  } catch (err) { return fail(res, err); }
}

/** POST party/end { id } (passcode) — tell every phone to clock out now. */
export async function partyEnd(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  if (!passOk(req, res)) return;
  const { id } = await readBody(req);
  const p = await getParty(id);
  if (!p) return badRequest(res, 'Unknown party.');
  await db()`UPDATE party_sessions SET checkout_at = COALESCE(checkout_at, now()) WHERE id = ${p.id}`;
  await db()`INSERT INTO game_log (party_id, kind, detail) VALUES (${p.id}, 'end', '{}'::jsonb)`;
  return ok(res, { party: partyView(await getParty(p.id)) });
}

/** POST party/join { id, name? } — guest wallet + addWorker + createShift in the party window. */
export async function partyJoin(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  if (!needOnchain(res)) return;
  const g = await requireGuest(req, res);
  if (!g) return;
  const b = await readBody(req);
  try {
    const p = await getParty(b.id);
    if (!p) return badRequest(res, 'That party does not exist.');
    const sql = db();
    const ends = Math.floor(new Date(p.ends_at).getTime() / 1000);
    const nowS = Math.floor(Date.now() / 1000);
    if (p.checkout_at || nowS > ends - 20) return badRequest(res, 'This party shift has ended.');
    // Already in?
    if (g.player) {
      const [mine] = await sql`SELECT shift_id FROM game_shifts WHERE party_id = ${p.id} AND address = ${g.player.address}`;
      if (mine) {
        if (b.name && cleanName(b.name)) await ensureGuest({ owner: g.owner, name: b.name, ip: clientIp(req), partyId: p.id });
        return ok(res, { player: playerView(await playerByOwner(g.owner)), shiftId: Number(mine.shift_id), party: partyView(p), rejoined: true });
      }
    }
    const [c] = await sql`SELECT count(*)::int AS n FROM game_shifts WHERE party_id = ${p.id}`;
    if (c.n >= (p.max_guests || MAX_PARTY_GUESTS)) return json(res, 429, { error: 'The party is full.', reason: { name: 'PartyFull', message: 'The party is full.' } });

    const { player } = await ensureGuest({ owner: g.owner, name: b.name, ip: clientIp(req), partyId: p.id });
    const start = Math.max(nowS, Math.floor(new Date(p.starts_at).getTime() / 1000));
    const shift = await createGuestShift({ address: player.address, siteId: p.site_id, start, end: ends, partyId: p.id });
    await sql`INSERT INTO game_log (party_id, address, kind, detail, tx_hash)
      VALUES (${p.id}, ${player.address}, 'join', ${JSON.stringify({ name: player.name, shiftId: shift.shiftId, locked: shift.locked })}::jsonb, ${shift.hash})`;
    return ok(res, { player: playerView(player), shiftId: shift.shiftId, shift, party: partyView(p) });
  } catch (err) { return fail(res, err); }
}

/** GET party/me?id= — the phone's view: party phase + my shift + balance. */
export async function partyMe(req, res) {
  if (!needOnchain(res)) return;
  const g = await requireGuest(req, res);
  if (!g) return;
  try {
    const p = await getParty(query(req).id);
    if (!p) return badRequest(res, 'That party does not exist.');
    if (!g.player) return ok(res, { party: partyView(p), player: null });
    await syncSoon();
    const [shift] = await shiftsFor(g.player.address, { partyId: p.id });
    const balance = await tokenBalance(getAddress(g.player.address));
    const now = await chainNow();
    return ok(res, { party: partyView(p), player: playerView(g.player), shift: shift || null, balance: rupees(balance), chainNow: now });
  } catch (err) { return fail(res, err); }
}

let lastRelease = new Map();
/** GET party/state?id= — big-screen poll: guests, live tx feed, totals. Also pays out due shifts. */
export async function partyState(req, res) {
  if (!needOnchain(res)) return;
  try {
    const p = await getParty(query(req).id);
    if (!p) return badRequest(res, 'Unknown party.');
    await syncSoon();
    const sql = db();
    const rows = await sql`
      SELECT g.shift_id, g.address, gp.name, cs.status, cs.locked, cs.payable, cs.check_in, cs.check_out,
        cs.dispute_ends, COALESCE(cs.created_tx, g.created_tx) AS created_tx, cs.check_in_tx, cs.check_out_tx, cs.release_tx, cs.flagged, g.created_at
      FROM game_shifts g JOIN game_players gp ON gp.address = g.address
      LEFT JOIN chain_shifts cs ON cs.shift_id = g.shift_id
      WHERE g.party_id = ${p.id} ORDER BY g.created_at`;
    const now = await chainNow();

    // Payout: every party shift whose dispute window is over is released by
    // the relayer (anyone may call release). Throttled per party.
    const due = rows.filter((r) => r.status === 'CheckedOut' && r.dispute_ends && new Date(r.dispute_ends).getTime() / 1000 <= now).map((r) => Number(r.shift_id));
    let released = [];
    if (due.length && Date.now() - (lastRelease.get(p.id) || 0) > 3000) {
      lastRelease.set(p.id, Date.now());
      released = await releaseDemo(due);
      if (released.length) {
        for (const r of released) {
          await sql`INSERT INTO game_log (party_id, kind, detail, tx_hash) VALUES (${p.id}, 'release-sent', ${JSON.stringify({ shiftId: r.id })}::jsonb, ${r.hash})`;
        }
      }
    }

    const ids = rows.map((r) => Number(r.shift_id));
    const events = ids.length ? await sql`
      SELECT tx_hash, name, args, shift_id, block_number, created_at FROM chain_events
      WHERE shift_id = ANY(${ids}) AND name IN ('ShiftCreated','CheckedIn','CheckedOut','Released')
      ORDER BY block_number DESC, log_index DESC LIMIT 40` : [];
    const logs = await sql`SELECT * FROM game_log WHERE party_id = ${p.id} AND kind IN ('site','join','trick','end') ORDER BY id DESC LIMIT 30`;
    const byShift = Object.fromEntries(rows.map((r) => [Number(r.shift_id), r]));
    const feed = [
      ...events.filter((e) => e.name !== 'ShiftCreated').map((e) => ({
        at: e.created_at, kind: e.name, name: byShift[Number(e.shift_id)]?.name || 'Guest', shiftId: Number(e.shift_id),
        hash: e.tx_hash, short: short(e.tx_hash), url: txUrl(e.tx_hash),
        amount: e.name === 'Released' ? rupees(e.args.amount) : e.name === 'CheckedOut' ? rupees(e.args.payable_) : null,
        siteTime: e.args.siteTime ? Number(e.args.siteTime) : null, flagged: e.args.flagged ?? null,
      })),
      ...logs.map((l) => ({
        at: l.created_at, kind: l.kind, name: l.detail?.name || null, hash: l.tx_hash, short: short(l.tx_hash), url: txUrl(l.tx_hash),
        amount: l.detail?.locked ?? null, trick: l.detail?.trick || null, error: l.detail?.error || null, siteId: l.detail?.siteId ?? null,
      })),
    ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 40);

    const guests = rows.map((r) => ({
      shiftId: Number(r.shift_id), name: r.name, address: r.address, short: short(r.address),
      status: r.status || 'Scheduled',
      locked: r.locked != null ? rupees(r.locked) : null,
      payable: r.payable != null ? rupees(r.payable) : null,
      paid: r.status === 'Paid' ? rupees(r.payable) : 0,
      disputeEnds: r.dispute_ends ? Math.floor(new Date(r.dispute_ends).getTime() / 1000) : null,
      flagged: r.flagged,
      tx: { created: r.created_tx, checkIn: r.check_in_tx, checkOut: r.check_out_tx, release: r.release_tx },
    }));
    const sum = (f) => guests.reduce((a, x) => a + (Number(f(x)) || 0), 0);
    const totals = {
      guests: guests.length,
      locked: sum((x) => (['Scheduled', 'CheckedIn', 'CheckedOut', 'Disputed'].includes(x.status) ? x.locked : 0)),
      lockedEver: sum((x) => x.locked),
      paid: sum((x) => x.paid),
      checkedIn: guests.filter((x) => x.status !== 'Scheduled').length,
      checkedOut: guests.filter((x) => ['CheckedOut', 'Paid'].includes(x.status)).length,
      paidCount: guests.filter((x) => x.status === 'Paid').length,
      nextRelease: guests.filter((x) => x.status === 'CheckedOut' && x.disputeEnds).reduce((m, x) => Math.min(m, x.disputeEnds), Infinity),
    };
    if (!Number.isFinite(totals.nextRelease)) totals.nextRelease = null;
    return ok(res, {
      party: partyView(p), guests, feed, totals, chainNow: now,
      tricks: (p.tricks || []).slice(-6),
      config: { explorer: publicConfig().explorer, chainName: publicConfig().chainName, chainId: DEPLOYMENT.chainId, escrow: ADDR.escrow, rate: GAME_RATE_RS, disputeWindow: DEPLOYMENT.disputeWindow },
    });
  } catch (err) { return fail(res, err); }
}

/** POST party/trick { id, trick } (passcode) — the boss tries it; the contract says no. Never sent. */
export async function partyTrick(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  if (!passOk(req, res) || !needOnchain(res)) return;
  const { id, trick } = await readBody(req);
  const t = TRICKS[trick];
  if (!t) return badRequest(res, 'Unknown trick.');
  try {
    const p = await getParty(id);
    if (!p) return badRequest(res, 'Unknown party.');
    const sql = db();
    // Targets: party guests first, then any other demo guest shift.
    const rows = await sql`SELECT g.shift_id, g.address, gp.name FROM game_shifts g JOIN game_players gp ON gp.address = g.address
      WHERE g.escrow = ${lc(ADDR.escrow)} ORDER BY (g.party_id = ${p.id}) DESC NULLS LAST, g.shift_id DESC LIMIT 60`;
    const views = [];
    for (const r of rows.slice(0, 60)) {
      const s = await readShift(r.shift_id);
      views.push({ ...shiftView(s, r.shift_id), worker: r.address, name: r.name });
      if (views.length >= 12 && views.some((v) => v.status === 'Scheduled') && views.some((v) => v.status === 'CheckedIn')) break;
    }
    const ctx = {
      shift: views[0] || null,
      scheduled: views.find((v) => v.status === 'Scheduled' && v.end > Math.floor(Date.now() / 1000)) || null,
      checkedIn: views.find((v) => v.status === 'CheckedIn') || null,
      worker: views[0]?.worker || null,
      siteId: p.site_id,
    };
    const out = await t.run(ctx);
    if (!out) return badRequest(res, 'Get at least one guest to join first.');
    const entry = { trick, title: t.title, boss: t.boss, call: out.call, why: out.why, ...out.result, at: new Date().toISOString(),
      target: ctx.checkedIn?.name || ctx.shift?.name || null };
    await sql`UPDATE party_sessions SET tricks = tricks || ${JSON.stringify([entry])}::jsonb WHERE id = ${p.id}`;
    await sql`INSERT INTO game_log (party_id, kind, detail) VALUES (${p.id}, 'trick', ${JSON.stringify({ trick: t.title, error: out.result.name })}::jsonb)`;
    return ok(res, entry);
  } catch (err) { return fail(res, err); }
}
