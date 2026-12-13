const CACHE_NAME = "ramaverse-cache-v7";
const CACHE_PREFIX = "ramaverse-cache-";
const OFFLINE_URL = "/offline-reset.html";
const SHELL_URLS = ["/", "/index.html", "/manifest.json", "/favicon.svg", "/robots.txt", "/sitemap.xml", OFFLINE_URL];

const OPERATIONAL_PATHS = new Set(["/healthz", "/readyz", "/releasez"]);

function isOperationalPath(pathname) {
  return OPERATIONAL_PATHS.has(pathname) || pathname.startsWith("/ops/");
}

function isCacheableResponse(response) {
  // Cache Storage is shared across sessions for this origin. Never persist a response
  // that the server explicitly marks private or requiring network revalidation.
  const policy = response.headers?.get?.("Cache-Control") || "";
  return response.ok && !/(?:^|,)\s*(?:private|no-store|no-cache)\b/i.test(policy);
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    for (const url of SHELL_URLS) {
      let response;
      try {
        response = await fetch(url, { cache: "reload" });
      } catch {
        // Optional shell resources must not make the safe recovery page unavailable.
        if (url === OFFLINE_URL) throw new Error("Offline recovery page could not be fetched");
        continue;
      }
      if (!isCacheableResponse(response)) {
        // Without the offline recovery page we cannot guarantee safe fallback.
        if (url === OFFLINE_URL) throw new Error("Offline recovery page cannot be cached");
        continue;
      }
      await cache.put(url, response);
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).map((name) => caches.delete(name)))));
  self.clients.claim();
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "CLEAR_CACHE") {
    event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX)).map((name) => caches.delete(name)))));
  }
  if (event.data?.type === "GET_CACHE_VERSION") {
    event.ports?.[0]?.postMessage({ cacheName: CACHE_NAME });
  }
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  const isDevelopmentModule = url.pathname.startsWith("/@") || url.pathname.startsWith("/src/") || url.pathname.includes("/node_modules/");
  const excluded = request.method !== "GET" || url.origin !== self.location.origin || isDevelopmentModule || url.pathname.startsWith("/api/") || request.headers?.has?.("Authorization") === true || isOperationalPath(url.pathname) || url.pathname.includes("reconciliation") || url.pathname.toLowerCase().includes("staging");
  if (excluded) {
    event.respondWith(fetch(request));
    return;
  }

  const network = fetch(request);
  // Clone before returning the response body and keep the worker alive through the write.
  event.waitUntil(network.then((response) => {
    if (!isCacheableResponse(response)) {
      // A resource can change from public to private after an earlier visit.
      // Remove its old copy instead of leaving stale data available offline.
      return caches.open(CACHE_NAME).then((cache) => cache.delete(request));
    }
    const copy = response.clone();
    return caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
  }).catch(() => undefined));

  if (request.mode === "navigate") {
    event.respondWith(network.catch(() => caches.match(request, { cacheName: CACHE_NAME }).then((cached) => cached || caches.match("/", { cacheName: CACHE_NAME }).then((shell) => shell || caches.match(OFFLINE_URL, { cacheName: CACHE_NAME })))));
    return;
  }

  // A cached public response must not outrank a newer private/no-store response.
  // Network first still permits offline recovery from this worker-owned cache.
  event.respondWith(network.catch(() => caches.match(request, { cacheName: CACHE_NAME })));
});
