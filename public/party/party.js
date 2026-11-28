// Payday Panic Party — the big screen.
// The presenter's browser makes the party's site key (like /site), signs the
// rotating site QR every 30 s, and never sends the key anywhere.
import { generatePrivateKey, privateKeyToAccount, keccak256, encodeAbiParameters, QRCode } from '/js/vendor/chain.js';
import { pixelLabel } from '/play/pixfont.js';
import { sprite, drawSprite } from '/play/sprites.js';
import { sfx, unlockAudio } from '/play/audio.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rs = (n, d = 2) => `Rs ${Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const mmss = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, Math.floor(s)) % 60).padStart(2, '0')}`;
const LS = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};
const SS = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch { /* ignore */ } },
};

const ROTATE = 30;
let cfg = null;
let pass = SS.get('pp_party_pass') || '';
let party = null;
let account = null;
let state = null;
let prevStatus = {};
let paydayShown = false;

$('#title').append(pixelLabel('PAYDAY PANIC PARTY', { scale: 4, color: '#ffcc33', shadow: '#a3122a' }));
$('#setupTitle').append(pixelLabel('PAYDAY PANIC', { scale: 7, color: '#ffcc33', shadow: '#a3122a' }));
{ const c = $('#bossFace').getContext('2d'); c.drawImage(sprite('boss0'), 0, 0); }

async function api(path, body) {
  const r = await fetch(`/api/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', 'x-party-passcode': pass },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || `HTTP ${r.status}`); e.status = r.status; e.reason = j.reason; throw e; }
  return j;
}

// ------------------------------------------------------------------ setup
try { cfg = await (await fetch('/api/chain/config')).json(); $('#netName').textContent = cfg.chainName; } catch { /* shown later */ }

const params = new URLSearchParams(location.search);
const keys = LS.get('pp_party_keys', {});

async function unlock(e) {
  e?.preventDefault();
  unlockAudio();
  pass = $('#pass').value || pass;
  try {
    await api('party/verify', {});
    SS.set('pp_party_pass', pass);
    $('#passForm').hidden = true;
    $('#startForm').hidden = false;
    $('#setupMsg').textContent = '';
  } catch { $('#setupMsg').textContent = 'Wrong passcode.'; }
}
$('#passForm').addEventListener('submit', unlock);

$('#startForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  unlockAudio();
  const btn = e.submitter || $('#startForm button');
  btn.disabled = true;
  $('#setupMsg').textContent = 'Registering this screen as the work site on-chain…';
  const pk = generatePrivateKey();
  const signer = privateKeyToAccount(pk).address;
  const where = await new Promise((res) => {
    if (!navigator.geolocation) return res(null);
    navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res(null), { timeout: 3000 });
  });
  try {
    const out = await api('party/start', { signer, lobbyMinutes: Number($('#lobby').value), minutes: Number($('#mins').value), ...(where || {}) });
    keys[out.party.id] = pk;
    LS.set('pp_party_keys', keys);
    history.replaceState(null, '', `/party?id=${out.party.id}`);
    begin(out.party.id);
  } catch (err) {
    $('#setupMsg').textContent = err.message;
    btn.disabled = false;
  }
});

if (params.get('id') && keys[params.get('id')]) {
  begin(params.get('id'));
} else if (pass) {
  $('#pass').value = pass;
  unlock();
}

// ------------------------------------------------------------------ live
function joinUrl(id) { return `${location.origin}/play?party=${id}`; }

async function begin(id) {
  account = privateKeyToAccount(keys[id]);
  $('#setup').hidden = true;
  $('#live').hidden = false;
  $('#bottom').hidden = false;
  if (!pass) {
    // resumed without a passcode in this tab: boss buttons will ask
  }
  await poll(id);
  setInterval(() => poll(id), 2000);
  setInterval(tick, 1000);
  try { await navigator.wakeLock?.request('screen'); } catch { /* fine */ }
}

let siteQr = '';
let issued = 0;
let qrMode = '';
async function signSite() {
  const siteTime = Math.floor(Date.now() / 1000);
  const m = keccak256(encodeAbiParameters(
    [{ type: 'string' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint64' }],
    ['ShiftProof site', BigInt(cfg.chainId), cfg.contracts.escrow, BigInt(party.siteId), BigInt(siteTime)],
  ));
  const sig = await account.signMessage({ message: { raw: m } });
  siteQr = `SP1|${party.siteId}|${siteTime}|${sig}`;
  issued = Date.now();
  await QRCode.toCanvas($('#bigQr'), siteQr, { width: 720, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#012255', light: '#ffffff' } });
  window.__siteQr = siteQr; // for desktop demos / automated tests
}

async function drawQrs() {
  if (!party) return;
  const phase = party.phase;
  const wantSite = phase === 'shift' || phase === 'checkout';
  const mode = wantSite ? 'site' : 'join';
  if (mode !== qrMode) {
    qrMode = mode;
    $('#qrCard').classList.toggle('site', wantSite);
    if (wantSite) {
      $('#qrHead').textContent = phase === 'checkout' ? 'SCAN TO CLOCK OUT' : 'SCAN TO CLOCK IN';
      $('#rot').hidden = false;
      $('#joinMini').hidden = false;
      await QRCode.toCanvas($('#joinQr'), joinUrl(party.id), { width: 240, margin: 1 });
      $('#joinUrl').textContent = joinUrl(party.id).replace(/^https?:\/\//, '');
      await signSite();
    } else {
      $('#qrHead').textContent = 'SCAN TO JOIN';
      $('#rot').hidden = true;
      $('#joinMini').hidden = true;
      $('#qrSub').innerHTML = `${esc(joinUrl(party.id).replace(/^https?:\/\//, ''))}<br>No app, no sign-up. Your pay is locked before you start.`;
      await QRCode.toCanvas($('#bigQr'), joinUrl(party.id), { width: 720, margin: 1, color: { dark: '#012255', light: '#ffffff' } });
    }
  }
  if (wantSite) {
    $('#qrHead').textContent = phase === 'checkout' ? 'SCAN TO CLOCK OUT' : 'SCAN TO CLOCK IN';
    $('#qrSub').innerHTML = `Site #${party.siteId} · signed on this screen · key <code>${account.address.slice(0, 6)}…${account.address.slice(-4)}</code>`;
  }
}

function tick() {
  if (!party) return;
  const now = Date.now();
  const starts = new Date(party.startsAt).getTime();
  const ends = new Date(party.endsAt).getTime();
  // local phase so the switch happens on time between polls
  if (party.state === 'live' && !party.checkoutAt) party.phase = now < starts ? 'lobby' : now < ends ? 'shift' : 'checkout';
  const ph = party.phase;
  const pill = $('#phase');
  pill.className = `pill ${ph}`;
  const nextRelease = state?.totals?.nextRelease;
  if (ph === 'lobby') { pill.textContent = 'LOBBY · SHIFT STARTS IN'; $('#clock').textContent = mmss((starts - now) / 1000); }
  else if (ph === 'shift') { pill.textContent = 'ON SHIFT · ENDS IN'; $('#clock').textContent = mmss((ends - now) / 1000); }
  else if (nextRelease && state) { pill.textContent = 'PAYOUT IN'; $('#clock').textContent = mmss(nextRelease - (now / 1000 + (state.chainOffset || 0))); }
  else { pill.textContent = 'CLOCK OUT NOW'; $('#clock').textContent = ''; }
  if (qrMode === 'site') {
    const left = Math.max(0, ROTATE - Math.floor((now - issued) / 1000));
    $('#rotLeft').textContent = `${left}s`;
    $('#rotBar').style.width = `${(left / ROTATE) * 100}%`;
    if (left === 0) signSite();
  }
  drawQrs();
}

async function poll(id) {
  try {
    const s = await api(`party/state?id=${encodeURIComponent(id)}`);
    s.chainOffset = s.chainNow - Date.now() / 1000;
    const firstLoad = !state;
    state = s;
    const keepPhase = party && party.state === 'live' && !s.party.checkoutAt;
    party = s.party;
    if (keepPhase) {
      const now = Date.now();
      party.phase = now < new Date(party.startsAt).getTime() ? 'lobby' : now < new Date(party.endsAt).getTime() ? 'shift' : 'checkout';
    }
    $('#chip').className = 'chip';
    $('#chip').textContent = `● LIVE · ${s.config.chainName}`;
    renderGuests(s.guests, firstLoad);
    renderFeed(s.feed);
    renderTotals(s.totals);
    tick();
  } catch (err) {
    $('#chip').className = 'chip off';
    $('#chip').textContent = '● OFFLINE – RETRYING';
  }
}

const txLink = (h) => (cfg?.explorer && h ? `${cfg.explorer}/tx/${h}` : null);
const hashHtml = (h, short) => (h ? (txLink(h) ? `<a href="${txLink(h)}" target="_blank" rel="noopener">${esc(short)}</a>` : `<code>${esc(short)}</code>`) : '');

const HELMETS = ['#ffcc33', '#ff8c42', '#3ddc84', '#ff77a8', '#bfe3ff', '#f4f8ff'];
const SHIRTS = ['#0054d0', '#a3122a', '#1d6b3c', '#5a3a1a', '#3b4558', '#7a3417'];
function avatar(address) {
  const n = parseInt(address.slice(2, 8), 16);
  const c = document.createElement('canvas');
  c.width = 12; c.height = 15;
  drawSprite(c.getContext('2d'), 'worker0', 0, 0, { over: { y: HELMETS[n % 6], b: SHIRTS[(n >> 3) % 6] } });
  return c;
}

const cards = new Map();
function renderGuests(guests, firstLoad) {
  const grid = $('#guestGrid');
  $('#gCount').textContent = `· ${guests.length}/${party.maxGuests}`;
  if (!guests.length) {
    if (!grid.querySelector('.empty')) grid.innerHTML = '<div class="empty">Waiting for workers… scan the QR to join.</div>';
    return;
  }
  grid.querySelector('.empty')?.remove();
  for (const g of guests) {
    let el = cards.get(g.shiftId);
    if (!el) {
      el = document.createElement('div');
      el.className = 'g';
      el.append(avatar(g.address));
      el.insertAdjacentHTML('beforeend', '<div class="nm"></div><div class="st"></div><div class="amt"></div>');
      grid.append(el);
      cards.set(g.shiftId, el);
      if (!firstLoad) sfx('pick');
    }
    el.querySelector('.nm').textContent = g.name;
    const label = { Scheduled: 'JOINED', CheckedIn: 'ON SHIFT', CheckedOut: 'CLOCKED OUT', Paid: 'PAID' }[g.status] || g.status;
    const st = el.querySelector('.st');
    st.className = `st ${g.status}`;
    st.textContent = label;
    el.querySelector('.amt').textContent = g.status === 'Paid' ? `+${rs(g.paid)}` : g.status === 'CheckedOut' ? rs(g.payable) : `${rs(g.locked, 0)} locked`;
    el.classList.toggle('paid', g.status === 'Paid');
    const before = prevStatus[g.shiftId];
    if (before && before !== g.status) {
      el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
      if (g.status === 'Paid') coinsTo(el);
      else sfx('clock');
    }
    prevStatus[g.shiftId] = g.status;
  }
}

const ICON = { CheckedIn: '⏱', CheckedOut: '🏁', Released: '💰', join: '🔒', trick: '🛡', site: '📍', end: '🔔' };
function renderFeed(feed) {
  const ul = $('#feed');
  const html = feed.slice(0, 14).map((f) => {
    let what = '';
    if (f.kind === 'join') what = `<b>${esc(f.name)}</b> joined · ${rs(f.amount)} locked in escrow<small>createShift · ${hashHtml(f.hash, f.short)}</small>`;
    else if (f.kind === 'CheckedIn') what = `<b>${esc(f.name)}</b> clocked in${f.flagged ? ' (location unverified)' : ''}<small>checkIn · site time ${new Date(f.siteTime * 1000).toLocaleTimeString()} · ${hashHtml(f.hash, f.short)}</small>`;
    else if (f.kind === 'CheckedOut') what = `<b>${esc(f.name)}</b> clocked out · earned ${rs(f.amount)}<small>checkOut · ${hashHtml(f.hash, f.short)}</small>`;
    else if (f.kind === 'Released') what = `<b>${esc(f.name)}</b> PAID ${rs(f.amount)}<small>release · ${hashHtml(f.hash, f.short)}</small>`;
    else if (f.kind === 'trick') what = `<b>Boss: ${esc(f.trick)}</b> — BLOCKED<small><code>${esc(f.error)}</code> · dry run, 0 gas</small>`;
    else if (f.kind === 'site') what = `<b>Party site #${esc(f.siteId)}</b> registered<small>addSite · ${hashHtml(f.hash, f.short)}</small>`;
    else if (f.kind === 'end') what = '<b>Shift ended</b> — phones: clock out!<small>presenter</small>';
    return `<li class="k-${f.kind}" data-k="${esc(f.kind + (f.hash || f.at))}"><span class="ic">${ICON[f.kind] || '•'}</span><span>${what}</span></li>`;
  }).join('');
  if (ul.dataset.html !== html) { ul.dataset.html = html; ul.innerHTML = html; }
}

let shownPaid = 0;
function renderTotals(t) {
  $('#tGuests').textContent = t.guests;
  $('#tLocked').textContent = rs(t.locked, 0);
  $('#tIn').textContent = `${t.checkedIn}/${t.guests}`;
  if (t.paid !== shownPaid) countUp($('#tPaid'), shownPaid, t.paid), (shownPaid = t.paid);
  if (!paydayShown && t.paidCount > 0 && t.paidCount === t.checkedOut && t.checkedOut === t.checkedIn) {
    paydayShown = true;
    setTimeout(() => showPayday(t), 1400);
  }
  if (paydayShown && t.paidCount < t.checkedOut) paydayShown = false;
}

function countUp(el, from, to) {
  const t0 = performance.now();
  const f = (t) => { const k = Math.min(1, (t - t0) / 1500); el.textContent = rs(from + (to - from) * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(f); };
  requestAnimationFrame(f);
}

// ------------------------------------------------------------------ boss panel
document.querySelectorAll('.trick').forEach((b) => b.addEventListener('click', async () => {
  unlockAudio();
  if (!pass) { pass = prompt('Presenter passcode') || ''; SS.set('pp_party_pass', pass); }
  document.querySelectorAll('.trick').forEach((x) => { x.disabled = true; });
  try {
    const out = await api('party/trick', { id: party.id, trick: b.dataset.trick });
    showBlocked(out);
  } catch (err) {
    showBlocked({ title: b.textContent, name: err.reason?.name || 'Error', message: err.message, why: '', call: '', ok: false, failed: true });
  } finally {
    document.querySelectorAll('.trick').forEach((x) => { x.disabled = false; });
  }
}));

$('#endBtn').addEventListener('click', async () => {
  if (!pass) { pass = prompt('Presenter passcode') || ''; SS.set('pp_party_pass', pass); }
  if (!confirm('End the shift now? Phones will be asked to clock out.')) return;
  try { const out = await api('party/end', { id: party.id }); party = out.party; qrMode = ''; tick(); sfx('clock'); } catch (err) { alert(err.message); }
});

const STATUS_NAMES = ['None', 'Scheduled', 'CheckedIn', 'CheckedOut', 'Disputed', 'Paid', 'Resolved', 'Cancelled'];
const fmtArg = (a, name) => (name === 'WrongStatus' && /^\d$/.test(String(a)) ? STATUS_NAMES[Number(a)] : /^\d{15,}$/.test(String(a)) ? `Rs ${(Number(BigInt(a) / 10n ** 16n) / 100).toLocaleString('en-PK')}` : String(a));
function showBlocked(out) {
  const el = $('#blocked');
  el.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'blocked-box';
  const blocked = out.ok === false && !out.failed;
  box.append(pixelLabel(blocked ? 'THEFT BLOCKED' : out.failed ? 'NOT YET' : 'HMM, ALLOWED?', { scale: 10, color: blocked ? '#ffcc33' : '#ff4d5e', shadow: '#a3122a' }));
  box.insertAdjacentHTML('beforeend', `
    <div class="trickname">The boss tried: ${esc(out.title)}${out.target ? ` (on ${esc(out.target)}'s shift)` : ''}</div>
    <div class="err">${esc(out.name || '')}${out.args?.length ? `(${out.args.map((a) => esc(fmtArg(a, out.name))).join(', ')})` : ''}</div>
    <p class="plain">${esc(out.message || '')}</p>
    ${out.why ? `<p class="why">${esc(out.why)}</p>` : ''}
    ${out.call ? `<div class="call">${esc(out.call)} · simulated with eth_call against the live contract — never sent, 0 gas</div>` : ''}`);
  el.append(box);
  el.hidden = false;
  sfx(blocked ? 'blocked' : 'lose');
  clearTimeout(showBlocked.t);
  showBlocked.t = setTimeout(() => { el.hidden = true; }, 9000);
  el.onclick = () => { el.hidden = true; };
}

function showPayday(t) {
  const el = $('#payday');
  el.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'box';
  box.append(pixelLabel('PAYDAY!', { scale: 16, color: '#ffcc33', shadow: '#a3122a' }));
  box.insertAdjacentHTML('beforeend', `<div class="total" id="pdTotal">Rs 0.00</div>
    <p>paid to ${t.paidCount} worker${t.paidCount === 1 ? '' : 's'} automatically — no boss approval, no delay, no edits.</p>
    <p style="color:#9fb3d9;font-size:16px">every payout is a real release() transaction on ${esc(state?.config?.chainName || 'the chain')}</p>`);
  el.append(box);
  el.hidden = false;
  countUp($('#pdTotal'), 0, t.paid);
  sfx('win');
  rain(160);
  el.onclick = () => { el.hidden = true; };
}

// ------------------------------------------------------------------ coin fx
const fx = $('#fx');
const fctx = fx.getContext('2d');
let parts = [];
let fxRaf = 0;
function sizeFx() { fx.width = innerWidth; fx.height = innerHeight; fctx.imageSmoothingEnabled = false; }
addEventListener('resize', sizeFx);
sizeFx();
function coinsTo(el) {
  sfx('coin');
  const r = el.getBoundingClientRect();
  const src = $('.paidT').getBoundingClientRect();
  for (let i = 0; i < 14; i++) {
    parts.push({ x: src.left + src.width / 2, y: src.top, tx: r.left + r.width / 2 + (Math.random() - 0.5) * 40, ty: r.top + r.height / 2, t: 0, d: 0.7 + Math.random() * 0.5, delay: i * 0.04 });
  }
  runFx();
}
function rain(n) {
  for (let i = 0; i < n; i++) parts.push({ x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight, vy: 200 + Math.random() * 300, rain: true, t: 0, d: 4 });
  runFx();
}
function runFx() {
  if (fxRaf) return;
  let last = performance.now();
  const coin = sprite('coin');
  const f = (t) => {
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    fctx.clearRect(0, 0, fx.width, fx.height);
    for (const p of parts) {
      p.t += dt;
      let x, y;
      if (p.rain) { p.y += p.vy * dt; x = p.x; y = p.y; }
      else {
        const k = Math.max(0, Math.min(1, (p.t - p.delay) / p.d));
        const e = 1 - (1 - k) ** 2;
        x = p.x + (p.tx - p.x) * e; y = p.y + (p.ty - p.y) * e - Math.sin(k * Math.PI) * 220;
      }
      fctx.drawImage(coin, Math.round(x), Math.round(y), 24, 24);
    }
    parts = parts.filter((p) => (p.rain ? p.y < innerHeight + 30 : p.t < p.delay + p.d));
    if (parts.length) fxRaf = requestAnimationFrame(f); else { fxRaf = 0; fctx.clearRect(0, 0, fx.width, fx.height); }
  };
  fxRaf = requestAnimationFrame(f);
}

window.__party = { get state() { return state; }, get party() { return party; }, showBlocked, showPayday };
