/**
 * ShiftProof employer screens: the escrow, shifts, sites and worker wallets.
 *
 * Everything that moves money or creates a shift is signed by the employer's
 * passkey and enforced again by the PayrollEscrow contract.
 */
import { api } from '../api.js';
import { icon, escapeHtml, avatar, toast, modal, closeModal, empty } from '../ui.js';
import {
  chainConfig, createPasskeyWallet, actWithUi, rs, shortAddr, txLink, statusPill, startCountdowns,
  getPosition, passkeySupported, vendorLib,
} from '../onchain.js';

const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const fmtClock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—');
const hoursBetween = (a, b) => (new Date(b) - new Date(a)) / 3600000;

async function load() {
  const [me, ov, cfg] = await Promise.all([api.get('chain/me'), api.get('chain/overview'), chainConfig()]);
  return { me, ov, cfg };
}

function loading(body) {
  body.innerHTML = `<div class="stats">${'<div class="skeleton" style="height:110px"></div>'.repeat(4)}</div>
    <div class="skeleton" style="height:320px;margin-top:18px"></div>`;
}

function errorBox(body, err) {
  body.innerHTML = empty({ icon: 'alert', title: 'Could not reach the chain', message: escapeHtml(err.message) });
}

// ===================================================================== Setup
function setupSteps(me) {
  const steps = [
    { done: Boolean(me.wallet), title: 'Create your passkey wallet', text: 'A smart wallet controlled by your phone\'s fingerprint or face unlock. No seed phrase, no gas.', action: 'wallet', label: 'Create passkey wallet' },
    { done: Boolean(me.employer?.registered), title: 'Register as an employer', text: 'Creates your employer profile in the PayrollEscrow contract.', action: 'register', label: 'Register' },
    { done: Number(me.tokenBalance) > 0 || Number(me.employer?.balance) > 0, title: 'Get test rupees', text: 'tPKR is a test rupee pegged 1:1 to PKR. Testnet only — no real money.', action: 'faucet', label: 'Get Rs 250,000 tPKR' },
    { done: Boolean(me.approved), title: 'Allow the escrow to take deposits', text: 'One-time approval so Deposit can move tPKR into the escrow.', action: 'approve', label: 'Approve escrow' },
  ];
  return steps;
}

function renderSetup(steps) {
  const next = steps.findIndex((s) => !s.done);
  return `
    <section class="panel sp-setup">
      <div class="panel__head"><h2>Set up the escrow</h2>
        <span class="tiny muted">${steps.filter((s) => s.done).length} of ${steps.length} done</span></div>
      <div class="panel__body">
        <ol class="sp-steps">
          ${steps.map((s, i) => `
            <li class="sp-step ${s.done ? 'is-done' : ''} ${i === next ? 'is-next' : ''}">
              <span class="sp-step__dot">${s.done ? icon('check') : i + 1}</span>
              <div class="sp-step__text"><strong>${escapeHtml(s.title)}</strong>
                <div class="tiny muted">${escapeHtml(s.text)}</div></div>
              ${!s.done && i === next ? `<button class="btn btn--primary btn--sm" data-step="${s.action}" type="button">${escapeHtml(s.label)}</button>` : ''}
            </li>`).join('')}
        </ol>
      </div>
    </section>`;
}

function wireSetup(ctx, root) {
  root.querySelectorAll('[data-step]').forEach((btn) => btn.addEventListener('click', async () => {
    const step = btn.dataset.step;
    try {
      if (step === 'wallet') {
        btn.disabled = true; btn.textContent = 'Waiting for your passkey…';
        if (!passkeySupported()) throw new Error('This browser cannot create passkeys.');
        await createPasskeyWallet(ctx.me);
        toast('Passkey wallet created.', 'ok');
      } else if (step === 'register') await actWithUi(btn, 'register', {}, 'Registered as an employer.');
      else if (step === 'faucet') await actWithUi(btn, 'faucet', {}, 'Rs 250,000 test rupees added.');
      else if (step === 'approve') await actWithUi(btn, 'approve', {}, 'Escrow approved.');
      ctx.refresh();
    } catch (err) {
      if (step === 'wallet') { toast(err.name === 'NotAllowedError' ? 'Passkey creation was cancelled.' : err.message, 'bad'); btn.disabled = false; btn.textContent = 'Create passkey wallet'; }
    }
  }));
}

// ===================================================================== Escrow
export async function renderEscrow(ctx) {
  const { body, setTitle, setActions } = ctx;
  setTitle('Escrow', 'Wages locked before every shift, released automatically after it');
  loading(body);
  let d;
  try { d = await load(); } catch (err) { return errorBox(body, err); }
  const { me, ov, cfg } = d;
  const steps = setupSteps(me);
  const ready = steps.every((s) => s.done);

  if (me.employer?.registered) {
    setActions([
      { label: 'Create shift', icon: 'plus', variant: 'primary', onClick: () => openCreateShift(ctx, ov, cfg) },
    ]);
  }

  const emp = me.employer || { balance: '0', locked: '0' };
  const wei = (v) => Number(BigInt(v || 0) / 10n ** 14n) / 1e4;
  const unlocked = wei(emp.balance);
  const locked = wei(emp.locked);
  const paid = ov.shifts?.filter((s) => s.status === 'Paid' || s.status === 'Resolved').reduce((t, s) => t + (s.payable || 0), 0) || 0;
  const live = (ov.shifts || []).filter((s) => ['Scheduled', 'CheckedIn', 'CheckedOut', 'Disputed'].includes(s.status));

  body.innerHTML = `
    ${ready ? '' : renderSetup(steps)}
    <div class="stats sp-stats">
      <div class="stat stat--headline sp-escrow-card">
        <div class="stat__label">${icon('lock')} In escrow</div>
        <div class="stat__value money-figure">${rs(unlocked + locked)}</div>
        <div class="sp-split">
          <div><span class="sp-dot sp-dot--locked"></span>Locked for shifts <b>${rs(locked)}</b></div>
          <div><span class="sp-dot sp-dot--free"></span>Unlocked <b>${rs(unlocked)}</b></div>
        </div>
        <div class="sp-bar"><span style="width:${unlocked + locked ? (locked / (unlocked + locked)) * 100 : 0}%"></span></div>
        <div class="btn-row" style="margin-top:14px">
          <button class="btn btn--sm sp-btn-light" data-money="deposit" type="button" ${me.employer?.registered ? '' : 'disabled'}>${icon('plus')}Deposit</button>
          <button class="btn btn--sm sp-btn-ghost-light" data-money="withdraw" type="button" ${me.employer?.registered ? '' : 'disabled'}>Withdraw unlocked</button>
        </div>
      </div>
      <div class="stat">
        <div class="stat__label">Wallet balance</div>
        <div class="stat__value money-figure">${rs(wei(me.tokenBalance))}</div>
        <div class="stat__note">${me.wallet ? `${txLink(me.wallet.url, shortAddr(me.wallet.address))}` : 'No wallet yet'}</div>
        <button class="btn btn--sm" data-money="faucet" type="button" style="margin-top:10px" ${me.wallet ? '' : 'disabled'}>Get test rupees</button>
      </div>
      <div class="stat">
        <div class="stat__label">Live shifts</div>
        <div class="stat__value">${live.length}</div>
        <div class="stat__note">${live.filter((s) => s.status === 'CheckedIn').length} on site now ·
          ${live.filter((s) => s.flagged).length} flagged</div>
      </div>
      <div class="stat">
        <div class="stat__label">Paid to workers</div>
        <div class="stat__value money-figure">${rs(paid)}</div>
        <div class="stat__note">Released by the contract, not by a person</div>
      </div>
    </div>

    <section class="panel view__section">
      <div class="panel__head"><h2>Live shifts</h2>
        <span class="tiny muted">Pay releases ${Math.round(cfg.disputeWindow / 60)} min after check-out unless someone disputes</span></div>
      ${shiftTable(live, { employer: true })}
    </section>

    <section class="panel view__section">
      <div class="panel__head"><h2>On-chain activity</h2>
        <span class="tiny muted">${escapeHtml(cfg.chainName)} · contract ${txLink(cfg.explorer ? `${cfg.explorer}/address/${cfg.contracts.escrow}` : null, shortAddr(cfg.contracts.escrow))}</span></div>
      ${feedList(ov.feed || [])}
    </section>`;

  wireSetup(ctx, body);
  wireShiftActions(ctx, body);
  startCountdowns();
  body.querySelectorAll('[data-money]').forEach((btn) => btn.addEventListener('click', () => {
    const kind = btn.dataset.money;
    if (kind === 'faucet') return actWithUi(btn, 'faucet', {}, 'Rs 250,000 test rupees added.').then(() => ctx.refresh()).catch(() => {});
    openMoney(ctx, kind, { unlocked, wallet: wei(me.tokenBalance) });
  }));
}

function openMoney(ctx, kind, { unlocked, wallet }) {
  const max = kind === 'deposit' ? wallet : unlocked;
  modal({
    title: kind === 'deposit' ? 'Deposit into escrow' : 'Withdraw unlocked balance',
    size: 'sm',
    body: `
      <div class="field"><label class="field__label" for="mAmt">Amount (tPKR)</label>
        <input class="input" id="mAmt" type="number" min="1" step="1" value="${Math.floor(Math.min(max, kind === 'deposit' ? 100000 : max))}">
        <div class="field__hint">${kind === 'deposit' ? `Your wallet holds ${rs(wallet)}.` : `Only the unlocked ${rs(unlocked)} can be withdrawn. Pay locked for shifts belongs to the workers.`}</div></div>`,
    footer: `<button class="btn" data-close type="button">Cancel</button>
      <button class="btn btn--primary" data-go type="button">${kind === 'deposit' ? 'Deposit' : 'Withdraw'}</button>`,
    onMount(w) {
      w.querySelector('[data-go]').addEventListener('click', async (e) => {
        const amount = Number(w.querySelector('#mAmt').value);
        try {
          await actWithUi(e.currentTarget, kind, { amount }, kind === 'deposit' ? `${rs(amount)} deposited.` : `${rs(amount)} withdrawn.`);
          closeModal(); ctx.refresh();
        } catch { /* toast shown */ }
      });
    },
  });
}

// ===================================================================== tables
function shiftTable(rows, { employer = false } = {}) {
  if (!rows.length) {
    return `<div class="panel__body">${empty({ icon: 'calendar', title: 'No live shifts', message: employer ? 'Create a shift — its full pay is locked the moment you do.' : 'Nothing scheduled.' })}</div>`;
  }
  return `<div class="scroll-x"><table class="table sp-table">
    <thead><tr><th>Worker</th><th>Site · time</th><th class="num">Rate</th><th class="num">Locked</th>
      <th>Status</th><th>Clock</th><th>Payout</th><th></th></tr></thead>
    <tbody>${rows.map((s) => `
      <tr class="${s.flagged ? 'sp-row--flag' : ''}">
        <td><div class="table__person">${avatar({ name: s.workerName, avatar_color: s.avatarColor }, 'sm')}
          <div><div class="table__person-name">${escapeHtml(s.workerName)}</div>
          <div class="tiny muted">Shift #${s.id}</div></div></div></td>
        <td><div>${escapeHtml(s.siteName)}</div><div class="tiny muted">${fmtTime(s.start)} – ${fmtClock(s.end)}</div></td>
        <td class="num">${rs(s.rate)}/h</td>
        <td class="num"><b>${rs(s.locked)}</b></td>
        <td>${statusPill(s)}</td>
        <td class="tiny">${s.checkIn ? `In ${fmtClock(s.checkIn)} ${txLink(s.tx.checkIn, '↗').replace('↗ ↗', '↗')}` : '<span class="muted">Not yet</span>'}
          ${s.checkOut ? `<br>Out ${fmtClock(s.checkOut)} ${txLink(s.tx.checkOut, '↗').replace('↗ ↗', '↗')}` : ''}</td>
        <td class="tiny">${payoutCell(s)}</td>
        <td class="nowrap">${rowActions(s, employer)}</td>
      </tr>`).join('')}</tbody></table></div>`;
}

function payoutCell(s) {
  if (s.status === 'CheckedOut' && !s.releaseDue) return `<b>${rs(s.payable)}</b> in <span class="sp-count" data-countdown="${s.disputeEnds}" data-done="releasing…"></span>`;
  if (s.status === 'CheckedOut') return `<b>${rs(s.payable)}</b> releasing…`;
  if (s.status === 'Paid') return `<b>${rs(s.payable)}</b> paid ${txLink(s.tx.release, '↗').replace('↗ ↗', '↗')}`;
  if (s.status === 'Resolved') return `${rs(s.payable)} by arbiter ${txLink(s.tx.release, '↗').replace('↗ ↗', '↗')}`;
  if (s.status === 'Disputed') return '<span class="muted">Frozen for the arbiter</span>';
  if (s.status === 'Scheduled' || s.status === 'CheckedIn') return `<span class="muted">Up to ${rs(s.locked)}</span>`;
  return '—';
}

function rowActions(s, employer) {
  const out = [];
  if (s.status === 'CheckedOut' && s.releaseDue) out.push(`<button class="btn btn--sm btn--money" data-release="${s.id}" type="button">Release</button>`);
  if (s.status === 'CheckedOut' && !s.releaseDue) out.push(`<button class="btn btn--sm" data-dispute="${s.id}" type="button">Dispute</button>`);
  if (employer && s.status === 'Scheduled' && new Date(s.start) > new Date()) out.push(`<button class="btn btn--sm btn--ghost" data-cancel="${s.id}" type="button">Cancel</button>`);
  return out.join(' ');
}

export function wireShiftActions(ctx, root) {
  root.querySelectorAll('[data-release]').forEach((b) => b.addEventListener('click', () =>
    actWithUi(b, 'release', { shiftId: Number(b.dataset.release) }, 'Pay released to the worker.').then(() => ctx.refresh()).catch(() => {})));
  root.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', () =>
    actWithUi(b, 'cancelShift', { shiftId: Number(b.dataset.cancel) }, 'Shift cancelled; its pay is unlocked.').then(() => ctx.refresh()).catch(() => {})));
  root.querySelectorAll('[data-dispute]').forEach((b) => b.addEventListener('click', () => openDispute(ctx, Number(b.dataset.dispute))));
}

export function openDispute(ctx, shiftId) {
  modal({
    title: `Dispute shift #${shiftId}`,
    body: `
      <div class="inline-note inline-note--warn" style="margin-bottom:14px">${icon('alert')}
        <div>A dispute freezes the payout until the arbiter splits the locked amount. Only a hash of
        your reason goes on-chain; the text stays in ShiftProof.</div></div>
      <div class="field"><label class="field__label" for="dReason">What went wrong?</label>
        <textarea class="textarea" id="dReason" rows="4" placeholder="Be specific: times, what you saw, who was there."></textarea></div>`,
    footer: `<button class="btn" data-close type="button">Cancel</button>
      <button class="btn btn--danger" data-go type="button">Raise dispute</button>`,
    onMount(w) {
      w.querySelector('[data-go]').addEventListener('click', async (e) => {
        try {
          await actWithUi(e.currentTarget, 'dispute', { shiftId, reason: w.querySelector('#dReason').value }, 'Dispute raised. Payout is frozen for the arbiter.');
          closeModal(); ctx.refresh();
        } catch { /* toast */ }
      });
    },
  });
}

const EVENT_LABEL = {
  ShiftCreated: ['lock', 'Pay locked for shift'], CheckedIn: ['clock', 'Checked in'], CheckedOut: ['clock', 'Checked out'],
  Released: ['wallet', 'Pay released'], Disputed: ['alert', 'Dispute raised'], Resolved: ['shield', 'Arbiter resolved'],
  Deposited: ['plus', 'Deposited'], Withdrawn: ['download', 'Withdrawn'], ShiftCancelled: ['x', 'Shift cancelled'],
  SiteAdded: ['link', 'Site registered'], WorkerAdded: ['users', 'Worker linked'], EmployerRegistered: ['check', 'Employer registered'],
};

function feedList(feed) {
  if (!feed.length) return `<div class="panel__body"><p class="muted tiny">Nothing on-chain yet.</p></div>`;
  const amt = (e) => {
    const a = e.args;
    const v = a.amount ?? a.locked ?? a.payable_ ?? a.workerAmount;
    return v ? rs(Number(BigInt(v) / 10n ** 14n) / 1e4) : '';
  };
  return `<ul class="sp-feed">${feed.map((e) => {
    const [ic, label] = EVENT_LABEL[e.name] || ['info', e.name];
    return `<li><span class="sp-feed__ic">${icon(ic)}</span>
      <div class="sp-feed__main"><b>${escapeHtml(label)}</b>${e.shiftId != null ? ` · #${e.shiftId}` : ''}${e.who ? ` · ${escapeHtml(e.who)}` : ''}
        ${e.args?.flagged === true ? ' <span class="pill pill--late">flagged</span>' : ''}</div>
      <span class="sp-feed__amt">${amt(e)}</span>
      <span class="tiny muted">block ${e.block}</span> ${txLink(e.tx, 'tx')}</li>`;
  }).join('')}</ul>`;
}

// ===================================================================== Create shift
export function openCreateShift(ctx, ov, cfg) {
  const workers = (ov.people || []).filter((p) => p.wallet && p.linked);
  const sites = ov.sites || [];
  if (!sites.length) return toast('Register a work site first (Sites & devices).', 'warn');
  if (!workers.length) return toast('Link a worker\'s wallet first (Sites & devices → Workers).', 'warn');
  const pad = (n) => String(n).padStart(2, '0');
  const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const start = new Date(Date.now() + 2 * 60000);
  const end = new Date(start.getTime() + 8 * 3600000);

  modal({
    title: 'Create a shift',
    body: `
      <div class="field-grid field-grid--2">
        <div class="field"><label class="field__label" for="csWorker">Worker</label>
          <select class="select" id="csWorker">${workers.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('')}</select></div>
        <div class="field"><label class="field__label" for="csSite">Site</label>
          <select class="select" id="csSite">${sites.map((s) => `<option value="${s.id}" data-min="${s.minRate}" data-prov="${escapeHtml(s.provinceName)}">${escapeHtml(s.name)}</option>`).join('')}</select></div>
        <div class="field"><label class="field__label" for="csStart">Starts</label>
          <input class="input" id="csStart" type="datetime-local" value="${local(start)}"></div>
        <div class="field"><label class="field__label" for="csEnd">Ends</label>
          <input class="input" id="csEnd" type="datetime-local" value="${local(end)}"></div>
      </div>
      <div class="field"><label class="field__label" for="csRate">Hourly rate (tPKR)</label>
        <div class="sp-rate"><input class="input" id="csRate" type="number" min="1" step="1" value="${sites[0].minRate + 7}">
          <span class="sp-min" id="csMin"></span></div>
        <div class="field__error" id="csErr"></div></div>
      <div class="sp-lockbox" id="csLock"></div>`,
    footer: `<button class="btn" data-close type="button">Cancel</button>
      <button class="btn btn--primary" data-go type="button">${icon('lock')}Lock pay &amp; create shift</button>`,
    onMount(w) {
      const $ = (id) => w.querySelector(id);
      const recalc = () => {
        const opt = $('#csSite').selectedOptions[0];
        const min = Number(opt.dataset.min);
        const rate = Number($('#csRate').value);
        const hrs = Math.max(0, hoursBetween($('#csStart').value, $('#csEnd').value));
        const below = rate < min;
        $('#csMin').innerHTML = `${escapeHtml(opt.dataset.prov)} minimum: <b>Rs ${min}/h</b>`;
        $('#csMin').classList.toggle('is-bad', below);
        $('#csErr').textContent = below ? `Below the minimum wage. The contract would reject this shift (BelowMinimumWage).` : '';
        $('#csLock').innerHTML = `${icon('lock')}<div><b>${rs(rate * hrs)}</b> will be locked now
          <div class="tiny muted">${hrs.toFixed(2)} h × Rs ${rate}/h. The worker is paid for verified hours; anything unworked returns to your balance.</div></div>`;
        w.querySelector('[data-go]').disabled = below || hrs <= 0;
      };
      w.querySelectorAll('input,select').forEach((el) => el.addEventListener('input', recalc));
      recalc();
      w.querySelector('[data-go]').addEventListener('click', async (e) => {
        try {
          await actWithUi(e.currentTarget, 'createShift', {
            employeeId: $('#csWorker').value, siteId: Number($('#csSite').value),
            start: new Date($('#csStart').value).toISOString(), end: new Date($('#csEnd').value).toISOString(),
            rate: Number($('#csRate').value),
          }, 'Shift created. Its full pay is locked in escrow.');
          closeModal(); ctx.refresh();
        } catch { /* toast */ }
      });
    },
  });
}

// ===================================================================== Shifts (all)
export async function renderChainShifts(ctx) {
  const { body, setTitle, setActions } = ctx;
  setTitle('Shifts', 'Every shift on-chain: locked, worked, released');
  loading(body);
  let d;
  try { d = await load(); } catch (err) { return errorBox(body, err); }
  const { ov, cfg, me } = d;
  if (me.employer?.registered) setActions([{ label: 'Create shift', icon: 'plus', variant: 'primary', onClick: () => openCreateShift(ctx, ov, cfg) }]);
  const groups = [
    ['Live', ov.shifts.filter((s) => ['Scheduled', 'CheckedIn', 'CheckedOut', 'Disputed'].includes(s.status))],
    ['Settled', ov.shifts.filter((s) => ['Paid', 'Resolved', 'Cancelled'].includes(s.status))],
  ];
  body.innerHTML = groups.map(([title, rows]) => `
    <section class="panel view__section">
      <div class="panel__head"><h2>${title}</h2><span class="tiny muted">${rows.length}</span></div>
      ${shiftTable(rows, { employer: true })}
    </section>`).join('');
  wireShiftActions(ctx, body);
  startCountdowns();
}

// ===================================================================== Sites & devices
export async function renderSites(ctx) {
  const { body, setTitle, setActions } = ctx;
  setTitle('Sites & devices', 'Where shifts happen, the device that signs each site\'s QR, and who is linked');
  loading(body);
  let d;
  try { d = await load(); } catch (err) { return errorBox(body, err); }
  const { ov, cfg, me } = d;
  const registered = me.employer?.registered;
  if (registered) setActions([{ label: 'Register a site', icon: 'plus', variant: 'primary', onClick: () => openAddSite(ctx, cfg) }]);
  const deviceKey = localSiteKey();

  body.innerHTML = `
    ${registered ? '' : `<div class="inline-note inline-note--brand" style="margin-bottom:18px">${icon('info')}<div>Finish setting up the escrow first (Escrow page).</div></div>`}
    <section class="panel view__section">
      <div class="panel__head"><h2>Work sites</h2><span class="tiny muted">Exact coordinates stay in ShiftProof; only a hash is on-chain</span></div>
      ${ov.sites.length ? `<div class="scroll-x"><table class="table">
        <thead><tr><th>Site</th><th>Province · minimum</th><th>Geofence</th><th>Signing device</th><th></th></tr></thead>
        <tbody>${ov.sites.map((s) => `<tr>
          <td><b>${escapeHtml(s.name)}</b><div class="tiny muted">Site #${s.id}</div></td>
          <td>${escapeHtml(s.provinceName || '')}<div class="tiny muted">Rs ${s.minRate}/h minimum</div></td>
          <td class="tiny">${s.lat != null ? `${s.lat.toFixed(4)}, ${s.lng.toFixed(4)}<br>${s.radius} m radius` : '<span class="muted">No location</span>'}</td>
          <td class="tiny"><code>${shortAddr(s.signer)}</code>${deviceKey && deviceKey.address.toLowerCase() === s.signer ? ' <span class="pill pill--in">this device</span>' : ''}</td>
          <td class="nowrap"><a class="btn btn--sm" href="/site?site=${s.id}" target="_blank" rel="noopener">${icon('grid')}Open QR display</a></td>
        </tr>`).join('')}</tbody></table></div>`
        : `<div class="panel__body">${empty({ icon: 'globe', title: 'No sites yet', message: 'Register the first work site and pair the tablet or phone that will show its QR code.' })}</div>`}
    </section>

    <section class="panel view__section">
      <div class="panel__head"><h2>Workers</h2><span class="tiny muted">A worker gets shifts once their wallet is linked to you on-chain</span></div>
      <div class="scroll-x"><table class="table">
        <thead><tr><th>Person</th><th>Passkey wallet</th><th>On-chain link</th><th></th></tr></thead>
        <tbody>${ov.people.filter((p) => p.role === 'employee').map((p) => `<tr>
          <td><div class="table__person">${avatar({ name: p.name, avatar_color: p.avatarColor }, 'sm')}
            <div><div class="table__person-name">${escapeHtml(p.name)}</div><div class="tiny muted">${escapeHtml(p.title || p.code)}</div></div></div></td>
          <td class="tiny">${p.wallet ? `<code>${shortAddr(p.wallet)}</code>` : '<span class="muted">Not set up yet — they create it from "On-chain shift"</span>'}</td>
          <td>${p.linked ? '<span class="pill pill--approved">Linked</span>' : '<span class="pill pill--off">Not linked</span>'}</td>
          <td>${p.wallet && !p.linked && registered ? `<button class="btn btn--sm btn--primary" data-link="${p.id}" type="button">Link worker</button>` : ''}</td>
        </tr>`).join('')}</tbody></table></div>
    </section>`;

  body.querySelectorAll('[data-link]').forEach((b) => b.addEventListener('click', () =>
    actWithUi(b, 'addWorker', { employeeId: b.dataset.link }, 'Worker linked on-chain.').then(() => ctx.refresh()).catch(() => {})));
}

/** The site key lives only on the device that shows the QR. */
export function localSiteKey() {
  try { return JSON.parse(localStorage.getItem('sp_site_key') || 'null'); } catch { return null; }
}

async function ensureLocalSiteKey() {
  let k = localSiteKey();
  if (k) return k;
  const { generatePrivateKey, privateKeyToAccount } = await vendorLib();
  const pk = generatePrivateKey();
  k = { pk, address: privateKeyToAccount(pk).address };
  try { localStorage.setItem('sp_site_key', JSON.stringify(k)); } catch { throw new Error('This browser cannot store the site key (private mode?).'); }
  return k;
}

function openAddSite(ctx, cfg) {
  modal({
    title: 'Register a work site',
    body: `
      <div class="field"><label class="field__label" for="asName">Site name</label>
        <input class="input" id="asName" placeholder="e.g. Korangi block C"></div>
      <div class="field-grid field-grid--2">
        <div class="field"><label class="field__label" for="asProv">Province (sets the minimum wage)</label>
          <select class="select" id="asProv">${cfg.provinces.map((p) => `<option value="${p.id}" ${p.id === 2 ? 'selected' : ''}>${escapeHtml(p.name)} — Rs ${p.hourly}/h</option>`).join('')}</select></div>
        <div class="field"><label class="field__label" for="asRadius">Geofence radius (m)</label>
          <input class="input" id="asRadius" type="number" value="150" min="30" max="2000"></div>
      </div>
      <div class="field"><label class="field__label">Location</label>
        <div class="btn-row"><input class="input" id="asLat" placeholder="Latitude"><input class="input" id="asLng" placeholder="Longitude">
          <button class="btn btn--sm" id="asHere" type="button">${icon('globe')}Use my location</button></div>
        <div class="field__hint">Used only to flag check-ins that look far away — never to block pay.</div></div>
      <div class="field"><label class="field__label" for="asSigner">Signing device</label>
        <div class="btn-row"><input class="input" id="asSigner" placeholder="0x… address shown on the site display">
          <button class="btn btn--sm" id="asThis" type="button">This device</button></div>
        <div class="field__hint">Open <code>/site</code> on the tablet that will stand at the site; it shows its address. Its key never leaves that device.</div></div>`,
    footer: `<button class="btn" data-close type="button">Cancel</button>
      <button class="btn btn--primary" data-go type="button">Register site</button>`,
    onMount(w) {
      const $ = (id) => w.querySelector(id);
      $('#asHere').addEventListener('click', async () => {
        const p = await getPosition();
        if (!p) return toast('Location unavailable.', 'warn');
        $('#asLat').value = p.lat.toFixed(6); $('#asLng').value = p.lng.toFixed(6);
      });
      $('#asThis').addEventListener('click', async () => {
        try { $('#asSigner').value = (await ensureLocalSiteKey()).address; } catch (e) { toast(e.message, 'bad'); }
      });
      w.querySelector('[data-go]').addEventListener('click', async (e) => {
        const lat = $('#asLat').value.trim(), lng = $('#asLng').value.trim();
        try {
          await actWithUi(e.currentTarget, 'addSite', {
            name: $('#asName').value.trim() || 'Work site', province: Number($('#asProv').value),
            radius: Number($('#asRadius').value), lat: lat ? Number(lat) : null, lng: lng ? Number(lng) : null,
            signer: $('#asSigner').value.trim(),
          }, 'Site registered on-chain.');
          closeModal(); ctx.refresh();
        } catch { /* toast */ }
      });
    },
  });
}

export { shiftTable, feedList, fmtTime, fmtClock };
