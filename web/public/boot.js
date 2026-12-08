// Registers the service worker and asks it to check for a new version. This
// is a plain file with a fixed name, separate from the app's bundle, so that
// it still runs (and can pick up a fixed worker) if the bundle fails to load.
// The development server's page loads /src/…; no worker there, it would cache stale files.
if ('serviceWorker' in navigator && !document.querySelector('script[src^="/src/"]')) {
  navigator.serviceWorker
    .register('/sw.js')
    .then(function (reg) {
      // Once a worker controls this site, have it cache the files the current
      // page uses; the first visit loads them before the worker exists.
      navigator.serviceWorker.ready.then(function (r) {
        if (r.active) r.active.postMessage({ type: 'cache-assets' });
      });
      return reg.update();
    })
    .catch(function (e) {
      console.warn('Offline support is unavailable', e);
    });
}
