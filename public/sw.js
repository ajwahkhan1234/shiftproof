// ShiftProof service worker: keeps the app shell available with no signal, so a
// worker can still scan the site QR and save the proof to sync later.
// Network first (fresh code when online), cache as the fallback. API calls are
// never cached here; the worker screen keeps its own last-known copy.
const CACHE = 'shiftproof-v2';
const SHELL = ['/app/', '/app/index.html', '/css/paypoint.css', '/css/shiftproof.css', '/js/app.js', '/js/api.js', '/js/ui.js',
  '/js/onchain.js', '/js/map.js', '/js/idupload.js', '/js/vendor/chain.js', '/js/views/escrow.js', '/js/views/workershift.js',
  '/js/views/playlink.js', '/js/views/clock.js', '/js/views/money.js', '/js/views/notes.js', '/js/views/people.js',
  '/js/views/roster.js', '/js/views/teammap.js', '/js/views/timesheet.js', '/brand/sp-mark.png', '/brand/favicon-32.png',
  '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('/app/index.html'))));
});
