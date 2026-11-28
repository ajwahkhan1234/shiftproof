/**
 * People and configuration (admin).
 *
 * Creating an account and setting its pay happens here, before any link is
 * issued — the manual gate the spec asks for. The employee never sees a salary
 * field, so the only place a pay figure can be typed is this screen.
 */
import { api } from '../api.js';
import {
  icon, escapeHtml, avatar, avatarUrl, initials, money, prettyDate, toast, modal,
  closeModal, empty, confirmDialog, copyToClipboard, reviewPill,
} from '../ui.js';
import { mountDocumentPicker, DOC_TYPES, prepareAvatar } from '../idupload.js';

// ---------------------------------------------------------------------------
// Team
// ---------------------------------------------------------------------------
export async function renderPeople(ctx) {
  const { setTitle, setActions, body, user } = ctx;
  const isAdmin = user.role === 'admin';
  // A CEO sees everything an admin sees, including pay and bank details —
  // they are the one signing the wires — but cannot change any of it.
  const canSeeAll = isAdmin || user.role === 'ceo';

  setTitle('Team', canSeeAll
    ? (isAdmin ? 'Accounts, pay and onboarding links' : 'Everyone, their pay and their wire details')
    : 'Who works here');
  setActions(isAdmin
    ? [{ label: 'Add someone', icon: 'plus', variant: 'primary', onClick: () => openEditor(ctx, null) }]
    : []);

  body.innerHTML = '<div class="skeleton" style="height:220px"></div>';

  let data;
  try {
    data = await api.get('employees', { includeInactive: canSeeAll ? '1' : '' });
  } catch (err) {
    body.innerHTML = empty({ icon: 'alert', title: 'Could not load the team', message: err.message });
    return;
  }

  if (!canSeeAll) {
    body.innerHTML = `<div class="panel"><div class="scroll-x"><table class="table">
      <thead><tr><th>Person</th><th>Role</th><th>Based in</th></tr></thead>
      <tbody>${data.employees.map((e) => `
        <tr><td><div class="table__person">${avatar(e, 'sm')}
          <div class="table__person-name">${escapeHtml(e.name)}</div></div></td>
          <td>${escapeHtml(e.role_title || e.classification || '')}</td>
          <td class="muted">${escapeHtml(e.city_location || '—')}</td></tr>`).join('')}
      </tbody></table></div></div>`;
    return;
  }

  const pending = data.employees.filter((e) => !e.is_activated && e.is_active);
  // Revoked people live in their own folder, kept for good.
  const current = data.employees.filter((e) => !e.revoked_at);
  const former = data.employees.filter((e) => e.revoked_at)
    .sort((a, b) => String(b.last_working_day).localeCompare(String(a.last_working_day)));

  body.innerHTML = `
    ${pending.length ? `
      <div class="inline-note inline-note--brand" style="margin-bottom:16px">
        ${icon('link')}
        <div><strong>${pending.length} account${pending.length === 1 ? '' : 's'}
        ${pending.length === 1 ? 'has' : 'have'} not been claimed yet.</strong>
        Issue an onboarding link so they can set their own password, PIN and bank
        details — or remove the account with the ✕ if it was created by mistake.
        Revoking a link does not remove the account it was for.</div>
      </div>` : ''}

    <div class="panel">
      <div class="panel__head"><h2>Everyone</h2>
        <span class="tiny muted">${current.filter((e) => e.is_active).length} active</span>
      </div>
      <div class="scroll-x"><table class="table">
        <thead><tr>
          <th>Person</th><th>Class</th><th class="num">Contract pay</th>
          <th class="num">Per period</th><th class="num">Weekend rate</th>
          <th>Paid to</th><th>Account</th><th class="shrink"></th>
        </tr></thead>
        <tbody>
          ${current.map((e) => `
            <tr style="${e.is_active ? '' : 'opacity:.5'}">
              <td>
                <div class="table__person">
                  ${avatar(e, 'sm')}
                  <div>
                    <div class="table__person-name">${escapeHtml(e.name)}</div>
                    <div class="table__person-role">
                      ${escapeHtml(e.role_title || '')} · ${escapeHtml(e.emp_code)}
                      ${e.role !== 'employee' ? ` · <span style="color:var(--brand)">${escapeHtml(e.role)}</span>` : ''}
                    </div>
                  </div>
                </div>
              </td>
              <td class="tiny">${escapeHtml(e.classification || '—')}</td>
              ${Number(e.monthly_salary) > 0 ? `
                <td class="num">${money(e.monthly_salary, e.currency)}<div class="tiny muted">per month</div></td>
                <td class="num strong">${money(e.rates.guaranteedPerPeriod, e.currency)}
                  ${e.rates.isFlat
                    ? '<div class="tiny" style="color:var(--brand)">flat rate</div>' : ''}</td>
                <td class="num">${money(e.rates.hourlyRate, e.currency)}<div class="tiny muted">per hour</div></td>`
              : `<td class="num muted tiny" colspan="3">Not on payroll — this account
                   administers ShiftProof rather than being paid through it</td>`}
              <td class="tiny">
                ${e.bank_name
                  ? `<div class="strong">${escapeHtml(e.bank_name)}</div>
                     <div class="muted">${escapeHtml(
                        e.account_number || e.iban || 'no account number')}</div>`
                  : '<span class="muted">not provided</span>'}
              </td>
              <td>
                ${e.is_activated
                  ? `<span class="pill pill--approved">${icon('checkCircle')}Active</span>
                     ${e.has_pin || e.role !== 'employee' ? ''
                        : '<div class="tiny" style="color:var(--warn)">no PIN set</div>'}`
                  : `<span class="pill pill--pending">${icon('clock')}Not claimed</span>`}
              </td>
              <td class="shrink">
                <div class="btn-row">
                  <button class="btn btn--sm" data-view="${e.id}" type="button">View</button>
                  ${isAdmin ? (!e.is_activated
                    ? `<button class="btn btn--sm btn--primary" data-invite="${e.id}" type="button">
                        ${icon('link')}Link</button>
                       <button class="btn btn--sm btn--danger" data-remove="${e.id}"
                         data-name="${escapeHtml(e.name)}" type="button"
                         title="Remove this unclaimed account">${icon('x')}</button>`
                    : `<button class="btn btn--sm" data-edit="${e.id}" type="button">Edit</button>
                       ${e.is_active ? `<button class="btn btn--sm btn--danger" data-revoke="${e.id}"
                         type="button" title="Revoke access and move them to Former team">
                         Revoke</button>` : ''}`)
                  : ''}
                </div>
              </td>
            </tr>`).join('')}
        </tbody>
      </table></div>
    </div>

    ${former.length ? `<div class="view__section">
      <details class="panel former-folder">
        <summary class="panel__head" style="cursor:pointer;list-style:none">
          <h2>${icon('folder', 'ico-inline')}Former team</h2>
          <span class="tiny muted">${former.length} ${former.length === 1 ? 'person' : 'people'}
            · records kept for good, never deleted</span>
        </summary>
        <div class="scroll-x"><table class="table">
          <thead><tr>
            <th>Person</th><th>Last working day</th><th>Final payment</th>
            <th>Paid to</th><th class="shrink"></th>
          </tr></thead>
          <tbody>
            ${former.map((e) => `
              <tr>
                <td>
                  <div class="table__person">
                    ${avatar(e, 'sm')}
                    <div>
                      <div class="table__person-name">${escapeHtml(e.name)}</div>
                      <div class="table__person-role">${escapeHtml(e.role_title || '')} · ${escapeHtml(e.emp_code)}</div>
                    </div>
                  </div>
                </td>
                <td class="tiny">${prettyDate(e.last_working_day, { weekday: false })}
                  <div class="muted">access revoked</div></td>
                <td class="tiny">
                  ${e.final_payout && Number(e.monthly_salary) > 0 ? `
                    <div class="strong">${escapeHtml(e.final_payout.label)}${e.final_period_start
                      ? ` + up to ${prettyDate(e.last_working_day, { weekday: false, year: false })}` : ''}</div>
                    <span class="pill pill--${e.final_payout.status === 'paid' ? 'approved'
                      : e.final_payout.status === 'approved' ? 'pending' : 'pending'}">
                      ${e.final_payout.status === 'paid' ? 'Paid'
                        : e.final_payout.status === 'approved' ? 'Approved, not paid' : 'Not paid yet'}</span>
                    ${e.final_payout.total !== null
                      ? ` <span class="strong">${money(e.final_payout.total, e.currency)}</span>` : ''}`
                  : '<span class="muted">—</span>'}
                </td>
                <td class="tiny">
                  ${e.bank_name
                    ? `<div class="strong">${escapeHtml(e.bank_name)}</div>
                       <div class="muted">${escapeHtml(e.account_number || e.iban || 'no account number')}</div>`
                    : '<span class="muted">not provided</span>'}
                </td>
                <td class="shrink"><div class="btn-row">
                  <button class="btn btn--sm" data-view="${e.id}" type="button">View</button>
                  ${isAdmin ? `<button class="btn btn--sm" data-restore="${e.id}"
                    data-name="${escapeHtml(e.name)}" type="button"
                    title="Give them their access back">Restore</button>` : ''}
                </div></td>
              </tr>`).join('')}
          </tbody>
        </table></div>
      </details>
    </div>` : ''}

    ${isAdmin ? `<div class="view__section">
      <div class="panel">
        <div class="panel__head"><h2>Onboarding links</h2>
          <span class="tiny muted">Single use, expires after 7 days</span></div>
        <div id="inviteList"><div class="skeleton" style="height:90px;margin:16px"></div></div>
      </div>
    </div>` : ''}`;

  body.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click',
    () => openProfile(ctx, data.employees.find((e) => e.id === b.dataset.view))));
  body.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click',
    () => openEditor(ctx, data.employees.find((e) => e.id === b.dataset.edit))));
  body.querySelectorAll('[data-invite]').forEach((b) => b.addEventListener('click',
    () => issueInvite(ctx, b.dataset.invite)));
  body.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click',
    () => removeAccount(ctx, b.dataset.remove, b.dataset.name)));
  body.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click',
    () => openRevoke(ctx, data.employees.find((e) => e.id === b.dataset.revoke))));
  body.querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click',
    () => restoreAccount(ctx, b.dataset.restore, b.dataset.name)));

  if (isAdmin) loadInvites(body);
}

/**
 * Revoke someone's access. They are locked out at once and move to Former
 * team; their record is kept for good. The final payment can take every
 * unpaid week at once, and its amount can be set by hand.
 */
function openRevoke(ctx, emp) {
  let preview = null;
  const short = (d) => prettyDate(d, { weekday: false, year: false });

  const paint = (wrap) => {
    const host = wrap.querySelector('#revokeOptions');
    if (!preview) { host.innerHTML = '<div class="skeleton" style="height:90px"></div>'; return; }
    const c = preview.currency;
    if (!preview.paid) {
      host.innerHTML = `<div class="inline-note">${icon('info')}
        <div>Not paid through ShiftProof, so there is no final payment to make.</div></div>`;
      return;
    }
    const { options, lastPaid } = preview;
    host.innerHTML = `
      <div class="field__label" style="margin-bottom:6px">Final payment — paid once</div>
      ${lastPaid ? `<div class="tiny muted" style="margin-bottom:10px">${icon('checkCircle', 'ico-inline')}
        ${escapeHtml(lastPaid.label)} is already paid, so the final payment starts after it.</div>` : ''}
      ${options.map((o) => `
        <label class="checkbox" style="margin-bottom:10px">
          <input type="radio" name="finalPeriod" value="${o.start}"
            ${o.start === preview.suggested ? 'checked' : ''}>
          <span>
            <strong>${o.folds
              ? `All together: ${short(o.start)} – ${short(o.through)}`
              : options.length > 1
                ? `Only the last days: ${short(o.start)} – ${short(o.through)}`
                : `One payment: ${short(o.start)} – ${short(o.through)}`}</strong>
            ${o.amount !== undefined ? ` — <strong>${money(o.amount, c)}</strong>` : ''}
            <div class="tiny muted">${o.folds
              ? `${o.periods} weeks of pay in one payment, booked in ${escapeHtml(o.label)}.`
              : options.length > 1
                ? 'The earlier unpaid weeks are paid on their own, as normal.'
                : `Paid in ${escapeHtml(o.label)}, up to their last day.`}
              ${o.status === 'approved' ? ' This week is approved already — it goes back to draft to take the extra days.' : ''}
              ${o.absentDays ? ` <span style="color:var(--bad)">${o.absentDays} absent
                day${o.absentDays === 1 ? '' : 's'} deducted.</span>` : ''}
            </div>
          </span>
        </label>`).join('')}
      <div class="field" style="max-width:220px;margin-top:6px">
        <label class="field__label" for="fFinalAmount">Final amount (optional)</label>
        <input class="input" id="fFinalAmount" type="number" min="0" step="0.01"
          placeholder="${money(options.find((o) => o.start === preview.suggested)?.amount ?? 0, c)}">
        <div class="field__hint">Leave empty to pay what is worked out above, or type the amount you want to pay.</div>
      </div>`;
    const sync = () => {
      const o = options.find((x) => x.start === host.querySelector('input[name="finalPeriod"]:checked')?.value);
      if (o) host.querySelector('#fFinalAmount').placeholder = money(o.amount ?? 0, c);
    };
    host.querySelectorAll('input[name="finalPeriod"]').forEach((r) => r.addEventListener('change', sync));
  };

  const load = async (wrap, day) => {
    preview = null;
    paint(wrap);
    try {
      preview = await api.get('employees/revoke', { id: emp.id, lastWorkingDay: day || '' });
      wrap.querySelector('#fLastDay').value = preview.lastWorkingDay;
      paint(wrap);
    } catch (err) {
      wrap.querySelector('#revokeOptions').innerHTML =
        `<div class="inline-note" style="color:var(--bad)">${icon('alert')}<div>${escapeHtml(err.message)}</div></div>`;
    }
  };

  modal({
    title: `Revoke ${emp.name}'s access`,
    body: `
      <p class="muted" style="margin-top:0">They are signed out and cannot sign in or clock
        in from now on. They move to <strong>Former team</strong>: their shifts, bank
        details, documents and payouts are kept for good and never deleted.</p>
      <div class="field" style="max-width:220px">
        <label class="field__label" for="fLastDay">Last working day</label>
        <input class="input" id="fLastDay" type="date">
        <div class="field__hint">Paid up to and including this day.</div>
      </div>
      <div id="revokeOptions"></div>`,
    footer: `<button class="btn" data-close type="button">Cancel</button>
      <button class="btn btn--danger" data-go type="button">Revoke access</button>`,
    onMount(wrap) {
      load(wrap);
      wrap.querySelector('#fLastDay').addEventListener('change', (e) => load(wrap, e.target.value));
      wrap.querySelector('[data-go]').addEventListener('click', async (e) => {
        if (!preview) return;
        e.target.disabled = true;
        try {
          const res = await api.post('employees/revoke', {
            employeeId: emp.id,
            lastWorkingDay: wrap.querySelector('#fLastDay').value,
            finalPeriodStart: wrap.querySelector('input[name="finalPeriod"]:checked')?.value || null,
            finalAmount: wrap.querySelector('#fFinalAmount')?.value || null,
          });
          closeModal();
          toast(res.message, 'ok');
          renderPeople(ctx);
        } catch (err) {
          toast(err.message, 'bad');
          e.target.disabled = false;
        }
      });
    },
  });
}

async function restoreAccount(ctx, id, name) {
  const yes = await confirmDialog({
    title: `Restore ${name}?`,
    message: 'They can sign in and clock in again, and move back to the team list.',
    confirmLabel: 'Restore access',
  });
  if (!yes) return;
  try {
    const res = await api.post('employees/restore', { employeeId: id });
    toast(res.message, 'ok');
    renderPeople(ctx);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

/** Remove an account that was never claimed. */
async function removeAccount(ctx, id, name) {
  const yes = await confirmDialog({
    title: `Remove ${name}?`,
    message: 'This account was never claimed, so there is nothing to keep — it and any '
      + 'onboarding links for it are deleted outright. This cannot be undone.',
    confirmLabel: 'Remove account',
    danger: true,
  });
  if (!yes) return;

  try {
    const res = await api.del(`employees/${id}`);
    toast(res.message || `${name} has been removed.`, 'ok');
    renderPeople(ctx);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function loadInvites(body) {
  const host = body.querySelector('#inviteList');
  if (!host) return;
  try {
    const { invites, baseUrl } = await api.get('admin/invite');
    const live = invites.filter((i) => !i.used_at && !i.revoked_at
      && new Date(i.expires_at) > new Date());

    host.innerHTML = live.length ? `
      <table class="table">
        <thead><tr><th>For</th><th>Link</th><th>Expires</th><th class="shrink"></th></tr></thead>
        <tbody>
          ${live.map((i) => {
            const url = `${baseUrl || window.location.origin}/onboard.html?token=${i.token}`;
            return `<tr>
              <td><span class="strong">${escapeHtml(i.name)}</span>
                <div class="tiny muted">${escapeHtml(i.email)}</div></td>
              <td><div class="copy-row"><code>${escapeHtml(url)}</code></div></td>
              <td class="nowrap tiny">${escapeHtml(prettyDate(i.expires_at.slice(0, 10)))}</td>
              <td class="shrink"><div class="btn-row">
                <button class="btn btn--sm" data-copy="${escapeHtml(url)}" type="button">
                  ${icon('copy')}Copy</button>
                <button class="btn btn--sm btn--danger" data-revoke="${i.token}" type="button">Revoke</button>
              </div></td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>` : empty({
        icon: 'link',
        title: 'No live links',
        message: 'Issue a link from the table above when someone new needs to set up their account.',
      });

    host.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click',
      () => copyToClipboard(b.dataset.copy)));
    host.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', async () => {
      const res = await api.post('admin/invite', { revokeToken: b.dataset.revoke });
      toast(res.stillUnclaimed
        ? `Link revoked. ${res.employeeName}'s account is still there, unclaimed — `
          + 'remove it from the table above if it was a mistake.'
        : 'Link revoked.', 'ok');
      loadInvites(body);
    }));
  } catch {
    host.innerHTML = '';
  }
}


/**
 * Everything on file about one person: who they are, what they are paid, and
 * where the money goes. Read-only — an admin edits through the editor, and a
 * CEO cannot edit at all.
 */
function openProfile(ctx, emp) {
  if (!emp) return;
  const isAdmin = ctx.user.role === 'admin';
  const paid = Number(emp.monthly_salary) > 0;
  const cur = emp.currency || 'USD';

  const row = (label, value, opts = {}) => `
    <div style="display:flex;justify-content:space-between;gap:16px;padding:7px 0;
                border-bottom:1px solid var(--line)">
      <span class="tiny muted" style="flex:none">${escapeHtml(label)}</span>
      <span class="tiny ${opts.strong ? 'strong' : ''}"
            style="text-align:right;word-break:break-word">${
        value ? escapeHtml(value) : '<span class="muted">not provided</span>'}</span>
    </div>`;

  const wireText = [
    `${emp.name} — ${emp.emp_code}`,
    emp.bank_name ? `Bank: ${emp.bank_name}${emp.bank_branch ? ` (${emp.bank_branch})` : ''}` : null,
    emp.account_holder ? `Account holder: ${emp.account_holder}` : null,
    emp.account_number ? `Account: ${emp.account_number}` : null,
    emp.iban ? `IBAN: ${emp.iban}` : null,
    emp.swift_code ? `SWIFT: ${emp.swift_code}` : null,
    emp.account_currency ? `Currency: ${emp.account_currency}` : null,
  ].filter(Boolean).join('\n');

  modal({
    title: emp.name,
    size: 'wide',
    body: `
      <div style="display:flex;align-items:center;gap:12px;margin-bottom:18px">
        <span id="profilePhoto">${avatar(emp, 'lg')}</span>
        <div style="flex:1;min-width:0">
          <div class="strong" style="font-size:16px">${escapeHtml(emp.name)}</div>
          <div class="tiny muted">${escapeHtml(emp.role_title || '')}
            ${emp.role !== 'employee' ? `· <span style="color:var(--brand)">${escapeHtml(emp.role)}</span>` : ''}</div>
        </div>
        <span class="id-chip">${icon('shield')}${escapeHtml(emp.emp_code)}</span>
      </div>

      <div class="field-grid field-grid--2" style="gap:0 20px">
        <div>
          <h3 style="font-size:13px;margin-bottom:6px">Personal</h3>
          ${row('Email', emp.email)}
          ${row('Phone', emp.phone)}
          ${row('Based in', emp.city_location)}
          ${row('Address', emp.residential_address)}
          ${row('Government ID', emp.govt_id_number)}
          ${row('Classification', emp.classification)}
          ${row('Joined', emp.created_at ? prettyDate(String(emp.created_at).slice(0, 10)) : null)}
        </div>

        <div>
          <h3 style="font-size:13px;margin-bottom:6px">Pay</h3>
          ${paid ? `
            ${row('Contract pay', `${money(emp.monthly_salary, cur)} per month`, { strong: true })}
            ${row(emp.rates.isFlat ? 'Flat rate per period' : 'Guaranteed per period',
              money(emp.rates.guaranteedPerPeriod, cur), { strong: true })}
            ${emp.rates.isFlat
              ? row('How it is set', 'A flat figure — the monthly conversion is not applied')
              : ''}
            ${row('Weekly equivalent', money(emp.rates.weeklyBase, cur))}
            ${row('Hourly rate', `${money(emp.rates.hourlyRate, cur)} per hour`)}
            ${row('Standard shift', `${emp.rates.standardDailyHours.toFixed(2)}h`)}
            ${row('Break', `${emp.break_minutes} minutes`)}
          ` : `<div class="inline-note" style="margin-top:4px">${icon('info')}
              <div>Not paid through ShiftProof. This account
              ${emp.role === 'ceo' ? 'reads hours and payouts' : 'administers the system'}.</div>
            </div>`}

          <h3 style="font-size:13px;margin:16px 0 6px">Account</h3>
          ${row('Status', emp.is_activated ? 'Active' : 'Not claimed yet')}
          ${row('PIN set', emp.has_pin ? 'Yes' : 'No')}
          ${row('Sign-in', emp.is_active ? 'Allowed' : 'Deactivated')}
        </div>
      </div>

      ${paid ? `
        <h3 style="font-size:13px;margin:20px 0 6px">Where they get paid</h3>
        <div class="field-grid field-grid--2" style="gap:0 20px">
          <div>
            ${row('Bank', emp.bank_name)}
            ${row('Branch', emp.bank_branch)}
            ${row('Account holder', emp.account_holder)}
            ${row('Account number', emp.account_number, { strong: true })}
          </div>
          <div>
            ${row('IBAN', emp.iban, { strong: true })}
            ${row('SWIFT / BIC', emp.swift_code)}
            ${row('Account type', emp.account_type)}
            ${row('Currency', emp.account_currency)}
            ${row('Method', emp.payment_method)}
          </div>
        </div>
        ${!emp.bank_name ? `<div class="inline-note inline-note--warn" style="margin-top:12px">
          ${icon('alert')}<div>No bank details on file yet, so this person cannot be paid.
          They fill these in themselves through their onboarding link, or under My account.</div>
        </div>` : ''}` : ''}

      <h3 style="font-size:13px;margin:20px 0 6px">Identity documents</h3>
      <div id="profileDocs"><div class="skeleton" style="height:80px"></div></div>`,
    footer: `<button class="btn" data-close type="button">Close</button>
      ${isAdmin ? `<label class="btn" style="cursor:pointer">${icon('plus')}Photo
        <input type="file" accept="image/*" hidden data-photo></label>` : ''}
      ${paid && emp.bank_name ? `<button class="btn" data-wire type="button">
        ${icon('copy')}Copy wire details</button>` : ''}
      ${isAdmin ? '<button class="btn btn--primary" data-edit type="button">Edit</button>' : ''}`,
    onMount(wrap) {
      wrap.querySelector('[data-wire]')?.addEventListener('click', () => copyToClipboard(wireText));
      wrap.querySelector('[data-edit]')?.addEventListener('click', () => {
        closeModal();
        openEditor(ctx, emp);
      });
      loadDocuments(wrap.querySelector('#profileDocs'), emp.id, emp.name);

      // An admin can put a photo on someone's profile for them — people often
      // never get round to it, and a roster of initials is harder to read.
      wrap.querySelector('[data-photo]')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const { dataUrl } = await prepareAvatar(file);
          wrap.querySelector('#profilePhoto').innerHTML =
            `<span class="avatar avatar--lg avatar--photo"><img src="${dataUrl}" alt=""></span>`;
          await api.post('auth/avatar', { employeeId: emp.id, dataUrl });
          toast(`Photo set for ${emp.name}.`, 'ok');
          renderPeople(ctx);
        } catch (ex) {
          toast(ex.message, 'bad');
        }
      });
    },
  });
}

/**
 * Fetch and show someone's ID scans. Each image is a separate request, so
 * opening a profile does not pull passport scans down by accident — and every
 * fetch of one is written to the audit log.
 */
async function loadDocuments(host, employeeId, name) {
  if (!host) return;
  let list;
  try {
    list = await api.get('documents', { employeeId });
  } catch (err) {
    host.innerHTML = `<p class="tiny muted">${escapeHtml(err.message)}</p>`;
    return;
  }

  if (!list.documents.length) {
    host.innerHTML = `<div class="inline-note inline-note--warn">${icon('alert')}
      <div>No identity documents on file. ${escapeHtml(name.split(' ')[0])} is asked for
      these when they set up their account, so this one predates that requirement —
      ask them to add it under My account.</div></div>`;
    return;
  }

  const typeLabel = (t) => DOC_TYPES[t]?.label || t;
  const pageLabel = (t, p) =>
    (DOC_TYPES[t]?.pages.find(([key]) => key === p) || [])[1] || p;

  host.innerHTML = `
    ${list.status.complete ? '' : `<div class="inline-note inline-note--warn" style="margin-bottom:10px">
      ${icon('alert')}<div>This set is incomplete.</div></div>`}
    <div class="doc-view">
      ${list.documents.map((d) => `
        <div class="doc-view__item">
          ${d.mime === 'application/pdf'
            ? `<a class="doc-view__pdf" data-pdf="${d.id}" href="#" target="_blank" rel="noopener">
                 ${icon('file')}Open PDF</a>`
            : `<img data-doc="${d.id}" alt="${escapeHtml(typeLabel(d.doc_type))} — ${escapeHtml(pageLabel(d.doc_type, d.page))}"
                 style="height:130px;object-fit:cover">`}
          <div class="doc-view__cap">
            <span>${escapeHtml(typeLabel(d.doc_type))} · ${escapeHtml(pageLabel(d.doc_type, d.page))}</span>
            <span>${Math.round((d.size_bytes || 0) / 1024)} KB</span>
          </div>
        </div>`).join('')}
    </div>
    <p class="tiny muted" style="margin-top:8px">Click an image to see it full size.</p>`;

  // A PDF is fetched only when it is actually opened.
  for (const link of host.querySelectorAll('[data-pdf]')) {
    link.addEventListener('click', async (e) => {
      e.preventDefault();
      try {
        const { document: doc } = await api.get(`documents/${link.dataset.pdf}`);
        const blob = await (await fetch(doc.dataUrl)).blob();
        const url = URL.createObjectURL(blob);
        window.open(url, '_blank', 'noopener');
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      } catch (err) {
        toast(err.message, 'bad');
      }
    });
  }

  for (const img of host.querySelectorAll('[data-doc]')) {
    try {
      const { document: doc } = await api.get(`documents/${img.dataset.doc}`);
      img.src = doc.dataUrl;
      img.addEventListener('click', () => zoomDocument(doc.dataUrl, img.alt));
    } catch {
      img.replaceWith(Object.assign(document.createElement('div'), {
        className: 'empty', style: 'padding:20px', textContent: 'Could not load this image.',
      }));
    }
  }
}

function zoomDocument(dataUrl, alt) {
  const layer = document.createElement('div');
  layer.className = 'doc-zoom';
  layer.innerHTML = `<img src="${dataUrl}" alt="${escapeHtml(alt)}">`;
  layer.addEventListener('click', () => layer.remove());
  document.addEventListener('keydown', function esc(e) {
    if (e.key === 'Escape') { layer.remove(); document.removeEventListener('keydown', esc); }
  });
  document.body.appendChild(layer);
}

function openEditor(ctx, emp) {
  const isNew = !emp;

  modal({
    title: isNew ? 'Add someone to the team' : `Edit ${emp.name}`,
    size: 'wide',
    body: `
      <div class="field">
        <label class="field__label" for="fRole">What is this account for?</label>
        <select class="select" id="fRole">
          <option value="employee" ${emp?.role === 'employee' || !emp ? 'selected' : ''}>
            Employee — clocks in and gets paid</option>
          <option value="ceo" ${emp?.role === 'ceo' ? 'selected' : ''}>
            CEO — read-only view of hours and payouts</option>
          <option value="admin" ${emp?.role === 'admin' ? 'selected' : ''}>
            Admin — full access, runs payroll</option>
        </select>
      </div>

      <div id="roleNote"></div>

      <div class="field-grid field-grid--2">
        <div class="field">
          <label class="field__label" for="fName">Full name</label>
          <input class="input" id="fName" value="${escapeHtml(emp?.name || '')}" required>
        </div>
        <div class="field">
          <label class="field__label" for="fEmail">Email</label>
          <input class="input" id="fEmail" type="email" value="${escapeHtml(emp?.email || '')}" required>
        </div>
      </div>

      <!-- Everything below is for people who are actually paid through ShiftProof -->
      <div id="paidFields">
        <div class="field-grid field-grid--2">
          <div class="field">
            <label class="field__label" for="fTitle">Job title</label>
            <input class="input" id="fTitle" value="${escapeHtml(emp?.role_title || '')}"
              placeholder="e.g. Frontend Engineer">
          </div>
          <div class="field">
            <label class="field__label" for="fClass">Classification</label>
            <select class="select" id="fClass">
              ${['junior', 'senior', 'other'].map((v) => `<option value="${v}"
                ${emp?.classification === v ? 'selected' : ''}>${v[0].toUpperCase() + v.slice(1)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field__label" for="fSalary">Contract pay, per month</label>
            <input class="input" id="fSalary" type="number" step="0.01" min="0"
              value="${emp?.monthly_salary ?? ''}">
            <div class="field__hint" id="payPreview"></div>
          </div>
          <div class="field">
            <label class="field__label" for="fFlat">Flat amount per period</label>
            <input class="input" id="fFlat" type="number" step="0.01" min="0"
              value="${emp?.flat_period_pay ?? ''}" placeholder="Leave blank to use the formula">
            <div class="field__hint">For a contract agreed as a round figure per period
              rather than converted from the monthly salary. When set, this <em>is</em>
              the pay.</div>
          </div>
          <div class="field">
            <label class="field__label" for="fBreak">Break, minutes</label>
            <input class="input" id="fBreak" type="number" min="0" max="180"
              value="${emp?.break_minutes ?? 40}">
          </div>
          ${isNew ? '' : `
            <label class="checkbox" style="grid-column:1/-1">
              <input type="checkbox" id="fOwnInvoice" ${emp?.own_invoicing ? 'checked' : ''}>
              <span>Sends their own invoice
                <div class="tiny muted">They add each invoice under My invoices with its
                payment link, instead of using the statement ShiftProof makes. Their payout
                is still worked out here.</div></span>
            </label>`}

          ${isNew ? '' : `<label class="checkbox" style="grid-column:1/-1">
            <input type="checkbox" id="fSplit" ${emp?.split_shift ? 'checked' : ''}>
            <span>Split shift: fixed core hours, the rest flexible
              <div class="tiny muted">They must be on between the core times
              (Pacific). The rest of the day's hours can be worked whenever they like and
              are tracked across the pay period, so a short day can be made up on
              another. Pay is unchanged.</div></span>
          </label>
          <div id="splitFields" class="field-grid field-grid--2" style="grid-column:1/-1"
            ${emp?.split_shift ? '' : 'hidden'}>
            <div class="field">
              <label class="field__label" for="fCoreStart">Core starts</label>
              <input class="input" id="fCoreStart" type="time"
                value="${escapeHtml(String(emp?.core_start || '09:00').slice(0, 5))}">
            </div>
            <div class="field">
              <label class="field__label" for="fCoreEnd">Core ends</label>
              <input class="input" id="fCoreEnd" type="time"
                value="${escapeHtml(String(emp?.core_end || '13:00').slice(0, 5))}">
            </div>
            <div class="field">
              <label class="field__label" for="fShiftHours">Hours a day, in total</label>
              <input class="input" id="fShiftHours" type="number" step="0.25" min="1" max="16"
                value="${emp?.shift_hours ?? 8}">
              <div class="field__hint" id="splitHint"></div>
            </div>
          </div>`}

        </div>
        <div class="field">
          <label class="field__label" for="fCity">Based in</label>
          <input class="input" id="fCity" value="${escapeHtml(emp?.city_location || '')}"
            placeholder="e.g. Islamabad, Pakistan">
        </div>
      </div>

      <!-- Hand the account over directly, with no onboarding form to fill in -->
      <fieldset class="fieldset" id="accessBox">
        <legend id="accessLegend">How they get in</legend>

        <label class="checkbox" id="directWrap">
          <input type="checkbox" id="fDirect">
          <span>Set a password now
            <div class="tiny muted">Skips the onboarding link. They sign in with the email
            and password you set — nothing to fill in, no bank details asked for.</div></span>
        </label>

        <div class="field" id="passwordWrap" hidden style="max-width:320px">
          <label class="field__label" for="fPassword">
            ${isNew ? 'Password' : 'New password'}</label>
          <input class="input" id="fPassword" type="text" autocomplete="new-password"
            placeholder="At least 8 characters, a letter and a number">
          <div class="field__hint">Shown in plain text so you can copy it to them. They can
            change it later under My account.</div>
        </div>
      </fieldset>

      ${!isNew && emp.is_active ? `
        <button class="btn btn--sm btn--danger" data-deactivate type="button">Revoke access…</button>` : ''}`,
    footer: `<button class="btn" data-close type="button">Cancel</button>
      <button class="btn btn--primary" data-save type="button">
        ${isNew ? 'Create account' : 'Save changes'}</button>`,
    onMount(wrap) {
      const roleSel = wrap.querySelector('#fRole');
      const paid = wrap.querySelector('#paidFields');
      const note = wrap.querySelector('#roleNote');
      const direct = wrap.querySelector('#fDirect');
      const pwWrap = wrap.querySelector('#passwordWrap');
      const directWrap = wrap.querySelector('#directWrap');
      const salary = wrap.querySelector('#fSalary');
      const preview = wrap.querySelector('#payPreview');

      const flatField = wrap.querySelector('#fFlat');
      const mode = ctx.settings.payroll?.periodMode;
      const weeks = mode === 'weekly' ? 1 : mode === 'biweekly' ? 2 : 0;
      const unit = mode === 'weekly' ? 'week' : mode === 'biweekly' ? 'fortnight' : 'period';

      const paintPay = () => {
        const n = Number(salary.value) || 0;
        const flat = Number(flatField.value) || 0;
        const daily = ctx.settings.schedule.contractDailyHours
          || ctx.settings.schedule.standardDailyHours || 6.8333;
        const weeklyHours = daily * ((ctx.settings.schedule.workDays || [1,2,3,4,5]).length || 5);

        if (flat > 0) {
          // A flat contract pays the flat figure; the hourly rate follows it,
          // so weekend hours are not priced off a salary nobody is on.
          const weeklyEquivalent = weeks ? flat / weeks : (flat * 24) / 52;
          preview.innerHTML = `Flat <strong>${money(flat)}</strong> per
            ${unit} — the formula is not applied ·
            weekend work at <strong>${money(weeklyEquivalent / weeklyHours)}</strong> an hour`;
          return;
        }

        const weekly = (n * 12) / 52;
        preview.innerHTML = n
          ? `Guaranteed <strong>${money(weeks ? weekly * weeks : n / 2)}</strong> per
             ${unit} ·
             weekend work at <strong>${money(weekly / weeklyHours)}</strong> an hour`
          : 'Sets the guaranteed amount per pay period and the weekend hourly rate.';
      };
      salary.addEventListener('input', paintPay);
      flatField.addEventListener('input', paintPay);

      const syncRole = () => {
        const role = roleSel.value;
        const paidRole = role === 'employee';

        paid.hidden = !paidRole;

        note.innerHTML = paidRole ? '' : `
          <div class="inline-note inline-note--brand" style="margin-bottom:16px">
            ${icon('shield')}
            <div>${role === 'ceo'
              ? 'A CEO account only reads hours and payouts. It is not paid through '
                + 'ShiftProof, so there is no contract pay, no PIN and no bank details to collect.'
              : 'An admin account runs payroll. It is not paid through ShiftProof unless you '
                + 'also give it contract pay later.'}</div>
          </div>`;

        // An account that is never paid has no onboarding form worth sending,
        // so a password is the only sensible way in.
        if (!paidRole) {
          direct.checked = true;
          direct.disabled = true;
          directWrap.style.opacity = '.6';
        } else {
          direct.disabled = false;
          directWrap.style.opacity = '';
        }
        syncDirect();
      };

      const syncDirect = () => {
        pwWrap.hidden = !direct.checked;
      };

      roleSel.addEventListener('change', syncRole);
      direct.addEventListener('change', syncDirect);
      syncRole();
      paintPay();

      wrap.querySelector('[data-deactivate]')?.addEventListener('click', () => {
        closeModal();
        openRevoke(ctx, emp);
      });

      // The split-shift times only matter once it is ticked; the hint spells
      // out how many hours are left to work flexibly.
      const splitBox = wrap.querySelector('#fSplit');
      const splitFields = wrap.querySelector('#splitFields');
      if (splitBox) {
        const splitHint = () => {
          const [sh, sm] = wrap.querySelector('#fCoreStart').value.split(':').map(Number);
          const [eh, em] = wrap.querySelector('#fCoreEnd').value.split(':').map(Number);
          const core = ((eh * 60 + (em || 0)) - (sh * 60 + (sm || 0))) / 60;
          const total = Number(wrap.querySelector('#fShiftHours').value) || 0;
          wrap.querySelector('#splitHint').textContent = core > 0
            ? `${core}h fixed + ${Math.max(0, total - core)}h flexible a day`
            : 'The core has to end after it starts.';
        };
        splitBox.addEventListener('change', () => { splitFields.hidden = !splitBox.checked; });
        ['#fCoreStart', '#fCoreEnd', '#fShiftHours'].forEach((sel) =>
          wrap.querySelector(sel).addEventListener('input', splitHint));
        splitHint();
      }

      wrap.querySelector('[data-save]').addEventListener('click', async (e) => {
        const role = roleSel.value;
        const paidRole = role === 'employee';
        const password = direct.checked ? wrap.querySelector('#fPassword').value.trim() : '';

        const payload = {
          name: wrap.querySelector('#fName').value.trim(),
          email: wrap.querySelector('#fEmail').value.trim(),
          role,
        };

        if (paidRole) {
          payload.roleTitle = wrap.querySelector('#fTitle').value.trim();
          payload.classification = wrap.querySelector('#fClass').value;
          payload.monthlySalary = Number(salary.value);
          payload.flatPeriodPay = flatField.value.trim() === ''
            ? null : Number(flatField.value);
          payload.breakMinutes = Number(wrap.querySelector('#fBreak').value) || 40;
          payload.cityLocation = wrap.querySelector('#fCity').value.trim();
          const ownInvoice = wrap.querySelector('#fOwnInvoice');
          if (ownInvoice) payload.ownInvoicing = ownInvoice.checked;
          const split = wrap.querySelector('#fSplit');
          if (split) payload.splitShift = split.checked;
          if (split?.checked) {
            payload.coreStart = wrap.querySelector('#fCoreStart').value || '09:00';
            payload.coreEnd = wrap.querySelector('#fCoreEnd').value || '13:00';
            payload.shiftHours = Number(wrap.querySelector('#fShiftHours').value) || 8;
          }
        }
        if (password) payload.password = password;

        if (!payload.name || !payload.email) return toast('Name and email are required.', 'bad');
        if (isNew && direct.checked && !password) {
          return toast('Set a password, or untick the box to send a link instead.', 'bad');
        }

        e.target.disabled = true;
        try {
          if (isNew) {
            const res = await api.post('employees', payload);
            closeModal();
            if (res.needsInvite) {
              toast(`${res.employee.name} added. Issue their onboarding link next.`, 'ok');
              await renderPeople(ctx);
              issueInvite(ctx, res.employee.id);
            } else {
              await renderPeople(ctx);
              showCredentials(res.employee, password);
            }
          } else {
            await api.patch(`employees/${emp.id}`, payload);
            closeModal();
            toast(password ? 'Saved. Their new password is set.' : 'Saved.', 'ok');
            renderPeople(ctx);
          }
        } catch (err) {
          toast(err.message, 'bad');
          e.target.disabled = false;
        }
      });
    },
  });
}

/** Show the sign-in details once, so they can be copied to the person. */
function showCredentials(employee, password) {
  const line = `ShiftProof sign-in for ${employee.name}
${window.location.origin}
Email: ${employee.email}
Password: ${password}`;

  modal({
    title: `${employee.name} can sign in now`,
    body: `
      <p class="muted">Send these to them. They can change the password under My account.</p>
      <div class="copy-row" style="margin-bottom:14px">
        <code>${escapeHtml(employee.email)}</code>
      </div>
      <div class="copy-row" style="margin-bottom:14px">
        <code>${escapeHtml(password)}</code>
      </div>
      <div class="inline-note">${icon('shield')}
        <div>This account was created without an onboarding form, so no bank or personal
        details were asked for.${employee.role === 'ceo'
          ? ' A CEO account is read-only and is never paid through ShiftProof.' : ''}</div></div>`,
    footer: `<button class="btn" data-close type="button">Done</button>
      <button class="btn btn--primary" data-copy type="button">${icon('copy')}Copy details</button>`,
    onMount(wrap) {
      wrap.querySelector('[data-copy]').addEventListener('click', () => copyToClipboard(line));
    },
  });
}

async function issueInvite(ctx, employeeId) {
  let res;
  try {
    res = await api.post('admin/invite', { employeeId });
  } catch (err) {
    return toast(err.message, 'bad');
  }

  const url = res.invite.url || `${window.location.origin}${res.invite.path}`;
  modal({
    title: `Onboarding link for ${res.invite.employee.name}`,
    body: `
      <p class="muted">Send this to them however you normally would. It works once, and
      expires ${prettyDate(res.invite.expiresAt.slice(0, 10))}.</p>
      <div class="copy-row" style="margin-bottom:14px"><code>${escapeHtml(url)}</code></div>
      <div class="inline-note">${icon('shield')}
        <div>They will set their own password and PIN, and fill in their personal and bank
        details. Their contract pay is already fixed — nothing they enter can change it,
        and the form never shows it.</div></div>`,
    footer: `<button class="btn" data-close type="button">Done</button>
      <button class="btn btn--primary" data-copy type="button">${icon('copy')}Copy link</button>`,
    onMount(wrap) {
      wrap.querySelector('[data-copy]').addEventListener('click', () => copyToClipboard(url));
    },
  });
  if (ctx) renderPeople(ctx);
}

async function resetPin(ctx, employeeId, name) {
  const yes = await confirmDialog({
    title: `Reset ${name}'s PIN?`,
    message: 'A new PIN is generated and shown once. Their old PIN stops working immediately.',
    confirmLabel: 'Reset PIN',
  });
  if (!yes) return;

  try {
    const res = await api.post('admin/reset-pin', { employeeId });
    modal({
      title: `New PIN for ${name}`,
      size: 'narrow',
      body: `<p class="muted">Give this to them now. It is not shown again.</p>
        <div style="text-align:center;font-size:38px;font-weight:700;letter-spacing:.14em;
                    padding:18px;background:var(--brand-wash);border-radius:12px;
                    color:var(--brand-ink)">${escapeHtml(res.pin)}</div>`,
      footer: `<button class="btn btn--primary" data-close type="button">Done</button>`,
    });
  } catch (err) {
    toast(err.message, 'bad');
  }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
export async function renderSettings(ctx) {
  const { setTitle, setActions, body, user } = ctx;
  setTitle('Settings', 'Schedule, pay rules and the executive report');
  setActions([]);

  const { settings } = await api.get('admin/settings');
  const s = settings.schedule;
  const p = settings.payroll;
  const co = settings.company;
  const cov = settings.coverage || {};
  const readOnly = user.role !== 'admin';

  body.innerHTML = `
    <div class="panel" style="max-width:760px">
      <div class="panel__head"><h2>Working schedule</h2></div>
      <div class="panel__body">
        <div class="field-grid field-grid--2">
          <div class="field">
            <label class="field__label" for="sTz">Schedule timezone</label>
            <select class="select" id="sTz" ${readOnly ? 'disabled' : ''}>
              ${['America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York']
                .map((tz) => `<option value="${tz}" ${s.timezone === tz ? 'selected' : ''}>
                  ${tz.split('/')[1].replace('_', ' ')} — ${tz}</option>`).join('')}
            </select>
            <div class="field__hint">Lateness and the working day are judged here, wherever
              people actually are.</div>
          </div>
          <div class="field">
            <label class="field__label" for="sGrace">Grace period, minutes</label>
            <input class="input" id="sGrace" type="number" min="0" max="120"
              value="${s.lateGraceMinutes}" ${readOnly ? 'disabled' : ''}>
          </div>
          <div class="field">
            <label class="field__label" for="sStart">Day starts</label>
            <input class="input" id="sStart" type="time" value="${s.workStart}" ${readOnly ? 'disabled' : ''}>
          </div>
          <div class="field">
            <label class="field__label" for="sEnd">Day ends</label>
            <input class="input" id="sEnd" type="time" value="${s.workEnd}" ${readOnly ? 'disabled' : ''}>
          </div>
          <div class="field">
            <label class="field__label" for="sBreak">Break, minutes</label>
            <input class="input" id="sBreak" type="number" min="0" max="180"
              value="${s.breakMinutes}" ${readOnly ? 'disabled' : ''}>
          </div>
          <div class="field">
            <label class="field__label">Break is</label>
            <select class="select" id="sBreakPaid" ${readOnly ? 'disabled' : ''}>
              <option value="false" ${!s.breakPaid ? 'selected' : ''}>Unpaid — deducted from hours</option>
              <option value="true" ${s.breakPaid ? 'selected' : ''}>Paid — counts as worked</option>
            </select>
          </div>
          <div class="field">
            <label class="field__label" for="sContract">Contract shift length</label>
            <input class="input" id="sContract" type="number" step="0.25" min="0" max="24"
              value="${s.contractDailyHours ?? ''}" placeholder="Derived from the window"
              ${readOnly ? 'disabled' : ''}>
            <div class="field__hint">Only set this if contracts state their own shift
              length (e.g. 8.5h). It becomes the divisor for the hourly rate. Leave blank
              to use the work window instead.</div>
          </div>
        </div>
        <div class="inline-note" id="derived">${icon('info')}<div></div></div>
      </div>
    </div>

    <div class="view__section">
      <div class="panel" style="max-width:760px">
        <div class="panel__head"><h2>Pay rules</h2></div>
        <div class="panel__body">
          <div class="field">
            <label class="field__label">How often is everyone paid?</label>
            <div class="seg" id="periodMode" ${readOnly ? 'style="pointer-events:none;opacity:.6"' : ''}>
              <button type="button" data-mode="weekly"
                aria-pressed="${p.periodMode === 'weekly'}">Weekly</button>
              <button type="button" data-mode="biweekly"
                aria-pressed="${p.periodMode === 'biweekly'}">Every two weeks</button>
              <button type="button" data-mode="semi-monthly"
                aria-pressed="${!['weekly', 'biweekly'].includes(p.periodMode)}">Twice a month</button>
            </div>
          </div>

          <div class="inline-note inline-note--brand" id="modeNote" style="margin-bottom:16px">
            ${icon('wallet')}<div></div>
          </div>
          <label class="checkbox">
            <input type="checkbox" id="pAbsence" ${p.reduceForAbsence ? 'checked' : ''}
              ${readOnly ? 'disabled' : ''}>
            <span>Reduce the guarantee for unapproved absences
              <div class="tiny muted">A working day with no clock-in and no approved leave is
              deducted at the daily rate.</div></span>
          </label>
          <label class="checkbox">
            <input type="checkbox" id="pWeekendApproval" ${p.weekendNeedsApproval ? 'checked' : ''}
              ${readOnly ? 'disabled' : ''}>
            <span>Weekend hours need admin approval before they are paid</span>
          </label>
        </div>
      </div>
    </div>

    <div class="view__section">
      <div class="panel" style="max-width:760px">
        <div class="panel__head"><h2>Shift coverage for new joiners</h2></div>
        <div class="panel__body">
          <div class="inline-note" style="margin-bottom:16px">${icon('info')}
            <div>The team was working before ShiftProof existed. Without this, a new
            account starts empty and every day before they joined counts as an
            unapproved absence and is deducted. With it on, their working days are
            filled in at full contracted hours the moment they finish onboarding.
            Weekends are never filled — those need a reason, proof and your approval.</div>
          </div>

          <label class="checkbox">
            <input type="checkbox" id="covEnabled" ${cov.enabled ? 'checked' : ''}
              ${readOnly ? 'disabled' : ''}>
            <span>Cover past shifts when someone joins</span>
          </label>

          <div class="field-grid field-grid--2">
            <div class="field">
              <label class="field__label" for="covStart">Cover from</label>
              <input class="input" id="covStart" type="date"
                value="${escapeHtml(cov.startDate || '')}" ${readOnly ? 'disabled' : ''}>
              <div class="field__hint">The first day the team was working.</div>
            </div>
            <div class="field">
              <label class="field__label" for="covEnd">Stop covering after</label>
              <input class="input" id="covEnd" type="date"
                value="${escapeHtml(cov.endDate || '')}" ${readOnly ? 'disabled' : ''}>
              <div class="field__hint">Optional. Blank means up to the day they join.</div>
            </div>
          </div>

          ${readOnly ? '' : `<div class="btn-row">
            <button class="btn" id="coverNow" type="button">
              ${icon('history')}Cover everyone now</button>
          </div>
          <div class="tiny muted" style="margin-top:8px">Fills in anyone already set up.
            Days that already have a shift are never touched.</div>`}
        </div>
      </div>
    </div>

    <div class="view__section">
      <div class="panel" style="max-width:760px">
        <div class="panel__head"><h2>Executive report</h2></div>
        <div class="panel__body">
          <div class="field-grid field-grid--2">
            <div class="field">
              <label class="field__label" for="cName">Company name</label>
              <input class="input" id="cName" value="${escapeHtml(co.name || '')}" ${readOnly ? 'disabled' : ''}>
            </div>
            <div class="field">
              <label class="field__label" for="cLegal">Legal name, for invoices</label>
              <input class="input" id="cLegal" value="${escapeHtml(co.legalName || '')}"
                placeholder="e.g. The Xizam Company" ${readOnly ? 'disabled' : ''}>
              <div class="field__hint">Appears under BILL TO on every invoice.</div>
            </div>
          </div>
          <div class="field">
            <label class="field__label" for="cAddress">Billing address</label>
            <textarea class="textarea" id="cAddress" rows="3" style="min-height:76px"
              placeholder="Plot 12, Korangi Industrial Area&#10;Karachi"
              ${readOnly ? 'disabled' : ''}>${escapeHtml(co.address || '')}</textarea>
            <div class="field__hint">Appears under BILL TO exactly as you type it, one line
              per line.</div>
          </div>
          <div class="field-grid field-grid--2">
            <div class="field">
              <label class="field__label" for="cBilling">Where invoices are sent</label>
              <input class="input" id="cBilling" type="email" value="${escapeHtml(co.billingEmail || '')}"
                placeholder="accounts@company.com" ${readOnly ? 'disabled' : ''}>
              <div class="field__hint">The default address when someone sends their invoice.</div>
            </div>
            <div class="field">
              <label class="field__label" for="cCeoName">CEO name</label>
              <input class="input" id="cCeoName" value="${escapeHtml(co.ceoName || '')}" ${readOnly ? 'disabled' : ''}>
            </div>
            <div class="field">
              <label class="field__label" for="cCeoEmail">CEO email</label>
              <input class="input" id="cCeoEmail" type="email" value="${escapeHtml(co.ceoEmail || '')}"
                ${readOnly ? 'disabled' : ''}>
              <div class="field__hint">The payout summary is emailed here on the 1st and 16th.</div>
            </div>
          </div>

          <div id="mailStatus" class="inline-note">${icon('mail')}<div>Checking mail setup…</div></div>
          ${readOnly ? '' : `<div class="btn-row" style="margin-top:12px">
            <button class="btn" id="testEmail" type="button">${icon('mail')}Send a test email</button>
          </div>`}
        </div>
      </div>
    </div>

    ${readOnly ? '' : `<div class="btn-row" style="margin-top:18px">
      <button class="btn btn--primary" id="saveSettings" type="button">Save settings</button>
    </div>`}`;

  // Show whether mail can actually be sent, rather than finding out on the 1st.
  api.get('admin/test-email').then(({ status }) => {
    const host = body.querySelector('#mailStatus');
    if (!host) return;
    host.className = `inline-note ${status.configured ? '' : 'inline-note--warn'}`;
    host.querySelector('div').innerHTML = status.configured
      ? `Mail goes out through <strong>${escapeHtml(status.detail)}</strong>,
         from <strong>${escapeHtml(status.from)}</strong>.`
      : escapeHtml(status.detail);
  }).catch(() => {});

  body.querySelector('#testEmail')?.addEventListener('click', async (e) => {
    const to = body.querySelector('#cCeoEmail').value.trim();
    if (!to) return toast('Put an address in the CEO email field first.', 'bad');
    e.target.disabled = true;
    e.target.textContent = 'Sending…';
    try {
      const res = await api.post('admin/test-email', { to });
      toast(`Test email sent to ${res.to}. Check the inbox, and spam.`, 'ok');
    } catch (err) {
      toast(err.message, 'bad');
    }
    e.target.disabled = false;
    e.target.innerHTML = `${icon('mail')}Send a test email`;
  });

  // The pay-period switch, with a worked example so the effect is not abstract.
  let periodMode = ['weekly', 'biweekly'].includes(p.periodMode) ? p.periodMode : 'semi-monthly';

  const paintMode = () => {
    const host = body.querySelector('#modeNote');
    if (!host) return;
    const weekly = periodMode === 'weekly';
    const example = 650;
    const weeklyBase = (example * 12) / 52;
    const perPeriod = weekly ? weeklyBase
      : periodMode === 'biweekly' ? weeklyBase * 2 : example / 2;

    host.querySelector('div').innerHTML = periodMode === 'biweekly'
      ? `Everyone is paid <strong>two weeks at a time</strong> — always fourteen days,
         two whole <strong>Monday–Sunday</strong> weeks${p.periodAnchor
           ? `, counted from ${escapeHtml(p.periodAnchor)}` : ''}. On ${money(example)} a
         month that is (${money(example)} × 12) ÷ 26 = <strong>${money(perPeriod)} a
         fortnight</strong>.`
      : weekly
      ? `Everyone is paid their <strong>weekly equivalent</strong>, for a
         <strong>Monday–Sunday</strong> week. On ${money(example)} a month that is
         (${money(example)} × 12) ÷ 52 = <strong>${money(perPeriod)} a week</strong>.`
      : `Everyone is paid <strong>contract pay ÷ 2</strong>, on the
         <strong>1st–15th</strong> and the <strong>16th to month end</strong>. On
         ${money(example)} a month that is <strong>${money(perPeriod)} a period</strong>.`;
  };

  body.querySelectorAll('#periodMode [data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      periodMode = btn.dataset.mode;
      body.querySelectorAll('#periodMode [data-mode]').forEach((b) =>
        b.setAttribute('aria-pressed', String(b.dataset.mode === periodMode)));
      paintMode();
    });
  });
  paintMode();

  const paintDerived = () => {
    const [sh, sm] = body.querySelector('#sStart').value.split(':').map(Number);
    const [eh, em] = body.querySelector('#sEnd').value.split(':').map(Number);
    const brk = Number(body.querySelector('#sBreak').value) || 0;
    const paid = body.querySelector('#sBreakPaid').value === 'true';
    const contract = Number(body.querySelector('#sContract').value) || 0;
    const gross = ((eh * 60 + em) - (sh * 60 + sm)) / 60;
    const windowDaily = paid ? gross : gross - brk / 60;
    const daily = contract || windowDaily;

    body.querySelector('#derived div').innerHTML = contract
      ? `Contracts are written as <strong>${contract.toFixed(2)}h a shift</strong>
         (<strong>${(contract * 5).toFixed(2)}h a week</strong>), which is what the hourly
         rate divides by. The ${windowDaily.toFixed(2)}h the work window actually comes to
         is used only for the daily progress bar.`
      : `That works out to <strong>${windowDaily.toFixed(2)} paid hours a day</strong> and
         <strong>${(windowDaily * 5).toFixed(2)} a week</strong>, which is what the hourly
         rate is derived from.`;
  };
  ['#sStart', '#sEnd', '#sBreak', '#sBreakPaid', '#sContract'].forEach((sel) =>
    body.querySelector(sel).addEventListener('input', paintDerived));
  paintDerived();

  body.querySelector('#coverNow')?.addEventListener('click', async (e) => {
    const from = body.querySelector('#covStart').value;
    if (!from) return toast('Set the date coverage should start from first.', 'bad');

    const yes = await confirmDialog({
      title: 'Cover everyone now?',
      message: `Working days from ${from} onwards will be filled in at full contracted `
        + 'hours for anyone who is missing them. Existing shifts are left alone.',
      confirmLabel: 'Fill them in',
    });
    if (!yes) return;

    e.target.disabled = true;
    e.target.textContent = 'Filling in…';
    try {
      const res = await api.post('admin/cover', {
        from, to: body.querySelector('#covEnd').value || undefined,
      });
      toast(res.message, 'ok');
    } catch (err) {
      toast(err.message, 'bad');
    }
    e.target.disabled = false;
    e.target.innerHTML = `${icon('history')}Cover everyone now`;
  });

  body.querySelector('#saveSettings')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      await api.put('admin/settings', {
        schedule: {
          timezone: body.querySelector('#sTz').value,
          workStart: body.querySelector('#sStart').value,
          workEnd: body.querySelector('#sEnd').value,
          breakMinutes: Number(body.querySelector('#sBreak').value) || 0,
          breakPaid: body.querySelector('#sBreakPaid').value === 'true',
          lateGraceMinutes: Number(body.querySelector('#sGrace').value) || 0,
          contractDailyHours: Number(body.querySelector('#sContract').value) || null,
        },
        payroll: {
          periodMode,
          reduceForAbsence: body.querySelector('#pAbsence').checked,
          weekendNeedsApproval: body.querySelector('#pWeekendApproval').checked,
        },
        coverage: {
          enabled: body.querySelector('#covEnabled').checked,
          startDate: body.querySelector('#covStart').value || null,
          endDate: body.querySelector('#covEnd').value || null,
        },
        company: {
          name: body.querySelector('#cName').value.trim(),
          legalName: body.querySelector('#cLegal').value.trim(),
          address: body.querySelector('#cAddress').value.trim(),
          billingEmail: body.querySelector('#cBilling').value.trim(),
          ceoName: body.querySelector('#cCeoName').value.trim(),
          ceoEmail: body.querySelector('#cCeoEmail').value.trim(),
        },
      });
      toast('Settings saved.', 'ok');
      await ctx.reloadSettings();
    } catch (err) {
      toast(err.message, 'bad');
    }
    e.target.disabled = false;
  });
}

// ---------------------------------------------------------------------------
// Own account
// ---------------------------------------------------------------------------
export async function renderAccount(ctx) {
  const { setTitle, setActions, body, user, me } = ctx;
  setTitle('My account', 'Your details, password and PIN');
  setActions([]);

  body.innerHTML = `
    <div class="panel" style="max-width:720px">
      <div class="panel__head"><h2>Your photo</h2></div>
      <div class="panel__body">
        <div class="photo-edit">
          <div class="photo-edit__preview" id="photoPreview">
            ${avatarUrl(me)
              ? `<img src="${escapeHtml(avatarUrl(me))}" alt="${escapeHtml(me.name)}">`
              : escapeHtml(initials(me.name))}
          </div>
          <div style="flex:1;min-width:200px">
            <p class="tiny muted" style="margin:0 0 10px">
              Shown on the roster, the team map and anywhere your name appears.
              Square works best — anything else is cropped to the middle.</p>
            <div class="btn-row">
              <label class="btn btn--primary" style="cursor:pointer">
                ${icon('plus')}${avatarUrl(me) ? 'Change photo' : 'Upload a photo'}
                <input type="file" accept="image/*" hidden id="photoInput">
              </label>
              ${avatarUrl(me)
                ? '<button class="btn btn--danger" id="photoRemove" type="button">Remove</button>'
                : ''}
            </div>
            <div class="field__error" id="photoError" style="margin-top:8px"></div>
          </div>
        </div>
      </div>
    </div>

    <div class="view__section">
    <div class="panel" style="max-width:720px">
      <div class="panel__head"><h2>Personal and bank details</h2></div>
      <div class="panel__body">
        <div class="field-grid field-grid--2">
          <div class="field">
            <label class="field__label">Name</label>
            <div class="locked">${icon('lock')}${escapeHtml(me.name)}</div>
            <div class="field__hint">Your admin sets this.</div>
          </div>
          <div class="field">
            <label class="field__label">Role and pay</label>
            <div class="locked">${icon('lock')}${escapeHtml(me.role_title || me.classification || '—')}</div>
            <div class="field__hint">Your contract pay is fixed by your admin and is not editable here.</div>
          </div>
          <div class="field">
            <label class="field__label" for="aCity">Based in</label>
            <input class="input" id="aCity" value="${escapeHtml(me.city_location || '')}">
          </div>
          <div class="field">
            <label class="field__label" for="aPhone">Phone</label>
            <input class="input" id="aPhone" value="${escapeHtml(me.phone || '')}">
          </div>
        </div>
        <div class="field">
          <label class="field__label" for="aAddress">Address</label>
          <textarea class="textarea" id="aAddress" rows="2">${escapeHtml(me.residential_address || '')}</textarea>
        </div>

        <fieldset class="fieldset">
          <legend>Where you get paid</legend>
          <div class="field-grid field-grid--2">
            <div class="field"><label class="field__label" for="aBank">Bank</label>
              <input class="input" id="aBank" value="${escapeHtml(me.bank_name || '')}"></div>
            <div class="field"><label class="field__label" for="aBranch">Branch</label>
              <input class="input" id="aBranch" value="${escapeHtml(me.bank_branch || '')}"></div>
            <div class="field"><label class="field__label" for="aHolder">Account holder</label>
              <input class="input" id="aHolder" value="${escapeHtml(me.account_holder || '')}"></div>
            <div class="field"><label class="field__label" for="aNumber">Account number</label>
              <input class="input" id="aNumber" value="${escapeHtml(me.account_number || '')}"></div>
            <div class="field"><label class="field__label" for="aIban">IBAN</label>
              <input class="input" id="aIban" value="${escapeHtml(me.iban || '')}"></div>
            <div class="field"><label class="field__label" for="aSwift">SWIFT</label>
              <input class="input" id="aSwift" value="${escapeHtml(me.swift_code || '')}"></div>
          </div>
        </fieldset>

        <fieldset class="fieldset">
          <legend>Ending your shift</legend>
          <div class="field" style="max-width:260px">
            <label class="field__label" for="aAutoOut">Clock out automatically at</label>
            <input class="input" id="aAutoOut" type="time"
              value="${escapeHtml(String(me.auto_clock_out || '').slice(0, 5))}">
          </div>
          <div class="field__hint">If you are still on the clock at this time, your shift
            closes itself and the hours are counted up to then — useful if you tend to
            forget. Leave it blank to keep closing your own shift. This is yours alone:
            nobody else can see or change it. Weekend shifts are never closed this way,
            because those need proof of what you worked on attached.</div>
        </fieldset>

        <button class="btn btn--primary" id="saveAccount" type="button">Save details</button>
      </div>
    </div>
    </div>

    <div class="view__section">
      <div class="panel" style="max-width:720px">
        <div class="panel__head"><h2>Sending invoices from your own email</h2>
          <span class="tiny muted" id="mailboxState"></span></div>
        <div class="panel__body">
          <div id="mailboxBox"><div class="skeleton" style="height:120px"></div></div>
        </div>
      </div>
    </div>

    <div class="view__section">
      <div class="panel" style="max-width:720px">
        <div class="panel__head"><h2>Proof of identity</h2>
          <span class="tiny muted" id="docState"></span></div>
        <div class="panel__body">
          <div id="myDocs"><div class="skeleton" style="height:160px"></div></div>
        </div>
      </div>
    </div>

    <div class="view__section">
      <div class="panel" style="max-width:720px">
        <div class="panel__head"><h2>Security</h2></div>
        <div class="panel__body">
          <div class="field-grid field-grid--2">
            <div class="field">
              <label class="field__label" for="secPassword">Your current password</label>
              <input class="input" id="secPassword" type="password" autocomplete="current-password">
            </div>
            <div class="field">
              <label class="field__label" for="secNewPassword">New password</label>
              <input class="input" id="secNewPassword" type="password" autocomplete="new-password">
              <div class="field__hint">At least 8 characters, with a letter and a number.</div>
            </div>
            <div class="field">
              <label class="field__label" for="secPin">New PIN</label>
              <input class="input" id="secPin" inputmode="numeric" maxlength="6"
                placeholder="4 to 6 digits">
              <div class="field__hint">This is what you type on the time clock.</div>
            </div>
          </div>
          <div class="btn-row">
            <button class="btn" id="changePassword" type="button">Change password</button>
            <button class="btn" id="changePin" type="button">Change PIN</button>
          </div>
        </div>
      </div>
    </div>`;

  mountMyDocuments(body, ctx);
  mountMailbox(body, ctx);
  mountPhoto(body, ctx);

  body.querySelector('#saveAccount').addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      await api.patch(`employees/${user.id}`, {
        cityLocation: body.querySelector('#aCity').value.trim(),
        phone: body.querySelector('#aPhone').value.trim(),
        residentialAddress: body.querySelector('#aAddress').value.trim(),
        bankName: body.querySelector('#aBank').value.trim(),
        bankBranch: body.querySelector('#aBranch').value.trim(),
        accountHolder: body.querySelector('#aHolder').value.trim(),
        accountNumber: body.querySelector('#aNumber').value.trim(),
        iban: body.querySelector('#aIban').value.trim(),
        swiftCode: body.querySelector('#aSwift').value.trim(),
        autoClockOut: body.querySelector('#aAutoOut').value || '',
      });
      toast('Details saved.', 'ok');
    } catch (err) {
      toast(err.message, 'bad');
    }
    e.target.disabled = false;
  });

  body.querySelector('#changePassword').addEventListener('click', async () => {
    try {
      await api.post('auth/change-password', {
        currentPassword: body.querySelector('#secPassword').value,
        newPassword: body.querySelector('#secNewPassword').value,
      });
      toast('Password changed.', 'ok');
      body.querySelector('#secPassword').value = '';
      body.querySelector('#secNewPassword').value = '';
    } catch (err) {
      toast(err.message, 'bad');
    }
  });

  body.querySelector('#changePin').addEventListener('click', async () => {
    try {
      await api.post('auth/set-pin', {
        password: body.querySelector('#secPassword').value,
        pin: body.querySelector('#secPin').value,
      });
      toast('PIN changed.', 'ok');
      body.querySelector('#secPin').value = '';
      body.querySelector('#secPassword').value = '';
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
}


/**
 * The employee's own view of their ID: what is on file, and a picker to add or
 * replace it. Uploads go one image at a time as they are chosen, so nothing is
 * lost if the page is closed halfway.
 */
async function mountMyDocuments(body, ctx) {
  const host = body.querySelector('#myDocs');
  const state = body.querySelector('#docState');
  if (!host) return;

  let list;
  try {
    list = await api.get('documents');
  } catch (err) {
    host.innerHTML = `<p class="tiny muted">${escapeHtml(err.message)}</p>`;
    return;
  }

  const onFile = list.documents.length > 0;
  const complete = list.status.complete;

  if (state) {
    state.innerHTML = complete
      ? `<span class="pill pill--approved">${icon('checkCircle')}On file</span>`
      : `<span class="pill pill--pending">${icon('alert')}${onFile ? 'Incomplete' : 'Not provided'}</span>`;
  }

  // Which type they already started, so the picker opens on the right one.
  const started = Object.entries(list.status.detail)
    .find(([, d]) => d.have.length > 0)?.[0] || 'passport';

  host.innerHTML = `
    <div class="inline-note ${complete ? '' : 'inline-note--warn'}" style="margin-bottom:14px">
      ${icon(complete ? 'checkCircle' : 'alert')}
      <div>${complete
        ? 'Your ID is on file. Only your admin and the company\'s executive can see it. '
          + 'You can replace an image if it is unclear.'
        : 'A full set is required: both passport pages, or the front and back of your CNIC. '
          + 'Upload whichever you have.'}</div>
    </div>
    <div id="myDocPicker"></div>`;

  const existing = {};
  for (const d of list.documents.filter((d) => d.doc_type === started)) {
    // A thumbnail is fetched only for what is already there.
    try {
      const { document: full } = await api.get(`documents/${d.id}`);
      existing[d.page] = { dataUrl: full.dataUrl, bytes: d.size_bytes };
    } catch { /* leave the slot empty rather than blocking the page */ }
  }

  mountDocumentPicker(host.querySelector('#myDocPicker'), {
    docType: started,
    existing,
    onChange: async (docs) => {
      const latest = docs[docs.length - 1];
      if (!latest) return;
      try {
        const res = await api.post('documents', latest);
        toast(res.status.complete
          ? 'Saved. Your ID is complete.'
          : 'Saved. One more image to go.', 'ok');
        if (state) {
          state.innerHTML = res.status.complete
            ? `<span class="pill pill--approved">${icon('checkCircle')}On file</span>`
            : `<span class="pill pill--pending">${icon('alert')}Incomplete</span>`;
        }
      } catch (err) {
        toast(err.message, 'bad');
      }
    },
  });
}


/**
 * Connect a personal mailbox, so invoices leave from the person owed the money.
 *
 * Providers all want an app-specific credential rather than the account
 * password — an SMTP token for Proton, an app password for Gmail and Outlook —
 * so the form says which, per provider, instead of letting people fail once and
 * guess why.
 */
async function mountMailbox(body, ctx) {
  const host = body.querySelector('#mailboxBox');
  const state = body.querySelector('#mailboxState');
  if (!host) return;

  let data;
  try {
    data = await api.get('auth/mailbox');
  } catch (err) {
    host.innerHTML = `<p class="tiny muted">${escapeHtml(err.message)}</p>`;
    return;
  }

  const { providers, mailbox: box, accountEmail } = data;

  const paintState = (connected) => {
    if (!state) return;
    state.innerHTML = connected
      ? `<span class="pill pill--approved">${icon('checkCircle')}Connected</span>`
      : `<span class="pill pill--sched">${icon('mail')}Not connected</span>`;
  };
  paintState(box.connected);

  if (box.connected) {
    host.innerHTML = `
      <div class="inline-note" style="margin-bottom:14px">${icon('checkCircle')}
        <div>Invoices are sent from <strong>${escapeHtml(box.fromAddress)}</strong>
        through ${escapeHtml(box.host)}, and appear in that mailbox's Sent folder.</div>
      </div>
      <div class="btn-row">
        <button class="btn" id="mailEdit" type="button">Change settings</button>
        <button class="btn btn--danger" id="mailDisconnect" type="button">Disconnect</button>
      </div>`;

    host.querySelector('#mailEdit').addEventListener('click', () => drawForm(box));
    host.querySelector('#mailDisconnect').addEventListener('click', async () => {
      const yes = await confirmDialog({
        title: 'Disconnect this mailbox?',
        message: 'Invoices will go out through the company instead, with your name on '
          + 'them and replies coming back to you.',
        confirmLabel: 'Disconnect', danger: true,
      });
      if (!yes) return;
      await api.del('auth/mailbox');
      toast('Mailbox disconnected.', 'ok');
      mountMailbox(body, ctx);
    });
    return;
  }

  host.innerHTML = `
    <div class="inline-note" style="margin-bottom:14px">${icon('info')}
      <div>Right now your invoices go out through the company's mail, with your name on
      them and replies coming back to you. Connect your own mailbox and they will be sent
      from your address instead, and show up in your own Sent folder.</div>
    </div>
    <button class="btn btn--primary" id="mailConnect" type="button">
      ${icon('mail')}Connect my mailbox</button>`;

  host.querySelector('#mailConnect').addEventListener('click', () => drawForm(null));

  function drawForm(existing) {
    const initial = existing?.host === 'smtp.protonmail.ch' ? 'proton'
      : existing?.host === 'smtp.gmail.com' ? 'gmail'
      : existing?.host === 'smtp.office365.com' ? 'outlook'
      : existing ? 'other' : 'proton';

    host.innerHTML = `
      <div class="field">
        <label class="field__label" for="mProvider">Who provides your email?</label>
        <select class="select" id="mProvider">
          ${Object.entries(providers).map(([key, p]) =>
            `<option value="${key}" ${key === initial ? 'selected' : ''}>${escapeHtml(p.label)}</option>`).join('')}
        </select>
        <div class="field__hint" id="mHelp"></div>
      </div>

      <div class="field-grid field-grid--2">
        <div class="field">
          <label class="field__label" for="mFrom">Send invoices from</label>
          <input class="input" id="mFrom" type="email"
            value="${escapeHtml(existing?.fromAddress || accountEmail || '')}"
            placeholder="you@maximumvapor.com">
        </div>
        <div class="field">
          <label class="field__label" for="mUser">Username</label>
          <input class="input" id="mUser"
            value="${escapeHtml(existing?.username || accountEmail || '')}"
            placeholder="usually the same address">
        </div>
      </div>

      <div class="field">
        <label class="field__label" for="mPass">App password or SMTP token</label>
        <input class="input" id="mPass" type="password" autocomplete="off"
          placeholder="${existing ? 'Leave blank to keep the saved one' : ''}">
        <div class="field__hint">Not your normal login password. It is encrypted here and
          never shown again.</div>
      </div>

      <details style="margin-bottom:14px">
        <summary class="tiny muted" style="cursor:pointer">Server settings</summary>
        <div class="field-grid field-grid--2" style="margin-top:10px">
          <div class="field">
            <label class="field__label" for="mHost">SMTP server</label>
            <input class="input" id="mHost" value="${escapeHtml(existing?.host || '')}">
          </div>
          <div class="field">
            <label class="field__label" for="mPort">Port</label>
            <input class="input" id="mPort" type="number" value="${existing?.port || 587}">
          </div>
        </div>
      </details>

      <div class="field__error" id="mError" style="margin-bottom:10px"></div>
      <div class="btn-row">
        <button class="btn btn--primary" id="mSave" type="button">Connect and test</button>
        <button class="btn" id="mCancel" type="button">Cancel</button>
      </div>`;

    const provider = host.querySelector('#mProvider');
    const hostField = host.querySelector('#mHost');
    const portField = host.querySelector('#mPort');
    const help = host.querySelector('#mHelp');

    const syncProvider = () => {
      const p = providers[provider.value];
      help.textContent = p.help;
      if (p.host) { hostField.value = p.host; portField.value = p.port; }
    };
    provider.addEventListener('change', syncProvider);
    if (!existing) syncProvider(); else help.textContent = providers[initial].help;

    host.querySelector('#mCancel').addEventListener('click', () => mountMailbox(body, ctx));

    host.querySelector('#mSave').addEventListener('click', async (e) => {
      const err = host.querySelector('#mError');
      err.textContent = '';
      e.target.disabled = true;
      e.target.textContent = 'Testing the connection…';
      try {
        const res = await api.post('auth/mailbox', {
          provider: provider.value,
          host: hostField.value.trim(),
          port: Number(portField.value) || 587,
          username: host.querySelector('#mUser').value.trim(),
          fromAddress: host.querySelector('#mFrom').value.trim(),
          password: host.querySelector('#mPass').value,
        });
        toast(res.message, 'ok');
        mountMailbox(body, ctx);
      } catch (ex) {
        err.innerHTML = `${escapeHtml(ex.message)}${ex.payload?.hint
          ? `<div class="tiny muted" style="margin-top:6px;font-weight:400">${escapeHtml(ex.payload.hint)}</div>`
          : ''}`;
        e.target.disabled = false;
        e.target.textContent = 'Connect and test';
      }
    });
  }
}


/** Upload, replace or remove your profile photo. */
function mountPhoto(body, ctx) {
  const input = body.querySelector('#photoInput');
  const preview = body.querySelector('#photoPreview');
  const err = body.querySelector('#photoError');
  if (!input) return;

  input.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    err.textContent = '';
    preview.classList.add('photo-edit__preview--busy');

    try {
      const { dataUrl } = await prepareAvatar(file);
      // Show it before the round trip, so the change feels immediate.
      preview.innerHTML = `<img src="${dataUrl}" alt="">`;
      await api.post('auth/avatar', { dataUrl });
      toast('Your photo is set.', 'ok');
      // Re-read so every avatar on screen picks up the new version stamp.
      await ctx.reloadSettings();
      renderAccount(ctx);
    } catch (ex) {
      err.textContent = ex.message;
      preview.innerHTML = escapeHtml(initials(ctx.me.name));
    }
    preview.classList.remove('photo-edit__preview--busy');
  });

  body.querySelector('#photoRemove')?.addEventListener('click', async () => {
    const yes = await confirmDialog({
      title: 'Remove your photo?',
      message: 'Your initials will be shown instead.',
      confirmLabel: 'Remove', danger: true,
    });
    if (!yes) return;
    await api.del('auth/avatar');
    toast('Photo removed.', 'ok');
    await ctx.reloadSettings();
    renderAccount(ctx);
  });
}
