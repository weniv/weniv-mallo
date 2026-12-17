// 인터넷이 느리거나 끊겨도 화면은 열리게 화면 파일만 간직한다. 새 파일이 있으면 늘 새 것을 쓴다. 오간 말(/v1/)은 간직하지 않는다.
const CACHE = "mallo-1";
const SHELL = ["/", "/style.css", "/seal.js", "/link.js", "/voice.js", "/recorder.js", "/app.js", "/manifest.webmanifest", "/icons/192.png", "/fonts/Pretendard-subset.woff2"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/v1/")) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(url.pathname, copy)));
        }
        return response;
      })
      .catch(async () => (await caches.match(url.pathname)) || Response.error()),
  );
});
