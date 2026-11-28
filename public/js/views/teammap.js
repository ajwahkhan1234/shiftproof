/**
 * Where the team is, right now.
 *
 * Answers two questions at a glance: how many people are in each country, and
 * which of them are actually on shift. Everyone is listed by default — there is
 * no opting out. Positions come from today's clock-in, the stored profile
 * position, the last positioned shift, or the centre of their city.
 */
import { api } from '../api.js';
import { icon, escapeHtml, avatar, avatarUrl, hours, empty, statusPill, toast } from '../ui.js';
import { showMap } from '../map.js';

// Enough to cover a distributed team; anything else falls back to a globe.
const FLAGS = {
  Pakistan: '🇵🇰', PK: '🇵🇰',
  'United States': '🇺🇸', US: '🇺🇸', USA: '🇺🇸',
  India: '🇮🇳', IN: '🇮🇳',
  'United Kingdom': '🇬🇧', GB: '🇬🇧', UK: '🇬🇧',
  'United Arab Emirates': '🇦🇪', AE: '🇦🇪', UAE: '🇦🇪',
  Canada: '🇨🇦', CA: '🇨🇦',
  Bangladesh: '🇧🇩', BD: '🇧🇩',
  Philippines: '🇵🇭', PH: '🇵🇭',
  Nigeria: '🇳🇬', NG: '🇳🇬',
  Egypt: '🇪🇬', EG: '🇪🇬',
  Germany: '🇩🇪', DE: '🇩🇪',
  Australia: '🇦🇺', AU: '🇦🇺',
};

const flagFor = (country) => FLAGS[country] || '🌍';

let refreshTimer = null;

export async function renderTeamMap(ctx) {
  const { setTitle, setActions, body } = ctx;
  setTitle('Where the team is', 'Live positions and shift presence');
  setActions([
    { label: 'Refresh', icon: 'history', onClick: () => renderTeamMap(ctx) },
  ]);

  body.innerHTML = `<div class="panel"><div class="map-frame map-frame--tall">
    <div class="skeleton" style="height:100%"></div></div></div>`;

  let data;
  try {
    data = await api.get('team/map');
  } catch (err) {
    body.innerHTML = empty({ icon: 'alert', title: 'Could not load the map', message: err.message });
    return;
  }

  const located = data.members.filter((m) => m.lat != null);

  body.innerHTML = `
    <div class="tallies">
      <div class="tally"><span class="tally__dot" style="background:var(--ok)"></span>
        <b>${data.counts.working}</b> on shift</div>
      <div class="tally"><span class="tally__dot" style="background:var(--warn)"></span>
        <b>${data.counts.onBreak}</b> on break</div>
      <div class="tally"><span class="tally__dot" style="background:var(--calm)"></span>
        <b>${data.counts.done}</b> finished</div>
      <div class="tally"><span class="tally__dot" style="background:var(--ink-4)"></span>
        <b>${data.counts.total}</b> in the team</div>
      <div class="tally">${icon('globe')}
        <b>${data.countries.length}</b>
        ${data.countries.length === 1 ? 'country' : 'countries'}</div>
    </div>

    <div style="display:grid;grid-template-columns:1fr minmax(0,330px);gap:16px;align-items:start"
         id="mapWrap">
      <div class="panel">
        <div class="map-frame map-frame--tall" id="teamMap"></div>
      </div>

      <div>
        <div class="panel">
          <div class="panel__head"><h2>By country</h2></div>
          <div class="panel__body">
            ${data.countries.length ? `<div class="country-list">
              ${data.countries.map((c) => `
                <div class="country-row">
                  <span class="country-row__flag">${flagFor(c.country)}</span>
                  <div class="country-row__name">
                    ${escapeHtml(c.country)}
                    <div class="country-row__names">${escapeHtml(c.members.slice(0, 3).join(', '))}${
                      c.members.length > 3 ? ` +${c.members.length - 3}` : ''}</div>
                  </div>
                  <div style="text-align:right">
                    <div class="country-row__count">${c.total}</div>
                    ${c.working ? `<div class="country-row__live">
                      <span class="live-dot"></span>${c.working} on shift</div>` : ''}
                  </div>
                </div>`).join('')}
            </div>` : '<p class="muted tiny">Nobody has a location on record yet.</p>'}
          </div>
        </div>

        <div class="panel" style="margin-top:14px">
          <div class="panel__head"><h2>Who is on shift</h2></div>
          <div class="panel__body" style="padding:10px 12px">
            ${data.members.filter((m) => m.status === 'clocked_in' || m.status === 'on_break').length
              ? data.members
                  .filter((m) => m.status === 'clocked_in' || m.status === 'on_break')
                  .map((m) => `
                    <div style="display:flex;align-items:center;gap:10px;padding:8px 4px">
                      ${avatar(m, 'sm')}
                      <div style="flex:1;min-width:0">
                        <div class="strong tiny">${escapeHtml(m.name)}</div>
                        <div class="tiny muted">${escapeHtml(m.city || 'Location unknown')}${
                          m.since ? ` · since ${escapeHtml(m.since)}` : ''}</div>
                      </div>
                      ${statusPill(m.status)}
                    </div>`).join('')
              : '<p class="muted tiny" style="padding:6px 4px">Nobody is clocked in right now.</p>'}
          </div>
        </div>
      </div>
    </div>

    ${located.length < data.members.length ? `
      <div class="inline-note" style="margin-top:14px">
        ${icon('info')}
        <div>${data.members.length - located.length} of ${data.members.length} people could not
        be placed yet. Everyone appears automatically from their clock-in or their city — set a
        city on their profile to place them now.</div>
      </div>` : ''}`;

  const frame = body.querySelector('#teamMap');
  if (!located.length) {
    frame.innerHTML = empty({
      icon: 'mapPin',
      title: 'No locations yet',
      message: 'Positions appear as people clock in, or once you set their city on their profile.',
    });
    return;
  }

  await showMap(frame, {
    lat: located[0].lat,
    lng: located[0].lng,
    zoom: 4,
    interactive: true,
    markers: located.map((m) => ({
      lat: m.lat,
      lng: m.lng,
      name: m.name,
      color: m.avatarColor || '#003FCF',
      photo: avatarUrl(m),
      live: m.status === 'clocked_in' || m.status === 'on_break',
      popup: `<strong>${escapeHtml(m.name)}</strong><br>
        ${escapeHtml(m.roleTitle || '')}<br>
        ${escapeHtml(m.city || 'Location unknown')}<br>
        ${m.status === 'clocked_in' ? `On shift since ${escapeHtml(m.since || '')}`
          : m.status === 'on_break' ? 'On a break'
          : m.status === 'completed' ? `Finished · ${hours(m.hoursToday)}`
          : 'Not on shift today'}`,
    })),
  });

  // The board is meant to be left open, so keep it current.
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => {
    if (document.body.contains(frame) && !document.hidden) renderTeamMap(ctx);
    else clearInterval(refreshTimer);
  }, 120000);
}

export function stopTeamMapRefresh() {
  clearInterval(refreshTimer);
}
