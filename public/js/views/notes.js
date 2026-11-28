/**
 * Shift notes — filing one, and the admin queue for approving them.
 *
 * A note is how someone says "I started 40 minutes late because the power was
 * out" or "I forgot to clock in on Tuesday". Approving it excuses the day, so
 * the guarantee is not reduced. It never adds pay.
 */
import { api } from '../api.js';
import {
  icon, escapeHtml, avatar, prettyDate, toast, modal, closeModal,
  empty, reviewPill, confirmDialog,
} from '../ui.js';

const NOTE_TYPES = [
  ['late_arrival', 'I started late', 'You clocked in, just later than the schedule.'],
  ['missed_clock_in', 'I forgot to clock in', 'You worked, but there is no clock record for the day.'],
  ['technical_issue', 'Power or internet cut out', 'Something outside your control interrupted the shift.'],
  ['other', 'Something else', 'Anything that does not fit the options above.'],
];

const TYPE_LABEL = Object.fromEntries(NOTE_TYPES.map(([v, l]) => [v, l]));

/** File a note against a day. */
export function openNoteDialog(ctx, { workDate = null, onDone } = {}) {
  const today = new Date().toLocaleDateString('en-CA',
    { timeZone: ctx.settings?.schedule?.timezone || 'America/Los_Angeles' });

  modal({
    title: 'Record a note',
    body: `
      <div class="inline-note inline-note--brand" style="margin-bottom:16px">
        ${icon('info')}
        <div>Use this when you started late or a clock-in is missing. Once your admin
        approves it, the day is not counted as an absence and no pay is deducted.</div>
      </div>

      <div class="field">
        <label class="field__label" for="nDate">Which day?</label>
        <input class="input" id="nDate" type="date" max="${today}"
          value="${escapeHtml(workDate || today)}">
      </div>

      <div class="field">
        <label class="field__label" for="nType">What happened?</label>
        <select class="select" id="nType">
          ${NOTE_TYPES.map(([value, label]) =>
            `<option value="${value}">${escapeHtml(label)}</option>`).join('')}
        </select>
        <div class="field__hint" id="nTypeHint">${escapeHtml(NOTE_TYPES[0][2])}</div>
      </div>

      <div class="field" id="nLateWrap">
        <label class="field__label" for="nLate">How late were you, in minutes?</label>
        <input class="input" id="nLate" type="number" min="0" max="600" placeholder="e.g. 45">
      </div>

      <div class="field">
        <label class="field__label" for="nReason">Explain what happened</label>
        <textarea class="textarea" id="nReason" rows="3"
          placeholder="Your admin reads this when deciding. Be specific."></textarea>
      </div>

      <div class="field">
        <label class="field__label" for="nProof">Proof, if you have any</label>
        <input class="input" id="nProof"
          placeholder="A ticket number, a screenshot link, a message thread">
        <div class="field__hint">Optional, but it makes approval much faster.</div>
      </div>`,
    footer: `<button class="btn" data-close type="button">Cancel</button>
      <button class="btn btn--primary" data-send type="button">Send for approval</button>`,
    onMount(wrap) {
      const type = wrap.querySelector('#nType');
      const hint = wrap.querySelector('#nTypeHint');
      const lateWrap = wrap.querySelector('#nLateWrap');

      const sync = () => {
        const found = NOTE_TYPES.find(([v]) => v === type.value);
        hint.textContent = found ? found[2] : '';
        lateWrap.hidden = type.value !== 'late_arrival';
      };
      type.addEventListener('change', sync);
      sync();

      wrap.querySelector('[data-send]').addEventListener('click', async (e) => {
        const reason = wrap.querySelector('#nReason').value.trim();
        if (reason.length < 10) {
          return toast('Add a sentence explaining what happened.', 'bad');
        }
        e.target.disabled = true;
        try {
          await api.post('notes', {
            workDate: wrap.querySelector('#nDate').value,
            noteType: type.value,
            reason,
            proof: wrap.querySelector('#nProof').value.trim() || null,
            minutesLate: type.value === 'late_arrival'
              ? Number(wrap.querySelector('#nLate').value) || null : null,
          });
          closeModal();
          toast('Note sent. Your admin will review it.', 'ok');
          if (onDone) onDone();
        } catch (err) {
          toast(err.message, 'bad');
          e.target.disabled = false;
        }
      });
    },
  });
}

/** The admin queue. */
export async function renderNotes(ctx) {
  const { setTitle, setActions, body, user } = ctx;
  const isAdmin = user.role === 'admin';

  setTitle('Notes', isAdmin
    ? 'Late arrivals and missing clock-ins waiting on you'
    : 'Notes you have filed');

  setActions(isAdmin ? [] : [
    { label: 'Record a note', icon: 'file', variant: 'primary',
      onClick: () => openNoteDialog(ctx, { onDone: () => renderNotes(ctx) }) },
  ]);

  const status = ctx.params?.status || 'pending';
  body.innerHTML = '<div class="skeleton" style="height:200px"></div>';

  let data;
  try {
    data = await api.get('notes', isAdmin ? { scope: 'all', status } : {});
  } catch (err) {
    body.innerHTML = empty({ icon: 'alert', title: 'Could not load notes', message: err.message });
    return;
  }

  body.innerHTML = `
    ${isAdmin ? `<div class="section-head">
      <div class="seg">
        ${['pending', 'approved', 'rejected'].map((s) => `
          <button data-status="${s}" aria-pressed="${s === status}" type="button">
            ${s === 'pending' ? 'Awaiting decision' : s === 'approved' ? 'Approved' : 'Rejected'}
          </button>`).join('')}
      </div>
    </div>` : ''}

    ${data.notes.length ? `
      <div class="panel"><div class="scroll-x"><table class="table">
        <thead><tr>
          ${isAdmin ? '<th>Person</th>' : ''}
          <th>Day</th><th>What happened</th><th>Reason</th><th>Proof</th>
          <th>Status</th>${isAdmin && status === 'pending' ? '<th class="shrink"></th>' : ''}
        </tr></thead>
        <tbody>
          ${data.notes.map((n) => `
            <tr>
              ${isAdmin ? `<td><div class="table__person">${avatar(n, 'sm')}
                <span class="table__person-name">${escapeHtml(n.name)}</span></div></td>` : ''}
              <td class="nowrap">${escapeHtml(prettyDate(n.work_date))}</td>
              <td class="tiny">${escapeHtml(TYPE_LABEL[n.note_type] || n.note_type)}
                ${n.minutes_late ? `<div class="muted">${n.minutes_late} min late</div>` : ''}</td>
              <td style="max-width:300px" class="tiny">${escapeHtml(n.reason || '')}</td>
              <td class="tiny">${n.proof
                ? escapeHtml(n.proof)
                : '<span class="muted">none</span>'}</td>
              <td>${reviewPill(n.status)}
                ${n.review_note ? `<div class="tiny muted">${escapeHtml(n.review_note)}</div>` : ''}</td>
              ${isAdmin && status === 'pending' ? `<td class="shrink"><div class="btn-row">
                <button class="btn btn--sm btn--primary" data-ok="${n.id}" type="button">Approve</button>
                <button class="btn btn--sm btn--danger" data-no="${n.id}" type="button">Reject</button>
              </div></td>` : ''}
            </tr>`).join('')}
        </tbody>
      </table></div></div>`
      : empty({
        icon: isAdmin ? 'checkCircle' : 'file',
        title: isAdmin
          ? (status === 'pending' ? 'Nothing waiting on you' : 'Nothing here')
          : 'You have not filed any notes',
        message: isAdmin
          ? 'Notes appear here when someone reports a late start or a missed clock-in.'
          : 'If you start late or forget to clock in, record a note so the day is not '
            + 'counted as an absence.',
      })}`;

  body.querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', () => {
    ctx.params = { status: b.dataset.status };
    renderNotes(ctx);
  }));

  body.querySelectorAll('[data-ok]').forEach((b) => b.addEventListener('click',
    () => decide(ctx, b.dataset.ok, 'approved')));
  body.querySelectorAll('[data-no]').forEach((b) => b.addEventListener('click',
    () => decide(ctx, b.dataset.no, 'rejected')));
}

async function decide(ctx, id, status) {
  if (status === 'approved') {
    const yes = await confirmDialog({
      title: 'Approve this note',
      message: 'The day will be excused, so no pay is deducted for it.',
      confirmLabel: 'Approve',
    });
    if (!yes) return;
    try {
      await api.patch(`notes/${id}`, { status });
      toast('Approved — the day is excused.', 'ok');
      renderNotes(ctx);
    } catch (err) { toast(err.message, 'bad'); }
    return;
  }

  modal({
    title: 'Reject this note',
    size: 'narrow',
    body: `<p class="muted">The day stays counted as an absence. Tell them why.</p>
      <div class="field"><textarea class="textarea" id="rn" rows="3"
        placeholder="e.g. No proof attached and no message on the day"></textarea></div>`,
    footer: `<button class="btn" data-close type="button">Cancel</button>
      <button class="btn btn--danger" data-go type="button">Reject</button>`,
    onMount(wrap) {
      wrap.querySelector('[data-go]').addEventListener('click', async () => {
        try {
          await api.patch(`notes/${id}`, {
            status: 'rejected', reviewNote: wrap.querySelector('#rn').value.trim() || null,
          });
          closeModal();
          toast('Rejected.', 'ok');
          renderNotes(ctx);
        } catch (err) { toast(err.message, 'bad'); }
      });
    },
  });
}
