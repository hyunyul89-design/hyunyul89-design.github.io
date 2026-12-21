/* AP AI 오피스 · service worker (PWA) · v13
   - 캐시 키 apao-v13: 설치 즉시 skipWaiting, 활성화 즉시 clients.claim, 구버전 캐시 자동 삭제
   - HTML·JS·CSS 는 네트워크 우선(실패 시 캐시), 이미지·아이콘은 캐시 우선(없으면 네트워크)
   - 모바일 PWA 홈 화면 바로가기에서도 새로고침/재실행 시 구버전 캐시가 남지 않는다. */
const CACHE = 'apao-v13';
const CORE = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './playbook.js',
  './board.html',
  './board.css?v=13',
  './board.js?v=13',
  './board-manifest.webmanifest',
  './manifest.webmanifest',
  './assets/office-hero.jpg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/clay-muse.webp',
  './assets/clay-pickle.webp',
  './assets/clay-instinct.webp'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.all(CORE.map((u) => cache.add(u).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isFreshFirst(req, url) {
  if (req.mode === 'navigate') return true;
  if (url.pathname.endsWith('.html')) return true;
  if (url.pathname.endsWith('.js') || url.pathname.endsWith('.css')) return true;
  if (url.pathname.endsWith('.webmanifest')) return true;
  return false;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Apps Script 등 외부 요청은 건드리지 않음

  // HTML · JS · CSS · 매니페스트: 네트워크 우선 → 성공 시 캐시 갱신, 실패 시 캐시 폴백
  if (isFreshFirst(req, url) || req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: false })
          .then((hit) => hit || caches.match(url.pathname).then((h2) => h2 || caches.match('./board.html'))))
    );
    return;
  }

  // 이미지·아이콘 등 정적 자산: 캐시 우선 → 없으면 네트워크 후 캐시
  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
