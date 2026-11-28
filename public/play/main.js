// Payday Panic — screens, HUD panel and the glue between the game and the chain.
import { createGame, drawTitle, LEVELS, W, H } from './game.js';
import { pixelLabel } from './pixfont.js';
import { sfx, setSound, soundOn, unlockAudio } from './audio.js';
import { FACTS } from './facts.js';
import * as chain from './guest.js';

const { G } = chain;
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};
const fmtTime = (sec) => (sec ? new Date(sec * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
const rs = (n) => `Rs ${Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const params = new URLSearchParams(location.search);
if (params.get('party')) {
  import('./phone.js').then((m) => m.startPhone(params.get('party')));
} else {
  boot();
}

function boot() {
  document.body.classList.add('solo');
  const canvas = $('#game');
  const overlay = $('#overlay');
  let cur = null; // { level, run, trick, result, ended }
  let titleRaf = 0;

  const game = createGame(canvas, {
    rate: () => G.cfg?.rate || 2400,
    onClockIn: (level) => { chain.clock(cur.run, 'checkIn').then(({ siteTime }) => { cur.checkInSite = siteTime; }); return {}; },
    onClockOut: (level, { signal }) => {
      const hold = level === 4 && !signal ? 12000 : 0;
      cur.offline = Boolean(hold);
      cur.outQueued = chain.clock(cur.run, 'checkOut', { holdMs: hold }).then(({ siteTime }) => { cur.checkOutSite = siteTime; renderResultChain(); });
      if (hold) setTimeout(() => { game.restoreSignal(); cur && (cur.signalBack = Date.now()); renderResultChain(); }, hold);
    },
    onTrick: (level) => {
      if (level === 4) return;
      const c = cur;
      // L2's trick happens on payday, after clock-out: queue it behind the check-out.
      if (level === 2) (c.outQueued || Promise.resolve()).then(() => chain.trick(c.run, level));
      else chain.trick(c.run, level);
    },
    onEnd: (res) => { cur.result = res; cur.ended = true; sfx(res.win ? 'win' : 'lose'); showResult(); },
  });

  // ---------------------------------------------------------------- sizing
  function fit() {
    const wrap = $('#screen');
    const phone = window.innerWidth < 760;
    const availW = phone ? window.innerWidth : Math.min(window.innerWidth - 400, 1200);
    const availH = phone ? Math.min(window.innerHeight * 0.58, availW * (H / W)) : window.innerHeight - 110;
    let s = Math.min(availW / W, availH / H);
    if (s >= 2 && !phone) s = Math.floor(s * 2) / 2;
    canvas.style.width = `${Math.floor(W * s)}px`;
    canvas.style.height = `${Math.floor(H * s)}px`;
    wrap.style.width = canvas.style.width;
    wrap.style.height = canvas.style.height;
  }
  window.addEventListener('resize', fit);
  fit();

  // ---------------------------------------------------------------- input
  const KEYS = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
  window.addEventListener('keydown', (e) => {
    unlockAudio();
    if (KEYS[e.code]) { game.input[KEYS[e.code]] = true; if (cur && !cur.ended) e.preventDefault(); }
    if ((e.code === 'Enter' || e.code === 'Space') && !overlay.hidden) {
      const btn = overlay.querySelector('[data-primary]');
      if (btn && document.activeElement?.tagName !== 'INPUT') { e.preventDefault(); btn.click(); }
    }
    if (e.code === 'KeyM' && document.activeElement?.tagName !== 'INPUT') toggleSound();
  });
  window.addEventListener('keyup', (e) => { if (KEYS[e.code]) game.input[KEYS[e.code]] = false; });
  window.addEventListener('blur', () => { for (const k of ['up', 'down', 'left', 'right']) game.input[k] = false; });

  // joystick pad (touch)
  const pad = $('#pad');
  const knob = $('#knob');
  let padId = null;
  const padMove = (e) => {
    const r = pad.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy), max = r.width / 2 - 20;
    const k = d > max ? max / d : 1;
    knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    const dead = 12;
    game.input.left = dx < -dead && Math.abs(dx) > Math.abs(dy) * 0.4;
    game.input.right = dx > dead && Math.abs(dx) > Math.abs(dy) * 0.4;
    game.input.up = dy < -dead && Math.abs(dy) > Math.abs(dx) * 0.4;
    game.input.down = dy > dead && Math.abs(dy) > Math.abs(dx) * 0.4;
  };
  const padEnd = () => { padId = null; knob.style.transform = ''; for (const k of ['up', 'down', 'left', 'right']) game.input[k] = false; };
  pad.addEventListener('pointerdown', (e) => { unlockAudio(); padId = e.pointerId; pad.setPointerCapture(e.pointerId); padMove(e); e.preventDefault(); });
  pad.addEventListener('pointermove', (e) => { if (e.pointerId === padId) padMove(e); });
  pad.addEventListener('pointerup', padEnd);
  pad.addEventListener('pointercancel', padEnd);

  // ---------------------------------------------------------------- header
  function toggleSound() { setSound(!soundOn()); $('#sound').textContent = soundOn() ? 'SOUND ON' : 'SOUND OFF'; $('#sound').setAttribute('aria-pressed', String(soundOn())); }
  $('#sound').textContent = soundOn() ? 'SOUND ON' : 'SOUND OFF';
  $('#sound').addEventListener('click', toggleSound);
  $('#howBtn').addEventListener('click', () => showHow());
  $('#logoTitle').append(pixelLabel('PAYDAY PANIC', { scale: 3, color: '#ffcc33', shadow: '#a3122a' }));

  // ---------------------------------------------------------------- side panel
  let shownBal = G.balance || 0;
  let balAnim = 0;
  function renderWallet() {
    const p = G.player;
    $('#pName').textContent = p?.name || 'Creating guest…';
    $('#pAddr').textContent = p?.address ? `${p.address.slice(0, 8)}…${p.address.slice(-6)}` : 'wallet pending';
    $('#pAddr').title = p?.address || '';
  }
  function animateBalance(to) {
    cancelAnimationFrame(balAnim);
    const from = shownBal, t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 1200);
      shownBal = from + (to - from) * (1 - (1 - k) ** 3);
      $('#bal').textContent = rs(shownBal);
      if (k < 1) balAnim = requestAnimationFrame(step);
    };
    balAnim = requestAnimationFrame(step);
    if (to > from) { $('#balCard').classList.remove('pop'); void $('#balCard').offsetWidth; $('#balCard').classList.add('pop'); sfx('coin'); }
  }
  $('#bal').textContent = rs(shownBal);

  function renderStatus() {
    const chip = $('#chainChip');
    const n = chain.pendingCount();
    let cls = 'live', text = `LIVE · ${G.cfg?.chainName || 'chain'}`;
    if (G.online === false) { cls = 'off'; text = `OFFLINE – WILL SYNC${n ? ` (${n})` : ''}`; }
    else if (n) { cls = 'sync'; text = `SYNCING ${n} TX${n > 1 ? 'S' : ''}`; }
    else if (G.online == null) { cls = 'sync'; text = 'CONNECTING…'; }
    chip.className = `chip ${cls}`;
    chip.textContent = text;
    $('#offlineNote').hidden = G.online !== false;
  }

  const STATE_ICON = { done: '✓', sending: '…', queued: '•', held: '⏸', waiting: '⏳', failed: '✕' };
  function renderLedger() {
    const list = $('#ledger');
    const rows = G.ledger.slice(0, 24);
    if (!rows.length) { list.innerHTML = '<li class="empty">Your real transactions will appear here.</li>'; return; }
    list.innerHTML = rows.map((e) => {
      const link = chain.txLink(e.hash);
      const hash = e.hash ? (link ? `<a href="${link}" target="_blank" rel="noopener">${chain.shortHash(e.hash)}</a>` : `<code>${chain.shortHash(e.hash)}</code>`) : '';
      let note = e.note ? esc(e.note) : '';
      if (e.label === 'Clocked out' && e.siteTime && e.landedAt && e.landedAt - e.siteTime > 5) note = `site time ${fmtTime(e.siteTime)} · synced ${Math.round(e.landedAt - e.siteTime)}s later`;
      else if (e.siteTime && !note) note = `site time ${fmtTime(e.siteTime)}`;
      if (e.state === 'waiting' && e.releaseAt) { const left = Math.max(0, Math.ceil((e.releaseAt - Date.now()) / 1000)); note = left ? `auto-release in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'releasing…'; }
      return `<li class="tx ${e.state}">
        <span class="ico">${STATE_ICON[e.state] || '•'}</span>
        <span class="what"><b>${esc(e.label)}</b>${e.tag ? ` <em>${esc(e.tag)}</em>` : ''}<small>${esc(e.sub || '')}${note ? ` · ${note}` : ''}</small></span>
        <span class="amt">${e.amount != null ? rs(e.amount) : ''}${hash ? `<br>${hash}` : ''}</span>
      </li>`;
    }).join('');
  }
  setInterval(() => { if (G.ledger.some((e) => e.state === 'waiting')) renderLedger(); if (cur?.ended) renderResultChain(); }, 1000);

  chain.on((type, data) => {
    if (type === 'status' || type === 'queue') renderStatus();
    if (type === 'ledger') renderLedger();
    if (type === 'player') renderWallet();
    if (type === 'balance') animateBalance(data.after);
    if (type === 'tx') {
      sfx('tx');
      if (data.kind === 'lock' && cur && data.run === cur.run) { const el = $('#lockLine'); if (el) el.innerHTML = lockLine(); }
      renderResultChain();
    }
    if (type === 'trick') onTrickResult(data);
    if (type === 'shifts') renderResultChain();
  });

  // ---------------------------------------------------------------- theft blocked
  const FALLBACK = {
    1: { name: 'NotShiftWorker', message: 'Only the worker assigned to this shift can clock in or out of it.' },
    2: { name: 'WindowOpen', message: 'The dispute window is still open.' },
    3: { name: 'BelowMinimumWage', message: 'The rate is below the provincial minimum wage.' },
  };
  function onTrickResult({ level, run, out, error }) {
    if (!cur || run !== cur.run) return;
    const r = out?.result || null;
    cur.trick = out ? { ...out } : { call: 'dry run', result: { ...FALLBACK[level], offline: true }, why: '' };
    if (error && error.name !== 'ChainOffline') cur.trick.result = { name: error.name, message: error.message };
    showBlocked(cur.trick, level);
    if (!cur.ended) { game.blocked(r); game.pauseFor(3.6); }
    renderResultChain();
  }

  function showBlocked(tr, level) {
    const el = $('#blocked');
    const L = LEVELS[level];
    const r = tr.result || {};
    const isWindow = r.name === 'WindowOpen';
    el.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'blocked-box';
    const head = isWindow ? 'PAY CAN\'T BE STOPPED' : 'THEFT BLOCKED';
    const room = Math.min(window.innerWidth - 60, 520);
    box.append(pixelLabel(head, { scale: Math.max(2, Math.min(5, Math.floor(room / (head.length * 6)))), color: '#ffcc33', shadow: '#a3122a' }));
    box.insertAdjacentHTML('beforeend', `
      <div class="trick">${esc(L.boss)}: ${esc(L.trickName)}</div>
      <div class="err"><code>${esc(r.name || '')}${r.args?.length ? `(${r.args.map((a) => esc(fmtArg(a, r.name))).join(', ')})` : ''}</code></div>
      <p>${esc(r.message || '')}</p>
      <p class="why">${esc(tr.why || '')}</p>
      <small>${r.offline ? 'chain offline – this is what the contract will say' : `real contract verdict · ${esc(tr.call || '')} · eth_call, never sent, 0 gas`}</small>`);
    el.append(box);
    el.hidden = false;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    clearTimeout(showBlocked.t);
    showBlocked.t = setTimeout(() => { el.hidden = true; }, 4200);
    el.onclick = () => { el.hidden = true; };
  }
  const STATUS_NAMES = ['None', 'Scheduled', 'CheckedIn', 'CheckedOut', 'Disputed', 'Paid', 'Resolved', 'Cancelled'];
const fmtArg = (a, name) => (name === 'WindowOpen' ? (() => { const l = Math.max(0, Math.round(Number(a) - (Date.now() / 1000 + G.chainOffset))); return `unlocks in ${Math.floor(l / 60)}:${String(l % 60).padStart(2, '0')}`; })() : name === 'WrongStatus' && /^\d$/.test(String(a)) ? STATUS_NAMES[Number(a)] : /^\d{15,}$/.test(String(a)) ? `${(Number(BigInt(a) / 10n ** 14n) / 10000).toLocaleString('en-PK')} tPKR` : /^\d{9,10}$/.test(String(a)) ? fmtTime(Number(a)) : String(a));

  // ---------------------------------------------------------------- screens
  const progress = LS.get('pp_progress', {});
  function setOverlay(html, cls = '') {
    cancelAnimationFrame(titleRaf);
    overlay.className = `overlay ${cls}`;
    overlay.innerHTML = html;
    overlay.hidden = false;
    overlay.scrollTop = 0;
    overlay.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => { sfx('select'); unlockAudio(); go(b.dataset.go); }));
  }
  function go(where) {
    if (where === 'title') return showTitle();
    if (where === 'levels') return showLevels();
    if (where === 'how') return showHow();
    if (where.startsWith('level:')) return showIntro(Number(where.slice(6)));
    if (where === 'play') return play();
  }

  function titleLoop() {
    const ctx = canvas.getContext('2d');
    const t0 = performance.now();
    const f = (t) => { drawTitle(ctx, (t - t0) / 1000); titleRaf = requestAnimationFrame(f); };
    titleRaf = requestAnimationFrame(f);
  }

  function showTitle() {
    game.stop();
    cur = null;
    const next = [1, 2, 3, 4].find((n) => !progress[n]) || 1;
    setOverlay(`
      <div class="title">
        <div id="tLogo" class="tlogo"></div>
        <p class="tag">Survive the shift. The Shady Boss has tricks.<br><b>The contract has answers.</b></p>
        <div class="namefield"><label for="nm">Worker name</label><input id="nm" maxlength="18" autocomplete="off" spellcheck="false" value="${esc(G.player?.name || '')}" placeholder="random nickname"></div>
        <div class="btns">
          <button class="pbtn big" data-primary data-go="level:${next}">${progress[1] ? 'CONTINUE' : 'PLAY'}</button>
          <button class="pbtn" data-go="levels">LEVELS</button>
          <button class="pbtn ghost" data-go="how">HOW IT WORKS</button>
        </div>
        <p class="fine">Every clock-in and payout is a real transaction on ${esc(G.cfg?.chainName || 'the ShiftProof contracts')}. No sign-up: a guest wallet is made for you.</p>
      </div>`, 'center');
    const logo = $('#tLogo');
    const sc = window.innerWidth < 760 ? 4 : 7;
    logo.append(pixelLabel('PAYDAY', { scale: sc, color: '#ffcc33', shadow: '#a3122a' }), pixelLabel('PANIC!', { scale: sc, color: '#f4f8ff', shadow: '#0054d0' }));
    const nm = $('#nm');
    nm.addEventListener('change', () => renamePlayer(nm.value));
    titleLoop();
  }

  async function renamePlayer(name) {
    const n = String(name || '').trim();
    if (n.length < 2) return;
    try { const out = await chain.api('game/guest', { name: n }); G.player = { ...out.player, owner: G.owner }; renderWallet(); } catch { /* offline: keep */ }
  }

  function showLevels() {
    game.stop();
    setOverlay(`
      <h2 class="h">SELECT SHIFT</h2>
      <div class="levels">${[1, 2, 3, 4].map((n) => {
        const L = LEVELS[n];
        return `<button class="lvl theme-${L.theme}" data-go="level:${n}" ${n === 1 ? 'data-primary' : ''}>
          <span class="num">${n}</span>
          <span class="nm">${L.name}</span>
          <span class="pl">${esc(L.place)}</span>
          <span class="tr">${esc(L.boss)} — ${esc(L.trickName)}</span>
          <span class="st">${progress[n] ? `★ best ${progress[n].score}` : 'not played'}</span>
        </button>`;
      }).join('')}</div>
      <div class="btns"><button class="pbtn ghost" data-go="title">BACK</button></div>`);
    titleLoop();
  }

  function lockLine() {
    const run = cur && G.runs[cur.run];
    if (run?.shiftId != null) {
      const link = chain.txLink(G.ledger.find((e) => e.sub === `createShift #${run.shiftId}`)?.hash);
      const hash = G.ledger.find((e) => e.sub === `createShift #${run.shiftId}`)?.hash;
      return `<span class="ok">✓ ${rs(run.locked)} locked in escrow</span> for this shift · shift #${run.shiftId} · ${link ? `<a href="${link}" target="_blank" rel="noopener">${chain.shortHash(hash)}</a>` : `<code>${chain.shortHash(hash)}</code>`}`;
    }
    return G.online === false ? '<span class="warn">offline – the boss will lock your pay when the signal returns</span>' : '<span class="spin">The boss is locking this shift\'s pay in escrow…</span>';
  }

  function showIntro(n) {
    game.stop();
    const L = LEVELS[n];
    chain.ensurePlayer($('#nm')?.value || null);
    cur = { level: n, run: chain.startLevel(n), trick: null, ended: false };
    setOverlay(`
      <div class="intro theme-${L.theme}">
        <div class="lvltag">SHIFT ${n} OF 4 · ${esc(L.place.toUpperCase())}</div>
        <div id="iTitle"></div>
        <div class="bossline"><b>${esc(L.boss)}</b> will try: <b>${esc(L.trickName.toLowerCase())}</b></div>
        <p>${esc(L.goal)} Deliver <b>${L.quota}</b> in ${L.time}s. Start and end at the <b>QR time clock</b>.</p>
        <p class="controls"><span class="kbd">ARROWS / WASD</span> move · on phones use the stick · pick up and drop happen on touch</p>
        <div class="lock" id="lockLine">${lockLine()}</div>
        <div class="btns"><button class="pbtn big" data-primary data-go="play">START SHIFT</button><button class="pbtn ghost" data-go="levels">LEVELS</button></div>
      </div>`, 'center');
    $('#iTitle').append(pixelLabel(L.name, { scale: window.innerWidth < 760 ? 3 : 5, color: '#f4f8ff', shadow: '#0054d0' }));
    titleLoop();
  }

  function play() {
    overlay.hidden = true;
    cancelAnimationFrame(titleRaf);
    game.start(cur.level);
    canvas.focus?.();
  }

  function shiftOf(run) { return run?.shiftId != null ? G.shifts.find((s) => s.id === run.shiftId) : null; }

  function showResult() {
    const r = cur.result;
    const L = LEVELS[cur.level];
    if (r.win) progress[cur.level] = { score: Math.max(r.score, progress[cur.level]?.score || 0) };
    LS.set('pp_progress', progress);
    const fact = FACTS[cur.level];
    const last = cur.level === 4;
    setOverlay(`
      <div class="result">
        <div id="rTitle"></div>
        <div class="stats"><span>${r.delivered}/${r.quota} delivered</span><span>${'♥'.repeat(Math.max(0, r.hearts))}${'♡'.repeat(3 - Math.max(0, r.hearts))}</span><span>score ${r.score}</span></div>
        ${r.win ? '' : '<p class="lostnote">Shift lost — but you were clocked out, and every verified minute is still paid.</p>'}
        <div class="onchain" id="rChain"></div>
        <div class="fact">
          <div class="fh">REAL WORLD · ${esc(fact.title)}</div>
          <p>${esc(fact.text)}</p>
          <small>Source: ${fact.sources.map(esc).join('; ')}. <a href="/play/SOURCES.md" target="_blank" rel="noopener">All sources</a></small>
        </div>
        <div class="btns">
          ${r.win && !last ? `<button class="pbtn big" data-primary data-go="level:${cur.level + 1}">NEXT SHIFT</button>` : ''}
          ${r.win && last ? '<button class="pbtn big" data-primary id="finale">FINISH</button>' : ''}
          <button class="pbtn ${r.win ? 'ghost' : 'big'}" ${r.win ? '' : 'data-primary'} data-go="level:${cur.level}">RETRY</button>
          <button class="pbtn ghost" data-go="levels">LEVELS</button>
        </div>
      </div>`, 'center');
    $('#rTitle').append(pixelLabel(r.win ? 'SHIFT COMPLETE' : 'SHIFT LOST', { scale: window.innerWidth < 760 ? 3 : 5, color: r.win ? '#3ddc84' : '#ff4d5e', shadow: '#000814' }));
    $('#finale')?.addEventListener('click', showFinale);
    renderResultChain();
    chain.refresh();
  }

  function renderResultChain() {
    const box = document.getElementById('rChain');
    if (!box || !cur?.ended) return;
    const run = G.runs[cur.run] || {};
    const s = shiftOf(run);
    const L = LEVELS[cur.level];
    const tx = (h) => (h ? (chain.txLink(h) ? `<a href="${chain.txLink(h)}" target="_blank" rel="noopener">${chain.shortHash(h)}</a>` : `<code>${chain.shortHash(h)}</code>`) : '');
    const led = (sub) => G.ledger.find((e) => e.sub === sub);
    const created = led(`createShift #${run.shiftId}`);
    const cin = led(`checkIn #${run.shiftId}`);
    const cout = led(`checkOut #${run.shiftId}`);
    const heldOut = G.ledger.find((e) => e.label === 'Clocked out' && (e.state === 'held' || e.state === 'queued' || e.state === 'sending') && e.level === cur.level);
    const rel = led(`release #${run.shiftId}`);
    const rows = [];
    rows.push(`<li class="${created ? 'ok' : 'wait'}"><b>Pay locked</b> ${created ? `${rs(run.locked)} · ${tx(created.hash)}` : 'pending…'}</li>`);
    rows.push(`<li class="${cin ? 'ok' : 'wait'}"><b>Clock in</b> ${cin ? `site time ${fmtTime(cin.siteTime)} · ${tx(cin.hash)}` : G.online === false ? 'queued – will sync' : 'sending…'}</li>`);
    if (cout) {
      const late = cout.landedAt && cout.siteTime && cout.landedAt - cout.siteTime > 5;
      rows.push(`<li class="ok"><b>Clock out</b> site time ${fmtTime(cout.siteTime)}${late ? ` · <span class="hl">synced ${Math.round(cout.landedAt - cout.siteTime)}s later, earlier time kept</span>` : ''} · ${rs(cout.amount)} earned · ${tx(cout.hash)}</li>`);
    } else if (heldOut) {
      rows.push(`<li class="held"><b>Clock out</b> ${heldOut.state === 'held' ? `NO SIGNAL · proof saved on phone (site time ${fmtTime(heldOut.siteTime)})` : `signal back · syncing proof (site time ${fmtTime(heldOut.siteTime)})…`}</li>`);
    } else rows.push('<li class="wait"><b>Clock out</b> sending…</li>');
    if (s?.status === 'Paid' || rel?.state === 'done') {
      rows.push(`<li class="ok paid"><b>PAID</b> ${rs(s?.payable ?? rel?.amount)} tPKR to your wallet · ${tx(s?.tx?.release || rel?.hash)}</li>`);
    } else if (rel?.releaseAt || s?.disputeEnds) {
      const at = rel?.releaseAt || (s.disputeEnds - G.chainOffset) * 1000;
      const left = Math.max(0, Math.ceil((at - Date.now()) / 1000));
      rows.push(`<li class="wait"><b>Payout</b> ${left ? `automatic in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} (2-min dispute window) — keep playing` : 'releasing…'}</li>`);
    }
    let trick = '';
    if (cur.level === 4) {
      trick = `<div class="verdict"><b>Signal died at clock-out.</b> Your check-out proof was saved on the phone and submitted later; the contract recorded the site-signed time, not the time the signal came back. Proofs stay valid for 12 hours.</div>`;
    } else if (cur.trick) {
      const r = cur.trick.result || {};
      trick = `<div class="verdict"><b>${esc(L.boss)} tried: ${esc(L.trickName.toLowerCase())}.</b> Contract said <code>${esc(r.name)}</code> — ${esc(r.message)} <small>${esc(cur.trick.why || '')}</small></div>`;
    } else if (cur.level === 2) trick = '<div class="verdict wait">The thekedar drove off… asking the contract who can still pay you…</div>';
    box.innerHTML = `<div class="oh">YOUR SHIFT, ON-CHAIN${run.shiftId != null ? ` · #${run.shiftId}` : ''}</div><ul>${rows.join('')}</ul>${trick}`;
  }

  function showFinale() {
    const f = FACTS.win;
    setOverlay(`
      <div class="result">
        <div id="fTitle"></div>
        <p class="tag">Four shifts. Four tricks. Zero rupees stolen.</p>
        <div class="balbig">${rs(G.balance)} <small>tPKR in your wallet</small></div>
        <div class="fact"><div class="fh">REAL WORLD · ${esc(f.title)}</div><p>${esc(f.text)}</p><small>Source: ${f.sources.map(esc).join('; ')}. <a href="/play/SOURCES.md" target="_blank" rel="noopener">All sources</a></small></div>
        <div class="btns"><button class="pbtn big" data-primary data-go="how">HOW IT WORKS</button><button class="pbtn ghost" data-go="title">TITLE</button></div>
      </div>`, 'center');
    $('#fTitle').append(pixelLabel('PAYDAY!', { scale: window.innerWidth < 760 ? 5 : 8, color: '#ffcc33', shadow: '#a3122a' }));
    sfx('win');
  }

  function showHow() {
    game.stop();
    const ex = G.cfg?.explorer;
    const esc_ = G.cfg?.contracts?.escrow;
    setOverlay(`
      <div class="how">
        <h2 class="h">HOW IT WORKS</h2>
        <ol>
          <li><b>Pay is locked first.</b> When a shift starts, the employer's wages for it move into the PayrollEscrow contract. Locked pay can never be withdrawn by the employer.</li>
          <li><b>Clock in with a signed QR.</b> The site's device signs the time; your phone signs the check-in with your own key. Hours are written once — there is no edit function.</li>
          <li><b>Offline is fine.</b> A scanned proof can be submitted up to 12 hours later, and the contract keeps the site's signed time.</li>
          <li><b>Pay releases itself.</b> After a short dispute window (2 minutes here), anyone can call <code>release</code> — the boss vanishing changes nothing.</li>
          <li><b>No sub-minimum wages.</b> The contract checks the provincial minimum (Sindh: Rs ${esc(G.cfg?.minRate || 193)}/h). This game pays Rs ${esc(G.cfg?.rate || 2400)}/h.</li>
        </ol>
        <p>Your guest wallet: <code>${esc(G.player?.address || 'pending')}</code>. Gas is paid by the ShiftProof relayer; the tPKR is a test token.</p>
        <p class="links">
          <a class="pbtn" href="/" target="_blank" rel="noopener">OPEN SHIFTPROOF</a>
          ${ex && esc_ ? `<a class="pbtn" href="${ex}/address/${esc_}" target="_blank" rel="noopener">ESCROW ON EXPLORER</a>` : `<span class="fine">Local chain (${esc(G.cfg?.chainName || 'dev')}) — no public explorer; hashes are shown short.</span>`}
          <a class="pbtn ghost" href="/play/SOURCES.md" target="_blank" rel="noopener">SOURCES</a>
        </p>
        <div class="btns"><button class="pbtn big" data-primary data-go="title">BACK</button></div>
      </div>`);
    titleLoop();
  }

  // ---------------------------------------------------------------- go
  renderWallet();
  renderLedger();
  renderStatus();
  showTitle();
  chain.init().then(() => { renderWallet(); renderStatus(); animateBalance(G.balance); });
  window.__pp = { game, chain, G, go };
}
