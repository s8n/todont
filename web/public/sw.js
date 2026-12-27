// Service worker: keeps the app shell available offline and shows reminders.
// Data is not cached here; the app keeps its own copy in IndexedDB.

const CACHE = 'todont-shell-v4';

const isHtml = (res) => (res.headers.get('content-type') || '').includes('text/html');

/** Paths of built files mentioned in a page, script or stylesheet ("/assets/index-abc.js", "assets/x.woff2"). */
function assetRefs(text) {
  const out = new Set();
  for (const m of text.matchAll(/(?:^|[^\w.\/-])\/?(assets\/[\w.@-]+\.(?:js|css|woff2?|svg|png|webp|jpg|ttf))(?![\w.-])/g)) out.add('/' + m[1]);
  return out;
}

/**
 * Make sure every file the given page needs (following scripts and
 * stylesheets one step further, for lazy chunks and fonts) is in the cache,
 * so the app opens offline after one online visit; then drop cached files
 * of older builds that the page no longer uses.
 */
async function cacheAssets(html) {
  const cache = await caches.open(CACHE);
  const wanted = new Set();
  const queue = [...assetRefs(html)];
  let complete = true;
  while (queue.length) {
    const path = queue.shift();
    if (wanted.has(path)) continue;
    wanted.add(path);
    let res = await cache.match(path);
    if (!res) {
      try {
        res = await fetch(path, { credentials: 'same-origin' });
      } catch {
        complete = false;
        continue;
      }
      // A missing file comes back as the app's page; never keep that under an asset's name.
      if (!res.ok || isHtml(res)) {
        complete = false;
        continue;
      }
      await cache.put(path, res.clone());
    }
    if (/\.(js|css)$/.test(path)) for (const ref of assetRefs(await res.text())) queue.push(ref);
  }
  // Only prune with the full list: a file we failed to look at might be what an unfetched one refers to.
  if (!complete) return;
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname;
    if (path.startsWith('/assets/') && !wanted.has(path)) await cache.delete(req);
  }
}

/** Keep a fresh copy of the app's page, and the files it uses. */
async function keepShell(res) {
  // Only a good page: an error page or a sign-in redirect would replace the working shell.
  if (!res.ok || res.redirected || !isHtml(res)) return;
  const html = await res.clone().text();
  const cache = await caches.open(CACHE);
  await cache.put('/', res);
  await cacheAssets(html);
}

/** Cache the assets of whatever page is cached now (the page asked for it after loading). */
async function cacheCurrentShell() {
  const res = await caches.match('/');
  if (res) await cacheAssets(await res.text());
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(['/icon.svg', '/manifest.webmanifest']);
      try {
        await keepShell(await fetch('/', { cache: 'no-store', credentials: 'same-origin' }));
      } catch {
        // Offline while installing: the next visit fills the cache in.
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'cache-assets') event.waitUntil(cacheCurrentShell().catch(() => {}));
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
          event.waitUntil(keepShell(res.clone()).catch(() => {}));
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
          if (res.ok && !isHtml(res) && (url.pathname.startsWith('/assets/') || url.pathname === '/icon.svg')) {
            const copy = res.clone();
            event.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy)));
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
      // The same news about the same thing replaces itself; a comment doesn't replace a reminder.
      tag: [msg.type || 'todont', msg.event, msg.taskId || msg.projectId].filter(Boolean).join(':'),
      renotify: true,
      data: msg,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const d = event.notification.data || {};
  const target = d.taskId && d.projectId ? `/project/${d.projectId}?task=${d.taskId}` : d.projectId ? `/project/${d.projectId}` : '/today';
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
