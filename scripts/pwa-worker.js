/* The build replaces the tokens below; this file is never registered in development. */
const VERSION = __CACHE_VERSION__;
const FILES = __PRECACHE_FILES__;
const OCR_VERSION = __OCR_VERSION__;
const OCR_FILES = __OCR_FILES__;
const PREFIX = `rhine-lab:${new URL(self.registration.scope).pathname}:`;
const CACHE = PREFIX + VERSION;
// 识图引擎与模型不在安装时下载：第一次联网识图时按需缓存，之后离线也能识图。
const OCR_CACHE = `${PREFIX}ocr:${OCR_VERSION}`;
// 记录哪些旧版本缓存还被旧页面使用（Service Worker 随时可能被回收，所以存在缓存里而不是内存里）。
const META_CACHE = `${PREFIX}meta`;
const META_KEY = new URL("__rhine-legacy.json", self.registration.scope).href;
const urls = FILES.map(path => new URL(path, self.registration.scope).href);
const allowed = new Set(urls);
const ocrAllowed = new Set(OCR_FILES.map(path => new URL(path, self.registration.scope).href));
const index = new URL("index.html", self.registration.scope).href;
// 旧页面延迟加载的资源（旧版脚本、模型、字体等）可以从旧版本缓存里取。
const ASSET_PATH = /\/(assets|vendor|images|fonts|archives|audio|icons)\//;

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE);
      // Limit connections so a complete font family does not flood the page.
      // Keep successful files private until every resource is present; failure
      // still deletes this entire release and leaves the active release intact.
      let next = 0;
      const workers = Array.from({ length: 6 }, async () => {
        while (next < urls.length) {
          const url = urls[next++];
          const immutable = /\/fonts\/misans-webfont-4\.3\.1\//.test(url) || /\/assets\/archive-(cassette|assembly)\.[a-f0-9]{16}\.glb$/.test(url);
          if (url === index) {
            // Pages redirects index.html to the directory URL. Keep the release's
            // cache key, but fetch the canonical page without a followed redirect.
            const response = await fetch(new Request(self.registration.scope, { cache: "no-cache" }));
            if (!response.ok) throw new Error(`Homepage download failed: ${response.status}`);
            await cache.put(url, response);
          } else {
            await cache.add(new Request(url, { cache: immutable ? "default" : "no-cache" }));
          }
        }
      });
      const results = await Promise.allSettled(workers);
      const failure = results.find(result => result.status === "rejected");
      if (failure) throw failure.reason;
    } catch (error) {
      await caches.delete(CACHE);
      throw error;
    }
  })());
});

async function readLegacy() {
  const response = await (await caches.open(META_CACHE)).match(META_KEY);
  return response ? response.json() : { caches: [], clients: [] };
}

async function writeLegacy(legacy) {
  const meta = await caches.open(META_CACHE);
  if (!legacy.caches.length) await meta.delete(META_KEY);
  else await meta.put(META_KEY, new Response(JSON.stringify(legacy), { headers: { "Content-Type": "application/json" } }));
}

/** 旧页面全部关闭或刷新后，删除它们用的旧版本缓存。 */
async function cleanupLegacy() {
  const legacy = await readLegacy();
  if (!legacy.caches.length) return;
  const alive = new Set((await self.clients.matchAll({ type: "window", includeUncontrolled: true })).map(client => client.id));
  const clients = legacy.clients.filter(id => alive.has(id));
  if (clients.length) {
    if (clients.length !== legacy.clients.length) await writeLegacy({ caches: legacy.caches, clients });
    return;
  }
  for (const key of legacy.caches) if (key !== CACHE && key !== OCR_CACHE) await caches.delete(key);
  await writeLegacy({ caches: [], clients: [] });
}

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    // 新版本接管所有页面，但不立即删除旧版本缓存：其他还开着的旧页面可能还要加载旧版资源。
    // 记下此刻已打开的页面，它们都关闭或刷新后，再删除旧缓存。
    const previous = await readLegacy();
    const stale = (await caches.keys()).filter(key => key.startsWith(PREFIX) && key !== CACHE && key !== OCR_CACHE && key !== META_CACHE);
    const open = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).map(client => client.id);
    await writeLegacy({
      caches: [...new Set([...previous.caches, ...stale])],
      clients: [...new Set([...previous.clients, ...open])],
    });
    await self.clients.claim();
    await cleanupLegacy();
  })());
});

self.addEventListener("message", event => {
  if (event.data?.type === "RHINE_APPLY_UPDATE") event.waitUntil(self.skipWaiting());
  // 页面载入完成后会发这条消息：此时刷新前的旧页面已经退出，可以判断旧版本缓存还有没有人用。
  if (event.data?.type === "RHINE_CLIENT_READY") event.waitUntil(cleanupLegacy());
});

/** 先查当前版本，再查仍保留的旧版本缓存（只查本站的缓存）。 */
async function matchOwnCaches(key) {
  const current = await (await caches.open(CACHE)).match(key);
  if (current) return current;
  for (const name of await caches.keys()) {
    if (!name.startsWith(PREFIX) || name === CACHE || name === META_CACHE) continue;
    const hit = await (await caches.open(name)).match(key);
    if (hit) return hit;
  }
  return undefined;
}

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  url.search = "";
  url.hash = "";
  const navigation = event.request.mode === "navigate" &&
    (url.href === self.registration.scope || url.href === index);
  const key = navigation ? index : url.href;
  if (event.request.mode === "navigate") event.waitUntil(cleanupLegacy());

  if (ocrAllowed.has(key)) {
    // 同一路径的识图资源可能已更新。只复用当前版本的缓存，并用版本号区分联网请求。
    event.respondWith((async () => {
      const cache = await caches.open(OCR_CACHE);
      const cached = await cache.match(key);
      if (cached) return cached;
      const download = new URL(event.request.url);
      download.searchParams.set("rhine-ocr", OCR_VERSION);
      const response = await fetch(download, { cache: "reload", signal: event.request.signal });
      if (response.status === 200 && response.type === "basic") event.waitUntil(cache.put(key, response.clone()));
      return response;
    })());
    return;
  }

  if (!allowed.has(key)) {
    // 不在当前版本清单里的资源：可能是旧页面延迟加载的旧版文件，先查旧版本缓存，没有再联网。
    if (!ASSET_PATH.test(url.pathname)) return;
    event.respondWith((async () => (await matchOwnCaches(key)) ?? fetch(event.request))());
    return;
  }

  event.respondWith((async () => {
    // HTML, hashed bundles and stable model URLs come from the same release.
    // A new release stays waiting until the user chooses to restart or exits.
    const cached = await matchOwnCaches(key);
    // A navigation uses redirect: manual and cannot consume a response whose
    // URL list contains a followed redirect (including older cached releases).
    if (navigation && cached?.redirected) {
      return new Response(cached.body, {
        status: cached.status,
        statusText: cached.statusText,
        headers: cached.headers,
      });
    }
    return cached ?? fetch(event.request);
  })());
});
