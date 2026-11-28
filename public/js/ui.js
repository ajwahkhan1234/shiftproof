/**
 * Shared UI primitives: icons, formatting, toasts, modals.
 */

// ---------------------------------------------------------------------------
// Icons — inline so there is no icon CDN to fail
// ---------------------------------------------------------------------------
const ICONS = {
  folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  coffee: '<path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v6a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5Z"/><path d="M6 2v2M10 2v2M14 2v2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  calendar: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  receipt: '<path d="M4 2v20l2.5-1.5L9 22l2.5-1.5L14 22l2.5-1.5L19 22V2l-2.5 1.5L14 2l-2.5 1.5L9 2 6.5 3.5Z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  wallet: '<path d="M3 7a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M16 12h3"/>',
  plane: '<path d="M17.8 19.2 16 11l3.5-3.5a2.1 2.1 0 0 0-3-3L13 8 4.8 6.2a.5.5 0 0 0-.5.8l3.4 3.4-2 2-2.2-.6a.5.5 0 0 0-.5.8L5 15l2.4 2 1-2.2 2-2 3.4 3.4a.5.5 0 0 0 .8-.5Z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chevronLeft: '<path d="m15 18-6-6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  printer: '<path d="M6 9V2h12v7"/><rect x="6" y="14" width="12" height="8"/><path d="M6 18H4a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-2"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m2 7 10 6 10-6"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  keypad: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 8h.01M12 8h.01M16 8h.01M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.8 1.1Z"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  mapPin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18Z"/>',
  wifi: '<path d="M5 12.55a11 11 0 0 1 14 0"/><path d="M8.5 16.1a6 6 0 0 1 7 0"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M12 20h.01"/>',
  wifiOff: '<path d="M2 2l20 20"/><path d="M8.5 16.1a6 6 0 0 1 7 0"/><path d="M5 12.55a11 11 0 0 1 5.2-2.8"/><path d="M2 8.82a15 15 0 0 1 4.6-2.9"/><path d="M22 8.82a15 15 0 0 0-8.5-3.7"/><path d="M12 20h.01"/>',
};

export function icon(name, cls = '') {
  const body = ICONS[name] || ICONS.info;
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
    aria-hidden="true">${body}</svg>`;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------
export function money(value, currency = 'USD') {
  const n = Number(value) || 0;
  const symbol = { USD: '$', GBP: '£', EUR: '€' }[currency];
  return symbol ? `${n < 0 ? '-' : ''}${symbol}${Math.abs(n).toFixed(2)}` : `${currency} ${n.toFixed(2)}`;
}

export function hours(value) {
  const n = Number(value) || 0;
  return `${n.toFixed(2)}h`;
}

export function initials(name) {
  return String(name || '?')
    .trim().split(/\s+/).slice(0, 2)
    .map((w) => w[0]).join('').toUpperCase();
}

/**
 * Someone's face, or their initials when there is no photo.
 *
 * The photo is fetched from its own URL with a version stamp, so the browser
 * caches it hard and a changed photo still appears at once. Initials remain the
 * fallback rather than a generic silhouette — a person's initials in their own
 * colour identify them at a glance; a grey outline of a head does not.
 */
export function avatarUrl(person) {
  const id = person?.employeeId || person?.id || person?.employee_id;
  const version = person?.avatarVersion ?? person?.avatar_version;
  if (!id || !version) return null;
  return `/api/avatar?id=${encodeURIComponent(id)}&v=${version}`;
}

export function avatar(person, size = '') {
  const cls = size ? `avatar avatar--${size}` : 'avatar';
  const colour = person?.avatarColor || person?.avatar_color;
  const style = colour ? ` style="background:${color20(colour)};color:${colour}"` : '';
  const photo = avatarUrl(person);

  if (photo) {
    return `<span class="${cls} avatar--photo"${style}>`
      + `<img src="${escapeHtml(photo)}" alt="${escapeHtml(person?.name || '')}" `
      + `loading="lazy" decoding="async"></span>`;
  }

  return `<span class="${cls}"${style}>${escapeHtml(initials(person?.name))}</span>`;
}

/** A 12%-opacity wash of a hex colour, for avatar backgrounds. */
function color20(hex) {
  const h = String(hex || '#003FCF').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, .14)`;
}

/**
 * 'Wed, Sep 10, 2026'. Pass `weekday: false` to drop the day name and
 * `year: false` to drop the year — Intl rejects `false` for these, so they are
 * translated into omitted keys rather than passed through.
 */
export function prettyDate(dateString, opts = {}) {
  if (!dateString) return '—';
  const [y, m, d] = String(dateString).slice(0, 10).split('-').map(Number);
  const format = { timeZone: 'UTC', month: 'short', day: 'numeric' };
  if (opts.weekday !== false) format.weekday = opts.weekday || 'short';
  if (opts.year !== false) format.year = 'numeric';
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-US', format);
}

export function clockLabel(instant, timezone) {
  if (!instant) return '—';
  return new Date(instant).toLocaleTimeString('en-US', {
    timeZone: timezone, hour: 'numeric', minute: '2-digit',
  });
}

export function minutesToLabel(minutes) {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const suffix = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const mm = m % 60;
  return mm === 0 ? `${h12}${suffix}` : `${h12}:${String(mm).padStart(2, '0')}${suffix}`;
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

export function pluralise(count, singular, plural) {
  return `${count} ${count === 1 ? singular : (plural || `${singular}s`)}`;
}

// ---------------------------------------------------------------------------
// Status vocabulary — one definition, used by every screen
// ---------------------------------------------------------------------------
export const STATUS = {
  clocked_in:  { label: 'Clocked in',  cls: 'in',     icon: 'clock',  dot: 'var(--ok)' },
  on_break:    { label: 'On break',    cls: 'break',  icon: 'coffee', dot: 'var(--warn)' },
  completed:   { label: 'Clocked out', cls: 'done',   icon: 'check',  dot: 'var(--calm)' },
  scheduled:   { label: 'Scheduled',   cls: 'sched',  icon: 'clock',  dot: 'var(--ink-4)' },
  late:        { label: 'Late',        cls: 'late',   icon: 'alert',  dot: 'var(--warn)' },
  no_show:     { label: 'No show',     cls: 'noshow', icon: 'alert',  dot: 'var(--bad)' },
  leave:       { label: 'On leave',    cls: 'leave',  icon: 'plane',  dot: 'var(--brand)' },
  off:         { label: 'Day off',     cls: 'off',    icon: 'info',   dot: 'var(--ink-4)' },
  weekend_off: { label: 'Weekend',     cls: 'off',    icon: 'info',   dot: 'var(--ink-4)' },
};

export function statusPill(status) {
  const s = STATUS[status] || STATUS.scheduled;
  return `<span class="pill pill--${s.cls}">${icon(s.icon)}${s.label}</span>`;
}

export function reviewPill(status) {
  const map = {
    pending: ['pending', 'Awaiting approval', 'clock'],
    approved: ['approved', 'Approved', 'checkCircle'],
    rejected: ['rejected', 'Not approved', 'x'],
    draft: ['sched', 'Draft', 'file'],
    paid: ['paid', 'Paid', 'wallet'],
  };
  const [cls, label, ic] = map[status] || map.pending;
  return `<span class="pill pill--${cls}">${icon(ic)}${label}</span>`;
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------
export function toast(message, kind = 'info') {
  const host = document.getElementById('toasts');
  if (!host) return;
  const ic = { ok: 'checkCircle', bad: 'alert', warn: 'alert', info: 'info' }[kind] || 'info';
  const el = document.createElement('div');
  el.className = `toast toast--${kind}`;
  el.innerHTML = `${icon(ic)}<div>${escapeHtml(message)}</div>`;
  host.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity .2s ease';
    setTimeout(() => el.remove(), 220);
  }, kind === 'bad' ? 6000 : 3600);
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------
let openModal = null;

export function modal({ title, body, footer, size = '', onMount, dismissable = true }) {
  closeModal();
  const host = document.getElementById('modalHost');
  const wrap = document.createElement('div');
  wrap.className = 'modal';
  wrap.innerHTML = `
    <div class="modal__box ${size ? `modal__box--${size}` : ''}" role="dialog"
         aria-modal="true" aria-label="${escapeHtml(title || 'Dialog')}">
      ${title ? `<div class="modal__head">
        <h2>${escapeHtml(title)}</h2>
        ${dismissable ? `<button class="icon-btn" data-close type="button" aria-label="Close">${icon('x')}</button>` : ''}
      </div>` : ''}
      <div class="modal__body">${body}</div>
      ${footer ? `<div class="modal__foot">${footer}</div>` : ''}
    </div>`;

  host.appendChild(wrap);
  openModal = wrap;

  if (dismissable) {
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap || e.target.closest('[data-close]')) closeModal();
    });
    document.addEventListener('keydown', escClose);
  }

  const focusable = wrap.querySelector('input, textarea, select, button:not([data-close])');
  if (focusable) setTimeout(() => focusable.focus(), 40);

  if (onMount) onMount(wrap);
  return wrap;
}

function escClose(e) {
  if (e.key === 'Escape') closeModal();
}

export function closeModal() {
  if (openModal) {
    openModal.remove();
    openModal = null;
    document.removeEventListener('keydown', escClose);
  }
}

export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    modal({
      title,
      size: 'narrow',
      body: `<p style="margin:0;color:var(--ink-2)">${escapeHtml(message)}</p>`,
      footer: `
        <button class="btn" data-close type="button">Cancel</button>
        <button class="btn ${danger ? 'btn--danger' : 'btn--primary'}" data-confirm type="button">
          ${escapeHtml(confirmLabel)}
        </button>`,
      onMount(wrap) {
        wrap.querySelector('[data-confirm]').addEventListener('click', () => {
          closeModal();
          resolve(true);
        });
        wrap.addEventListener('click', (e) => {
          if (e.target === wrap || e.target.closest('[data-close]')) resolve(false);
        });
      },
    });
  });
}

// ---------------------------------------------------------------------------
// Empty state
// ---------------------------------------------------------------------------
export function empty({ icon: ic = 'inbox', title, message, action = '' }) {
  return `<div class="empty">
    ${icon(ic)}
    <h3>${escapeHtml(title)}</h3>
    <p>${escapeHtml(message)}</p>
    ${action}
  </div>`;
}

export function copyToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(
      () => toast('Copied to clipboard.', 'ok'),
      () => toast('Could not copy — select the text and copy it manually.', 'bad')
    );
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    toast('Copied to clipboard.', 'ok');
  } catch {
    toast('Could not copy — select the text and copy it manually.', 'bad');
  }
  ta.remove();
}

/**
 * The instant at which a given wall-clock time occurs in a given timezone.
 *
 *   instantAt('2026-09-13', '17:30', 'America/Los_Angeles')
 *     -> '2026-09-14T00:30:00.000Z'
 *
 * The browser can only build dates in UTC or in whatever zone the machine
 * happens to be set to, and somebody clocking out of a Los Angeles shift may
 * well be sitting in Karachi. So the naive UTC instant is built first and then
 * corrected by the zone's offset at that moment — twice, because the offset
 * itself can differ either side of a daylight-saving change.
 */
export function instantAt(dateString, hhmm, timeZone) {
  const [y, m, d] = String(dateString).slice(0, 10).split('-').map(Number);
  const [hh, mi] = String(hhmm).split(':').map(Number);
  const naive = Date.UTC(y, m - 1, d, hh, mi);

  let ms = naive;
  for (let pass = 0; pass < 2; pass += 1) {
    const next = naive - zoneOffsetMs(ms, timeZone);
    if (next === ms) break;
    ms = next;
  }
  return new Date(ms).toISOString();
}

/** How far ahead of UTC the zone is at a given instant, in milliseconds. */
function zoneOffsetMs(ms, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone, hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(ms)).map((p) => [p.type, p.value])
  );
  const asUtc = Date.UTC(
    Number(parts.year), Number(parts.month) - 1, Number(parts.day),
    Number(parts.hour) % 24, Number(parts.minute), Number(parts.second)
  );
  return asUtc - ms;
}
