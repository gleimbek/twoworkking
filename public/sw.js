const CACHE = 'twoworkking-v3';
const BASE = new URL('./', self.registration.scope);
const INDEX = new URL('./', BASE).href;
const APP_SHELL = [INDEX, new URL('manifest.webmanifest', BASE).href, new URL('icon.svg', BASE).href];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  const isPage = req.mode === 'navigate';

  // Las páginas se piden siempre revalidando con el servidor: así nunca se carga un
  // index.html viejo que apunte a archivos JS que un despliegue nuevo ya borró.
  const network = isPage ? fetch(req, { cache: 'no-cache' }) : fetch(req);

  event.respondWith(network.then(response => {
    // Solo se guardan respuestas correctas (nunca un 404 de GitHub Pages).
    if (response.ok) {
      const copy = response.clone();
      caches.open(CACHE).then(cache => cache.put(isPage ? INDEX : req, copy));
    }
    return response;
  }).catch(() =>
    // Sin conexión: el archivo guardado, o la app para cualquier página.
    caches.match(isPage ? INDEX : req).then(cached => cached || (isPage ? caches.match(INDEX) : Response.error()))
  ));
});
