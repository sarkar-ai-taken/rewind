// Rewind service worker: cache the app shell and any city index that gets loaded,
// so the app opens instantly in the field and the index survives flaky signal.
const SHELL = 'rewind-shell-v2';
const DATA = 'rewind-data-v1';
const shellFiles = ['./', 'index.html', 'manifest.webmanifest', 'icon.svg', 'data/cities.json'];
self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(shellFiles)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => ![SHELL, DATA].includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return; // Commons requests go straight to the network
  if (u.pathname.includes('/data/') && !u.pathname.endsWith('cities.json')) {
    // city index: cache-first, refresh in background
    e.respondWith(caches.open(DATA).then(async c => { const hit = await c.match(e.request); const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit); return hit || net; }));
    return;
  }
  // shell: network-first so deploys show up, cache as fallback
  e.respondWith(fetch(e.request).then(r => { if (r.ok) caches.open(SHELL).then(c => c.put(e.request, r.clone())); return r; }).catch(() => caches.match(e.request)));
});
