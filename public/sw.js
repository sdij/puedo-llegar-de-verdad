// Red primero para datos (siempre última versión buena); caché solo como respaldo sin conexión.
const CACHE = "puedo-llegar-v1";
self.addEventListener("fetch", (e) => {
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone();
    caches.open(CACHE).then((c) => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request)));
});
