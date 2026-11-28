/**
 * Calendar, master timesheet, and leave.
 */
import { api } from '../api.js';
import {
  icon, escapeHtml, avatar, hours, prettyDate, toast, modal, closeModal,
  empty, reviewPill, confirmDialog, statusPill,
} from '../ui.js';

let calYear = null;
let calMonth = null;

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------
export async function renderCalendar(ctx) {
  const { setTitle, setActions, body, user, settings } = ctx;
  setTitle('Calendar', 'Every day you worked, and what it counted for');

  const today = new Date().toLocaleDateString('en-CA', { timeZone: settings.schedule.timezone });
  const [ty, tm] = today.split('-').map(Number);
  if (calYear === null) { calYear = ty; calMonth = tm; }

  const canPickPerson = user.role !== 'employee';
  const targetId = ctx.params?.employeeId || (canPickPerson ? 'all' : user.id);

  setActions([
    { label: 'Request leave', icon: 'plane', onClick: () => openLeaveDialog(ctx) },
  ]);

  body.innerHTML = '<div class="skeleton" style="height:420px"></div>';

  const first = `${calYear}-${String(calMonth).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(calYear, calMonth, 0)).getUTCDate();
  const last = `${calYear}-${String(calMonth).padStart(2, '0')}-${lastDay}`;

  let data, people = null;
  try {
    data = await api.get('entries', {
      from: first, to: last,
      employeeId: canPickPerson ? targetId : undefined,
    });
    if (canPickPerson) people = await api.get('employees');
  } catch (err) {
    body.innerHTML = empty({ icon: 'alert', title: 'Could not load the calendar', message: err.message });
    return;
  }

  // Group by date. With "all" selected each cell shows the team's combined hours.
  const byDate = new Map();
  for (const e of data.entries) {
    const list = byDate.get(e.work_date) || [];
    list.push(e);
    byDate.set(e.work_date, list);
  }

  const monthName = new Date(Date.UTC(calYear, calMonth - 1, 1))
    .toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });

  const startDow = new Date(Date.UTC(calYear, calMonth - 1, 1)).getUTCDay();
  const cells = [];
  for (let i = 0; i < startDow; i += 1) cells.push(null);
  for (let d = 1; d <= lastDay; d += 1) {
    cells.push(`${calYear}-${String(calMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }

  body.innerHTML = `
    <div class="section-head" style="justify-content:space-between">
      <div class="btn-row date-nav" style="align-items:center">
        <button class="icon-btn" data-m="-1" aria-label="Previous month">${icon('chevronLeft')}</button>
        <div class="strong date-nav__label" style="min-width:150px;text-align:center">${escapeHtml(monthName)}</div>
        <button class="icon-btn" data-m="1" aria-label="Next month">${icon('chevronRight')}</button>
      </div>
      ${canPickPerson ? `
        <select class="select" id="calPerson" style="max-width:230px">
          <option value="all" ${targetId === 'all' ? 'selected' : ''}>Everyone</option>
          ${people.employees.map((e) => `<option value="${e.id}"
            ${targetId === e.id ? 'selected' : ''}>${escapeHtml(e.name)}</option>`).join('')}
        </select>` : ''}
    </div>

    <div class="panel"><div class="panel__body">
      <div class="cal">
        ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
          .map((d) => `<div class="cal__dow">${d}</div>`).join('')}
        ${cells.map((date) => {
          if (!date) return '<div></div>';
          const list = byDate.get(date) || [];
          const total = list.reduce((s, e) => s + Number(e.paid_hours || 0), 0);
          const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
          const weekend = dow === 0 || dow === 6;
          const late = list.some((e) => e.is_late);
          const pendingWeekend = list.some((e) => e.shift_type === 'weekend'
            && (!e.weekend_status || e.weekend_status === 'pending'));

          return `<button class="cal__day ${weekend ? 'cal__day--weekend' : ''}
                    ${date === today ? 'cal__day--today' : ''}" data-day="${date}" type="button">
            <div class="cal__date">${Number(date.slice(8))}</div>
            ${total ? `<div class="cal__hours">${hours(total)}</div>` : ''}
            ${list.length > 1 ? `<div class="cal__tag">${list.length} shifts</div>` : ''}
            ${late ? '<span class="cal__flag" style="background:var(--warn)"></span>' : ''}
            ${pendingWeekend ? '<span class="cal__flag" style="background:var(--brand)"></span>' : ''}
          </button>`;
        }).join('')}
      </div>
    </div></div>

    <div class="stats" style="margin-top:16px">
      <div class="stat">
        <div class="stat__label">Hours this month</div>
        <div class="stat__value">${hours(data.totals.hours)}</div>
      </div>
      <div class="stat">
        <div class="stat__label">Weekend hours</div>
        <div class="stat__value">${hours(data.totals.weekendHours)}</div>
        <div class="stat__note">Paid only when approved</div>
      </div>
      <div class="stat">
        <div class="stat__label">Late arrivals</div>
        <div class="stat__value">${data.totals.lateDays}</div>
        <div class="stat__note">Against ${escapeHtml(settings.schedule.workStart)}
          ${escapeHtml(settings.schedule.timezone.split('/')[1].replace('_', ' '))}</div>
      </div>
    </div>`;

  body.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => {
    calMonth += Number(b.dataset.m);
    if (calMonth < 1) { calMonth = 12; calYear -= 1; }
    if (calMonth > 12) { calMonth = 1; calYear += 1; }
    renderCalendar(ctx);
  }));

  body.querySelector('#calPerson')?.addEventListener('change', (e) => {
    ctx.params = { employeeId: e.target.value };
    renderCalendar(ctx);
  });

  body.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click',
    () => openDay(ctx, b.dataset.day, byDate.get(b.dataset.day) || [])));
}

function openDay(ctx, date, entries) {
  const isAdmin = ctx.user.role === 'admin';
  modal({
    title: prettyDate(date, { weekday: 'long' }),
    body: entries.length ? `
      <table class="table">
        <thead><tr><th>Who</th><th>In</th><th>Out</th><th class="num">Break</th>
          <th class="num">Paid</th></tr></thead>
        <tbody>
          ${entries.map((e) => `<tr>
            <td>${escapeHtml(e.name)}</td>
            <td>${escapeHtml(e.clockInLabel || '—')}
              ${e.is_late ? `<div class="tiny" style="color:var(--warn)">${e.late_minutes}m late</div>` : ''}</td>
            <td>${escapeHtml(e.clockOutLabel || 'still in')}</td>
            <td class="num">${e.breakMinutes || 0}m</td>
            <td class="num strong">${hours(e.paid_hours)}</td>
          </tr>
          ${e.shift_type === 'weekend' ? `<tr><td colspan="5" style="background:var(--brand-wash)">
            <div class="tiny"><strong>Weekend shift</strong> — ${reviewPill(e.weekend_status || 'pending')}</div>
            <div class="tiny" style="margin-top:4px"><span class="muted">Reason:</span>
              ${escapeHtml(e.weekend_reason || '—')}</div>
            <div class="tiny"><span class="muted">Proof:</span>
              ${escapeHtml(e.weekend_proof || 'not attached')}</div>
          </td></tr>` : ''}
          ${e.late_reason || e.notes ? `<tr><td colspan="5" class="tiny muted">
            ${escapeHtml(e.late_reason || e.notes)}</td></tr>` : ''}`).join('')}
        </tbody>
      </table>`
      : `<p class="muted">Nothing was logged on this day.</p>`,
    footer: `<button class="btn" data-close type="button">Close</button>
      ${isAdmin ? '<button class="btn btn--primary" data-add type="button">Add a shift</button>' : ''}`,
    onMount(wrap) {
      wrap.querySelector('[data-add]')?.addEventListener('click', () => openManualEntry(ctx, date));
    },
  });
}

function openManualEntry(ctx, date) {
  api.get('employees').then(({ employees }) => {
    modal({
      title: `Add a shift on ${prettyDate(date)}`,
      body: `
        <div class="inline-note" style="margin-bottom:16px">${icon('info')}
          <div>Use this to correct a missed clock-in. It is written to the audit log.</div></div>
        <div class="field">
          <label class="field__label" for="mEmp">Who</label>
          <select class="select" id="mEmp">
            ${employees.map((e) => `<option value="${e.id}">${escapeHtml(e.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field-grid field-grid--2">
          <div class="field"><label class="field__label" for="mIn">Clocked in</label>
            <input class="input" id="mIn" type="time" value="09:30"></div>
          <div class="field"><label class="field__label" for="mOut">Clocked out</label>
            <input class="input" id="mOut" type="time" value="17:00"></div>
        </div>
        <div class="field">
          <label class="field__label" for="mBreak">Break, minutes</label>
          <input class="input" id="mBreak" type="number" value="40" min="0">
        </div>
        <div class="field">
          <label class="field__label" for="mNote">Why is this being added by hand?</label>
          <input class="input" id="mNote" placeholder="e.g. Power outage, clocked in on WhatsApp">
        </div>`,
      footer: `<button class="btn" data-close type="button">Cancel</button>
        <button class="btn btn--primary" data-save type="button">Add shift</button>`,
      onMount(wrap) {
        wrap.querySelector('[data-save]').addEventListener('click', async (e) => {
          e.target.disabled = true;
          const tz = ctx.settings.schedule.timezone;
          try {
            await api.post('entries', {
              employeeId: wrap.querySelector('#mEmp').value,
              workDate: date,
              clockIn: zonedToInstant(date, wrap.querySelector('#mIn').value, tz),
              clockOut: zonedToInstant(date, wrap.querySelector('#mOut').value, tz),
              breakMinutes: Number(wrap.querySelector('#mBreak').value) || 0,
              notes: wrap.querySelector('#mNote').value.trim(),
            });
            closeModal();
            toast('Shift added.', 'ok');
            renderCalendar(ctx);
          } catch (err) {
            toast(err.message, 'bad');
            e.target.disabled = false;
          }
        });
      },
    });
  });
}

/**
 * Turn a wall-clock time in the schedule timezone into a real instant.
 * Finds the UTC moment whose rendering in that zone matches what was typed,
 * which keeps it correct across daylight saving.
 */
function zonedToInstant(date, time, timeZone) {
  const [h, m] = time.split(':').map(Number);
  const [y, mo, d] = date.split('-').map(Number);
  let guess = Date.UTC(y, mo - 1, d, h, m);
  for (let i = 0; i < 3; i += 1) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    }).formatToParts(new Date(guess));
    const got = {};
    for (const p of parts) got[p.type] = Number(p.value);
    const shown = Date.UTC(got.year, got.month - 1, got.day,
      got.hour === 24 ? 0 : got.hour, got.minute);
    const drift = Date.UTC(y, mo - 1, d, h, m) - shown;
    if (drift === 0) break;
    guess += drift;
  }
  return new Date(guess).toISOString();
}

// ---------------------------------------------------------------------------
// Master timesheet (admin / CEO)
// ---------------------------------------------------------------------------
export async function renderTimesheet(ctx) {
  const { setTitle, setActions, body, settings } = ctx;
  setTitle('Timesheets', 'Every recorded shift, filterable');
  setActions([]);

  const today = new Date().toLocaleDateString('en-CA', { timeZone: settings.schedule.timezone });
  const from = ctx.params?.from || `${today.slice(0, 8)}01`;
  const to = ctx.params?.to || today;
  const who = ctx.params?.employeeId || 'all';

  body.innerHTML = '<div class="skeleton" style="height:320px"></div>';

  const [data, people] = await Promise.all([
    api.get('entries', { from, to, employeeId: who }),
    api.get('employees'),
  ]);

  body.innerHTML = `
    <div class="panel" style="margin-bottom:16px"><div class="panel__body">
      <div class="field-grid" style="margin-bottom:0">
        <div class="field" style="margin-bottom:0">
          <label class="field__label" for="tFrom">From</label>
          <input class="input" id="tFrom" type="date" value="${from}">
        </div>
        <div class="field" style="margin-bottom:0">
          <label class="field__label" for="tTo">To</label>
          <input class="input" id="tTo" type="date" value="${to}">
        </div>
        <div class="field" style="margin-bottom:0">
          <label class="field__label" for="tWho">Person</label>
          <select class="select" id="tWho">
            <option value="all">Everyone</option>
            ${people.employees.map((e) => `<option value="${e.id}"
              ${who === e.id ? 'selected' : ''}>${escapeHtml(e.name)}</option>`).join('')}
          </select>
        </div>
      </div>
    </div></div>

    <div class="stats" style="margin-bottom:16px">
      <div class="stat"><div class="stat__label">Shifts</div>
        <div class="stat__value">${data.entries.length}</div></div>
      <div class="stat"><div class="stat__label">Paid hours</div>
        <div class="stat__value">${hours(data.totals.hours)}</div></div>
      <div class="stat"><div class="stat__label">Weekend hours</div>
        <div class="stat__value">${hours(data.totals.weekendHours)}</div></div>
      <div class="stat"><div class="stat__label">Late arrivals</div>
        <div class="stat__value">${data.totals.lateDays}</div></div>
    </div>

    <div class="panel">
      ${data.entries.length ? `<div class="scroll-x"><table class="table">
        <thead><tr><th>Day</th><th>Person</th><th>In</th><th>Out</th>
          <th class="num">Break</th><th class="num">Paid</th><th>Type</th></tr></thead>
        <tbody>
          ${data.entries.map((e) => `<tr>
            <td class="nowrap">${escapeHtml(prettyDate(e.work_date))}</td>
            <td><div class="table__person">${avatar(e, 'sm')}
              <span class="table__person-name">${escapeHtml(e.name)}</span></div></td>
            <td class="nowrap">${escapeHtml(e.clockInLabel || '—')}
              ${e.is_late ? `<div class="tiny" style="color:var(--warn)">${e.late_minutes}m late</div>` : ''}</td>
            <td class="nowrap">${escapeHtml(e.clockOutLabel || '—')}</td>
            <td class="num">${e.breakMinutes || 0}m</td>
            <td class="num strong">${hours(e.paid_hours)}</td>
            <td>${e.shift_type === 'weekend'
              ? reviewPill(e.weekend_status || 'pending')
              : '<span class="tiny muted">Weekday</span>'}</td>
          </tr>`).join('')}
        </tbody>
      </table></div>` : empty({
        icon: 'calendar', title: 'No shifts in this range',
        message: 'Widen the dates, or pick someone else.',
      })}
    </div>`;

  const reload = () => {
    ctx.params = {
      from: body.querySelector('#tFrom').value,
      to: body.querySelector('#tTo').value,
      employeeId: body.querySelector('#tWho').value,
    };
    renderTimesheet(ctx);
  };
  ['#tFrom', '#tTo', '#tWho'].forEach((s) =>
    body.querySelector(s).addEventListener('change', reload));
}

// ---------------------------------------------------------------------------
// Leave
// ---------------------------------------------------------------------------
export async function renderLeaves(ctx) {
  const { setTitle, setActions, body, user } = ctx;
  const isAdmin = user.role === 'admin';
  setTitle('Leave', isAdmin ? 'Requests waiting on you' : 'Your time off');
  setActions([{ label: 'Request leave', icon: 'plane', variant: 'primary',
    onClick: () => openLeaveDialog(ctx) }]);

  body.innerHTML = '<div class="skeleton" style="height:220px"></div>';

  const { leaves } = await api.get('leaves', isAdmin ? { scope: 'all' } : {});

  body.innerHTML = leaves.length ? `
    <div class="panel">
      <div class="scroll-x"><table class="table">
        <thead><tr>
          ${isAdmin ? '<th>Person</th>' : ''}
          <th>Dates</th><th>Type</th><th>Reason</th><th>Paid</th><th>Status</th>
          ${isAdmin ? '<th class="shrink"></th>' : ''}
        </tr></thead>
        <tbody>
          ${leaves.map((l) => `<tr>
            ${isAdmin ? `<td><div class="table__person">${avatar(l, 'sm')}
              <span class="table__person-name">${escapeHtml(l.name)}</span></div></td>` : ''}
            <td class="nowrap">${escapeHtml(prettyDate(l.start_date))}
              ${l.end_date !== l.start_date ? ` – ${escapeHtml(prettyDate(l.end_date))}` : ''}</td>
            <td class="tiny">${escapeHtml(l.leave_type)}</td>
            <td style="max-width:280px" class="tiny">${escapeHtml(l.reason || '')}</td>
            <td class="tiny">${l.is_paid ? 'Paid' : 'Unpaid'}</td>
            <td>${reviewPill(l.status)}</td>
            ${isAdmin ? `<td class="shrink">${l.status === 'pending' ? `
              <div class="btn-row">
                <button class="btn btn--sm btn--primary" data-ok="${l.id}" type="button">Approve</button>
                <button class="btn btn--sm btn--danger" data-no="${l.id}" type="button">Reject</button>
              </div>` : ''}</td>` : ''}
          </tr>`).join('')}
        </tbody>
      </table></div>
    </div>` : empty({
      icon: 'plane',
      title: isAdmin ? 'No leave requests' : 'No time off booked',
      message: isAdmin
        ? 'Requests show up here as soon as someone files one.'
        : 'Approved paid leave protects your guaranteed pay on days you are not working.',
    });

  body.querySelectorAll('[data-ok]').forEach((b) => b.addEventListener('click',
    () => decideLeave(ctx, b.dataset.ok, 'approved')));
  body.querySelectorAll('[data-no]').forEach((b) => b.addEventListener('click',
    () => decideLeave(ctx, b.dataset.no, 'rejected')));
}

async function decideLeave(ctx, id, status) {
  if (status === 'approved') {
    const paid = await confirmDialog({
      title: 'Approve this leave',
      message: 'Approve as paid leave? Paid leave protects their guaranteed pay for those days. '
        + 'Choose Cancel to approve it as unpaid instead.',
      confirmLabel: 'Approve as paid',
    });
    try {
      await api.patch(`leaves/${id}`, { status: 'approved', isPaid: paid });
      toast(paid ? 'Approved as paid leave.' : 'Approved as unpaid leave.', 'ok');
      renderLeaves(ctx);
    } catch (err) { toast(err.message, 'bad'); }
    return;
  }
  try {
    await api.patch(`leaves/${id}`, { status: 'rejected' });
    toast('Rejected.', 'ok');
    renderLeaves(ctx);
  } catch (err) { toast(err.message, 'bad'); }
}

/**
 * Record a weekday absence.
 *
 * Exactly three ways it can be handled, because these are the only three that
 * mean anything to payroll: the day is deducted, the hours are worked back on
 * an off day, or the day is paid. Anything else is a note, not an absence.
 */
const ABSENCE_OPTIONS = [
  {
    value: 'unpaid',
    title: 'Unpaid absence',
    summary: '0h logged · pay deducted for the day',
    detail: 'The day comes off your guaranteed amount at the daily rate.',
    tone: 'bad',
  },
  {
    value: 'makeup',
    title: 'Makeup shift',
    summary: 'work the hours on an off day instead',
    detail: 'Nothing is deducted. You work the same hours on a day you would '
      + 'normally be off, so the week still adds up.',
    tone: 'brand',
  },
  {
    value: 'paid',
    title: 'Approved paid leave',
    summary: 'hours credited · needs manager approval',
    detail: 'Nothing is deducted and the standard shift is credited, once your '
      + 'admin approves it.',
    tone: 'ok',
  },
];

export function openLeaveDialog(ctx) {
  const tz = ctx.settings?.schedule?.timezone || 'America/Los_Angeles';
  const today = new Date().toLocaleDateString('en-CA', { timeZone: tz });
  const daily = ctx.settings?.schedule?.contractDailyHours
    || ctx.settings?.schedule?.standardDailyHours || 6.83;

  modal({
    title: 'Record a weekday absence',
    body: `
      <div class="inline-note inline-note--brand" style="margin-bottom:16px">
        ${icon('info')}
        <div>Weekends and days off are already unpaid and never need a request.
        This is only for a working day you will not be on.</div>
      </div>

      <div class="field-grid field-grid--2">
        <div class="field">
          <label class="field__label" for="lFrom">First day</label>
          <input class="input" id="lFrom" type="date" value="${today}">
        </div>
        <div class="field">
          <label class="field__label" for="lTo">Last day</label>
          <input class="input" id="lTo" type="date" value="${today}">
        </div>
      </div>

      <div class="field">
        <label class="field__label">How should it be handled?</label>
        <div id="handlingOptions" style="display:grid;gap:8px">
          ${ABSENCE_OPTIONS.map((o, i) => `
            <label class="checkbox" style="align-items:flex-start;padding:11px 13px;
                   border:1px solid var(--line);border-radius:10px;margin:0;
                   background:var(--surface)" data-opt="${o.value}">
              <input type="radio" name="handling" value="${o.value}" ${i === 0 ? 'checked' : ''}
                style="margin-top:3px;accent-color:var(--brand)">
              <span style="min-width:0">
                <span class="strong">${escapeHtml(o.title)}</span>
                <span class="tiny muted"> — ${escapeHtml(o.summary)}</span>
                <div class="tiny muted" style="margin-top:3px">${escapeHtml(o.detail)}</div>
              </span>
            </label>`).join('')}
        </div>
      </div>

      <div class="field" id="makeupWrap" hidden>
        <label class="field__label" for="lMakeup">Which day will you work instead?</label>
        <input class="input" id="lMakeup" type="date">
        <div class="field__hint">Pick a Saturday or Sunday, or another day you are normally off.</div>
      </div>

      <div class="field">
        <label class="field__label" for="lType">Reason type</label>
        <select class="select" id="lType">
          <option value="personal">Personal</option>
          <option value="sick">Sick</option>
          <option value="family">Family</option>
          <option value="public-holiday">Public holiday</option>
        </select>
      </div>

      <div class="field">
        <label class="field__label" for="lReason">Details</label>
        <textarea class="textarea" id="lReason" rows="3"
          placeholder="Your admin sees this when deciding."></textarea>
      </div>

      <div class="inline-note" id="handlingEcho">${icon('wallet')}<div></div></div>`,
    footer: `<button class="btn" data-close type="button">Cancel</button>
      <button class="btn btn--primary" data-send type="button">Record absence</button>`,
    onMount(wrap) {
      const makeupWrap = wrap.querySelector('#makeupWrap');
      const echo = wrap.querySelector('#handlingEcho div');

      const sync = () => {
        const value = wrap.querySelector('input[name=handling]:checked').value;
        makeupWrap.hidden = value !== 'makeup';

        // Show the option's outline so the choice reads at a glance.
        wrap.querySelectorAll('[data-opt]').forEach((el) => {
          const on = el.dataset.opt === value;
          el.style.borderColor = on ? 'var(--brand)' : 'var(--line)';
          el.style.background = on ? 'var(--brand-wash)' : 'var(--surface)';
        });

        echo.innerHTML = {
          unpaid: 'Each working day in this range is deducted from your guaranteed amount '
            + 'at the daily rate.',
          makeup: `Nothing is deducted. You are expected to work about ${daily.toFixed(2)}h `
            + 'on the day you nominate.',
          paid: `Nothing is deducted, and ${daily.toFixed(2)}h is credited per day, once approved.`,
        }[value];
      };

      wrap.querySelectorAll('input[name=handling]').forEach((r) =>
        r.addEventListener('change', sync));
      sync();

      wrap.querySelector('[data-send]').addEventListener('click', async (e) => {
        const handling = wrap.querySelector('input[name=handling]:checked').value;
        const reason = wrap.querySelector('#lReason').value.trim();
        if (!reason) return toast('Add a reason so your admin can decide.', 'bad');
        if (handling === 'makeup' && !wrap.querySelector('#lMakeup').value) {
          return toast('Pick the day you will work instead.', 'bad');
        }

        e.target.disabled = true;
        try {
          await api.post('leaves', {
            startDate: wrap.querySelector('#lFrom').value,
            endDate: wrap.querySelector('#lTo').value,
            leaveType: wrap.querySelector('#lType').value,
            handling,
            makeupDate: handling === 'makeup' ? wrap.querySelector('#lMakeup').value : null,
            reason,
          });
          closeModal();
          toast(handling === 'unpaid'
            ? 'Absence recorded.'
            : 'Sent for approval.', 'ok');
        } catch (err) {
          toast(err.message, 'bad');
          e.target.disabled = false;
        }
      });
    },
  });
}
