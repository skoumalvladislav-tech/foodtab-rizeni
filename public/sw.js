const STATIC_CACHE = "foodtab-static-v2";
const STATIC_ASSETS = [
  "/favicon.svg",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(STATIC_CACHE).then((cache) => cache.addAll(STATIC_ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== STATIC_CACHE).map((key) => caches.delete(key))),
    ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const requestUrl = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    requestUrl.origin !== self.location.origin ||
    requestUrl.pathname.startsWith("/api/") ||
    event.request.mode === "navigate"
  ) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request)),
  );
});

/*
  Web push (upozornění do telefonu). Zpráva přichází zašifrovaná a nese jen
  krátký text bez obsahu rozhovoru (lib/komunikace/push-zprava.ts).
*/
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "Foodtab", {
      body: data.body || "",
      tag: data.tag || "foodtab",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: data.url || "/" },
      // Naléhavé zůstane na obrazovce, dokud si ho člověk nevšimne.
      requireInteraction: data.urgent === true,
    }),
  );
});

/*
  Klepnutí na oznámení. Do 30. 11. 2026 se otevřené okno aplikace jen
  vytáhlo dopředu a adresa z oznámení se zahodila — obsluha pak hledala,
  o co jde. Teď: nese-li oznámení adresu (změna rezervace v Choice), okno
  na ni přejde; nové okno se otevře rovnou na ní. Adresa musí být uvnitř
  aplikace (jedno lomítko na začátku), jinak se jde na úvod.
*/
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const url = typeof data.url === "string" && /^\/(?![/\\])/.test(data.url) ? data.url : "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (okna) => {
      const okno = okna.find((o) => "focus" in o);
      if (!okno) return self.clients.openWindow(url);
      const vpredu = await okno.focus();
      if (url === "/") return vpredu;
      try {
        // Okno, které tenhle service worker neřídí, přejít nedovolí.
        return await (vpredu || okno).navigate(url);
      } catch {
        return self.clients.openWindow(url);
      }
    }),
  );
});
