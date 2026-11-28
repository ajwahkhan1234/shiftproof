/**
 * Daily roster — everyone's day on one screen.
 *
 * The scheduled window is drawn as a tinted band behind every row, so a bar
 * that starts to the right of the band's left edge *is* the lateness: you read
 * it as a gap before you read the status pill. A single now-line crosses every
 * row, so "where is everyone right now" is one glance, not a scan.
 */
import { api } from '../api.js';
import {
  icon, avatar, escapeHtml, statusPill, STATUS, hours, minutesToLabel,
  prettyDate, empty, toast, pluralise,
} from '../ui.js';
import { openPinPad } from './clock.js';

let currentDate = null;
let refreshTimer = null;
let popEl = null;

/**
 * A single popover element reused by every bar, attached to <body> so neither
 * the bar's own overflow nor the horizontal scroller can clip it.
 */
function popover() {
  if (!popEl) {
    popEl = document.createElement('div');
    popEl.className = 'shift-pop shift-pop--float';
    document.body.appendChild(popEl);
  }
  return popEl;
}

function showPopover(bar) {
  let data;
  try {
    data = JSON.parse(bar.dataset.shift);
  } catch {
    return;
  }

  const el = popover();
  el.innerHTML = `
    <div class="shift-pop__title">${escapeHtml(data.name)}</div>
    ${data.role ? `<div class="shift-pop__sub">${escapeHtml(data.role)}</div>` : ''}
    <div class="shift-pop__row"><span>Clocked in</span><span>${escapeHtml(data.in)}</span></div>
    <div class="shift-pop__row"><span>Clocked out</span>
      <span>${data.out ? escapeHtml(data.out) : 'still on shift'}</span></div>
    <div class="shift-pop__row"><span>On the clock</span><span>${escapeHtml(data.hours)}h</span></div>
    ${data.breakMinutes
      ? `<div class="shift-pop__row"><span>Break</span><span>${data.breakMinutes} min</span></div>`
      : ''}
    ${data.onBreak ? '<div class="shift-pop__note">On a break right now.</div>' : ''}
    ${data.weekend ? `<div class="shift-pop__note">
      <strong>Weekend shift${data.weekendStatus ? ` — ${escapeHtml(data.weekendStatus)}` : ''}</strong><br>
      ${escapeHtml(data.weekendReason || 'No reason recorded.')}</div>` : ''}`;

  el.classList.add('is-open');

  // Position above the bar, flipping below when there is no room, and kept
  // inside the viewport horizontally.
  const rect = bar.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  const gap = 10;

  let top = rect.top - box.height - gap;
  let below = false;
  if (top < 8) {
    top = rect.bottom + gap;
    below = true;
  }

  let left = rect.left + rect.width / 2 - box.width / 2;
  left = Math.max(10, Math.min(left, window.innerWidth - box.width - 10));

  el.style.top = `${Math.round(top)}px`;
  el.style.left = `${Math.round(left)}px`;
  el.dataset.below = String(below);

  // Point the arrow at the bar, not at the popover's centre.
  const arrow = Math.max(14, Math.min(rect.left + rect.width / 2 - left, box.width - 14));
  el.style.setProperty('--arrow', `${Math.round(arrow)}px`);
}

function hidePopover() {
  popEl?.classList.remove('is-open');
}

/** Round the visible window out to whole hours, with room either side. */
function timelineRange(data) {
  let min = data.window.start - 120;
  let max = data.window.end + 60;

  for (const row of data.rows) {
    for (const seg of row.segments) {
      min = Math.min(min, seg.start - 30);
      max = Math.max(max, seg.end + 30);
    }
  }
  if (data.nowMinutes !== null) max = Math.max(max, data.nowMinutes + 30);

  min = Math.max(0, Math.floor(min / 60) * 60);
  max = Math.min(24 * 60, Math.ceil(max / 60) * 60);
  if (max - min < 11 * 60) max = Math.min(24 * 60, min + 11 * 60);
  return { min, max, span: max - min };
}

const pct = (minutes, range) => ((minutes - range.min) / range.span) * 100;

function renderTallies(data) {
  const order = ['clocked_in', 'on_break', 'late', 'no_show', 'completed', 'leave'];
  const chips = order
    .filter((key) => data.counts[key])
    .map((key) => {
      const s = STATUS[key];
      return `<div class="tally">
        <span class="tally__dot" style="background:${s.dot}"></span>
        <b>${data.counts[key]}</b> ${escapeHtml(s.label.toLowerCase())}
      </div>`;
    });

  if (!chips.length) {
    chips.push(`<div class="tally"><span class="tally__dot" style="background:var(--ink-4)"></span>
      Nobody has clocked in yet</div>`);
  }

  chips.push(`<div class="tally" title="Schedule reference">
    ${icon('clock')} ${escapeHtml(data.window.startLabel)}–${escapeHtml(data.window.endLabel)}
    <span class="muted">${escapeHtml(data.timezone.split('/')[1].replace('_', ' '))}</span>
  </div>`);

  return `<div class="tallies">${chips.join('')}</div>`;
}

function renderRow(row, range) {
  const bars = row.segments.map((seg) => {
    const left = pct(seg.start, range);
    const width = Math.max(1.6, pct(seg.end, range) - left);
    const cls = seg.onBreak ? 'break' : seg.open ? 'open' : seg.shiftType === 'weekend' ? 'weekend' : '';
    const label = seg.clockOutLabel
      ? `${seg.clockInLabel}–${seg.clockOutLabel}`
      : `from ${seg.clockInLabel}`;

    // Below roughly an hour there is no room for a label, so the bar goes
    // striped and the popover carries the detail instead of clipping it.
    const tiny = width < 7;
    const worked = ((seg.end - seg.start) / 60);

    // The detail is carried as data and rendered into a popover attached to
    // <body>. Rendering it inside the bar would put it inside two nested
    // clipping contexts (the bar's own overflow, and the horizontal scroller),
    // and a popover that gets clipped is worse than no popover.
    const data = {
      name: row.name,
      role: row.roleTitle || row.classification || '',
      in: seg.clockInLabel,
      out: seg.clockOutLabel,
      hours: worked.toFixed(2),
      breakMinutes: seg.breakMinutes || 0,
      onBreak: seg.onBreak,
      weekend: seg.shiftType === 'weekend',
      weekendStatus: seg.weekendStatus || null,
      weekendReason: seg.weekendReason || null,
    };

    return `<div class="roster__bar ${cls ? `roster__bar--${cls}` : ''} ${tiny ? 'roster__bar--tiny' : ''}"
      style="left:${left}%;width:${width}%" tabindex="0"
      data-shift="${escapeHtml(JSON.stringify(data))}">
      <span class="roster__bar-time">${escapeHtml(label)}</span>
    </div>`;
  }).join('');

  const gridlines = Array.from({ length: Math.round(range.span / 60) },
    () => '<div class="roster__gridline"></div>').join('');

  return `<div class="roster__row">
    <div class="roster__person">
      ${avatar(row)}
      <div style="min-width:0">
        <div class="roster__person-name">${escapeHtml(row.name)}</div>
        <div class="roster__person-role">${escapeHtml(row.roleTitle || row.classification || '')}</div>
      </div>
    </div>
    <div class="roster__track">
      <div class="roster__gridlines">${gridlines}</div>
      ${bars}
    </div>
    <div class="roster__num ${row.hours ? '' : 'roster__num--zero'}">
      <span>${row.hours ? hours(row.hours) : '—'}</span>
      ${row.segments.some((seg) => seg.open)
        ? '<span class="roster__num-live">so far</span>' : ''}
    </div>
    <div class="roster__status">
      ${statusPill(row.status)}
      ${row.lateMinutes > 0
        ? `<span class="tiny muted" style="margin-left:6px">${row.lateMinutes}m</span>` : ''}
    </div>
  </div>`;
}

function renderGrid(data) {
  if (!data.rows.length) {
    return empty({
      icon: 'users',
      title: 'No one on the roster yet',
      message: 'Once you create accounts and people finish onboarding, their day shows up here.',
    });
  }

  const range = timelineRange(data);
  const hourCount = Math.round(range.span / 60);

  const hourCells = Array.from({ length: hourCount }, (_, i) =>
    `<div class="roster__hour">${minutesToLabel(range.min + i * 60)}</div>`).join('');

  const bandLeft = pct(data.window.start, range);
  const bandWidth = pct(data.window.end, range) - bandLeft;

  const nowLine = data.nowMinutes !== null && data.isToday
    ? `<div class="roster__now" style="left:${pct(data.nowMinutes, range)}%">
         <span class="roster__now-label">${escapeHtml(data.nowLabel)}</span>
       </div>`
    : '';

  return `
    <div class="roster__scroll">
      <div class="roster__grid">
        <div class="roster__head">
          <div class="roster__head-cell">${pluralise(data.rows.length, 'person', 'people')}</div>
          <div class="roster__hours">${hourCells}</div>
          <div class="roster__head-cell roster__head-cell--num">Hours</div>
          <div class="roster__head-cell" style="border-left:1px solid var(--line)">Status</div>
        </div>

        <div style="position:relative">
          <div style="position:absolute;inset:0;display:grid;
                      grid-template-columns:232px 1fr 78px 132px;pointer-events:none;z-index:1">
            <div></div>
            <div style="position:relative">
              ${data.working
                ? `<div class="roster__band" style="left:${bandLeft}%;width:${bandWidth}%"></div>`
                : ''}
              ${nowLine}
            </div>
          </div>
          ${data.rows.map((row) => renderRow(row, range)).join('')}
        </div>
      </div>
    </div>`;
}

export async function renderRoster(ctx) {
  const { setTitle, setActions, body, user } = ctx;
  currentDate = ctx.params?.date || currentDate || null;

  setTitle('Daily roster', 'Who is working, right now');
  body.innerHTML = `<div class="panel"><div class="panel__body">
    <div class="skeleton" style="height:220px"></div></div></div>`;

  let data;
  try {
    data = await api.get('roster', currentDate ? { date: currentDate } : {});
  } catch (err) {
    body.innerHTML = empty({ icon: 'alert', title: 'Could not load the roster', message: err.message });
    return;
  }

  currentDate = data.date;

  setActions([
    { label: 'Time clock', icon: 'keypad', variant: 'primary', onClick: () => openPinPad(ctx) },
  ]);

  body.innerHTML = `
    <div class="section-head">
      <div class="btn-row date-nav" style="align-items:center">
        <button class="icon-btn" data-nav="-1" aria-label="Previous day">${icon('chevronLeft')}</button>
        <div class="date-nav__label" style="min-width:190px;text-align:center">
          <div class="strong">${escapeHtml(prettyDate(data.date, { weekday: 'long' }))}</div>
          <div class="tiny muted">${data.isToday ? 'Today' : (data.weekend ? 'Weekend' : 'Working day')}</div>
        </div>
        <button class="icon-btn" data-nav="1" aria-label="Next day">${icon('chevronRight')}</button>
        ${!data.isToday ? '<button class="btn btn--sm" data-today type="button">Today</button>' : ''}
      </div>
    </div>

    ${renderTallies(data)}

    <div class="panel roster">${renderGrid(data)}</div>

    ${data.weekend ? `<div class="inline-note inline-note--brand" style="margin-top:14px">
      ${icon('info')}
      <div>Weekend work is not part of the standard schedule. Anyone clocking in today has to
      say what they are working on, and attach proof before they clock out. Those hours are
      paid hourly, but only after you approve them.</div>
    </div>` : ''}`;

  body.querySelectorAll('.roster__bar').forEach((bar) => {
    bar.addEventListener('mouseenter', () => showPopover(bar));
    bar.addEventListener('focus', () => showPopover(bar));
    bar.addEventListener('mouseleave', hidePopover);
    bar.addEventListener('blur', hidePopover);
  });
  body.querySelector('.roster__scroll')?.addEventListener('scroll', hidePopover);

  body.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const delta = Number(btn.dataset.nav);
      const [y, m, d] = data.date.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d, 12));
      dt.setUTCDate(dt.getUTCDate() + delta);
      currentDate = dt.toISOString().slice(0, 10);
      renderRoster(ctx);
    });
  });

  body.querySelector('[data-today]')?.addEventListener('click', () => {
    currentDate = null;
    renderRoster(ctx);
  });

  // Keep today's board live without hammering the API.
  clearInterval(refreshTimer);
  if (data.isToday) {
    refreshTimer = setInterval(() => {
      if (document.getElementById('viewBody')?.contains(body) && !document.hidden) {
        renderRoster(ctx);
      } else {
        clearInterval(refreshTimer);
      }
    }, 60000);
  }
}

export function stopRosterRefresh() {
  clearInterval(refreshTimer);
  hidePopover();
}
