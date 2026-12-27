const CACHE_NAME = 'bone-animator-v4';
const ASSETS = [
  './',
  './index.html',
  './stick.html',
  './parts.html',
  './rig.html',
  './mesh.html',
  './animate.html',
  './scene.html',
  './export.html',
  './settings.html',
  './tutorial.html',
  './manifest.json',
  './css/app.css',
  './js/icons.js',
  './js/model.js',
  './js/db.js',
  './js/math.js',
  './js/rig-engine.js',
  './js/ui.js',
  './js/lib/pixi.min.js',
  './js/lib/gif-encoder.js',
  './js/pages/projects.js',
  './js/pages/parts.js',
  './js/pages/rig.js',
  './js/pages/mesh.js',
  './js/pages/animate.js',
  './js/pages/scene.js',
  './js/pages/export.js',
  './js/pages/settings.js',
  './js/pages/tutorial.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request).then((cached) => {
      return cached || fetch(event.request).catch(() => caches.match('./index.html'));
    })
  );
});
