const CACHE_NAME = 'recetario-pwa-v2';
const ASSETS = [
  './',
  './index.html',
  './postres.html',
  './aperitivos.html',
  './collections.js',
  './styles.css',
  './landing.css',
  './app.js',
  './landing.js',
  './manifest.json',
  './icon.svg',
  './icon-aperitivos.svg',
  './data/postres/recetas_1.json',
  './data/postres/recetas_2.json',
  './data/postres/recetas_3.json',
  './data/postres/recetas_4.json',
  './data/aperitivos/aperitivos_1.json',
  './data/aperitivos/aperitivos_2.json',
  './data/aperitivos/aperitivos_3.json',
  './data/aperitivos/aperitivos_4.json'
];

self.addEventListener('install', event => {
  // Se cachea archivo a archivo para que un JSON aún no creado no rompa la instalación
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache =>
      Promise.allSettled(
        ASSETS.map(url =>
          fetch(url).then(res => (res.ok ? cache.put(url, res) : null)).catch(() => null)
        )
      )
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request)
      .then(response => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
