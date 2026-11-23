// Vanna web hors ligne : la page et ses fichiers viennent du cache, mis à jour en arrière-plan.
// Les données (Firestore) ne passent jamais par ici : elles sont dans IndexedDB.
const CACHE = 'vanna-v1';
const FICHIERS = ['./', 'index.html', 'web.js', 'planner.js', 'logo.svg', 'manifest.webmanifest', 'icone-180.png', 'icone-192.png',
  'polices/hanken-grotesk-latin-400-normal.woff2', 'polices/hanken-grotesk-latin-500-normal.woff2', 'polices/hanken-grotesk-latin-600-normal.woff2',
  'polices/hanken-grotesk-latin-700-normal.woff2', 'polices/pacifico-latin-400-normal.woff2'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FICHIERS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request).then(r => {
    const reseau = fetch(e.request).then(n => { if (n.ok) c.put(e.request, n.clone()); return n; }).catch(() => r);
    return r || reseau;
  })));
});
