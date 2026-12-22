// Red primero para datos (siempre última versión buena); caché solo como respaldo sin conexión.
const BUILD_VERSION = "__BUILD_VERSION__";
const CACHE_PREFIX = "puedo-llegar-";
const CACHE = CACHE_PREFIX + (/^[a-zA-Z0-9._-]+$/.test(BUILD_VERSION) ? BUILD_VERSION : "dev");

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
      }
      return response;
    }).catch(async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      if (request.mode === "navigate") {
        const fallback = await caches.match(new URL("index.html", self.registration.scope).href)
          || await caches.match(new URL("./", self.registration.scope).href);
        if (fallback) return fallback;
      }
      return Response.error();
    }),
  );
});
