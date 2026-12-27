// Rewind service worker: cache the app shell and any city index that gets loaded,
// so the app opens instantly in the field and the index survives flaky signal.
// Photos you view are kept too (the most recent PHOTO_MAX), so revisiting a place works offline.
const SHELL = 'rewind-shell-v6';
const DATA = 'rewind-data-v1';
const PHOTOS = 'rewind-photos-v1', PHOTO_MAX = 100;
const shellFiles = ['./', 'index.html', 'manifest.webmanifest', 'icon.svg', 'covers/1903.jpg', 'covers/1936.jpg', 'covers/1992.jpg', 'covers/2010.jpg', 'data/cities.json'];
self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(shellFiles)).then(() => self.skipWaiting())); });
// Cache Storage is shared by all projects on the same GitHub Pages origin.
// Match only our exact versioned families and preserve newer versions on rollback.
function isOutdated(name) {
  return [SHELL, DATA, PHOTOS].some(current => {
    const prefix = current.slice(0, current.lastIndexOf('v') + 1);
    const version = name.slice(prefix.length);
    return name.startsWith(prefix) && /^\d+$/.test(version) &&
      Number(version) < Number(current.slice(prefix.length));
  });
}
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(isOutdated).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

// Commons images come from two kinds of URL:
//  - direct thumbnails (live mode): CORS-readable, so we can check the status before caching
//  - Special:Redirect (city indexes): the redirect has no CORS header, so the response is opaque. An error
//    page looks the same as a photo; the page sends { drop: url } when an image fails to decode.
const isDirect = u => /^(thumb|upload)\.wikimedia\.org$/.test(u.hostname);
const isRedirect = u => u.hostname === 'commons.wikimedia.org' && (u.searchParams.get('title') || '').startsWith('Special:Redirect/file/');
// The requested width changes when the phone is rotated; any saved size will do.
const photoKey = u => { const k = new URL(u); if (isRedirect(k)) k.searchParams.delete('width'); return k.href; };
async function savePhoto(key, res) {
  try {
    const c = await caches.open(PHOTOS); await c.delete(key); await c.put(key, res); // re-adding moves it to the end
    const keys = await c.keys(); await Promise.all(keys.slice(0, Math.max(0, keys.length - PHOTO_MAX)).map(k => c.delete(k)));
  } catch (err) { console.warn('photo cache', err); } // e.g. storage full — the photo still displays
}
async function photo(e, u) {
  const key = photoKey(u), hit = await caches.open(PHOTOS).then(c => c.match(key, { ignoreVary: true })).catch(() => null);
  if (hit) { e.waitUntil(savePhoto(key, hit.clone())); return hit; }
  const r = await (isDirect(u) ? fetch(u.href, { mode: 'cors', credentials: 'omit' }) : fetch(e.request));
  if (r.ok || r.type === 'opaque') e.waitUntil(savePhoto(key, r.clone()));
  return r;
}
self.addEventListener('message', e => { if (e.data?.drop) e.waitUntil(caches.open(PHOTOS).then(c => c.delete(photoKey(e.data.drop)))); });

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method === 'GET' && (isDirect(u) || (isRedirect(u) && e.request.destination === 'image'))) { e.respondWith(photo(e, u)); return; }
  if (u.origin !== location.origin) return; // API calls go straight to the network
  if (u.pathname.includes('/data/') && !u.pathname.endsWith('cities.json')) {
    // city index: cache-first, refresh in background
    e.respondWith(caches.open(DATA).then(async c => { const hit = await c.match(e.request); const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit); return hit || net; }));
    return;
  }
  // shell: network-first so deploys show up, cache as fallback
  e.respondWith(fetch(e.request).then(r => { if (r.ok) caches.open(SHELL).then(c => c.put(e.request, r.clone())); return r; }).catch(() => caches.match(e.request)));
});
