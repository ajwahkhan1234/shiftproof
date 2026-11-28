/**
 * The time clock: a PIN pad anyone can walk up to, and a personal shift view.
 *
 * The pad never asks who you are. You type your PIN and it tells you — which is
 * the whole point: the action attaches to the PIN's owner and to nobody else.
 */
import { api } from '../api.js';
import {
  icon, escapeHtml, avatar, hours, clockLabel, toast, modal, closeModal,
  statusPill, empty, prettyDate, money, instantAt,
} from '../ui.js';
import { showMap, connectionState, watchConnection, resolveLocation } from '../map.js';
import { avatarUrl } from '../ui.js';
import { openNoteDialog } from './notes.js';

const ACTION_LABELS = {
  clock_in: 'Clock in',
  break_start: 'Start break',
  break_end: 'End break',
  clock_out: 'Clock out',
};

const ACTION_ICONS = {
  clock_in: 'clock',
  break_start: 'coffee',
  break_end: 'check',
  clock_out: 'check',
};

// ---------------------------------------------------------------------------
// PIN pad
// ---------------------------------------------------------------------------
export function openPinPad(ctx, { onDone } = {}) {
  let pin = '';
  let session = null;   // the resolved lookup response
  let wrap = null;
  let busy = false;
  let resolveTimer = null;

  modal({
    title: 'Time clock',
    size: 'narrow',
    body: `<div id="padHost"></div>`,
    // onMount runs before modal() returns, so take the element it hands us
    // rather than the not-yet-assigned return value.
    onMount(el) {
      wrap = el;
      drawPad();
    },
  });

  function host() {
    return wrap?.querySelector('#padHost');
  }

  function drawPad(message = '') {
    pin = '';
    session = null;
    busy = false;
    clearTimeout(resolveTimer);
    host().innerHTML = `
      <div class="pinpad">
        <p class="muted" style="margin:0 0 2px">Enter your PIN to clock in or out.</p>
        <div class="pinpad__dots" id="dots"></div>
        <div class="pinpad__keys">
          ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button class="pinpad__key" data-k="${n}" type="button">${n}</button>`).join('')}
          <button class="pinpad__key pinpad__key--util" data-clear type="button">Clear</button>
          <button class="pinpad__key" data-k="0" type="button">0</button>
          <button class="pinpad__key pinpad__key--util" data-back type="button">Delete</button>
        </div>
        <div class="pinpad__error" id="padError">${escapeHtml(message)}</div>
      </div>`;
    paintDots();

    host().querySelectorAll('[data-k]').forEach((b) =>
      b.addEventListener('click', () => push(b.dataset.k)));
    host().querySelector('[data-clear]').addEventListener('click', () => { pin = ''; paintDots(); });
    host().querySelector('[data-back]').addEventListener('click', () => {
      pin = pin.slice(0, -1); paintDots();
    });
  }

  function paintDots() {
    const dots = host()?.querySelector('#dots');
    if (!dots) return;
    dots.innerHTML = Array.from({ length: Math.max(4, pin.length) }, (_, i) =>
      `<span class="pinpad__dot ${i < pin.length ? 'pinpad__dot--on' : ''}"></span>`).join('');
  }

  function setError(msg, tone = 'bad') {
    const el = host()?.querySelector('#padError');
    if (!el) return;
    el.textContent = msg;
    el.style.color = tone === 'muted' ? 'var(--ink-3)' : 'var(--bad)';
  }

  function push(digit) {
    if (pin.length >= 6 || busy) return;
    pin += digit;
    paintDots();
    setError('');

    // PINs are 4 to 6 digits, so a complete-looking 4 digits may still be the
    // start of a longer one. Wait for the typing to stop before checking,
    // rather than firing a lookup on every keypress and burning the rate limit.
    clearTimeout(resolveTimer);
    if (pin.length >= 4) resolveTimer = setTimeout(tryResolve, 450);
  }

  async function tryResolve() {
    if (busy) return;
    busy = true;
    setError('Checking…', 'muted');
    try {
      session = await api.post('clock/lookup', { pin });
      busy = false;
      drawGreeting();
    } catch (err) {
      busy = false;
      setError(err.message);
      setTimeout(() => { if (host()) drawPad(); }, 1400);
    }
  }

  function drawGreeting() {
    const s = session;
    const breakNote = s.breakSeconds
      ? `<span class="muted"> · ${Math.round(s.breakSeconds / 60)} min break taken</span>` : '';

    host().innerHTML = `
      <div class="clock-greeting">
        ${avatar(s.employee, 'lg')}
        <div class="clock-greeting__name">${escapeHtml(s.employee.name)}</div>
        <div class="clock-greeting__meta">
          ${escapeHtml(s.employee.roleTitle || s.employee.empCode)}
        </div>
      </div>

      <div style="display:flex;justify-content:center;gap:8px;margin:14px 0 4px">
        ${statusPill(s.state === 'in' ? 'clocked_in' : s.state === 'break' ? 'on_break' : 'scheduled')}
        <span class="pill pill--sched">${icon('clock')} ${hours(s.hoursToday)} today${breakNote}</span>
      </div>

      ${s.split && !s.isWeekend ? `<div class="tiny muted" style="text-align:center;margin-top:8px">
        Core ${escapeHtml(s.split.coreStart)}–${escapeHtml(s.split.coreEnd)} Pacific ·
        ${hours(Math.max(0, s.split.shiftHours - s.hoursToday))} left today, whenever suits</div>` : ''}

      ${s.isWeekend ? `<div class="inline-note inline-note--warn" style="margin-top:14px">
        ${icon('alert')}
        <div>It is the weekend. You will be asked what you are working on, and for proof
        before you clock out. These hours are paid only once an admin approves them.</div>
      </div>` : ''}

      <div class="clock-actions">
        ${s.actions.map((a) => `
          <button class="btn btn--lg ${a === 'clock_in' || a === 'break_end' ? 'btn--primary' : ''}"
                  data-action="${a}" type="button">
            ${icon(ACTION_ICONS[a])}${ACTION_LABELS[a]}
          </button>`).join('')}
        <button class="btn btn--ghost" data-restart type="button">Not you? Start over</button>
      </div>`;

    host().querySelectorAll('[data-action]').forEach((btn) =>
      btn.addEventListener('click', () => runAction(btn.dataset.action, btn)));
    host().querySelector('[data-restart]').addEventListener('click', () => drawPad());
  }

  async function runAction(action, btn) {
    const s = session;
    const needsReason = action === 'clock_in' && s.isWeekend;
    // Both of these are properties of the shift being closed, not of today.
    const needsProof = action === 'clock_out' && s.needsWeekendProof;
    const needsFinish = action === 'clock_out' && Boolean(s.openShift?.fromEarlierDay);

    if (needsReason) return askWeekendDetail('clock_in', true);
    if (needsProof || needsFinish) return askClockOut(needsProof, needsFinish);

    btn.disabled = true;
    btn.textContent = 'Working…';
    try {
      const payload = { pin, action, ...(await location()) };
      const result = await api.post('clock', payload);
      finish(result);
    } catch (err) {
      toast(err.message, 'bad');
      drawGreeting();
    }
  }

  function askWeekendDetail(action, isReason) {
    const title = isReason ? 'What are you working on?' : 'What did you work on?';
    const hint = isReason
      ? 'Weekend shifts need a reason before they start. Be specific — this is what gets reviewed.'
      : 'Attach proof or details of the work: a PR link, a ticket number, or a short summary.';

    host().innerHTML = `
      <p class="muted" style="margin-bottom:12px">${escapeHtml(hint)}</p>
      <div class="field">
        <textarea class="textarea" id="weekendText" rows="4"
          placeholder="${isReason ? 'e.g. Hotfix for the checkout bug reported Friday night' : 'e.g. Merged PR #412, deployed to staging, ticket OPS-88'}"></textarea>
        <div class="field__error" id="weekendError"></div>
      </div>
      <div class="btn-row" style="justify-content:flex-end">
        <button class="btn" data-cancel type="button">Back</button>
        <button class="btn btn--primary" data-submit type="button">
          ${isReason ? 'Clock in' : 'Clock out'}
        </button>
      </div>`;

    host().querySelector('[data-cancel]').addEventListener('click', () => drawGreeting());
    host().querySelector('[data-submit]').addEventListener('click', async (e) => {
      const text = host().querySelector('#weekendText').value.trim();
      if (text.length < 10) {
        host().querySelector('#weekendError').textContent =
          'Give at least a sentence — 10 characters or more.';
        return;
      }
      e.target.disabled = true;
      e.target.textContent = 'Working…';
      try {
        const result = await api.post('clock', {
          pin, action,
          [isReason ? 'weekendReason' : 'weekendProof']: text,
          ...(await location()),
        });
        finish(result);
      } catch (err) {
        toast(err.message, 'bad');
        drawGreeting();
      }
    });
  }

  /**
   * Closing a shift that needs more than a button press.
   *
   * Two things can be missing and they arrive together rather than as two
   * screens: proof, when the shift is a weekend one, and the time they actually
   * stopped, when the shift has been open since an earlier day. Closing that at
   * 'now' would bill the night as work.
   */
  function askClockOut(needsProof, needsFinish) {
    const workDate = session.openShift?.workDate || session.today;
    const dayLabel = prettyDate(workDate);

    host().innerHTML = `
      ${needsFinish ? `<div class="inline-note inline-note--warn" style="margin-bottom:14px">
        ${icon('alert')}
        <div>This shift has been running since <strong>${escapeHtml(dayLabel)}</strong>.
        Give the time you actually finished — otherwise every hour since would be
        counted.</div>
      </div>` : ''}

      ${needsFinish ? `
        <div class="field">
          <label class="field__label" for="finishTime">What time did you finish?</label>
          <input class="input" id="finishTime" type="time" style="max-width:200px">
          <div class="field__hint">On ${escapeHtml(dayLabel)}, in
            ${escapeHtml((session.scheduleTimezone || '').replace('_', ' '))}.</div>
        </div>` : ''}

      ${needsProof ? `
        <div class="field">
          <label class="field__label" for="weekendText">What did you work on?</label>
          <textarea class="textarea" id="weekendText" rows="4"
            placeholder="e.g. Merged PR #412, deployed to staging, ticket OPS-88"></textarea>
          <div class="field__hint">Weekend hours are only paid once approved, and this is
            what gets reviewed. A PR link, a ticket number or a short summary.</div>
        </div>` : ''}

      <div class="field__error" id="clockOutError"></div>
      <div class="btn-row" style="justify-content:flex-end">
        <button class="btn" data-cancel type="button">Back</button>
        <button class="btn btn--primary" data-submit type="button">Clock out</button>
      </div>`;

    host().querySelector('[data-cancel]').addEventListener('click', () => drawGreeting());
    host().querySelector('[data-submit]').addEventListener('click', async (e) => {
      const err = host().querySelector('#clockOutError');
      const payload = { pin, action: 'clock_out' };

      if (needsProof) {
        const text = host().querySelector('#weekendText').value.trim();
        if (text.length < 10) {
          err.textContent = 'Give at least a sentence about the work — 10 characters or more.';
          return;
        }
        payload.weekendProof = text;
      }
      if (needsFinish) {
        const hhmm = host().querySelector('#finishTime').value;
        if (!hhmm) { err.textContent = 'Give the time you finished.'; return; }
        payload.finishedAt = instantAt(workDate, hhmm, session.scheduleTimezone);
      }

      e.target.disabled = true;
      e.target.textContent = 'Working…';
      try {
        finish(await api.post('clock', { ...payload, ...(await location()) }));
      } catch (error) {
        err.textContent = error.message;
        e.target.disabled = false;
        e.target.textContent = 'Clock out';
      }
    });
  }

  function finish(result) {
    toast(result.message, 'ok');
    closeModal();
    if (onDone) onDone(result);
    else if (ctx?.refresh) ctx.refresh();
  }

  /** Best-effort city coordinates; the clock works fine without them. */
  async function location() {
    if (!navigator.geolocation) return {};
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve({}), 2500);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          clearTimeout(timer);
          resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        },
        () => { clearTimeout(timer); resolve({}); },
        { timeout: 2500, maximumAge: 600000 }
      );
    });
  }
}

// ---------------------------------------------------------------------------
// "My shift" — the signed-in employee's own view
// ---------------------------------------------------------------------------
export async function renderMyClock(ctx) {
  const { setTitle, setActions, body, user, me, settings } = ctx;
  setTitle('My shift', 'Your clock, your location, your hours');
  setActions([
    { label: 'Record a note', icon: 'file',
      onClick: () => openNoteDialog(ctx, { onDone: () => renderMyClock(ctx) }) },
    { label: 'Open time clock', icon: 'keypad', variant: 'primary',
      onClick: () => openPinPad(ctx, { onDone: () => renderMyClock(ctx) }) },
  ]);

  body.innerHTML = `<div class="stats"><div class="skeleton" style="height:96px"></div>
    <div class="skeleton" style="height:96px"></div><div class="skeleton" style="height:96px"></div></div>`;

  const tz = settings.schedule.timezone;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: tz });

  // Someone who is not on a contract has no settlement to fetch, and fetching
  // it would build the whole team's payout just to throw it away.
  const onPayroll = Boolean(ctx.rates);

  let roster, entries, settlement;
  try {
    [roster, entries, settlement] = await Promise.all([
      api.get('roster'),
      api.get('entries', { from: firstOfPeriod(today, settings.payroll.periodMode, settings.payroll.periodAnchor), to: today }),
      onPayroll ? api.get('settlements').catch(() => null) : Promise.resolve(null),
    ]);
  } catch (err) {
    body.innerHTML = empty({ icon: 'alert', title: 'Could not load your shift', message: err.message });
    return;
  }

  const mine = roster.rows.find((r) => r.employeeId === user.id);
  // An admin's request returns the whole team, so pick out our own row rather
  // than taking the first — otherwise this shows someone else's pay.
  const own = settlement?.settlements?.find((x) => x.employeeId === user.id) || null;
  const currency = settlement?.currency || 'USD';
  const rates = ctx.rates || own?.rates || null;
  const openSeg = mine?.segments.find((s) => s.open);
  // Worth saying out loud on the screen where somebody watches their own hours:
  // a shift that ends itself is a surprise the first time it happens.
  const autoOut = String(me?.auto_clock_out || '').slice(0, 5);
  const net = connectionState();

  body.innerHTML = `
    <div class="shift-top" id="shiftTop">
      <div class="panel">
        <div class="map-frame" id="myMap">
          <div class="skeleton" style="height:100%"></div>
        </div>
        <div class="panel__body" style="padding:13px 15px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
            <div style="min-width:0">
              <div class="strong" id="clockNow" style="font-size:19px;letter-spacing:-.02em"></div>
              <div class="tiny muted" id="clockDate"></div>
            </div>
            ${statusPill(mine?.status || 'scheduled')}
          </div>
        </div>
      </div>

      <div>
        <div class="stats">
          <div class="stat">
            <div class="stat__label">Hours today</div>
            <div class="stat__value">${hours(mine?.hours || 0)}</div>
            <div class="stat__note">
              ${openSeg ? `On the clock since ${escapeHtml(openSeg.clockInLabel)}`
                : 'Not on the clock'}
            </div>
            ${autoOut && openSeg ? `<div class="stat__note" style="color:var(--brand-ink)">
              Closes itself at ${escapeHtml(autoOut)}</div>` : ''}
          </div>
          <div class="stat">
            <div class="stat__label">This ${settings.payroll.periodMode === 'weekly' ? 'week'
              : settings.payroll.periodMode === 'biweekly' ? 'fortnight' : 'period'}</div>
            <div class="stat__value">${hours(entries.totals.hours)}</div>
            <div class="stat__note">${entries.entries.length} shift${entries.entries.length === 1 ? '' : 's'} logged</div>
          </div>
          ${own ? `<div class="stat stat--headline">
            <div class="stat__label">Expected payout</div>
            <div class="stat__value money-figure">${money(own.totalAmount, currency)}</div>
            <div class="stat__note">${escapeHtml(own.period.label)}</div>
          </div>` : ''}
        </div>

        ${mine?.split ? splitPanel(mine, own?.split, tz) : `<div class="panel" style="margin-top:14px">
          <div class="panel__body" style="padding:14px 16px">
            <div style="display:flex;justify-content:space-between;align-items:center;
                        gap:10px;margin-bottom:10px">
              <h3 style="font-size:14px">Today's target</h3>
              <span class="tiny muted">${(settings.schedule.contractDailyHours
                || settings.schedule.standardDailyHours).toFixed(2)}h per shift</span>
            </div>
            ${progressBar(mine?.hours || 0,
              settings.schedule.contractDailyHours || settings.schedule.standardDailyHours)}
            <div class="tiny muted" style="margin-top:8px">
              Working hours are ${escapeHtml(settings.schedule.workStart)}–${escapeHtml(settings.schedule.workEnd)}
              ${escapeHtml(tz.split('/')[1].replace('_', ' '))}, with a
              ${settings.schedule.breakMinutes} minute break.
            </div>
          </div>
        </div>`}
      </div>
    </div>

    ${rates ? compensationPanel(rates, me, currency, settings) : ''}

    <div class="view__section">
      <div class="panel">
        <div class="panel__head"><h2>Recent shifts</h2></div>
        ${entries.entries.length ? `
        <div class="scroll-x"><table class="table">
          <thead><tr>
            <th>Day</th><th>In</th><th>Out</th><th class="num">Break</th>
            <th class="num">Paid hours</th><th>Notes</th>
          </tr></thead>
          <tbody>
            ${entries.entries.slice(0, 14).map((e) => `
              <tr>
                <td class="nowrap">
                  <span class="strong">${escapeHtml(prettyDate(e.work_date))}</span>
                  ${e.shift_type === 'weekend' ? '<div class="tiny muted">Weekend</div>' : ''}
                </td>
                <td class="nowrap">${escapeHtml(e.clockInLabel || '—')}
                  ${e.is_late ? `<div class="tiny" style="color:var(--warn)">${e.late_minutes}m late</div>` : ''}
                </td>
                <td class="nowrap">${escapeHtml(e.clockOutLabel || '—')}</td>
                <td class="num">${e.breakMinutes ? `${e.breakMinutes}m` : '—'}</td>
                <td class="num strong">${e.clock_out ? hours(e.paid_hours) : '—'}</td>
                <td>${e.shift_type === 'weekend'
                  ? (e.weekend_status === 'approved'
                      ? '<span class="pill pill--approved">' + icon('checkCircle') + 'Approved</span>'
                      : e.weekend_status === 'rejected'
                        ? '<span class="pill pill--rejected">' + icon('x') + 'Not approved</span>'
                        : '<span class="pill pill--pending">' + icon('clock') + 'Awaiting approval</span>')
                  : `<span class="tiny muted">${escapeHtml(e.late_reason || e.notes || '')}</span>`}</td>
              </tr>`).join('')}
          </tbody>
        </table></div>` : empty({
          icon: 'clock',
          title: 'No shifts yet this period',
          message: 'Open the time clock and enter your PIN to start your first shift.',
        })}
      </div>
    </div>`;

  // ---- live clock --------------------------------------------------------
  const paintClock = () => {
    const nowEl = body.querySelector('#clockNow');
    if (!nowEl) return clearInterval(ticker);
    const now = new Date();
    nowEl.textContent = now.toLocaleTimeString('en-US',
      { timeZone: tz, hour: 'numeric', minute: '2-digit', second: '2-digit' });
    body.querySelector('#clockDate').textContent = now.toLocaleDateString('en-US',
      { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric' });
    return undefined;
  };
  const ticker = setInterval(paintClock, 1000);
  paintClock();

  // ---- map + location + connection --------------------------------------
  const frame = body.querySelector('#myMap');
  const place = await resolveLocation();

  if (frame) {
    frame.innerHTML = '';
    const paintChips = (state) => {
      frame.querySelectorAll('.map-chip').forEach((c) => c.remove());

      const placeChip = document.createElement('div');
      placeChip.className = 'map-chip map-chip--place';
      placeChip.innerHTML = `${icon('mapPin')}${escapeHtml(
        place.label || (place.source === 'gps' ? 'Your live location' : null)
          || place.city || me.city_location || 'Location unknown')}`;
      frame.appendChild(placeChip);

      const netChip = document.createElement('div');
      netChip.className = `map-chip map-chip--net ${state.online ? 'map-chip--online' : 'map-chip--offline'}`;
      netChip.innerHTML = `${icon(state.online ? 'wifi' : 'wifiOff')}${escapeHtml(state.label)}`;
      if (state.quality) netChip.title = `Connection quality: ${state.quality}`;
      frame.appendChild(netChip);
    };

    if (place.lat != null) {
      await showMap(frame, {
        lat: place.lat, lng: place.lng, zoom: 11, interactive: true,
        markers: [{
          lat: place.lat, lng: place.lng, name: me.name,
          color: me.avatar_color || '#003FCF',
          photo: avatarUrl(me),
          live: Boolean(openSeg),
          popup: `<strong>${escapeHtml(me.name)}</strong><br>${escapeHtml(
            place.label || (place.source === 'gps' ? 'Live GPS position' : place.city) || '')}`,
        }],
      });
    } else {
      frame.innerHTML = `<div class="empty" style="padding:34px 20px">
        ${icon('mapPin')}
        <p class="tiny muted" style="margin:0">Location is off. Turn it on, or set your
        city in My account, and it will show here.</p></div>`;
    }

    paintChips(net);
    const stop = watchConnection((state) => {
      if (document.body.contains(frame)) paintChips(state);
      else stop();
    });
  }
}

/**
 * A split shift: the fixed core today, the day's total, and where the period
 * stands — flexible hours are owed across it, so that is the number that matters.
 */
function splitPanel(mine, period, tz) {
  const sp = mine.split;
  const zone = escapeHtml(tz.split('/')[1].replace('_', ' '));
  const owed = period ? period.requiredHours : null;
  return `
    <div class="panel" style="margin-top:14px">
      <div class="panel__body" style="padding:14px 16px">
        <div style="display:flex;justify-content:space-between;align-items:center;
                    gap:10px;margin-bottom:10px">
          <h3 style="font-size:14px">Core hours today</h3>
          <span class="tiny muted">${escapeHtml(sp.coreStart)}–${escapeHtml(sp.coreEnd)} ${zone}, fixed</span>
        </div>
        ${progressBar(sp.coreWorkedHours || 0, sp.coreHours)}
        <div style="display:flex;justify-content:space-between;align-items:center;
                    gap:10px;margin:16px 0 10px">
          <h3 style="font-size:14px">Whole day</h3>
          <span class="tiny muted">${hours(sp.shiftHours)} in total, ${hours(sp.flexHours)} whenever suits</span>
        </div>
        ${progressBar(mine.hours || 0, sp.shiftHours)}
        ${period ? `<div class="tiny" style="margin-top:10px;color:${period.shortfallHours
          ? 'var(--warn)' : 'var(--ok)'}">
          This period: ${hours(period.workedHours)} worked of ${hours(owed)} owed so far${
          period.shortfallHours ? ` — ${hours(period.shortfallHours)} still to make up`
            : ' — all caught up'}.${period.coreMissedDays.length
          ? ` Core window missed on ${period.coreMissedDays.length} day${
            period.coreMissedDays.length === 1 ? '' : 's'}.` : ''}</div>` : ''}
        <div class="tiny muted" style="margin-top:8px">
          Be on the clock ${escapeHtml(sp.coreStart)}–${escapeHtml(sp.coreEnd)}. Clock in and out
          again for the rest, any time — a short day can be made up on another day this period.
        </div>
      </div>
    </div>`;
}

/** A simple progress bar toward the daily target. */
function progressBar(done, target) {
  const pct = target > 0 ? Math.min(100, (done / target) * 100) : 0;
  const complete = pct >= 100;
  return `
    <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:6px">
      <span class="muted">${hours(done)} logged</span>
      <span class="strong" style="color:${complete ? 'var(--ok)' : 'var(--ink)'}">
        ${Math.round(pct)}%</span>
    </div>
    <div style="height:8px;border-radius:999px;background:var(--surface-sunken);overflow:hidden">
      <div style="height:100%;width:${pct}%;border-radius:999px;transition:width .4s ease;
                  background:${complete
                    ? 'var(--ok)'
                    : 'linear-gradient(90deg,var(--brand),var(--money))'}"></div>
    </div>`;
}

/**
 * The contract, spelled out. Every figure shows the arithmetic behind it, so
 * nobody has to take the payout on trust.
 */
function compensationPanel(rates, me, currency, settings) {
  const daily = settings.schedule.contractDailyHours || settings.schedule.standardDailyHours;
  const weekly = rates.standardWeeklyHours;
  const autoOut = String(me?.auto_clock_out || '').slice(0, 5);

  return `
    <div class="view__section">
      <div class="panel">
        <div class="panel__head">
          <h2>Your contract</h2>
          <span class="id-chip">${icon('shield')}${escapeHtml(me.emp_code)}</span>
        </div>
        <div class="panel__body">
          <div class="comp-grid">
            <div class="comp-cell comp-cell--accent">
              <div class="comp-cell__label">Guaranteed each ${rates.periodLabel}</div>
              <div class="comp-cell__value money-figure">
                ${money(rates.guaranteedPerPeriod, currency)}</div>
              <div class="comp-cell__formula">${rates.isFlat
                ? `a flat ${money(rates.flatPeriodPay, currency)}, agreed per ${
                    rates.periodLabel}`
                : (rates.periodMode === 'weekly'
                  ? '(monthly × 12) ÷ 52, paid weekly'
                  : rates.periodMode === 'biweekly'
                  ? '(monthly × 12) ÷ 26, paid every two weeks'
                  : 'monthly ÷ 2, paid twice a month')}</div>
            </div>
            <div class="comp-cell">
              <div class="comp-cell__label">Weekly ${rates.isFlat ? 'equivalent' : 'base'}</div>
              <div class="comp-cell__value money-figure">${money(rates.weeklyBase, currency)}</div>
              <div class="comp-cell__formula">${rates.isFlat
                ? 'what the flat rate works out to a week'
                : '(monthly × 12) ÷ 52'}</div>
            </div>
            <div class="comp-cell">
              <div class="comp-cell__label">Hourly rate</div>
              <div class="comp-cell__value money-figure">${money(rates.hourlyRate, currency)}</div>
              <div class="comp-cell__formula">weekly base ÷ ${weekly.toFixed(2)} hrs</div>
            </div>
            <div class="comp-cell">
              <div class="comp-cell__label">Standard target</div>
              <div class="comp-cell__value">${daily.toFixed(2)}h</div>
              <div class="comp-cell__formula">per shift · ${weekly.toFixed(2)}h a week</div>
            </div>
          </div>

          ${autoOut ? `<div class="inline-note inline-note--brand" style="margin-top:14px">
            ${icon('clock')}
            <div>Your weekday shift closes automatically at <strong>${escapeHtml(autoOut)}</strong>
            if you are still on the clock, and the hours are counted up to then. You can
            still clock out yourself any time before that. Weekend shifts are not closed
            this way — those need you to attach proof of what you worked on.</div>
          </div>` : ''}

          <div class="inline-note" style="margin-top:14px">
            ${icon('info')}
            <div>The guaranteed amount is what you are paid for the
            ${rates.periodLabel} regardless of hours, as
            long as you are not absent without an approved reason. The hourly rate is what
            approved weekend work is paid at. Weekday overtime is not paid.</div>
          </div>
        </div>
      </div>
    </div>`;
}

/** The first day of the current pay period, in whichever mode is configured. */
function firstOfPeriod(dateString, mode = 'semi-monthly', anchor = '2026-09-21') {
  if (mode === 'biweekly') {
    // Fortnights run Monday to Sunday twice, counted from the anchor.
    const day = (s) => Date.UTC(...s.split('-').map((n, i) => Number(n) - (i === 1 ? 1 : 0)), 12);
    const monday = (t) => t - ((new Date(t).getUTCDay() + 6) % 7) * 86400000;
    const first = monday(day(anchor || '2026-09-21'));
    const weeks = Math.round((monday(day(dateString)) - first) / (7 * 86400000));
    if (weeks < 0) return new Date(monday(day(dateString))).toISOString().slice(0, 10);
    return new Date(first + (weeks - (weeks % 2)) * 7 * 86400000).toISOString().slice(0, 10);
  }
  if (mode === 'weekly') {
    const [y, m, d] = dateString.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, 12));
    dt.setUTCDate(dt.getUTCDate() - dt.getUTCDay());   // back to Sunday
    return dt.toISOString().slice(0, 10);
  }
  const [y, m, d] = dateString.split('-').map(Number);
  return d <= 15
    ? `${y}-${String(m).padStart(2, '0')}-01`
    : `${y}-${String(m).padStart(2, '0')}-16`;
}
