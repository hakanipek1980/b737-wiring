/* B737NG / 737MAX Wiring Reference — Offline Hangar Service Worker (PWA + Supabase) */
const CACHE_NAME = "b737-wiring-pwa-v22";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./style.css?v=15",
  "./wdm-explorer.js?v=5",
  "./app.js?v=21",
  "./manifest.webmanifest",
  "./assets/icon-192.png",
  "./assets/icon-512.png"
];

const SUPABASE_CDN_HOST = "cdn.jsdelivr.net";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function cacheFirst(req) {
  return caches.match(req).then((cached) => {
    if (cached) return cached;
    return fetch(req).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
      }
      return res;
    });
  });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // Cache the pinned Supabase JS SDK from jsDelivr so offline PWA startup still loads auth client
  if (url.hostname === SUPABASE_CDN_HOST && url.pathname.includes("@supabase/supabase-js")) {
    event.respondWith(cacheFirst(req));
    return;
  }

  // Never intercept Supabase API traffic (handled by app + IndexedDB cache)
  if (url.origin !== self.location.origin) return;

  // Leave the separate SRM Damage Assessment entry (/b737-wiring/srm/) untouched by this SW
  if (url.pathname.includes("/srm/") || url.pathname.endsWith("/srm")) return;

  // Never cache local-only single-file bundles
  if (url.pathname.endsWith("/wiring-db.json") || url.pathname.endsWith("/wiring-db.offline.js")) {
    return;
  }

  // Network-first for HTML, CSS, JS so UI updates land immediately when online
  if (
    url.pathname.endsWith("/") ||
    url.pathname.endsWith(".html") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".js")
  ) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // Cache-first for app assets and connector/tool photos
  event.respondWith(cacheFirst(req));
});
