/*
 * Food X service worker.
 *
 * This deliberately does NOT cache anything. Its only job is to exist and carry
 * a fetch handler, because that is what makes a browser treat the site as
 * installable and fire `beforeinstallprompt`. Without it, Chrome offers "Install
 * app" inconsistently — which is the whole reason staff kept finding no way to
 * add the app to their home screen.
 *
 * Caching is left out on purpose. This app shows menus, live order state and
 * outstanding balances; serving any of those from a stale cache would be worse
 * than having no offline support at all. If offline support is ever wanted it
 * should be designed deliberately, per-route, not bolted on here.
 */

self.addEventListener("install", () => {
  // Take over immediately rather than waiting for every old tab to close.
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", () => {
  // Intentionally empty: no respondWith, so every request falls through to the
  // network exactly as if no worker were installed. Registering the listener is
  // the point.
});
