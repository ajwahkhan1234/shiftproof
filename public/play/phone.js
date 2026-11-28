// Party mode, phone side: /play?party=<id>
// Join → (wallet + addWorker + createShift) → scan the big screen's site QR to
// clock in → whack-the-boss while you work → scan again to clock out → paid.
import { pixelLabel } from './pixfont.js';
import { drawSprite } from './sprites.js';
import { drawText } from './pixfont.js';
import { sfx, unlockAudio, setSound, soundOn } from './audio.js';
import { scanQr } from './scanner.js';
import * as chain from './guest.js';

const { G } = chain;
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rs = (n) => `Rs ${Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtTime = (sec) => (sec ? new Date(sec * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
const mmss = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, Math.floor(s)) % 60).padStart(2, '0')}`;

export async function startPhone(partyId) {
  document.body.classList.add('phone');
  const app = $('#app');
  const wrap = document.createElement('div');
  wrap.className = 'phone-wrap';
  app.append(wrap);
  $('#logoTitle').append(pixelLabel('PARTY', { scale: 3, color: '#ffcc33', shadow: '#a3122a' }));
  $('#sound').textContent = soundOn() ? 'SOUND ON' : 'SOUND OFF';
  $('#sound').onclick = () => { setSound(!soundOn()); $('#sound').textContent = soundOn() ? 'SOUND ON' : 'SOUND OFF'; };

  const st = { party: null, shift: null, player: null, joined: false, joining: false, joinOut: null, run: null, pending: null, error: null, lastStatus: null, balance: 0 };
  let runKey = null;

  await chain.init({ partyId });

  function chipUpdate() {
    const chip = $('#chainChip');
    const n = chain.pendingCount();
    if (G.online === false) { chip.className = 'chip off'; chip.textContent = `OFFLINE – WILL SYNC${n ? ` (${n})` : ''}`; }
    else if (n) { chip.className = 'chip sync'; chip.textContent = `SYNCING ${n}`; }
    else { chip.className = 'chip live'; chip.textContent = `LIVE · ${G.cfg?.chainName || ''}`; }
  }
  chain.on((type, data) => {
    chipUpdate();
    if (type === 'tx') { sfx('tx'); poll(); }
    if (type === 'error') { st.error = `${data.reason.name}: ${data.reason.message}`; st.pending = null; render(); }
    if (type === 'ledger') render();
  });

  async function poll() {
    try {
      const me = await chain.api(`party/me?id=${encodeURIComponent(partyId)}`);
      st.party = me.party;
      st.player = me.player;
      st.shift = me.shift;
      if (me.chainNow) G.chainOffset = me.chainNow - Date.now() / 1000;
      if (me.balance != null) st.balance = me.balance;
      if (st.shift && (!runKey || G.runs[runKey]?.shiftId !== st.shift.id)) {
        runKey = Object.values(G.runs).find((r) => r.shiftId === st.shift.id)?.key || chain.newRun(null, { shiftId: st.shift.id, party: partyId });
      }
      if (st.shift?.status !== st.lastStatus) {
        if (st.lastStatus && st.shift?.status === 'Paid') { sfx('win'); navigator.vibrate?.([80, 60, 80]); }
        else if (st.lastStatus) sfx('clock');
        st.lastStatus = st.shift?.status;
        st.pending = null;
      }
      render();
    } catch (err) {
      if (err.status === 400) { st.error = err.message; render(); }
    }
  }

  async function join() {
    if (st.joining) return;
    unlockAudio();
    st.joining = true; st.error = null;
    render();
    try {
      const name = $('#jname')?.value || '';
      const out = await chain.api('party/join', { id: partyId, name });
      st.joinOut = out;
      G.player = { ...out.player, owner: G.owner };
      sfx('coin');
      await poll();
    } catch (err) {
      st.error = err.message;
    } finally { st.joining = false; render(); }
  }

  async function geo() {
    if (!navigator.geolocation) return null;
    return new Promise((res) => {
      navigator.geolocation.getCurrentPosition(
        (p) => res({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
        () => res(null), { timeout: 4000, maximumAge: 60000, enableHighAccuracy: false });
    });
  }

  async function clock(action) {
    unlockAudio();
    st.error = null;
    const qr = await scanQr({ title: action === 'checkIn' ? 'Scan the SITE QR to clock in' : 'Scan the SITE QR to clock out' });
    if (!qr) return;
    const where = await geo();
    st.pending = action;
    render();
    chain.clock(runKey, action, { qr, geo: where });
  }

  // ------------------------------------------------------------ render
  let lastHtml = '';
  function render() {
    const p = st.party;
    const s = st.shift;
    const now = Date.now() / 1000;
    let html = '';
    if (!p && !st.error) html = card('<p>Connecting to the party…</p>');
    else if (!s) {
      const ended = p && (p.phase === 'checkout' || p.state !== 'live');
      html = card(`
        <div id="jl" class="plabel"></div>
        <h2>YOU'RE INVITED TO WORK</h2>
        <p>Join the shift on the big screen. Your pay is locked in escrow <b>before</b> you start — the boss can't take it back.</p>
        ${ended ? '<p class="warn">This party shift has ended.</p>' : `
        <input id="jname" maxlength="18" placeholder="YOUR NAME (OR LEAVE BLANK)" value="${esc(st.player?.name || '')}" autocomplete="off">
        <button class="pbtn big" id="joinBtn" ${st.joining ? 'disabled' : ''}>${st.joining ? 'JOINING…' : 'JOIN THE SHIFT'}</button>`}
        ${st.joining ? `<ul class="steps"><li class="now">Creating your wallet (no sign-up)…</li><li class="now">Linking you to the employer…</li><li class="now">Employer locking your pay in escrow…</li></ul>` : ''}
        ${st.error ? `<p class="warn">${esc(st.error)}</p>` : ''}`);
    } else {
      const tx = (h) => (h ? (chain.txLink(h) ? `<a href="${chain.txLink(h)}" target="_blank" rel="noopener">${chain.shortHash(h)}</a>` : `<code>${chain.shortHash(h)}</code>`) : '');
      const startsIn = p ? new Date(p.startsAt).getTime() / 1000 - now : 0;
      const endsIn = p ? new Date(p.endsAt).getTime() / 1000 - now : 0;
      const checkoutCall = p?.phase === 'checkout';
      const ORDER = ['Scheduled', 'CheckedIn', 'CheckedOut', 'Paid'];
      const at = ORDER.indexOf(s.status);
      const led = (sub) => G.ledger.find((e) => e.sub === `${sub} #${s.id}` && e.hash)?.hash;
      const inTx = s.tx.checkIn || led('checkIn');
      const outTx = s.tx.checkOut || led('checkOut');
      const cls = (i, pend) => (at >= i ? 'done' : st.pending === pend ? 'now' : 'todo');
      const steps = `
        <ul class="steps">
          <li class="done">Wallet ${esc(st.player?.name || '')} · <code>${esc((st.player?.address || '').slice(0, 10))}…</code></li>
          <li class="done">Pay locked: ${rs(s.locked)} · ${tx(s.tx.created)}</li>
          <li class="${cls(1, 'checkIn')}">Clock in ${at >= 1 ? `· ${s.checkIn ? new Date(s.checkIn).toLocaleTimeString() : ''} ${tx(inTx)}` : st.pending === 'checkIn' ? '· sending…' : ''}</li>
          <li class="${cls(2, 'checkOut')}">Clock out ${at >= 2 ? `· ${rs(s.payable)} earned · ${tx(outTx)}` : st.pending === 'checkOut' ? '· sending…' : ''}</li>
          <li class="${at >= 3 ? 'done' : 'todo'}">Paid ${s.tx.release ? `· ${tx(s.tx.release)}` : ''}</li>
        </ul>`;
      let main = '';
      if (s.status === 'Scheduled') {
        main = `<h2>${startsIn > 0 ? `SHIFT STARTS IN ${mmss(startsIn)}` : 'SHIFT IS ON'}</h2>
          <div class="big-amt">${rs(s.locked)}</div><p>locked in escrow for you</p>
          <button class="pbtn big" id="ciBtn" ${st.pending ? 'disabled' : ''}>${st.pending ? 'CLOCKING IN…' : 'SCAN SITE QR · CLOCK IN'}</button>
          <p class="fine">Point your camera at the SITE QR on the big screen. It changes every 30 s.</p>`;
      } else if (s.status === 'CheckedIn') {
        main = checkoutCall
          ? `<h2 class="blinkit">SHIFT OVER — CLOCK OUT!</h2><button class="pbtn big" id="coBtn" ${st.pending ? 'disabled' : ''}>${st.pending ? 'CLOCKING OUT…' : 'SCAN SITE QR · CLOCK OUT'}</button>`
          : `<h2>ON SHIFT · ${mmss(endsIn)} LEFT</h2><p>Earning Rs ${(G.cfg?.rate || 2400).toLocaleString()}/h. Whack the boss while you wait:</p>
             <canvas id="mini" class="mini" width="160" height="112"></canvas>
             <button class="pbtn ghost" id="coBtn" ${st.pending ? 'disabled' : ''}>${st.pending ? 'CLOCKING OUT…' : 'CLOCK OUT EARLY'}</button>`;
      } else if (s.status === 'CheckedOut') {
        const left = s.disputeEnds ? s.disputeEnds - (now + G.chainOffset) : 0;
        main = `<h2>CLOCKED OUT</h2><div class="big-amt">${rs(s.payable)}</div>
          <p>Pay releases automatically in</p><div class="countdown">${left > 0 ? mmss(left) : 'any second…'}</div>
          <p class="fine">2-minute dispute window. Nobody needs to approve it — not even the boss.</p>`;
      } else if (s.status === 'Paid') {
        main = `<div id="paidL" class="plabel"></div><div class="big-amt paid-burst">+${rs(s.payable)}</div>
          <p>tPKR is in your wallet. Balance: <b>${rs(st.balance)}</b></p>
          <a class="pbtn" href="/play">PLAY PAYDAY PANIC SOLO</a>`;
      } else {
        main = `<h2>${esc(s.status)}</h2>`;
      }
      html = card(`${main}${st.error ? `<p class="warn">${esc(st.error)}</p>` : ''}`) + card(`<div class="ch">YOUR SHIFT ON-CHAIN · #${s.id}</div>${steps}`);
    }
    if (html === lastHtml) return;
    lastHtml = html;
    const hadMini = Boolean($('#mini'));
    const typed = $('#jname')?.value;
    const focused = document.activeElement?.id === 'jname';
    wrap.innerHTML = html;
    if (typed != null && $('#jname')) { $('#jname').value = typed; if (focused) $('#jname').focus(); }
    $('#jl')?.append(pixelLabel('PAYDAY PANIC', { scale: 3, color: '#ffcc33', shadow: '#a3122a' }));
    $('#paidL')?.append(pixelLabel('PAYDAY!', { scale: 6, color: '#ffcc33', shadow: '#a3122a' }));
    $('#joinBtn')?.addEventListener('click', join);
    $('#ciBtn')?.addEventListener('click', () => clock('checkIn'));
    $('#coBtn')?.addEventListener('click', () => clock('checkOut'));
    if ($('#mini')) mini($('#mini'), hadMini);
  }
  const card = (inner) => `<div class="phone-card">${inner}</div>`;

  // ------------------------------------------------------------ whack the boss
  let miniState = { score: 0, holes: [], t: 0 };
  let miniRaf = 0;
  function mini(c, keep) {
    cancelAnimationFrame(miniRaf);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    if (!keep) miniState = { score: miniState.score, holes: [0, 1, 2, 3, 4, 5].map((i) => ({ x: 20 + (i % 3) * 50, y: 40 + Math.floor(i / 3) * 40, up: 0, bonk: 0 })), t: 0 };
    if (!miniState.holes.length) miniState.holes = [0, 1, 2, 3, 4, 5].map((i) => ({ x: 20 + (i % 3) * 50, y: 40 + Math.floor(i / 3) * 40, up: 0, bonk: 0 }));
    c.onpointerdown = (e) => {
      const r = c.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * 160, y = ((e.clientY - r.top) / r.height) * 112;
      for (const h of miniState.holes) if (h.up > 0 && !h.bonk && x > h.x - 4 && x < h.x + 22 && y > h.y - 20 && y < h.y + 6) { h.bonk = 0.4; miniState.score++; sfx('coin'); }
    };
    let last = performance.now();
    const f = (t) => {
      const dt = Math.min(0.05, (t - last) / 1000); last = t;
      miniState.t += dt;
      for (const h of miniState.holes) {
        if (h.bonk > 0) { h.bonk -= dt; if (h.bonk <= 0) h.up = 0; }
        else if (h.up > 0) h.up -= dt;
        else if (Math.random() < dt * 0.35) h.up = 0.9 + Math.random() * 0.6;
      }
      ctx.fillStyle = '#012255'; ctx.fillRect(0, 0, 160, 112);
      ctx.fillStyle = '#0054d0'; ctx.fillRect(0, 0, 160, 12);
      drawText(ctx, `BOSSES BONKED: ${miniState.score}`, 4, 3, '#f4f8ff');
      for (const h of miniState.holes) {
        ctx.fillStyle = '#000814'; ctx.fillRect(h.x - 4, h.y - 1, 26, 5);
        if (h.up > 0 || h.bonk > 0) {
          ctx.save(); ctx.beginPath(); ctx.rect(h.x - 4, h.y - 20, 26, 22); ctx.clip();
          drawSprite(ctx, 'boss0', h.x + 2, h.y - 18 + (h.bonk > 0 ? 8 : 0), { over: h.bonk > 0 ? { w: '#007bfc', f: '#bfe3ff' } : null });
          ctx.restore();
          if (h.bonk > 0) drawText(ctx, 'NOPE!', h.x + 9, h.y - 28, '#ffcc33', 1, 'center', '#000814');
        }
        ctx.fillStyle = '#5a3a1a'; ctx.fillRect(h.x - 4, h.y + 2, 26, 4);
      }
      miniRaf = requestAnimationFrame(f);
    };
    miniRaf = requestAnimationFrame(f);
  }

  render();
  await poll();
  setInterval(poll, 3000);
  setInterval(render, 1000);
  chipUpdate();
  window.__ppPhone = { st, G, chain };
}
