/**
 * Shell: session, navigation, and routing.
 *
 * The nav is built from the signed-in role, so a CEO simply has no route to
 * anything but money, and an employee has no route to anyone else's record.
 * That is a convenience, not the security boundary — the API enforces the same
 * rules again on every request.
 */
import { api, setUnauthorizedHandler } from './api.js';
import { icon, escapeHtml, avatar, avatarUrl, toast, initials } from './ui.js';
import { renderRoster, stopRosterRefresh } from './views/roster.js';
import { renderMyClock, openPinPad } from './views/clock.js';
import { renderCalendar, renderTimesheet, renderLeaves } from './views/timesheet.js';
import { openPayout, renderWeekend, renderInvoices } from './views/money.js';
import { renderPeople, renderSettings, renderAccount } from './views/people.js';
import { renderNotes } from './views/notes.js';
import { renderTeamMap, stopTeamMapRefresh } from './views/teammap.js';
import { renderEscrow, renderChainShifts, renderSites } from './views/escrow.js';
import { renderWorkerShift } from './views/workershift.js';
import { renderPlayLink } from './views/playlink.js';

/**
 * Storage that cannot take the app down with it.
 *
 * In a private window, or with site data blocked by policy, *touching*
 * localStorage throws a SecurityError rather than returning null. This runs at
 * module load, so an unguarded read killed the whole module before boot() ever
 * ran — and both screens start hidden, so the result was a blank white page
 * with nothing in the console but "The operation is insecure."
 *
 * Remembering a theme is a convenience. It must never be able to do that.
 */
// ---------------------------------------------------------------------------
// Theme
//
// This block sits above everything that uses it on purpose. initTheme() runs at
// module load, and a `const` referenced before its declaration is evaluated
// throws a ReferenceError rather than reading as undefined — which kills the
// module and blanks the page. Keep these declarations first.
// ---------------------------------------------------------------------------
const THEMES = ['light', 'medium', 'dark'];

function initTheme() {
  const saved = store.get('paypoint_theme');
  if (saved && THEMES.includes(saved)) {
    document.documentElement.dataset.theme = saved;
  }
}

function cycleTheme() {
  const current = document.documentElement.dataset.theme || 'light';
  const next = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
  document.documentElement.dataset.theme = next;
  const remembered = store.set('paypoint_theme', next);
  toast(remembered
    ? `${next[0].toUpperCase()}${next.slice(1)} theme.`
    : `${next[0].toUpperCase()}${next.slice(1)} theme — this browser will not remember it.`,
  'ok');
}

const store = {
  get(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  },
};

const state = {
  user: null,
  me: null,
  settings: null,
  rates: null,
  route: 'roster',
  params: {},
};

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
const ROUTES = {
  escrow:    { label: 'Escrow',       icon: 'lock',     render: renderEscrow,      roles: ['admin', 'ceo'], onchain: true },
  shifts:    { label: 'Shifts',       icon: 'calendar', render: renderChainShifts, roles: ['admin', 'ceo'], onchain: true },
  sites:     { label: 'Sites & devices', icon: 'globe', render: renderSites,       roles: ['admin', 'ceo'], onchain: true },
  myshift:   { label: 'My shift',     icon: 'shield',   render: renderWorkerShift, roles: ['employee'], onchain: true },
  play:      { label: 'Payday Panic', icon: 'coffee',   render: renderPlayLink,    roles: ['employee', 'admin', 'ceo'], onchain: true },
  roster:    { label: 'Daily roster', icon: 'grid',     render: renderRoster,    roles: ['employee', 'admin', 'ceo'] },
  teammap:   { label: 'Where the team is', icon: 'globe', render: renderTeamMap,  roles: ['admin', 'ceo'] },
  clock:     { label: 'PIN time clock',     icon: 'clock',    render: renderMyClock,   roles: ['employee', 'admin'] },
  calendar:  { label: 'Calendar',     icon: 'calendar', render: renderCalendar,  roles: ['employee', 'admin'] },
  invoices:  { label: 'Invoices',     icon: 'receipt',  render: renderInvoices,  roles: ['employee', 'admin', 'ceo'] },
  leave:     { label: 'Leave',        icon: 'plane',    render: renderLeaves,    roles: ['employee', 'admin'] },
  notes:     { label: 'Notes',        icon: 'file',     render: renderNotes,     roles: ['employee', 'admin'] },

  payout:    { label: 'Team payout',  icon: 'wallet',   render: openPayout,      roles: ['admin', 'ceo'], group: 'Money' },
  weekend:   { label: 'Weekend work', icon: 'coffee',   render: renderWeekend,   roles: ['admin', 'ceo'], group: 'Money' },
  timesheets:{ label: 'Timesheets',   icon: 'file',     render: renderTimesheet, roles: ['admin', 'ceo'], group: 'Money' },

  people:    { label: 'Team',         icon: 'users',    render: renderPeople,    roles: ['employee', 'admin', 'ceo'], group: 'Organisation' },
  settings:  { label: 'Settings',     icon: 'settings', render: renderSettings,  roles: ['admin', 'ceo'], group: 'Organisation' },
  account:   { label: 'My account',   icon: 'lock',     render: renderAccount,   roles: ['employee', 'admin', 'ceo'], group: 'Organisation' },
};

const DEFAULT_ROUTE_OFF = { employee: 'clock', admin: 'roster', ceo: 'payout' };
const DEFAULT_ROUTE = new Proxy({}, { get: (_, role) => (state.onchain ? { employee: 'myshift', admin: 'escrow', ceo: 'escrow' }[role] : DEFAULT_ROUTE_OFF[role]) });

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
setUnauthorizedHandler(() => {
  if (state.user) {
    state.user = null;
    showAuth();
    toast('Your session expired. Sign in again.', 'warn');
  }
});

initTheme();
boot();

async function boot() {
  let signedIn = false;
  try {
    const data = await api.get('auth/me');
    state.user = { id: data.user.id, name: data.user.name, role: data.user.role,
      empCode: data.user.emp_code, ownInvoicing: Boolean(data.user.own_invoicing) };
    state.me = data.user;
    state.settings = data.settings;
    state.rates = data.rates;
    signedIn = true;
    state.onchain = Boolean((await api.get('chain/config').catch(() => ({}))).onchain);
    store.set('sp_last_session', JSON.stringify({ user: state.user, me: state.me, settings: state.settings, rates: state.rates, onchain: state.onchain }));
  } catch (err) {
    signedIn = false;
    // No signal is not the same as signed out: a worker must still be able to
    // open their shift and save a site proof. Use the last session we saw.
    if (err?.status === 0) {
      try {
        const last = JSON.parse(store.get('sp_last_session') || 'null');
        if (last?.user) { Object.assign(state, last); signedIn = true; }
      } catch { /* nothing cached */ }
    }
  }

  // Whatever happens from here, one of the three screens gets shown. A blank
  // page is never an acceptable outcome for a payroll app.
  try {
    if (signedIn) showApp();
    else await showAuth();
  } catch (err) {
    console.error('ShiftProof failed to start', err);
    showStartupError(err);
  }
}

/** Last resort: something in the shell threw. Say so, and offer a way out. */
function showStartupError(err) {
  const app = document.getElementById('app');
  const auth = document.getElementById('authScreen');
  if (app) app.hidden = true;
  if (auth) auth.hidden = true;

  const host = document.createElement('div');
  host.style.cssText = 'min-height:100vh;display:flex;align-items:center;'
    + 'justify-content:center;padding:24px;font-family:system-ui,sans-serif';
  host.innerHTML = `
    <div style="max-width:420px;text-align:center">
      <div style="font-size:19px;font-weight:700;margin-bottom:8px">
        ShiftProof could not start</div>
      <p style="color:#514a68;font-size:14px;line-height:1.6;margin-bottom:18px">
        Something went wrong loading the app. Reloading usually fixes it. If it keeps
        happening, tell your admin what this said:</p>
      <code style="display:block;padding:10px 12px;background:#f5f3fa;border-radius:8px;
                   font-size:12px;color:#b4232b;margin-bottom:18px;word-break:break-word">
        ${String(err && err.message ? err.message : err).slice(0, 200)}</code>
      <button type="button" onclick="location.reload()"
        style="padding:10px 18px;border:0;border-radius:8px;background:#003fcf;color:#fff;
               font-size:14px;font-weight:600;cursor:pointer">Reload</button>
    </div>`;
  document.body.appendChild(host);
}

// ---------------------------------------------------------------------------
// Auth screen
// ---------------------------------------------------------------------------
async function showAuth() {
  document.getElementById('app').hidden = true;
  const screen = document.getElementById('authScreen');
  screen.hidden = false;

  document.getElementById('authPoints').innerHTML = [
    ['lock', 'Pay for every shift is locked in a smart-contract escrow before it starts.'],
    ['shield', 'Passkey + signed site QR + location check prove who clocked in, where and when.'],
    ['wallet', 'Released automatically after a short dispute window. Hours can\'t be edited.'],
  ].map(([ic, text]) => `<div class="auth__point">${icon(ic)}<span>${escapeHtml(text)}</span></div>`).join('');

  let needsSetup = false;
  try {
    needsSetup = (await api.get('setup')).needsSetup;
  } catch { /* the login form still works if this check fails */ }

  const host = document.getElementById('authFormHost');
  host.innerHTML = needsSetup ? setupForm() : loginForm();

  if (needsSetup) wireSetup(host);
  else wireLogin(host);
}

function loginForm() {
  return `
    <h2>Sign in</h2>
    <p>Use the email your admin set your account up with.</p>
    <form id="loginForm" novalidate>
      <div class="field">
        <label class="field__label" for="email">Email</label>
        <input class="input" id="email" type="email" autocomplete="username" required>
      </div>
      <div class="field">
        <label class="field__label" for="password">Password</label>
        <input class="input" id="password" type="password" autocomplete="current-password" required>
      </div>
      <div class="field__error" id="loginError"></div>
      <button class="btn btn--primary btn--block btn--lg" type="submit">Sign in</button>
    </form>
    <hr class="divider">
    <button class="btn btn--block" id="kioskBtn" type="button">${icon('keypad')}Open the time clock</button>
    <p class="tiny muted" style="margin-top:10px">
      Clocking in does not need a sign-in — just your PIN.</p>`;
}

function setupForm() {
  return `
    <h2>Set up ShiftProof</h2>
    <p>This is a fresh install. Create the admin account — the only account that can
       create everyone else.</p>
    <form id="setupForm" novalidate>
      <div class="field">
        <label class="field__label" for="sName">Your name</label>
        <input class="input" id="sName" required>
      </div>
      <div class="field">
        <label class="field__label" for="sEmail">Your email</label>
        <input class="input" id="sEmail" type="email" autocomplete="username" required>
      </div>
      <div class="field">
        <label class="field__label" for="sPassword">Password</label>
        <input class="input" id="sPassword" type="password" autocomplete="new-password" required>
        <div class="field__hint">At least 8 characters, with a letter and a number.</div>
      </div>
      <div class="field__error" id="setupError"></div>
      <button class="btn btn--primary btn--block btn--lg" type="submit">Create admin account</button>
    </form>`;
}

function wireLogin(host) {
  host.querySelector('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type=submit]');
    const err = host.querySelector('#loginError');
    err.textContent = '';
    btn.disabled = true;
    btn.textContent = 'Signing in…';
    try {
      await api.post('auth/login', {
        email: host.querySelector('#email').value.trim(),
        password: host.querySelector('#password').value,
      });
      await boot();
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
      btn.textContent = 'Sign in';
    }
  });

  host.querySelector('#kioskBtn').addEventListener('click', () => {
    openPinPad({ settings: null, refresh: () => {} });
  });
}

function wireSetup(host) {
  host.querySelector('#setupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type=submit]');
    const err = host.querySelector('#setupError');
    err.textContent = '';
    btn.disabled = true;
    try {
      await api.post('setup', {
        name: host.querySelector('#sName').value.trim(),
        email: host.querySelector('#sEmail').value.trim(),
        password: host.querySelector('#sPassword').value,
      });
      toast('Welcome to ShiftProof. Add your team next.', 'ok');
      await boot();
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
    }
  });
}

// ---------------------------------------------------------------------------
// App shell
// ---------------------------------------------------------------------------
function showApp() {
  document.getElementById('authScreen').hidden = true;
  document.getElementById('app').hidden = false;

  const who = document.getElementById('whoAvatar');
  const photo = avatarUrl(state.me);
  if (photo) {
    who.classList.add('avatar--photo');
    who.innerHTML = `<img src="${photo}" alt="">`;
  } else {
    who.classList.remove('avatar--photo');
    who.textContent = initials(state.user.name);
    if (state.me.avatar_color) {
      who.style.color = state.me.avatar_color;
      who.style.background = 'var(--avatar-bg)';
    }
  }
  document.getElementById('whoName').textContent = state.user.name;
  document.getElementById('whoRole').textContent =
    { admin: 'Admin', ceo: 'Executive', employee: state.me.role_title || 'Team member' }[state.user.role];

  buildNav();
  buildTabbar();
  wireShell();
  if (!watchTables.on) { watchTables(); watchTables.on = true; }

  const fromHash = location.hash.slice(1);
  navigate(ROUTES[fromHash] && allowed(fromHash) ? fromHash : DEFAULT_ROUTE[state.user.role]);
}

// ---------------------------------------------------------------------------
// Mobile tab bar
//
// On a phone the sidebar gives way to a floating bar at the bottom: the four
// screens each role opens most, plus "More" for everything else. The active
// tab grows into a labelled pill and a shared highlight slides between tabs.
// ---------------------------------------------------------------------------
const TABS = {
  employee: ['myshift', 'roster', 'play', 'invoices'],
  admin: ['escrow', 'shifts', 'sites', 'roster'],
  ceo: ['escrow', 'shifts', 'payout', 'roster'],
};

const SHORT_LABEL = {
  escrow: 'Escrow', shifts: 'Shifts', sites: 'Sites', myshift: 'My shift', play: 'Play',
  roster: 'Roster', teammap: 'Map', clock: 'PIN clock', calendar: 'Calendar',
  invoices: 'Invoices', leave: 'Leave', notes: 'Notes', payout: 'Payout',
  weekend: 'Weekend', timesheets: 'Timesheets', people: 'Team',
  settings: 'Settings', account: 'Account',
};

let tabResize = null;

function buildTabbar() {
  document.getElementById('tabbar')?.remove();
  document.getElementById('moreSheet')?.remove();

  const role = state.user.role;
  const tabs = (TABS[role] || []).filter(allowed);
  const rest = Object.keys(ROUTES).filter((k) => allowed(k) && !tabs.includes(k));

  const bar = document.createElement('nav');
  bar.className = 'tabbar';
  bar.id = 'tabbar';
  bar.setAttribute('aria-label', 'Main');
  bar.innerHTML = `
    <span class="tabbar__glow" aria-hidden="true"></span>
    ${tabs.map((key) => `
      <button class="tab" type="button" data-route="${key}" data-tab="${key}">
        <span class="tab__icon">${icon(ROUTES[key].icon)}
          <span class="tab__dot" data-badge="${key}" hidden></span></span>
        <span class="tab__label"><span>${escapeHtml(SHORT_LABEL[key] || ROUTES[key].label)}</span></span>
      </button>`).join('')}
    ${rest.length ? `
      <button class="tab tab--more" type="button" data-tab="more" aria-haspopup="dialog"
              aria-expanded="false">
        <span class="tab__icon">${icon('more')}<span class="tab__dot" id="moreDot" hidden></span></span>
        <span class="tab__label"><span>More</span></span>
      </button>` : ''}`;

  const sheet = document.createElement('div');
  sheet.className = 'sheet';
  sheet.id = 'moreSheet';
  sheet.hidden = true;
  sheet.innerHTML = `
    <div class="sheet__scrim" data-close></div>
    <div class="sheet__panel" role="dialog" aria-modal="true" aria-label="More">
      <div class="sheet__grip" aria-hidden="true"></div>
      <div class="sheet__who">
        <span class="avatar avatar--sm" id="sheetAvatar"></span>
        <div style="min-width:0">
          <div class="who__name">${escapeHtml(state.user.name)}</div>
          <div class="who__role">${escapeHtml(document.getElementById('whoRole').textContent)}</div>
        </div>
      </div>
      <div class="sheet__grid">
        ${rest.map((key, i) => `
          <button class="sheet__item" type="button" data-route="${key}" style="--i:${i}">
            <span class="sheet__icon">${icon(ROUTES[key].icon)}
              <span class="tab__dot" data-badge="${key}" hidden></span></span>
            <span>${escapeHtml(SHORT_LABEL[key] || ROUTES[key].label)}</span>
          </button>`).join('')}
      </div>
      <div class="sheet__foot">
        <button class="btn" type="button" data-sheet="theme">${icon('sun')}Theme</button>
        <button class="btn" type="button" data-sheet="signout">${icon('logout')}Sign out</button>
      </div>
    </div>`;

  const host = document.getElementById('app');
  host.appendChild(bar);
  host.appendChild(sheet);

  const avatar = document.getElementById('whoAvatar');
  const sheetAvatar = sheet.querySelector('#sheetAvatar');
  sheetAvatar.className = avatar.className;
  sheetAvatar.innerHTML = avatar.innerHTML;
  sheetAvatar.style.cssText = avatar.style.cssText;

  bar.querySelectorAll('[data-route]').forEach((b) => b.addEventListener('click', () => {
    tapFeedback();
    if (b.dataset.route === state.route) window.scrollTo({ top: 0, behavior: 'smooth' });
    else navigate(b.dataset.route);
  }));
  bar.querySelector('.tab--more')?.addEventListener('click', () => {
    tapFeedback();
    toggleSheet();
  });
  sheet.querySelectorAll('[data-route]').forEach((b) =>
    b.addEventListener('click', () => navigate(b.dataset.route)));
  sheet.querySelector('[data-close]').addEventListener('click', () => toggleSheet(false));
  sheet.querySelector('[data-sheet="theme"]').addEventListener('click', cycleTheme);
  sheet.querySelector('[data-sheet="signout"]').addEventListener('click', signOut);
  sheet.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleSheet(false); });

  // Keep the highlight glued to the active tab while its label animates open.
  tabResize?.disconnect();
  tabResize = new ResizeObserver(() => placeGlow());
  bar.querySelectorAll('.tab').forEach((t) => tabResize.observe(t));
}

/** Slide the shared highlight under whichever tab is current. */
function placeGlow() {
  const bar = document.getElementById('tabbar');
  if (!bar) return;
  const sheetOpen = !document.getElementById('moreSheet')?.hidden;
  const active = sheetOpen
    ? bar.querySelector('.tab--more')
    : bar.querySelector(`.tab[data-tab="${state.route}"]`) || bar.querySelector('.tab--more');
  const glow = bar.querySelector('.tabbar__glow');
  if (!active || !glow) return;
  glow.style.width = `${active.offsetWidth}px`;
  glow.style.transform = `translateX(${active.offsetLeft}px)`;
}

function syncTabbar() {
  const bar = document.getElementById('tabbar');
  if (!bar) return;
  const sheetOpen = !document.getElementById('moreSheet')?.hidden;
  const inTabs = Boolean(bar.querySelector(`.tab[data-tab="${state.route}"]`));
  bar.querySelectorAll('.tab').forEach((t) => {
    const on = sheetOpen ? t.dataset.tab === 'more'
      : (t.dataset.tab === state.route || (!inTabs && t.dataset.tab === 'more'));
    if (on && !t.classList.contains('is-active')) {
      // Restart the icon's little hop each time a tab becomes current.
      t.classList.remove('is-hop');
      void t.offsetWidth;
      t.classList.add('is-hop');
    }
    t.classList.toggle('is-active', on);
  });
  bar.querySelector('.tab--more')?.setAttribute('aria-expanded', String(sheetOpen));
  placeGlow();
}

function toggleSheet(force) {
  const sheet = document.getElementById('moreSheet');
  if (!sheet) return;
  const open = force ?? sheet.hidden;
  if (open) {
    sheet.hidden = false;
    requestAnimationFrame(() => sheet.classList.add('is-open'));
    document.body.classList.add('sheet-open');
    sheet.querySelector('.sheet__item')?.focus({ preventScroll: true });
  } else if (!sheet.hidden) {
    sheet.classList.remove('is-open');
    document.body.classList.remove('sheet-open');
    const done = () => { if (!sheet.classList.contains('is-open')) sheet.hidden = true; };
    sheet.addEventListener('transitionend', done, { once: true });
    setTimeout(done, 400);
  }
  setTimeout(syncTabbar, 0);
}

function tapFeedback() {
  try { navigator.vibrate?.(8); } catch { /* not every browser allows it */ }
}

async function signOut() {
  try { localStorage.removeItem('sp_last_session'); localStorage.removeItem('sp_last_worker'); } catch { /* fine */ }
  await api.post('auth/logout', {});
  state.user = null;
  location.hash = '';
  toggleSheet(false);
  showAuth();
}


/**
 * On a phone, data tables become stacked cards (see .table--stack in the CSS).
 * Each cell is tagged with its column heading so the card can label every
 * value. Runs over anything drawn into the view, whenever it is drawn.
 */
function labelTables(root) {
  root.querySelectorAll('table.table:not([data-labelled])').forEach((table) => {
    const heads = [];
    table.querySelectorAll('thead tr:first-child th').forEach((th) => {
      for (let i = 0; i < (th.colSpan || 1); i += 1) heads.push(th.textContent.trim());
    });
    if (!heads.length) return;
    table.querySelectorAll('tbody tr, tfoot tr').forEach((tr) => {
      let col = 0;
      for (const td of tr.children) {
        if (td.colSpan > 1) td.dataset.span = '';
        else td.dataset.label = heads[col] || '';
        col += td.colSpan || 1;
      }
    });
    table.dataset.labelled = '';
    table.classList.add('table--stack');
  });
}

function watchTables() {
  const host = document.getElementById('viewBody');
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; labelTables(host); });
  }).observe(host, { childList: true, subtree: true });
}

function allowed(route) {
  if (ROUTES[route]?.onchain && !state.onchain) return false;
  return ROUTES[route]?.roles.includes(state.user.role);
}

function buildNav() {
  const nav = document.getElementById('nav');
  const groups = new Map([[null, []]]);

  for (const [key, route] of Object.entries(ROUTES)) {
    if (!route.roles.includes(state.user.role)) continue;
    const g = route.group || null;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push([key, route]);
  }

  nav.innerHTML = [...groups.entries()]
    .filter(([, items]) => items.length)
    .map(([label, items]) => `
      <div class="nav-group">
        ${label ? `<div class="nav-group__label">${escapeHtml(label)}</div>` : ''}
        ${items.map(([key, r]) => `
          <button class="nav-item" data-route="${key}" type="button">
            ${icon(r.icon)}<span>${escapeHtml(r.label)}</span>
            <span class="nav-item__badge" data-badge="${key}" hidden></span>
          </button>`).join('')}
      </div>`).join('');

  nav.querySelectorAll('[data-route]').forEach((b) =>
    b.addEventListener('click', () => navigate(b.dataset.route)));

  refreshBadges();
}

/** Show the admin how much is waiting on them, without them having to look. */
async function refreshBadges() {
  if (state.user.role !== 'admin') return;
  try {
    const [weekend, leaves, notes] = await Promise.all([
      api.get('admin/weekend', { status: 'pending' }).catch(() => ({ shifts: [] })),
      api.get('leaves', { scope: 'all' }).catch(() => ({ leaves: [] })),
      api.get('notes', { scope: 'all', status: 'pending' }).catch(() => ({ notes: [] })),
    ]);
    setBadge('weekend', weekend.shifts.length);
    setBadge('leave', leaves.leaves.filter((l) => l.status === 'pending').length);
    setBadge('notes', notes.notes.length);
  } catch { /* badges are a nicety, never a blocker */ }
}

function setBadge(route, count) {
  document.querySelectorAll(`[data-badge="${route}"]`).forEach((el) => {
    if (!el.classList.contains("tab__dot")) el.textContent = count;
    el.hidden = !count;
  });
  // The "More" tab gets a dot when anything tucked inside it is waiting.
  const more = document.getElementById("moreDot");
  if (more) {
    more.hidden = ![...document.querySelectorAll("#moreSheet [data-badge]")].some((d) => !d.hidden);
  }
}

function wireShell() {
  document.getElementById('sidebarToggle').innerHTML = icon('menu');
  document.getElementById('sidebarToggle').addEventListener('click', toggleSidebar);

  document.getElementById('signOutBtn').addEventListener('click', signOut);
  window.addEventListener('resize', placeGlow);

  document.getElementById('themeBtn').addEventListener('click', cycleTheme);

  window.addEventListener('hashchange', () => {
    const r = location.hash.slice(1);
    if (r && ROUTES[r] && allowed(r) && r !== state.route) navigate(r);
  });
}

function toggleSidebar() {
  const bar = document.getElementById('sidebar');
  const open = bar.dataset.open === 'true';
  bar.dataset.open = String(!open);

  document.querySelector('.sidebar-scrim')?.remove();
  if (!open) {
    const scrim = document.createElement('div');
    scrim.className = 'sidebar-scrim';
    scrim.addEventListener('click', toggleSidebar);
    document.body.appendChild(scrim);
  }
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------
function navigate(route) {
  if (!allowed(route)) route = DEFAULT_ROUTE[state.user.role];
  state.route = route;
  state.params = {};
  location.hash = route;

  document.querySelectorAll('[data-route]').forEach((b) =>
    b.setAttribute('aria-current', b.dataset.route === route ? 'page' : 'false'));

  if (route !== 'roster') stopRosterRefresh();
  if (route !== 'teammap') stopTeamMapRefresh();
  if (document.getElementById('sidebar').dataset.open === 'true') toggleSidebar();
  if (!document.getElementById('moreSheet')?.hidden) toggleSheet(false);
  syncTabbar();

  render();
}

/**
 * Renders the current route.
 *
 * Every render gets its own container element and a token. Views fetch before
 * they draw, so a slow one can finish *after* the person has already navigated
 * away — and it would then write its markup into the shared view element,
 * putting the wrong screen under the right title. Handing each render a fresh
 * child element means a stale one writes into a node that is no longer in the
 * document, where it harms nothing; the token stops it stealing the title and
 * the toolbar buttons.
 */
let renderToken = 0;

function render() {
  const host = document.getElementById('viewBody');
  host.innerHTML = '';
  document.getElementById('viewActions').innerHTML = '';

  const body = document.createElement('div');
  body.className = 'view-enter';
  host.appendChild(body);

  renderToken += 1;
  ROUTES[state.route].render(context(body, renderToken));
}

function context(body, token) {
  const current = () => token === renderToken;
  return {
    body,
    user: state.user,
    me: state.me,
    settings: state.settings,
    rates: state.rates,
    params: state.params,
    setTitle(title, sub) {
      if (!current()) return;
      document.getElementById('viewTitle').textContent = title;
      document.getElementById('viewSub').textContent = sub || '';
      document.title = `${title} · ShiftProof`;
    },
    setActions(actions) {
      if (!current()) return;
      const host = document.getElementById('viewActions');
      host.innerHTML = '';
      for (const a of actions || []) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `btn ${a.variant ? `btn--${a.variant}` : ''}`;
        btn.innerHTML = `${a.icon ? icon(a.icon) : ''}${escapeHtml(a.label)}`;
        btn.addEventListener('click', a.onClick);
        host.appendChild(btn);
      }
    },
    refresh() {
      render();
      refreshBadges();
    },
    async reloadSettings() {
      const data = await api.get('auth/me');
      state.settings = data.settings;
      state.me = data.user;
      state.rates = data.rates;
    },
  };
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------
