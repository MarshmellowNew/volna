/* Service worker: приложение работает офлайн. При обновлении файлов увеличьте номер в VERSION. */
const VERSION = 'volna-v33';
const ASSETS = ['./', 'index.html', 'style.css', 'icons.js', 'js/app.js', 'js/util.js', 'js/model.js', 'js/store.js', 'js/engine.js', 'js/timeline.js', 'js/ui.js', 'js/i18n.js', 'js/loudness.js', 'js/stretch.js', 'js/denoise.js', 'js/spectro.js', 'js/flac.js', 'js/fx.js', 'js/home.js', 'js/imgfx.js', 'js/photo.js', 'js/video.js', 'js/scaleui.js', 'js/tags.js', 'js/opus.js', 'icon.svg', 'manifest.webmanifest',
  'icon-192-v3.png', 'icon-512-v3.png', 'icon-maskable-512-v3.png', 'apple-touch-icon-v3.png', 'lame.min.js'];
const CDN = ['cdn.jsdelivr.net', 'unpkg.com'];   // MP3-кодер кэшируется после первого экспорта

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSION)
      .then((c) => Promise.all(ASSETS.map((a) => c.add(a).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === location.origin;
  if (!same && !CDN.includes(url.hostname)) return;
  e.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: same });
      const net = fetch(req).then((res) => {
        if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
        return res;
      }).catch(() => cached);
      return cached || net;
    })
  );
});
