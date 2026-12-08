// Service worker: keeps the app shell available offline and shows reminders.
// Data is not cached here; the app keeps its own copy in IndexedDB.

const CACHE = 'todont-shell-v3';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/icon.svg', '/manifest.webmanifest'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  // Never from the cache: this is how a new version of the worker gets found.
  if (url.pathname === '/boot.js' || url.pathname === '/sw.js') return;
  if (/^\/(api|mcp|oauth\/(token|register|revoke)|\.well-known|cal)(\/|$)/.test(url.pathname)) return;

  // Pages: ask the network, bypassing the browser's HTTP cache, so a new
  // version shows up at once; fall back to the cached shell when offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(url.pathname + url.search, { cache: 'no-store', credentials: 'same-origin' })
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('/', copy));
          return res;
        })
        .catch(() => caches.match('/').then((r) => r || Response.error())),
    );
    return;
  }
  // Built assets have hashed names, so a cached copy never goes stale.
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          // A file that is missing comes back as the app's page (the server's
          // fallback for unknown paths). Keeping that under a script's name
          // would break the app until the cache is cleared, so check the type.
          const html = (res.headers.get('content-type') || '').includes('text/html');
          if (res.ok && !html && (url.pathname.startsWith('/assets/') || url.pathname === '/icon.svg')) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});

self.addEventListener('push', (event) => {
  let msg = {};
  try {
    msg = event.data ? event.data.json() : {};
  } catch {
    msg = {};
  }
  event.waitUntil(
    self.registration.showNotification(msg.title || 'todont', {
      body: msg.body || '',
      icon: '/icon.svg',
      badge: '/icon.svg',
      tag: msg.taskId || msg.type || 'todont',
      data: msg,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const d = event.notification.data || {};
  const target = d.taskId && d.projectId ? `/project/${d.projectId}?task=${d.taskId}` : '/today';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) {
          c.navigate(target);
          return c.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
