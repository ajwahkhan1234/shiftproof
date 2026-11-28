/**
 * Money screens: the team payout, weekend approvals, and invoices.
 *
 * Currency figures use the serif face and the navy money accent — the one visual
 * signal in the product that says "this is what gets paid".
 */
import { api } from '../api.js';
import { prepareImage } from '../idupload.js';
import {
  icon, escapeHtml, avatar, hours, money, prettyDate, toast, modal, closeModal,
  empty, reviewPill, confirmDialog, copyToClipboard,
} from '../ui.js';

// The payout screen opens on last week, not the one in progress. A wire sent this
// week settles last week, and opening on the current week is how every payment
// on Sep 11, 2026 was marked against the wrong period.
const PAY_OFFSET = -1;
let periodOffset = PAY_OFFSET;

// ---------------------------------------------------------------------------
// Team payout (admin + CEO)
// ---------------------------------------------------------------------------

/** Opening the screen from the menu always lands on the week being paid. */
export function openPayout(ctx) {
  periodOffset = PAY_OFFSET;
  return renderPayout(ctx);
}

export async function renderPayout(ctx) {
  const { setTitle, setActions, body, user } = ctx;
  const isCeo = user.role === 'ceo';

  setTitle(isCeo ? 'Payout summary' : 'Team payout',
    'What has to be processed this period');

  body.innerHTML = `<div class="stats"><div class="skeleton" style="height:100px"></div>
    <div class="skeleton" style="height:100px"></div><div class="skeleton" style="height:100px"></div></div>`;

  let data;
  try {
    data = await api.get('ceo/summary', { offset: periodOffset });
  } catch (err) {
    body.innerHTML = empty({ icon: 'alert', title: 'Could not load the payout', message: err.message });
    return;
  }

  // Invoices people raised themselves for this period, so the payment link sits
  // next to the payout it settles.
  const ownByPerson = new Map();
  try {
    const own = await api.get('own-invoices', {
      scope: 'all', periodStart: data.period.start, periodEnd: data.period.end,
    });
    for (const o of own.invoices || []) {
      if (!ownByPerson.has(o.employee_id)) ownByPerson.set(o.employee_id, o);
    }
  } catch { /* the payout still stands without them */ }

  const actions = [
    { label: 'Copy wire summary', icon: 'copy', onClick: () => copyWire(data) },
  ];
  if (user.role === 'admin') {
    actions.push({ label: 'Email the report', icon: 'mail', onClick: () => emailReport(ctx) });
  }
  setActions(actions);

  const c = data.currency;

  body.innerHTML = `
    <div class="section-head">
      <div class="btn-row date-nav" style="align-items:center">
        <button class="icon-btn" data-p="-1" aria-label="Previous period">${icon('chevronLeft')}</button>
        <div class="date-nav__label" style="min-width:200px;text-align:center">
          <div class="strong">${escapeHtml(data.period.label)}</div>
          <div class="tiny muted">
            ${escapeHtml(prettyDate(data.period.start, { weekday: false }))} –
            ${escapeHtml(prettyDate(data.period.end, { weekday: false }))}
          </div>
        </div>
        <button class="icon-btn" data-p="1" aria-label="Next period"
          ${periodOffset >= 0 ? 'disabled' : ''}>${icon('chevronRight')}</button>
        ${periodOffset !== PAY_OFFSET ? `<button class="btn btn--sm" data-now type="button">${
          data.period.mode === 'weekly' ? 'Week to pay' : 'Period to pay'}</button>` : ''}
        ${periodOffset === 0 ? '<span class="tiny muted">Still in progress</span>' : ''}
      </div>
    </div>

    <div class="stats">
      <div class="stat stat--headline">
        <div class="stat__label">Total to process</div>
        <div class="stat__value money-figure">${money(data.totals.total, c)}</div>
        <div class="stat__note">${data.headcount} people, ${hours(data.totals.hours)} logged</div>
      </div>
      <div class="stat">
        <div class="stat__label">Guaranteed base</div>
        <div class="stat__value money-figure">${money(data.totals.guaranteed, c)}</div>
        <div class="stat__note">${data.period.mode === 'biweekly'
          ? 'Two weeks of contract pay'
          : data.period.mode === 'weekly'
          ? 'Weekly equivalent of contract pay'
          : 'Contract pay ÷ 2 for the period'}</div>
      </div>
      <div class="stat">
        <div class="stat__label">Weekend hours</div>
        <div class="stat__value money-figure">${money(data.totals.weekend, c)}</div>
        <div class="stat__note">${data.totals.pendingWeekend
          ? `${data.totals.pendingWeekend} still awaiting approval`
          : 'All approved'}</div>
      </div>
      <div class="stat">
        <div class="stat__label">Absence deductions</div>
        <div class="stat__value money-figure">${data.totals.deductions
          ? `-${money(data.totals.deductions, c)}` : money(0, c)}</div>
        <div class="stat__note">Unapproved absent days only</div>
      </div>
    </div>

    ${data.totals.pendingWeekend ? `
      <div class="inline-note inline-note--warn" style="margin-top:16px">
        ${icon('alert')}
        <div><strong>${data.totals.pendingWeekend} weekend shift${data.totals.pendingWeekend === 1 ? '' : 's'}
        need${data.totals.pendingWeekend === 1 ? 's' : ''} a decision.</strong>
        Those hours are not in the total above until you approve them.
        ${user.role === 'admin' ? '<a href="#weekend"> Review them now.</a>' : ''}</div>
      </div>` : ''}

    <div class="view__section">
      <div class="panel panel--money">
        <div class="panel__head">
          <h2>Per person</h2>
          <span class="tiny muted">${escapeHtml(data.timezone.replace('_', ' '))}</span>
        </div>
        <div class="scroll-x"><table class="table">
          <thead><tr>
            <th>Person</th>
            <th class="num">Weekday</th>
            <th class="num">Weekend</th>
            <th class="num">Days</th>
            <th class="num">Base</th>
            <th class="num">Adjustments</th>
            <th class="num">Payout</th>
            ${user.role === 'admin' ? '<th class="shrink">Memo</th>' : ''}
            <th>Status</th>
            <th class="shrink"></th>
          </tr></thead>
          <tbody>
            ${data.rows.map((r) => `
              <tr>
                <td>
                  <div class="table__person">
                    ${avatar(r, 'sm')}
                    <div>
                      <div class="table__person-name">${escapeHtml(r.name)}</div>
                      <div class="table__person-role">${escapeHtml(r.roleTitle || r.classification || '')}</div>
                      ${r.revoked ? `<div class="tiny" style="color:var(--warn)">Access revoked${
                        r.finalPay ? ` · final pay includes ${prettyDate(r.finalPay.from, { weekday: false, year: false })}–${prettyDate(r.finalPay.through, { weekday: false, year: false })}` : ''}</div>` : ''}
                    </div>
                  </div>
                </td>
                <td class="num">${hours(r.weekdayHours)}</td>
                <td class="num">${r.weekendHours ? hours(r.weekendHours) : '—'}
                  ${r.pendingWeekendCount
                    ? `<div class="tiny" style="color:var(--warn)">+${hours(r.pendingWeekendHours)} pending</div>`
                    : ''}</td>
                <td class="num">${r.presentDays}${r.absentDays
                  ? `<span style="color:var(--bad)"> / ${r.absentDays} absent</span>` : ''}
                  ${r.split ? `<div class="tiny" style="color:${r.split.shortfallHours || r.split.coreMissedDays.length
                    ? 'var(--warn)' : 'var(--ink-soft, inherit)'}"
                    title="Split shift: core ${escapeHtml(r.split.coreStart)}–${escapeHtml(r.split.coreEnd)} Pacific, ${r.split.shiftHours}h a day in total">
                    Split · ${hours(r.split.workedHours)} of ${hours(r.split.requiredHours)}${
                    r.split.shortfallHours ? `, ${hours(r.split.shortfallHours)} short` : ''}${
                    r.split.coreMissedDays.length ? `<br>core missed ${r.split.coreMissedDays.length}d` : ''}</div>` : ''}</td>
                <td class="num">${money(r.guaranteedAmount, c)}</td>
                <td class="num">
                  ${r.absenceDeduction ? `<div style="color:var(--bad)">-${money(r.absenceDeduction, c)}</div>` : ''}
                  ${r.weekendAmount ? `<div style="color:var(--ok)">+${money(r.weekendAmount, c)}</div>` : ''}
                  ${r.adjustment ? `<div>${r.adjustment > 0 ? '+' : ''}${money(r.adjustment, c)}</div>` : ''}
                  ${!r.absenceDeduction && !r.weekendAmount && !r.adjustment ? '—' : ''}
                </td>
                <td class="num">
                  <button class="copy-amount money-figure" type="button"
                    data-copy="${Number(r.totalAmount).toFixed(2)}"
                    title="Copy ${money(r.totalAmount, c)} as a plain number">
                    ${money(r.totalAmount, c)}</button>
                </td>
                ${user.role === 'admin' ? `
                  <td class="shrink">
                    <button class="btn btn--sm copy-memo" type="button"
                      data-copy="${escapeHtml(r.wireMemo || '')}"
                      title="Copy the wire memo for ${escapeHtml(r.name)}">
                      ${icon('copy')} Memo
                    </button>
                    <div class="tiny muted copy-memo__ref">${escapeHtml(r.invoiceNumber || '')}</div>
                  </td>` : ''}
                <td>${reviewPill(r.status)}
                  ${r.paymentReference
                    ? `<div class="tiny muted" style="margin-top:2px">ref
                        ${escapeHtml(r.paymentReference)}</div>` : ''}</td>
                <td class="shrink">
                  <div class="btn-row">
                    ${ownByPerson.has(r.employeeId) ? (() => {
                      const o = ownByPerson.get(r.employeeId);
                      return `<a class="btn btn--sm btn--money" href="${escapeHtml(o.invoice_url || ownFileUrl(o))}"
                        target="_blank" rel="noopener noreferrer" style="text-decoration:none"
                        title="${escapeHtml(`${r.name}'s own invoice${o.invoice_number ? ` ${o.invoice_number}` : ''}${
                          o.amount != null ? ` for ${money(o.amount, o.currency)}` : ''}`)}">
                        ${icon('link')} Their invoice</a>`;
                    })() : ''}
                    <button class="btn btn--sm" data-invoice="${r.employeeId}" type="button">Invoice</button>
                    ${user.role === 'admin' ? `
                      <button class="btn btn--sm ${r.status === 'draft' ? 'btn--money' : ''}"
                        data-settle="${r.employeeId}" type="button"
                        title="${r.status === 'paid'
                          ? 'Add or correct the bank transfer ID' : ''}">
                        ${r.status === 'draft' ? 'Approve' : r.status === 'approved' ? 'Mark paid' : 'Paid'}
                      </button>` : ''}
                  </div>
                </td>
              </tr>`).join('')}
          </tbody>
          <tfoot><tr>
            <td>${data.headcount} people</td>
            <td class="num">${hours(data.rows.reduce((s, r) => s + r.weekdayHours, 0))}</td>
            <td class="num">${hours(data.totals.weekend ? data.rows.reduce((s, r) => s + r.weekendHours, 0) : 0)}</td>
            <td colspan="3"></td>
            <td class="num money-figure" style="font-size:17px;color:var(--money)">
              ${money(data.totals.total, c)}</td>
            <td colspan="${user.role === 'admin' ? 3 : 2}"></td>
          </tr></tfoot>
        </table></div>
      </div>
    </div>

    <div class="inline-note" style="margin-top:16px">
      ${icon('info')}
      <div>${data.period.mode === 'biweekly'
        ? 'Guaranteed base is two weeks of each person\'s pay — (monthly × 12) ÷ 26 — '
          + 'for two whole Monday–Sunday weeks.'
        : data.period.mode === 'weekly'
        ? 'Guaranteed base is each person\'s weekly equivalent — (monthly × 12) ÷ 52 — '
          + 'for a Monday–Sunday week.'
        : 'Guaranteed base is each person\'s contract pay divided by two, paid for the '
          + '1st–15th and the 16th to month end.'}
      It is reduced only for working days with no clock-in and no approved leave. Weekend
      hours are paid at each person's derived hourly rate, and only once approved.</div>
    </div>`;

  body.querySelectorAll('[data-p]').forEach((b) => b.addEventListener('click', () => {
    periodOffset = Math.min(0, periodOffset + Number(b.dataset.p));
    renderPayout(ctx);
  }));
  body.querySelector('[data-now]')?.addEventListener('click', () => {
    periodOffset = PAY_OFFSET;
    renderPayout(ctx);
  });
  body.querySelectorAll('[data-invoice]').forEach((b) => b.addEventListener('click',
    () => openInvoice(b.dataset.invoice, data.period)));
  body.querySelectorAll('[data-settle]').forEach((b) => b.addEventListener('click',
    () => settle(ctx, b.dataset.settle, data)));
  body.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => {
    if (!b.dataset.copy) return toast('Nothing to copy yet.', 'bad');
    copyToClipboard(b.dataset.copy);
    b.classList.add('is-copied');
    setTimeout(() => b.classList.remove('is-copied'), 1200);
  }));
}

async function settle(ctx, employeeId, data) {
  const row = data.rows.find((r) => r.employeeId === employeeId);

  // Already paid still opens the dialog: a payout marked paid before anyone
  // recorded a transfer id would otherwise never be able to carry one, and a
  // reference typed wrong could never be corrected.
  if (row.status === 'paid') return openPaidDialog(ctx, row, data);

  const next = row.status === 'draft' ? 'approved' : 'paid';
  const c = data.currency;

  if (next === 'approved') {
    return openAdjustDialog(ctx, row, data);
  }

  return openPaidDialog(ctx, row, data);
}

/**
 * Marking a wire paid.
 *
 * The reference is the point of this dialog. Everything above it is there so
 * whoever is at the bank can copy the two fields the form asks for without
 * leaving the screen, and the box at the bottom catches the transfer id on the
 * way back — which is the only way the person being paid can find the credit on
 * their own statement instead of asking whether it went.
 */
function openPaidDialog(ctx, row, data) {
  const c = data.currency;
  const already = row.status === 'paid';
  const today = new Date();
  const isoToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
    + `-${String(today.getDate()).padStart(2, '0')}`;

  modal({
    title: already
      ? `${row.name}'s payment details`
      : `Mark ${row.name}'s payout as paid`,
    body: `
      <div class="wire-copy">
        <div class="wire-copy__row">
          <div class="wire-copy__label">Amount</div>
          <div class="wire-copy__value money-figure">${money(row.totalAmount, c)}</div>
          <button class="btn btn--sm" type="button"
            data-copy="${Number(row.totalAmount).toFixed(2)}">${icon('copy')} Copy</button>
        </div>
        <div class="wire-copy__row">
          <div class="wire-copy__label">Memo</div>
          <div class="wire-copy__value wire-copy__memo">${escapeHtml(row.wireMemo || '')}</div>
          <button class="btn btn--sm" type="button"
            data-copy="${escapeHtml(row.wireMemo || '')}">${icon('copy')} Copy</button>
        </div>
      </div>

      <div class="field">
        <label class="field__label" for="wireRef">Bank transfer ID</label>
        <input class="input" id="wireRef" type="text" maxlength="80" autocomplete="off"
          value="${escapeHtml(row.paymentReference || '')}"
          placeholder="The reference your bank gave the wire">
        <div class="field__hint">${escapeHtml(row.name.split(' ')[0])} sees this on their
          invoice, so they can match it to the credit on their statement.</div>
      </div>
      <div class="field">
        <label class="field__label" for="wireDate">Sent on</label>
        <input class="input" id="wireDate" type="date" value="${row.paidOn || isoToday}">
      </div>`,
    footer: `
      <button class="btn" data-close type="button">Cancel</button>
      <button class="btn btn--money" data-go type="button">
        ${already ? 'Save' : 'Mark paid'}</button>`,
    onMount(wrap) {
      wrap.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => {
        if (!b.dataset.copy) return toast('Nothing to copy yet.', 'bad');
        copyToClipboard(b.dataset.copy);
        b.classList.add('is-copied');
        setTimeout(() => b.classList.remove('is-copied'), 1200);
      }));
      wrap.querySelector('#wireRef').focus();

      wrap.querySelector('[data-go]').addEventListener('click', async (e) => {
        e.target.disabled = true;
        try {
          await api.post('settlements/approve', {
            employeeId: row.employeeId,
            periodStart: data.period.start,
            periodEnd: data.period.end,
            status: 'paid',
            // Always sent, even empty: an empty box in this dialog means the
            // reference is being cleared, not that it was not mentioned.
            paymentReference: wrap.querySelector('#wireRef').value.trim(),
            paidOn: wrap.querySelector('#wireDate').value || null,
          });
          closeModal();
          toast(already
            ? `${row.name}'s payment details are saved.`
            : `${row.name}'s payout is marked paid.`, 'ok');
          renderPayout(ctx);
        } catch (err) {
          toast(err.message, 'bad');
          e.target.disabled = false;
        }
      });
    },
  });
}

function openAdjustDialog(ctx, row, data) {
  const c = data.currency;
  modal({
    title: `Approve ${row.name}'s payout`,
    body: `
      <table class="table" style="margin-bottom:16px">
        <tbody>
          <tr><td>Guaranteed base${row.notStartedDays ? ` (from start date; ${row.notStartedDays} earlier day${row.notStartedDays === 1 ? '' : 's'} not counted)` : ''}${finalPayNote(row)}</td><td class="num">${money(row.guaranteedAmount, c)}</td></tr>
          ${row.absenceDeduction ? `<tr><td>Absence (${row.absentDays} day${row.absentDays === 1 ? '' : 's'})</td>
            <td class="num" style="color:var(--bad)">-${money(row.absenceDeduction, c)}</td></tr>` : ''}
          ${row.weekendAmount ? `<tr><td>Approved weekend (${hours(row.weekendHours)}
            at ${money(row.hourlyRate, c)}/h)</td>
            <td class="num" style="color:var(--ok)">+${money(row.weekendAmount, c)}</td></tr>` : ''}
        </tbody>
      </table>

      <div class="field">
        <label class="field__label" for="adjAmount">Manual adjustment</label>
        <input class="input" id="adjAmount" type="number" step="0.01" value="${row.adjustment || 0}">
        <div class="field__hint">A bonus or a correction. Leave at zero if there is none.</div>
      </div>
      <div class="field">
        <label class="field__label" for="adjNote">What is the adjustment for?</label>
        <input class="input" id="adjNote" type="text" placeholder="e.g. Eid bonus">
      </div>

      ${row.pendingWeekendCount ? `<div class="inline-note inline-note--warn">
        ${icon('alert')}<div>${row.pendingWeekendCount} weekend shift${row.pendingWeekendCount === 1 ? '' : 's'}
        for ${escapeHtml(row.name)} ${row.pendingWeekendCount === 1 ? 'is' : 'are'} still unreviewed and
        will not be included.</div></div>` : ''}`,
    footer: `
      <button class="btn" data-close type="button">Cancel</button>
      <button class="btn btn--money" data-go type="button">Approve payout</button>`,
    onMount(wrap) {
      wrap.querySelector('[data-go]').addEventListener('click', async (e) => {
        e.target.disabled = true;
        try {
          await api.post('settlements/approve', {
            employeeId: row.employeeId,
            periodStart: data.period.start,
            periodEnd: data.period.end,
            status: 'approved',
            adjustment: Number(wrap.querySelector('#adjAmount').value) || 0,
            adjustmentNote: wrap.querySelector('#adjNote').value.trim() || null,
          });
          closeModal();
          toast(`${row.name}'s payout is approved.`, 'ok');
          renderPayout(ctx);
        } catch (err) {
          toast(err.message, 'bad');
          e.target.disabled = false;
        }
      });
    },
  });
}

function copyWire(data) {
  const lines = [
    `ShiftProof wire summary — ${data.period.label}`,
    `${data.headcount} people · total ${money(data.totals.total, data.currency)}`,
    '',
  ];
  for (const r of data.rows) {
    lines.push(
      `${r.name} (${r.empCode}) — ${money(r.totalAmount, data.currency)}`,
      `  ${r.wire.bankName || 'Bank not set'} · ${r.wire.accountHolder || r.name}`,
      `  Account ${r.wire.accountNumber || '—'}${r.wire.iban ? ` · IBAN ${r.wire.iban}` : ''}${r.wire.swift ? ` · SWIFT ${r.wire.swift}` : ''}`,
      `  Memo: ${r.wireMemo || '—'}`,
      ''
    );
  }
  lines.push(`TOTAL: ${money(data.totals.total, data.currency)}`);
  copyToClipboard(lines.join('\n'));
}

async function emailReport(ctx) {
  const yes = await confirmDialog({
    title: 'Email the payout report',
    message: 'Send the current period summary to the CEO address in Settings.',
    confirmLabel: 'Send it',
  });
  if (!yes) return;
  try {
    const result = await api.post('cron/period-report', {});
    if (result.sent) toast(`Report sent to ${result.to}.`, 'ok');
    else toast(result.reason || 'The report was built but not sent.', 'warn');
  } catch (err) {
    toast(err.message, 'bad');
  }
}

// ---------------------------------------------------------------------------
// Weekend approvals (admin)
// ---------------------------------------------------------------------------
export async function renderWeekend(ctx) {
  const { setTitle, setActions, body, user } = ctx;
  setTitle('Weekend work', 'Nothing is paid until you approve it');
  setActions([]);

  const status = ctx.params?.status || 'pending';
  body.innerHTML = '<div class="skeleton" style="height:200px"></div>';

  let data;
  try {
    data = await api.get('admin/weekend', { status });
  } catch (err) {
    body.innerHTML = empty({ icon: 'alert', title: 'Could not load weekend shifts', message: err.message });
    return;
  }

  body.innerHTML = `
    <div class="section-head">
      <div class="seg">
        ${['pending', 'approved', 'rejected'].map((s) => `
          <button data-status="${s}" aria-pressed="${s === status}" type="button">
            ${s === 'pending' ? 'Awaiting decision' : s === 'approved' ? 'Approved' : 'Not approved'}
          </button>`).join('')}
      </div>
    </div>

    ${data.shifts.length ? `
      <div class="panel">
        <div class="scroll-x"><table class="table">
          <thead><tr>
            <th>Person</th><th>Day</th><th class="num">Hours</th><th class="num">Amount</th>
            <th>What they said</th><th class="shrink"></th>
          </tr></thead>
          <tbody>
            ${data.shifts.map((s) => `
              <tr>
                <td><div class="table__person">${avatar(s, 'sm')}
                  <div><div class="table__person-name">${escapeHtml(s.name)}</div>
                  <div class="table__person-role">${escapeHtml(s.role_title || '')}</div></div></div></td>
                <td class="nowrap">${escapeHtml(prettyDate(s.work_date))}</td>
                <td class="num">${hours(s.paid_hours)}</td>
                <td class="num strong">${money(s.amount)}
                  <div class="tiny muted">${money(s.hourlyRate)}/h</div></td>
                <td style="max-width:340px">
                  <div class="tiny" style="margin-bottom:4px">
                    <span class="muted">Reason:</span> ${escapeHtml(s.weekend_reason || '—')}
                  </div>
                  <div class="tiny">
                    <span class="muted">Proof:</span> ${s.weekend_proof
                      ? escapeHtml(s.weekend_proof)
                      : '<span style="color:var(--bad)">none attached</span>'}
                  </div>
                </td>
                <td class="shrink">
                  ${status === 'pending' && user.role === 'admin' ? `
                    <div class="btn-row">
                      <button class="btn btn--sm btn--primary" data-approve="${s.id}" type="button"
                        ${s.weekend_proof ? '' : 'disabled title="No proof attached yet"'}>Approve</button>
                      <button class="btn btn--sm btn--danger" data-reject="${s.id}" type="button">Reject</button>
                    </div>`
                    : reviewPill(s.weekend_status || 'pending')}
                </td>
              </tr>`).join('')}
          </tbody>
        </table></div>
      </div>` : empty({
        icon: 'checkCircle',
        title: status === 'pending' ? 'Nothing waiting on you' : 'Nothing here',
        message: status === 'pending'
          ? 'Weekend shifts show up here the moment someone clocks out on a Saturday or Sunday.'
          : 'No weekend shifts have this status yet.',
      })}`;

  body.querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', () => {
    ctx.params = { status: b.dataset.status };
    renderWeekend(ctx);
  }));

  body.querySelectorAll('[data-approve]').forEach((b) => b.addEventListener('click',
    () => decide(ctx, b.dataset.approve, 'approved')));
  body.querySelectorAll('[data-reject]').forEach((b) => b.addEventListener('click',
    () => decide(ctx, b.dataset.reject, 'rejected')));
}

async function decide(ctx, entryId, decision) {
  if (decision === 'rejected') {
    return modal({
      title: 'Reject this weekend shift',
      size: 'narrow',
      body: `<p class="muted">The hours stay on record but are not paid. Tell them why.</p>
        <div class="field"><textarea class="textarea" id="rejectNote" rows="3"
          placeholder="e.g. This work was not requested and is not urgent"></textarea></div>`,
      footer: `<button class="btn" data-close type="button">Cancel</button>
        <button class="btn btn--danger" data-go type="button">Reject</button>`,
      onMount(wrap) {
        wrap.querySelector('[data-go]').addEventListener('click', async () => {
          await send(ctx, entryId, decision, wrap.querySelector('#rejectNote').value.trim());
          closeModal();
        });
      },
    });
  }
  await send(ctx, entryId, decision, null);
}

async function send(ctx, entryId, decision, note) {
  try {
    await api.post('admin/weekend', { entryId, decision, note });
    toast(decision === 'approved' ? 'Approved — the hours are now in the payout.' : 'Rejected.', 'ok');
    renderWeekend(ctx);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------
export async function renderInvoices(ctx) {
  const { setTitle, setActions, body, user } = ctx;
  const isAdmin = user.role === 'admin';

  setTitle(isAdmin ? 'Invoices' : 'My invoices',
    isAdmin ? 'What has gone to accounting, and what has not' : 'Your settlement statements');

  const ownInvoicing = !isAdmin && user.ownInvoicing;
  const actions = [];
  if (isAdmin) {
    actions.push({ label: 'Send last week now', icon: 'mail', variant: 'money',
      onClick: () => runWeeklyNow(ctx) });
  }
  setActions(actions);

  body.innerHTML = '<div class="skeleton" style="height:180px"></div>';

  const periods = [0, -1, -2, -3];
  const [results, dispatchData, ownData] = await Promise.all([
    Promise.all(periods.map((o) => api.get('settlements', { offset: o }).catch(() => null))),
    api.get('invoices/status').catch(() => ({ dispatches: [] })),
    ownInvoicing || canSeeAll(user)
      ? api.get('own-invoices', canSeeAll(user) ? { scope: 'all' } : {})
        .catch(() => ({ invoices: [] }))
      : Promise.resolve({ invoices: [] }),
  ]);

  // The pay periods someone can raise an invoice against: the one in progress
  // and the three before it, newest first.
  const pickablePeriods = results.filter(Boolean).map((r) => r.period)
    .filter((p, i, all) => p && all.findIndex((q) => q?.start === p.start) === i);

  if (ownInvoicing) {
    setActions([{ label: 'Add my invoice', icon: 'plus', variant: 'money',
      onClick: () => editOwnInvoice(ctx, null, pickablePeriods) }]);
  }

  // Sent status, keyed by person and period, so a row can say what happened.
  const sentBy = new Map();
  for (const d of dispatchData.dispatches || []) {
    sentBy.set(`${d.employee_id}|${d.period_start}`, d);
  }

  const rows = [];
  for (let i = 0; i < results.length; i += 1) {
    const r = results[i];
    if (!r || !r.settlements.length) continue;
    for (const s of r.settlements) {
      const d = sentBy.get(`${s.employeeId}|${s.period.start}`);
      rows.push({ offset: periods[i], s, currency: r.currency, dispatch: d });
    }
  }

  /**
   * The bank's own reference for the transfer.
   *
   * Shown for anything already marked paid, including when nobody recorded one
   * — 'Not recorded' is an answer to "where is it?", and silence is not. It is
   * the string you type into your bank's search box, so it is copyable.
   */
  const transferCell = (s) => {
    if (s.status !== 'paid') return '<span class="muted tiny">—</span>';
    if (!s.paymentReference) {
      return '<span class="muted tiny" title="Marked paid before a reference was recorded. '
        + 'Ask whoever sent the wire to add it.">Not recorded</span>';
    }
    return `<button class="btn btn--sm copy-ref" type="button"
        data-copy="${escapeHtml(s.paymentReference)}" title="Copy this reference">
        ${icon('copy')}<span>${escapeHtml(s.paymentReference)}</span></button>
      ${s.paidOn ? `<div class="tiny muted copy-memo__ref">sent
        ${escapeHtml(prettyDate(s.paidOn, { weekday: false }))}</div>` : ''}`;
  };

  const sentCell = (d) => {
    if (!d) return '<span class="pill pill--sched">' + icon('clock') + 'Not sent</span>';
    if (d.status === 'sent') {
      return `<span class="pill pill--approved">${icon('checkCircle')}Sent</span>
        <div class="tiny muted">${escapeHtml(prettyDate(String(d.sent_at).slice(0, 10)))}
          to ${escapeHtml(d.to_address || '')}${d.via === 'personal' ? ' · from their own mailbox' : ''}</div>`;
    }
    if (d.status === 'failed') {
      return `<span class="pill pill--rejected">${icon('alert')}Failed</span>
        <div class="tiny" style="color:var(--bad)">${escapeHtml(d.error || '')}</div>`;
    }
    return `<span class="pill pill--sched">${icon('clock')}Not sent</span>`;
  };

  const ownPanel = ownInvoicesPanel(ownData.invoices || [], { ownInvoicing, isAdmin, user });

  body.innerHTML = ownPanel + (rows.length ? `
    <div class="panel">
      <div class="panel__head"><h2>Recent periods</h2>
        <span class="tiny muted">Invoices go to accounting every Thursday at 5pm</span></div>
      <div class="scroll-x"><table class="table">
        <thead><tr>
          ${isAdmin ? '<th>Person</th>' : ''}
          <th>Period</th><th class="num">Hours</th><th class="num">Days</th>
          <th class="num">Payout</th><th>Settlement</th><th>Bank transfer ID</th>
          <th>Invoice</th><th></th>
        </tr></thead>
        <tbody>${rows.map(({ offset, s, currency, dispatch }) => `
          <tr>
            ${isAdmin ? `<td><div class="table__person">${avatar(s, 'sm')}
              <span class="table__person-name">${escapeHtml(s.name)}</span></div></td>` : ''}
            <td><span class="strong">${escapeHtml(s.period.label)}</span>
              <div class="tiny muted">${escapeHtml(prettyDate(s.period.start, { weekday: false }))} –
                ${escapeHtml(prettyDate(s.period.end, { weekday: false }))}</div></td>
            <td class="num">${hours(s.weekdayHours + s.weekendHours)}</td>
            <td class="num">${s.presentDays} of ${s.workingDays}</td>
            <td class="num strong money-figure" style="font-size:15px">${money(s.totalAmount, currency)}</td>
            <td>${reviewPill(s.status)}</td>
            <td>${transferCell(s)}</td>
            <td>${sentCell(dispatch)}</td>
            <td class="shrink"><button class="btn btn--sm"
              data-open="${offset}" data-emp="${s.employeeId}" type="button">
              ${icon('receipt')}View</button></td>
          </tr>`).join('')}
        </tbody>
      </table></div>
    </div>` : empty({
      icon: 'receipt',
      title: 'No invoices yet',
      message: 'Your first statement appears once you have logged shifts in a pay period.',
    }));

  const ownById = new Map((ownData.invoices || []).map((o) => [o.id, o]));
  body.querySelectorAll('[data-own-edit]').forEach((b) => b.addEventListener('click',
    () => editOwnInvoice(ctx, ownById.get(b.dataset.ownEdit), pickablePeriods)));
  body.querySelectorAll('[data-own-remove]').forEach((b) => b.addEventListener('click',
    () => removeOwnInvoice(ctx, ownById.get(b.dataset.ownRemove))));
  body.querySelector('[data-own-add]')?.addEventListener('click',
    () => editOwnInvoice(ctx, null, pickablePeriods));

  body.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click',
    () => openInvoice(b.dataset.emp || user.id, null, Number(b.dataset.open))));
  body.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => {
    copyToClipboard(b.dataset.copy);
    b.classList.add('is-copied');
    setTimeout(() => b.classList.remove('is-copied'), 1200);
  }));
}

const canSeeAll = (user) => user.role === 'admin' || user.role === 'ceo';

/** Where an attached invoice file opens, in its own tab. */
const ownFileUrl = (o) => `/api/own-invoices/${encodeURIComponent(o.id)}/file`;

const MAX_PDF_BYTES = 3_000_000;

/**
 * Ready a chosen file to send. A photo is shrunk and re-encoded in the browser
 * the same way identity documents are; a PDF cannot be, so it goes as it is
 * and only its size is checked.
 */
async function prepareInvoiceFile(file) {
  if (file.type === 'application/pdf') {
    if (file.size > MAX_PDF_BYTES) {
      throw new Error(`That PDF is ${(file.size / 1_000_000).toFixed(1)}MB; the most is 3MB. `
        + 'Export it at a lower quality, or attach a photo of it.');
    }
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('That file could not be read.'));
      reader.readAsDataURL(file);
    });
    return { dataUrl, name: file.name };
  }
  if (!/^image\//.test(file.type)) throw new Error('Attach a photo or a PDF.');
  const { dataUrl } = await prepareImage(file);
  return { dataUrl, name: file.name.replace(/\.[^.]+$/, '') + '.jpg' };
}

/**
 * Invoices a person raised in their own invoicing tool, each with the link that
 * pays it. The person who sends them sees theirs with add / edit / remove; an
 * admin or the CEO sees everyone's. Nobody else gets the panel at all.
 */
function ownInvoicesPanel(list, { ownInvoicing, isAdmin, user }) {
  const showAll = canSeeAll(user);
  if (!ownInvoicing && !(showAll && list.length)) return '';

  const periodCell = (o) => `<span class="strong">${escapeHtml(
    prettyDate(o.period_start, { weekday: false }))} – ${escapeHtml(
    prettyDate(o.period_end, { weekday: false }))}</span>`;

  const paid = (o) => o.settlement_status === 'paid';

  return `
    <div class="panel" style="margin-bottom:20px">
      <div class="panel__head">
        <h2>${showAll ? 'Invoices people sent themselves' : 'Your invoices'}</h2>
        <span class="tiny muted">${showAll
          ? 'Each one opens the payment link its sender added'
          : 'Add the invoice from your own tool, with the link it is paid through'}</span>
      </div>
      ${list.length ? `<div class="scroll-x"><table class="table">
        <thead><tr>
          ${showAll ? '<th>Person</th>' : ''}
          <th>Period</th><th>Invoice</th><th class="num">Amount</th>
          <th>Link / file</th><th>Payout</th><th class="shrink"></th>
        </tr></thead>
        <tbody>${list.map((o) => `
          <tr>
            ${showAll ? `<td><div class="table__person">${avatar(o, 'sm')}
              <span class="table__person-name">${escapeHtml(o.name)}</span></div></td>` : ''}
            <td>${periodCell(o)}</td>
            <td>${escapeHtml(o.invoice_number || '—')}
              ${o.note ? `<div class="tiny muted">${escapeHtml(o.note)}</div>` : ''}</td>
            <td class="num strong money-figure" style="font-size:15px">${o.amount != null
              ? money(o.amount, o.currency) : '—'}</td>
            <td><div class="btn-row">
              ${o.invoice_url ? `<a class="btn btn--sm btn--money" href="${escapeHtml(o.invoice_url)}"
                target="_blank" rel="noopener noreferrer"
                style="text-decoration:none">${icon('link')} Open</a>
              <button class="btn btn--sm" type="button" data-copy="${escapeHtml(o.invoice_url)}"
                title="Copy the link">${icon('copy')}</button>` : ''}
              ${o.file_name ? `<a class="btn btn--sm" href="${ownFileUrl(o)}"
                target="_blank" rel="noopener" style="text-decoration:none"
                title="${escapeHtml(o.file_name)}">${icon(o.file_mime === 'application/pdf'
                  ? 'file' : 'receipt')} ${o.file_mime === 'application/pdf' ? 'PDF' : 'Image'}</a>` : ''}
            </div></td>
            <td>${reviewPill(o.settlement_status || 'draft')}</td>
            <td class="shrink">${(isAdmin || (!showAll && !paid(o))) ? `<div class="btn-row">
              <button class="btn btn--sm" type="button" data-own-edit="${o.id}">Edit</button>
              <button class="btn btn--sm btn--danger" type="button"
                data-own-remove="${o.id}">Remove</button></div>` : ''}</td>
          </tr>`).join('')}
        </tbody>
      </table></div>` : `<div style="padding:18px 20px">
        <p class="muted" style="margin:0 0 12px">You have not added an invoice yet. Add one
          for each pay period, with the link from your invoicing tool.</p>
        <button class="btn btn--money" type="button" data-own-add>${icon('plus')} Add my invoice</button>
      </div>`}
    </div>`;
}

/** Add an invoice, or change one already added. */
function editOwnInvoice(ctx, existing, periods) {
  // The dates are the sender's to choose: an invoice can cover any stretch, not
  // only a ShiftProof pay week. The recent pay periods are offered as shortcuts
  // that fill both boxes in. A new invoice starts on last week, the one about
  // to be paid.
  const shortcuts = periods.slice(0, 4);
  const start = existing?.period_start || (shortcuts[1] || shortcuts[0])?.start || '';
  const end = existing?.period_end || (shortcuts[1] || shortcuts[0])?.end || '';

  modal({
    title: existing ? 'Edit invoice' : 'Add my invoice',
    size: 'narrow',
    body: `
      <div class="field">
        <span class="field__label">Period this invoice covers</span>
        <div class="btn-row" style="flex-wrap:nowrap;align-items:flex-end">
          <label style="flex:1">
            <span class="tiny muted">From</span>
            <input class="input" id="oiFrom" type="date" value="${start}" required>
          </label>
          <label style="flex:1">
            <span class="tiny muted">To</span>
            <input class="input" id="oiTo" type="date" value="${end}" min="${start}" required>
          </label>
        </div>
        ${shortcuts.length ? `<div class="btn-row" style="margin-top:8px;flex-wrap:wrap">
          ${shortcuts.map((p) => `<button class="btn btn--sm" type="button"
            data-range="${p.start}|${p.end}">${escapeHtml(p.label)}</button>`).join('')}
        </div>` : ''}
      </div>
      <div class="field">
        <label class="field__label" for="oiUrl">Invoice / payment link
          <span class="muted tiny">— optional if you attach the file</span></label>
        <input class="input" id="oiUrl" type="url" inputmode="url" autocomplete="off"
          value="${escapeHtml(existing?.invoice_url || '')}"
          placeholder="https://…">
        <div class="field__hint">The link from your invoicing tool that opens the invoice
          and lets it be paid.</div>
      </div>
      <div class="field">
        <label class="field__label" for="oiFile">Invoice file
          <span class="muted tiny">— photo or PDF, optional if you add the link</span></label>
        ${existing?.file_name ? `<div class="btn-row" id="oiCurrent" style="margin-bottom:8px">
          <a class="btn btn--sm" href="${ownFileUrl(existing)}" target="_blank" rel="noopener"
            style="text-decoration:none">${icon('file')} ${escapeHtml(existing.file_name)}</a>
          <label class="checkbox" style="margin:0"><input type="checkbox" id="oiRemoveFile">
            <span>Remove it</span></label>
        </div>` : ''}
        <input class="input" id="oiFile" type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf">
        <div class="field__hint">${existing?.file_name
          ? 'Choose a file to replace the one attached.'
          : 'JPG, PNG or PDF. A PDF can be up to 3MB; photos are shrunk to fit.'}</div>
      </div>
      <div class="field">
        <label class="field__label" for="oiNumber">Invoice number</label>
        <input class="input" id="oiNumber" type="text" maxlength="80"
          value="${escapeHtml(existing?.invoice_number || '')}" placeholder="e.g. INV-0042">
      </div>
      <div class="field">
        <label class="field__label" for="oiAmount">Amount</label>
        <div class="btn-row" style="flex-wrap:nowrap">
          <input class="input" id="oiAmount" type="number" step="0.01" min="0"
            value="${existing?.amount ?? ''}" placeholder="0.00">
          <input class="input" id="oiCurrency" type="text" maxlength="8" style="max-width:90px"
            value="${escapeHtml(existing?.currency || 'USD')}" aria-label="Currency">
        </div>
      </div>
      <div class="field">
        <label class="field__label" for="oiNote">Note (optional)</label>
        <textarea class="textarea" id="oiNote" rows="2" maxlength="500"
          placeholder="Anything the person paying should know.">${escapeHtml(existing?.note || '')}</textarea>
      </div>`,
    footer: `<button class="btn" data-close type="button">Cancel</button>
      <button class="btn btn--money" data-go type="button">${existing ? 'Save' : 'Add invoice'}</button>`,
    onMount(wrap) {
      const from = wrap.querySelector('#oiFrom');
      const to = wrap.querySelector('#oiTo');
      // An end before the start is not a period; keep the calendar from offering one.
      from.addEventListener('change', () => {
        to.min = from.value;
        if (to.value && from.value && to.value < from.value) to.value = from.value;
      });
      wrap.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => {
        [from.value, to.value] = b.dataset.range.split('|');
        to.min = from.value;
      }));
      wrap.querySelector('#oiUrl').focus();
      wrap.querySelector('[data-go]').addEventListener('click', async (e) => {
        const url = wrap.querySelector('#oiUrl').value.trim();
        if (url && !/^https?:\/\/\S+$/i.test(url)) {
          return toast('The invoice link must be a full address starting with https://', 'bad');
        }
        const chosen = wrap.querySelector('#oiFile').files[0];
        const removeFile = Boolean(wrap.querySelector('#oiRemoveFile')?.checked) && !chosen;
        const hasFile = Boolean(chosen) || (Boolean(existing?.file_name) && !removeFile);
        if (!url && !hasFile) {
          return toast('Add the invoice link, attach the invoice as a photo or PDF, or both.', 'bad');
        }
        const periodStart = from.value;
        const periodEnd = to.value;
        if (!periodStart || !periodEnd) {
          return toast('Pick the dates this invoice covers, from and to.', 'bad');
        }
        if (periodEnd < periodStart) {
          return toast('The end date is before the start date.', 'bad');
        }
        const payload = {
          periodStart, periodEnd, invoiceUrl: url,
          invoiceNumber: wrap.querySelector('#oiNumber').value.trim(),
          amount: wrap.querySelector('#oiAmount').value.trim(),
          currency: wrap.querySelector('#oiCurrency').value.trim() || 'USD',
          note: wrap.querySelector('#oiNote').value.trim(),
        };
        if (removeFile) payload.removeFile = true;
        e.target.disabled = true;
        const label = e.target.textContent;
        try {
          if (chosen) {
            e.target.textContent = 'Preparing file…';
            payload.file = await prepareInvoiceFile(chosen);
            e.target.textContent = label;
          }
          if (existing) await api.patch(`own-invoices/${existing.id}`, payload);
          else await api.post('own-invoices', payload);
          closeModal();
          toast(existing ? 'Invoice saved.' : 'Invoice added.', 'ok');
          renderInvoices(ctx);
        } catch (err) {
          toast(err.message, 'bad');
          e.target.disabled = false;
          e.target.textContent = label;
        }
      });
    },
  });
}

async function removeOwnInvoice(ctx, inv) {
  if (!inv) return;
  const yes = await confirmDialog({
    title: 'Remove this invoice?',
    message: `${inv.invoice_number || 'This invoice'} and its payment link will be removed.`,
    confirmLabel: 'Remove',
    danger: true,
  });
  if (!yes) return;
  try {
    await api.del(`own-invoices/${inv.id}`);
    toast('Invoice removed.', 'ok');
    renderInvoices(ctx);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

/** Run the Thursday dispatch by hand, for last week. */
async function runWeeklyNow(ctx) {
  const yes = await confirmDialog({
    title: 'Send last week now?',
    message: "Everyone's invoice for the week just finished goes to the accounting address. "
      + 'Anyone whose invoice has already been sent for that week is skipped.',
    confirmLabel: 'Send them',
  });
  if (!yes) return;

  try {
    const res = await api.post('cron/weekly-invoices', {});
    toast(res.message || 'Done.', res.failed ? 'warn' : 'ok');
    renderInvoices(ctx);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

export async function openInvoice(employeeId, period, offset = null) {
  let data;
  try {
    const params = { employeeId };
    if (period) { params.periodStart = period.start; params.periodEnd = period.end; }
    else if (offset !== null) params.offset = offset;
    data = await api.get('settlements/invoice', params);
  } catch (err) {
    return toast(err.message, 'bad');
  }

  const inv = data.invoice;
  const s = inv.settlement;
  const c = inv.currency;

  const lines = [
    ['Guaranteed base', `${inv.period.label} · contract pay ÷ 2${s.notStartedDays ? ` · from start date, ${s.notStartedDays} earlier day${s.notStartedDays === 1 ? '' : 's'} not counted` : ''}${finalPayNote(s)}`, money(s.guaranteedAmount, c)],
  ];
  if (s.absenceDeduction) {
    lines.push(['Unapproved absence',
      `${s.absentDays} day${s.absentDays === 1 ? '' : 's'} at ${money(s.dailyRate, c)}`,
      `-${money(s.absenceDeduction, c)}`]);
  }
  if (s.weekendAmount) {
    lines.push(['Approved weekend work',
      `${hours(s.weekendHours)} at ${money(s.rates.hourlyRate, c)}/hour`,
      money(s.weekendAmount, c)]);
  }
  if (s.carriedWeekendAmount) {
    lines.push(['Weekend work carried forward',
      `${hours(s.carriedWeekendHours)} from ${(s.carriedWeekendShifts || [])
        .map((w) => prettyDate(w.date, { weekday: false })).join(', ')}`,
      money(s.carriedWeekendAmount, c)]);
  }
  if (s.adjustment) {
    lines.push(['Adjustment', escapeHtml(s.adjustmentNote || 'Manual adjustment'),
      `${s.adjustment > 0 ? '' : '-'}${money(Math.abs(s.adjustment), c)}`]);
  }

  modal({
    title: `Invoice ${inv.number}`,
    size: 'wide',
    body: `<div class="invoice" id="invoiceSheet">
      <div class="invoice__head">
        <div>
          <div class="invoice__brand">
            <img class="mark-dark" src="/brand/sp-mark.png" alt="">
            <img class="mark-light" src="/brand/sp-mark.png" alt="">
            <span>Wire<b>Payroll</b></span>
          </div>
          <div class="tiny muted">Contractor settlement statement</div>
        </div>
        <div class="invoice__meta">
          <div><strong>${escapeHtml(inv.number)}</strong></div>
          <div>Issued ${escapeHtml(prettyDate(inv.issuedOn))}</div>
          <div>${escapeHtml(inv.period.label)}</div>
        </div>
      </div>

      <div class="invoice__parties">
        <div>
          <h4>Bill to</h4>
          <strong>${escapeHtml(inv.company.legalName || inv.company.name || 'ShiftProof')}</strong>
          ${inv.company.address
            ? `<div>${String(inv.company.address).split(/\r?\n/)
                .map((l) => l.trim()).filter(Boolean).map(escapeHtml).join('<br>')}</div>`
            : ''}
        </div>
        <div>
          <h4>Contractor</h4>
          <strong>${escapeHtml(inv.contractor.name)}</strong>
          <div>${escapeHtml(inv.contractor.roleTitle || '')} · ${escapeHtml(inv.contractor.empCode)}</div>
          ${inv.contractor.address ? `<div>${escapeHtml(inv.contractor.address)}</div>` : ''}
          ${inv.contractor.govtId ? `<div>ID ${escapeHtml(inv.contractor.govtId)}</div>` : ''}
        </div>
      </div>

      <table class="table">
        <thead><tr><th>Item</th><th>Basis</th><th class="num">Amount</th></tr></thead>
        <tbody>
          ${lines.map(([label, basis, amount]) => `
            <tr><td class="strong">${escapeHtml(label)}</td>
              <td class="muted tiny">${basis}</td>
              <td class="num">${amount}</td></tr>`).join('')}
        </tbody>
      </table>

      <div class="invoice__total">
        <span class="invoice__total-label">Total payable</span>
        <span class="invoice__total-value money-figure">${money(s.totalAmount, c)}</span>
      </div>

      ${s.status === 'paid' ? `
        <div class="inline-note inline-note--ok" style="margin-top:14px">
          ${icon('checkCircle')}
          <div><strong>Paid${s.paidOn ? ` on ${prettyDate(s.paidOn)}` : ''}.</strong>
            ${s.paymentReference
              ? `Your bank should show this against reference
                 <strong>${escapeHtml(s.paymentReference)}</strong>.`
              : 'The transfer reference has not been recorded yet.'}</div>
        </div>` : ''}

      <div style="margin-top:22px">
        <h4 style="font-size:12px;color:var(--ink-3);margin-bottom:6px">Wire to</h4>
        <table class="table" style="font-size:12.5px">
          <tbody>
            <tr><td>Bank</td><td class="strong">${escapeHtml(inv.wire.bankName || 'Not set')}</td>
                <td>Account holder</td><td class="strong">${escapeHtml(inv.wire.accountHolder || '—')}</td></tr>
            <tr><td>Account</td><td class="strong">${escapeHtml(inv.wire.accountNumber || '—')}</td>
                <td>Currency</td><td class="strong">${escapeHtml(inv.wire.accountCurrency || '—')}</td></tr>
            <tr><td>IBAN</td><td class="strong">${escapeHtml(inv.wire.iban || '—')}</td>
                <td>SWIFT</td><td class="strong">${escapeHtml(inv.wire.swift || '—')}</td></tr>
          </tbody>
        </table>
      </div>

      <div class="invoice__note">
        Hours shown are drawn from PIN clock records in ${escapeHtml(s.period.label)}.
        Weekday overtime is not compensated. Weekend hours are paid at the contractor's
        derived hourly rate only where the shift was approved.
        ${s.pendingWeekendCount ? `<br><strong>${s.pendingWeekendCount} weekend shift(s)
        awaiting approval are not included.</strong>` : ''}
      </div>
    </div>`,
    footer: `
      <button class="btn" data-close type="button">Close</button>
      <button class="btn" data-print type="button">${icon('printer')}Print</button>
      <button class="btn" data-download type="button">${icon('download')}Download PDF</button>
      ${inv.employeeCopy ? `<button class="btn" data-download-copy type="button"
        title="A second copy of this invoice.">
        ${icon('download')}Second copy</button>` : ''}
      <button class="btn btn--money" data-send type="button">${icon('mail')}Send invoice</button>`,
    onMount(wrap) {
      wrap.querySelector('[data-print]').addEventListener('click', () => window.print());
      wrap.querySelector('[data-download]').addEventListener('click', (e) => downloadInvoice(inv, e));
      wrap.querySelector('[data-download-copy]')?.addEventListener('click',
        (e) => downloadInvoice(inv, e, { copy: 'employee' }));
      wrap.querySelector('[data-send]').addEventListener('click', () => sendInvoice(inv));
    },
  });
}

/**
 * Download the invoice as a PDF.
 *
 * Asks the server for it rather than printing the page, so the file is the
 * same document that gets attached to the email — one generator, no chance of
 * the downloaded copy and the sent copy disagreeing.
 */
async function downloadInvoice(inv, event, { copy = null } = {}) {
  const button = event?.currentTarget;
  const original = button?.innerHTML;
  if (button) { button.disabled = true; button.textContent = 'Preparing…'; }

  try {
    const params = new URLSearchParams({
      employeeId: inv.contractor.employeeId,
      periodStart: inv.period.start,
      periodEnd: inv.period.end,
    });
    if (copy) params.set('copy', copy);
    const response = await fetch(`/api/settlements/invoice-pdf?${params}`, {
      credentials: 'same-origin',
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || 'The PDF could not be produced.');
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = copy ? `${inv.number}-MaximumVapor.pdf` : `${inv.number}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('Invoice downloaded.', 'ok');
  } catch (err) {
    toast(err.message, 'bad');
  }

  if (button) { button.disabled = false; button.innerHTML = original; }
}


/**
 * Email the invoice to whoever handles billing.
 *
 * The address defaults to the billing address in Settings, so an employee does
 * not have to know where their invoice goes — but it stays editable, because
 * sometimes it goes somewhere else.
 */
function sendInvoice(inv) {
  const to = inv.company.billingEmail || '';

  modal({
    title: `Send invoice ${inv.number}`,
    size: 'narrow',
    body: `
      <div class="field">
        <label class="field__label" for="invTo">Send to</label>
        <input class="input" id="invTo" type="email" value="${escapeHtml(to)}"
          placeholder="accounts@company.com">
        <div class="field__hint">${to
          ? 'This is the billing address set for the company.'
          : 'No billing address is set in Settings yet, so type one in.'}</div>
      </div>
      <label class="checkbox">
        <input type="checkbox" id="invCopy" checked>
        <span>Send me a copy at ${escapeHtml(inv.contractor.email || 'my address')}</span>
      </label>
      <div class="field">
        <label class="field__label" for="invNote">Add a note (optional)</label>
        <textarea class="textarea" id="invNote" rows="2"
          placeholder="Anything the person paying should know."></textarea>
      </div>
      <div class="inline-note">${icon('info')}
        <div>The invoice is attached as a PDF, and also written into the body of the
        email so the figures can be read without opening anything.</div></div>`,
    footer: `<button class="btn" data-close type="button">Cancel</button>
      <button class="btn btn--money" data-go type="button">Send it</button>`,
    onMount(wrap) {
      wrap.querySelector('[data-go]').addEventListener('click', async (e) => {
        const address = wrap.querySelector('#invTo').value.trim();
        if (!address || !address.includes('@')) {
          return toast('Put in an email address to send to.', 'bad');
        }
        e.target.disabled = true;
        e.target.textContent = 'Sending…';
        try {
          const res = await api.post('settlements/send-invoice', {
            employeeId: inv.contractor.employeeId,
            periodStart: inv.period.start,
            periodEnd: inv.period.end,
            to: address,
            copySelf: wrap.querySelector('#invCopy').checked,
            note: wrap.querySelector('#invNote').value.trim() || null,
          });
          closeModal();
          toast(`Invoice sent to ${res.to}.`, 'ok');
        } catch (err) {
          toast(err.message, 'bad');
          e.target.disabled = false;
          e.target.textContent = 'Send it';
        }
      });
    },
  });
}

/** Same wording as finalPayNote in api/_lib/payroll.js. */
function finalPayNote(s) {
  const fmt = (d) => prettyDate(d, { weekday: false, year: false });
  if (s?.finalPay) {
    const n = s.finalPay.extraDays;
    return ` · final payment, includes ${fmt(s.finalPay.from)} – ${fmt(s.finalPay.through)}`
      + ` (${n} more working day${n === 1 ? '' : 's'})`;
  }
  if (s?.leftDays) {
    return ` · last working day ${fmt(s.lastWorkingDay)}, ${s.leftDays} later`
      + ` day${s.leftDays === 1 ? '' : 's'} not counted`;
  }
  return '';
}
