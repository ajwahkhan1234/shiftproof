/**
 * Leaflet loading, location resolution, and connection state.
 *
 * Leaflet is fetched from a CDN on first use rather than bundled, so the app
 * still has no build step and pages that never show a map never pay for it.
 */

import { api } from './api.js';

const LEAFLET_CSS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
const LEAFLET_JS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';

let leafletReady = null;

/** Load Leaflet once; every later call reuses the same promise. */
export function loadLeaflet() {
  if (leafletReady) return leafletReady;

  leafletReady = new Promise((resolve, reject) => {
    if (window.L) return resolve(window.L);

    if (!document.querySelector(`link[href="${LEAFLET_CSS}"]`)) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = LEAFLET_CSS;
      document.head.appendChild(link);
    }

    const script = document.createElement('script');
    script.src = LEAFLET_JS;
    script.async = true;
    script.onload = () => resolve(window.L);
    script.onerror = () => reject(new Error('The map could not be loaded.'));
    document.head.appendChild(script);
  });

  return leafletReady;
}

/**
 * Where the browser thinks it is, falling back to the server's view of the
 * request IP when GPS is off or refused. Never blocks for long: the GPS
 * attempt is given a short deadline before the fallback takes over.
 */
export async function resolveLocation({ timeout = 3500, save = true } = {}) {
  const fromGps = await new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    const timer = setTimeout(() => resolve(null), timeout);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        clearTimeout(timer);
        resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, source: 'gps' });
      },
      () => { clearTimeout(timer); resolve(null); },
      { timeout, maximumAge: 300000, enableHighAccuracy: false }
    );
  });

  if (fromGps) {
    // Remember it, so the executive map still has a position tomorrow.
    if (save) api.post('geo', fromGps).catch(() => {});
    return fromGps;
  }

  try {
    const ip = await api.get('geo');
    return { ...ip, source: ip?.lat != null ? ip.source : 'unknown' };
  } catch {
    return { lat: null, lng: null, source: 'unknown', label: null };
  }
}

/**
 * Connection state. Browsers deliberately do not expose "is this Wi-Fi", so
 * this reports what can actually be known — online or not, and the quality of
 * the link where the browser offers it — rather than inventing a Wi-Fi answer.
 */
export function connectionState() {
  const online = navigator.onLine !== false;
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;

  const type = conn?.type || null;             // 'wifi' | 'cellular' | ... (Android)
  const effective = conn?.effectiveType || null; // '4g' | '3g' | ...

  let label = online ? 'Connected' : 'Offline';
  if (online && type === 'wifi') label = 'Wi-Fi';
  else if (online && type === 'cellular') label = 'Mobile data';

  let quality = null;
  if (online && effective) {
    quality = { '4g': 'Good', '3g': 'Moderate', '2g': 'Slow', 'slow-2g': 'Very slow' }[effective]
      || effective;
  }

  return { online, label, quality, type: type || 'unknown', effective };
}

/** Re-render when the connection changes. Returns an unsubscribe function. */
export function watchConnection(onChange) {
  const fire = () => onChange(connectionState());
  window.addEventListener('online', fire);
  window.addEventListener('offline', fire);
  const conn = navigator.connection;
  conn?.addEventListener?.('change', fire);

  return () => {
    window.removeEventListener('online', fire);
    window.removeEventListener('offline', fire);
    conn?.removeEventListener?.('change', fire);
  };
}

/**
 * Draw a map into `el`. Returns the Leaflet map, or null if it could not load —
 * callers treat the map as a nicety, never a requirement.
 */
export async function showMap(el, { lat, lng, zoom = 11, markers = [], interactive = true }) {
  let L;
  try {
    L = await loadLeaflet();
  } catch {
    el.innerHTML = `<div class="empty" style="padding:24px">
      <p class="tiny muted">The map could not be loaded. Everything else still works.</p></div>`;
    return null;
  }

  const map = L.map(el, {
    zoomControl: interactive,
    dragging: interactive,
    scrollWheelZoom: false,
    attributionControl: true,
  }).setView([lat ?? 20, lng ?? 0], lat == null ? 2 : zoom);

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; OpenStreetMap',
  }).addTo(map);

  for (const m of markers) {
    if (m.lat == null || m.lng == null) continue;
    const initials = String(m.name || '?').trim().split(/\s+/).slice(0, 2)
      .map((w) => w[0]).join('').toUpperCase();

    // A face on the map is far easier to pick out than two letters.
    const inner = m.photo
      ? `<img src="${m.photo}" alt="" style="width:100%;height:100%;object-fit:cover;
           border-radius:50%;display:block">`
      : initials;

    const marker = L.marker([m.lat, m.lng], {
      icon: L.divIcon({
        className: '',
        html: `<div class="map-pin ${m.live ? 'map-pin--pulse' : ''}"
                    style="background:${m.color || '#003FCF'};${m.photo ? 'padding:0;overflow:hidden' : ''}">${inner}</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      }),
    }).addTo(map);

    if (m.popup) marker.bindPopup(m.popup);
  }

  // Frame everyone when there is more than one pin.
  const located = markers.filter((m) => m.lat != null && m.lng != null);
  if (located.length > 1) {
    map.fitBounds(located.map((m) => [m.lat, m.lng]), { padding: [40, 40], maxZoom: 11 });
  }

  setTimeout(() => map.invalidateSize(), 60);
  return map;
}
