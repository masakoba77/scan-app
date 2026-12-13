// オフライン対応のサービスワーカー。
//  - アプリ本体（同一オリジン）: ネットワーク優先。失敗時はキャッシュを使う（更新が反映される）
//  - 文字認識の CDN ファイル（cdn.jsdelivr.net）: キャッシュ優先。版が固定されているため安全
// 注意: サービスワーカーは http(s) の配信でのみ動く（file:// では動かない）。

const CACHE_NAME = "scan-app-v1";
const APP_SHELL = [
  "./",
  "index.html",
  "styles.css",
  "app.js",
  "xlsx.js",
  "enhance.js",
  "detect.js",
  "warp.js",
  "ocr.js",
];
const CDN_HOST = "cdn.jsdelivr.net";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL.map((p) => new URL(p, self.location).href)))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// CDN の応答は取得モード（cors / no-cors）ごとに別の鍵で保存する。
// 同じURLでも、no-cors の読み込みに cors の応答を返すと失敗するため。
function cdnKey(req) {
  const u = new URL(req.url);
  u.searchParams.set("__mode", req.mode);
  return new Request(u.href);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const isApp = url.origin === self.location.origin;
  const isCdn = url.hostname === CDN_HOST;
  if (!isApp && !isCdn) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      if (isCdn) {
        const key = cdnKey(req);
        const cached = await cache.match(key);
        if (cached) return cached;
        const res = await fetch(req);
        // 不透明レスポンス（no-cors の script 読み込み）も保存する
        if (res.ok || res.type === "opaque") cache.put(key, res.clone());
        return res;
      }

      // アプリ本体: ネットワーク優先。オフライン時はキャッシュ（事前保存分を含む）
      try {
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch (err) {
        const cached = await cache.match(req);
        if (cached) return cached;
        throw err;
      }
    })
  );
});
