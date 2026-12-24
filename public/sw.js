// Khoulé Éducation : application installable et coquille consultable hors connexion.
// Seuls les fichiers du site (même origine) sont mis en cache ; les données Supabase
// (notes, messages, cours…) ne le sont jamais, pour ne rien laisser sur un téléphone partagé.
const CACHE = 'khoule-v3';
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/icon-192.png'];

// Un fichier absent peut revenir sous la forme d'une page HTML, parfois gardée par le navigateur :
// il est redemandé au serveur, et jamais mis en cache.
const isFile = (res) => res.ok && !(res.headers.get('content-type') || '').includes('text/html');
const fetchFile = (req) => fetch(req).then((res) => (isFile(res) ? res : fetch(new Request(req, { cache: 'reload' }))));

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  // Pages : réseau d'abord (toujours la dernière version), sinon la coquille en cache
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          if (res.ok) caches.open(CACHE).then((c) => c.put('/', copy));   // jamais une page d'erreur
          return res;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  // Fichiers versionnés (/assets/…) et icônes : cache d'abord, ils ne changent jamais
  if (url.pathname.startsWith('/assets/') || SHELL.includes(url.pathname) || /\.(png|svg)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then((hit) => hit || (url.pathname === '/' ? fetch(req) : fetchFile(req)).then((res) => {
        if (url.pathname === '/' ? res.ok : isFile(res)) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })),
    );
  }
});
