// App de Treino Academia — service worker (PWA instalável).
// Estratégia: rede primeiro para páginas/API (login e dados sempre atuais);
// cache só de reserva para abrir o app mesmo sem internet.
const CACHE = "treino-academia-v2-safe-area";
const ASSETS = ["/", "/index.html", "/catalog.json", "/imagens.js",
  "/manifest.webmanifest", "/icon-192.png", "/icon-512.png",
  "/icon-maskable-512.png", "/apple-touch-icon.png", "/favicon-32.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // API e login: sempre rede, nunca cache (contas/treinos atualizados).
  if (e.request.method !== "GET" || url.pathname.startsWith("/api/") || url.pathname === "/health") return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && url.origin === self.location.origin) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })
        .then((hit) => hit || (e.request.mode === "navigate" ? caches.match("/") : Response.error())))
  );
});
