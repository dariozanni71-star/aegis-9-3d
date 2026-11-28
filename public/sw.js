// Service Worker pasivo v8: limpia cachés viejos en silencio sin forzar recargas ni interrumpir el juego
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
  );
});
