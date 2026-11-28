/**
 * The worker's screen: today's shift, clock in / out, pay history.
 *
 * Clock in = scan the site's rotating QR + location check + passkey. With no
 * signal the scanned proof is saved on the phone and submitted when signal
 * returns; the contract records the site's signed time, not the arrival time,
 * and accepts proofs up to 12 hours old.
 */
import { api } from '../api.js';
import { icon, escapeHtml, toast, empty } from '../ui.js';
import {
  createPasskeyWallet, act, rs, shortAddr, txLink, statusPill, startCountdowns, getPosition,
  scanSiteQr, outbox, isOnline, txToast, passkeySupported,
} from '../onchain.js';
import { openDispute } from './escrow.js';

const T = {
  en: {
    title: 'My shift', sub: 'Pay locked before you start. Released automatically after.',
    noWallet: 'Set up your passkey wallet', noWalletText: 'Your fingerprint or face unlock signs your clock-ins. No seed phrase, no fees — and nobody else can clock in as you.',
    create: 'Create passkey wallet', earned: 'Earned on ShiftProof', today: 'Today\'s shift', nothing: 'No shift right now',
    nothingText: 'When your employer schedules you, the shift — and the pay already locked for it — appears here.',
    clockIn: 'Clock in', clockOut: 'Clock out', locked: 'locked for this shift', payIn: 'Automatic payout in',
    paid: 'Paid', history: 'Pay history', offline: 'Saved offline, will sync', sync: 'Sync now', recorded: 'Recorded on-chain',
    dispute: 'Dispute', scanning: 'Scan the site QR', where: 'Checking location…', lang: 'اردو',
  },
  ur: {
    title: 'میری شفٹ', sub: 'کام شروع ہونے سے پہلے تنخواہ محفوظ۔ بعد میں خود بخود ادائیگی۔',
    noWallet: 'اپنا پاس کی والٹ بنائیں', noWalletText: 'آپ کا فنگر پرنٹ یا چہرہ آپ کی حاضری پر دستخط کرتا ہے۔ کوئی فیس نہیں، اور کوئی اور آپ کی جگہ حاضری نہیں لگا سکتا۔',
    create: 'پاس کی والٹ بنائیں', earned: 'شفٹ پروف پر کمائی', today: 'آج کی شفٹ', nothing: 'ابھی کوئی شفٹ نہیں',
    nothingText: 'جب آپ کا مالک شفٹ لگائے گا، شفٹ اور اس کی محفوظ تنخواہ یہاں نظر آئے گی۔',
    clockIn: 'حاضری لگائیں', clockOut: 'چھٹی کریں', locked: 'اس شفٹ کے لیے محفوظ', payIn: 'خودکار ادائیگی',
    paid: 'ادا ہو گیا', history: 'ادائیگیوں کی تاریخ', offline: 'آف لائن محفوظ، بعد میں بھیجا جائے گا', sync: 'ابھی بھیجیں', recorded: 'بلاک چین پر درج',
    dispute: 'اعتراض', scanning: 'سائٹ کا QR اسکین کریں', where: 'مقام چیک ہو رہا ہے…', lang: 'English',
  },
};
const state = { offline: false };
let lang = (() => { try { return localStorage.getItem('sp_lang') || 'en'; } catch { return 'en'; } })();

const fmt = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—');
const fmtDay = (iso) => new Date(iso).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });

export async function renderWorkerShift(ctx) {
  const { body, setTitle, setActions } = ctx;
  const t = T[lang];
  setTitle(t.title, t.sub);
  setActions([{ label: t.lang, onClick: () => { lang = lang === 'en' ? 'ur' : 'en'; try { localStorage.setItem('sp_lang', lang); } catch { /* fine */ } ctx.refresh(); } }]);
  body.innerHTML = '<div class="skeleton" style="height:260px"></div>';

  let me, ov, queued, offline = false;
  try {
    [me, ov, queued] = await Promise.all([api.get('chain/me'), api.get('chain/overview'), outbox.all().catch(() => [])]);
    try { localStorage.setItem('sp_last_worker', JSON.stringify({ me, ov, at: Date.now() })); } catch { /* fine */ }
  } catch (err) {
    // No signal: work from the last copy so the worker can still scan and save a proof.
    queued = await outbox.all().catch(() => []);
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem('sp_last_worker') || 'null'); } catch { /* none */ }
    if (!cached) {
      body.innerHTML = queued.length ? offlineBanner(queued, t) : empty({ icon: 'alert', title: 'No connection', message: escapeHtml(err.message) });
      wireOffline(ctx, body);
      return;
    }
    ({ me, ov } = cached);
    offline = true;
  }
  state.offline = offline;
  body.dir = lang === 'ur' ? 'rtl' : 'ltr';
  body.classList.toggle('sp-urdu', lang === 'ur');

  if (!me.wallet) {
    body.innerHTML = `
      <section class="panel sp-hero-card"><div class="panel__body">
        <div class="sp-hero-card__ic">${icon('shield')}</div>
        <h2>${t.noWallet}</h2><p class="muted">${t.noWalletText}</p>
        <button class="btn btn--primary btn--lg sp-big" id="mkWallet" type="button">${icon('lock')}${t.create}</button>
        ${passkeySupported() ? '' : '<p class="tiny muted" style="margin-top:10px">This browser cannot create passkeys. Open ShiftProof in Chrome or Safari on your phone.</p>'}
      </div></section>`;
    body.querySelector('#mkWallet').addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      try { await createPasskeyWallet(ctx.me); toast('Passkey wallet ready.', 'ok'); ctx.refresh(); }
      catch (err) { toast(err.name === 'NotAllowedError' ? 'Passkey creation was cancelled.' : err.message, 'bad'); e.currentTarget.disabled = false; }
    });
    return;
  }

  const shifts = ov.shifts || [];
  const now = Date.now();
  const current = shifts.find((s) => s.status === 'CheckedIn')
    || shifts.filter((s) => s.status === 'Scheduled' && new Date(s.end) > now && new Date(s.start) - now < 18 * 3600000)
      .sort((a, b) => new Date(a.start) - new Date(b.start))[0];
  const pending = shifts.filter((s) => s.status === 'CheckedOut' || s.status === 'Disputed');
  const history = shifts.filter((s) => s.status === 'Paid' || s.status === 'Resolved');
  const earned = Number(BigInt(me.tokenBalance || 0) / 10n ** 14n) / 1e4;
  const queuedIds = new Set(queued.map((q) => `${q.action}:${q.params.shiftId}`));

  body.innerHTML = `
    ${offline ? `<div class="sp-sync sp-sync--offline sp-sync--banner">${icon('alert')}<div><b>No signal.</b> You can still clock in or out: the site's proof is saved on this phone and sent when signal returns.</div></div>` : ''}
    ${queued.length ? offlineBanner(queued, t) : ''}
    <div class="sp-worker">
      <section class="panel sp-today">
        <div class="panel__head"><h2>${t.today}</h2>
          ${current ? statusPill(current) : ''}</div>
        <div class="panel__body">${current ? todayCard(current, t, queuedIds) : empty({ icon: 'calendar', title: t.nothing, message: t.nothingText })}</div>
      </section>

      <section class="stat sp-earned">
        <div class="stat__label">${t.earned}</div>
        <div class="stat__value money-figure">${rs(earned)}</div>
        <div class="stat__note">tPKR in ${txLink(me.wallet.url, shortAddr(me.wallet.address))}</div>
      </section>
    </div>

    ${pending.length ? `<section class="panel view__section"><div class="panel__head"><h2>${t.payIn}</h2></div>
      <ul class="sp-paylist">${pending.map((s) => payRow(s, t)).join('')}</ul></section>` : ''}

    <section class="panel view__section"><div class="panel__head"><h2>${t.history}</h2></div>
      ${history.length ? `<ul class="sp-paylist">${history.map((s) => payRow(s, t)).join('')}</ul>`
        : '<div class="panel__body"><p class="tiny muted">No paid shifts yet.</p></div>'}</section>`;

  startCountdowns();
  wireOffline(ctx, body);
  body.querySelectorAll('[data-dispute]').forEach((b) => b.addEventListener('click', () => openDispute(ctx, Number(b.dataset.dispute))));
  body.querySelector('[data-clock]')?.addEventListener('click', (e) => clock(ctx, current, e.currentTarget.dataset.clock, e.currentTarget, t));
}

function todayCard(s, t, queuedIds) {
  const isIn = s.status === 'CheckedIn';
  const action = isIn ? 'checkOut' : 'checkIn';
  const waiting = queuedIds.has(`${action}:${s.id}`);
  return `
    <div class="sp-today__site">${icon('globe')}<b>${escapeHtml(s.siteName)}</b></div>
    <div class="sp-today__time">${fmt(s.start)} – ${fmt(s.end)}</div>
    <div class="sp-today__lock">${icon('lock')}<span><b>${rs(s.locked)}</b> ${t.locked} · ${rs(s.rate)}/h</span></div>
    ${isIn ? `<div class="sp-today__in">${icon('checkCircle')} In at ${fmt(s.checkIn)} · ${t.recorded} ${txLink(s.tx.checkIn, 'tx')}</div>` : ''}
    ${waiting ? `<div class="sp-sync sp-sync--offline">${icon('inbox')}${t.offline}</div>`
      : `<button class="btn btn--lg sp-clock ${isIn ? 'sp-clock--out' : ''}" data-clock="${action}" type="button">
          ${icon('clock')}${isIn ? t.clockOut : t.clockIn}</button>
         <p class="tiny muted sp-clock__hint">${icon('grid')} QR · ${icon('globe')} location · ${icon('lock')} passkey</p>`}`;
}

function payRow(s, t) {
  const hrs = s.checkIn && s.checkOut ? ((new Date(s.checkOut) - new Date(s.checkIn)) / 3600000).toFixed(2) : '—';
  let right = '';
  if (s.status === 'CheckedOut') right = s.releaseDue ? '<span class="muted">releasing…</span>'
    : `<span class="sp-count" data-countdown="${s.disputeEnds}" data-done="releasing…"></span> <button class="btn btn--sm" data-dispute="${s.id}" type="button">${t.dispute}</button>`;
  else if (s.status === 'Disputed') right = '<span class="pill pill--rejected">Disputed</span>';
  else right = `<span class="pill pill--approved">${t.paid}</span> ${txLink(s.tx.release, 'tx')}`;
  return `<li class="sp-pay">
    <div><b>${fmtDay(s.start)}</b> · ${escapeHtml(s.siteName)}<div class="tiny muted">${fmt(s.checkIn)}–${fmt(s.checkOut)} · ${hrs} h
      ${s.flagged ? ' · <span class="pill pill--late">flagged</span>' : ''}</div></div>
    <div class="sp-pay__amt money-figure">${rs(s.payable)}</div>
    <div class="sp-pay__right">${right}</div></li>`;
}

function offlineBanner(queued, t) {
  return `<div class="sp-sync sp-sync--offline sp-sync--banner">${icon('inbox')}
    <div><b>${t.offline}</b><div class="tiny">${queued.map((q) => `${q.action === 'checkIn' ? 'Clock in' : 'Clock out'} · shift #${q.params.shiftId} · scanned ${new Date(q.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`).join('<br>')}</div></div>
    <button class="btn btn--sm btn--primary" id="syncNow" type="button">${t.sync}</button></div>`;
}

function wireOffline(ctx, root) {
  root.querySelector('#syncNow')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    for (const q of await outbox.all()) {
      try {
        const out = await act(q.action, q.params);
        await outbox.remove(q.id);
        txToast(`${T[lang].recorded}: shift #${q.params.shiftId} (site time ${new Date(q.params.siteTimeMs).toLocaleTimeString()})`, out.url);
      } catch (err) {
        toast(err.status === 0 ? 'Still no connection.' : err.message, 'bad');
        if (err.status !== 0 && err.payload?.reason) await outbox.remove(q.id); // rejected for good
        break;
      }
    }
    ctx.refresh();
  });
}

async function clock(ctx, shift, action, btn, t) {
  let qr;
  try { qr = await scanSiteQr({ title: t.scanning }); } catch { return; }
  btn.disabled = true;
  btn.textContent = t.where;
  const pos = await getPosition(6000);
  const siteTimeMs = Number(qr.split('|')[2]) * 1000;
  const params = { shiftId: shift.id, qr, lat: pos?.lat ?? null, lng: pos?.lng ?? null, accuracy: pos?.accuracy ?? null, siteTimeMs };

  const saveOffline = async () => {
    await outbox.add({ action, params });
    toast(`${t.offline}. Proof scanned at ${new Date(siteTimeMs).toLocaleTimeString()} — valid for 12 hours.`, 'warn');
    ctx.refresh();
  };
  if (!isOnline() || state.offline) return saveOffline();
  try {
    const out = await act(action, params, { onStage: (s) => { btn.textContent = { preparing: 'Preparing…', signing: 'Confirm with your passkey…', sending: 'Recording on-chain…' }[s]; } });
    txToast(`${action === 'checkIn' ? 'Clocked in' : 'Clocked out'} — ${t.recorded}.`, out.url);
    ctx.refresh();
  } catch (err) {
    if (err.status === 0) return saveOffline();
    toast(err?.name === 'NotAllowedError' ? 'Passkey confirmation was cancelled.' : err.message, 'bad');
    btn.disabled = false;
    btn.innerHTML = `${icon('clock')}${action === 'checkIn' ? t.clockIn : t.clockOut}`;
  }
}
