/* Офлайн-режим приложения-справочника (PWA).
   scripts/pwa.py подставляет версию сборки и список файлов: при новой версии данных
   кэш заменяется целиком, старый удаляется. */
const CACHE = 'onco-handbook-9e6366380757';
const FILES = ["./", "data.json", "dosecalc.js", "icon-180.png", "icon-192.png", "icon-512.png", "index.html", "manifest.webmanifest"];
const FONTS = 'onco-handbook-fonts';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== FONTS).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // шрифты Google: из кэша, если уже скачаны; без них работают системные шрифты
  if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    e.respondWith(caches.open(FONTS).then(c => c.match(req).then(hit => hit ||
      fetch(req).then(r => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }))));
    return;
  }
  if (url.origin !== location.origin) return;
  // файлы приложения: сначала кэш (работает без сети), обновление — через новую версию sw.js
  e.respondWith(caches.open(CACHE).then(c =>
    c.match(req, { ignoreSearch: true }).then(hit => hit ||
      (req.mode === 'navigate' ? c.match('./') : null)).then(hit => hit || fetch(req))));
});
