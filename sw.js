const CACHE_NAME = 'recetario-pwa-v4';
const ASSETS = [
  './',
  './index.html',
  './postres.html',
  './aperitivos.html',
  './collections.js',
  './ai-client.js',
  './styles.css',
  './landing.css',
  './app.js',
  './landing.js',
  './manifest.json',
  './icon.svg',
  './icon-aperitivos.svg',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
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
  // Se cachea archivo a archivo para que un recurso opcional no rompa la instalación
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache =>
      Promise.allSettled(
        ASSETS.map(url =>
          fetch(url).then(res => (res.ok && res.status === 200 ? cache.put(url, res) : null)).catch(() => null)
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

// Nunca cachear llamadas al servicio de IA: cualquier origen cruzado, /v1/* o /health
function isAiRequest(url) {
  if (url.origin !== self.location.origin) return true;
  return /\/v1(\/|$)/.test(url.pathname) || /\/health\/?$/.test(url.pathname);
}

// Normaliza documentos HTML quitando el hash (#receta-1 / #receta=1) para compartir entrada de caché
function cacheKeyFor(request, url) {
  const isHtmlDoc = request.mode === 'navigate' || /\.html?$/i.test(url.pathname) || url.pathname.endsWith('/');
  if (isHtmlDoc) {
    const clean = new URL(url.href);
    clean.hash = '';
    return clean.href;
  }
  return request;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (isAiRequest(url)) return;
  const cacheKey = cacheKeyFor(request, url);
  event.respondWith(
    fetch(request)
      .then(response => {
        if (response && response.ok && response.status === 200 && response.type === 'basic' && !response.redirected) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(cacheKey, clone));
        }
        return response;
      })
      .catch(() => caches.match(cacheKey))
  );
});
