/* DSİ Arşiv — Service Worker
   - Uygulama kabuğu (HTML, ikon, manifest): önbellekten, arka planda güncellenir
   - Veri dosyası (data/*.json): önce ağdan, çevrimdışıysa önbellekten
   - Depo API'si, ham veri, fotoğraflar ve harici servisler: hiç önbelleğe alınmaz */

const VERSION = 'dsi-arsiv-v2';
const NET_TIMEOUT = 4000; // ms: ağ bu süre içinde yanıt vermezse önbellek kullanılır
const SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(VERSION)
      // Tek bir dosya eksik diye kurulum tamamen başarısız olmasın
      .then(cache => Promise.all(SHELL.map(u => cache.add(u).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Farklı köken (GitHub API, raw, fotoğraflar, hava durumu): dokunma
  if (url.origin !== self.location.origin) return;

  const isPage = req.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/');
  const isData = url.pathname.includes('/data/');

  if (isPage || isData) {
    event.respondWith(networkFirst(req, isPage));
  } else {
    event.respondWith(cacheFirst(req));
  }
});

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))
  ]);
}

async function networkFirst(req, isPage) {
  const cache = await caches.open(VERSION);
  try {
    const res = await withTimeout(fetch(req), NET_TIMEOUT);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, {ignoreSearch: true})
      || (isPage ? await cache.match('./index.html') : undefined);
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}
