// Red primero, sin caché HTTP, para que el HTML y el JS siempre sean de la misma versión.
// Sin conexión se usa la última copia guardada.
const C = 'gastapp-v9';
const ARCHIVOS = ['./', 'index.html', 'app.js', 'parser.js', 'modelo.js', 'manifest.json', 'icon.svg'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => c.addAll(ARCHIVOS.map(u => new Request(u, { cache: 'reload' }))))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== 'GET') return; // Gmail y Google pasan directo
  e.respondWith(fetch(e.request, { cache: 'no-store' })
    .then(r => { const copia = r.clone(); caches.open(C).then(c => c.put(e.request, copia)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
