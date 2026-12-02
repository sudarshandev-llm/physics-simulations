/**
 * sw.js — Offline-first Service Worker for the Physics Interactive Lab monorepo.
 * Uses relative asset paths resolved against registration scope so it works at root or subpath.
 */

const CACHE_NAME = 'physics-lab-v29';

const RELATIVE_ASSETS = [
  './',
  './favicon.svg',
  './shared/css/theme.css',
  './shared/css/layout.css',
  './shared/css/seo.css',
  './shared/js/integrator.js',
  './shared/js/simLoop.js',
  './shared/js/graph.js',
  './shared/js/barChart.js',
  './shared/js/vectors.js',
  './shared/js/vectorHandles.js',
  './shared/js/controls.js',
  './shared/js/urlState.js',
  './shared/js/projector.js',
  './shared/js/recorder.js',
  './shared/js/smartboard.js',
  './shared/js/labStudio.js',
  './shared/js/format.js',
  './shared/vendor/three.module.min.js',
  './shared/vendor/OrbitControls.js',
  './shared/assets/earth/earth_day_4k.jpg',
  './shared/assets/earth/earth_night.png',
  './shared/assets/earth/earth_specular.jpg',
  './shared/assets/earth/earth_normal.jpg',
  './shared/assets/earth/earth_clouds.png',
  './sites/gravity/',
  './sites/gravity/sims/orbits/',
  './sites/gravity/sims/orbits/orbits.js',
  './sites/gravity/sims/orbits/orbits3d.js',
  './sites/gravity/sims/orbits/orbits.css',
  './sites/mechanics/',
  './sites/mechanics/sims/vertical-circle/',
  './sites/mechanics/sims/vertical-circle/vertical-circle.js',
  './sites/mechanics/sims/vertical-circle/vertical-circle.css',
  './sites/mechanics/sims/collisions-1d/',
  './sites/mechanics/sims/collisions-1d/collisions-1d.js',
  './sites/mechanics/sims/collisions-1d/collisions-1d.css',
  './sites/mechanics/sims/collisions-1d/customCollisions.js',
  './sites/mechanics/sims/collisions-1d/demoPlayer.js',
  './sites/mechanics/sims/vectors/',
  './sites/mechanics/sims/vectors/vectors-sim.js',
  './sites/mechanics/sims/vectors/customVectors.js',
  './sites/mechanics/sims/vectors/demoPlayer.js',
  './sites/mechanics/sims/vectors/vectors-sim.css',
  './sites/mechanics/sims/atwood/',
  './sites/mechanics/sims/atwood/atwood.js',
  './sites/mechanics/sims/atwood/customAtwood.js',
  './sites/mechanics/sims/atwood/demoPlayer.js',
  './sites/mechanics/sims/atwood/atwood.css',
  './sites/mechanics/sims/projectile/',
  './sites/mechanics/sims/projectile/projectile.js',
  './sites/mechanics/sims/projectile/customProjectile.js',
  './sites/mechanics/sims/projectile/demoPlayer.js',
  './sites/mechanics/sims/projectile/projectile.css',
  './sites/mechanics/sims/incline/',
  './sites/mechanics/sims/incline/incline.js',
  './sites/mechanics/sims/incline/customIncline.js',
  './sites/mechanics/sims/incline/demoPlayer.js',
  './sites/mechanics/sims/incline/incline.css',
  './shared/vendor/three.module.min.js',
  './shared/vendor/OrbitControls.js',
  './shared/assets/earth/earth_day_4k.jpg',
  './shared/assets/earth/earth_night.png',
  './shared/assets/earth/earth_specular.jpg',
  './shared/assets/earth/earth_normal.jpg',
  './shared/assets/earth/earth_clouds.png',
  './sites/gravity/',
  './sites/gravity/sims/orbits/',
  './sites/gravity/sims/orbits/orbits.js',
  './sites/gravity/sims/orbits/orbits.css',
  './sites/gravity/sims/orbits/orbits3d.js',
  './tests/energy.test.html',
  './tests/collisions.test.html',
  './tests/orbits.test.html'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      const urls = RELATIVE_ASSETS.map((path) => new URL(path, self.registration.scope).href);
      return cache.addAll(urls);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Network-first with cache fallback (ignoring query string so shared URLs work offline)
  event.respondWith(
    fetch(req)
      .then((networkRes) => {
        if (networkRes && networkRes.ok) {
          const clone = networkRes.clone();
          const cacheKey = req.mode === 'navigate' ? url.origin + url.pathname : req;
          caches.open(CACHE_NAME).then((cache) => cache.put(cacheKey, clone)).catch(() => {});
        }
        return networkRes;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: true }).then((cached) => {
          if (cached) return cached;
          if (url.pathname.endsWith('/index.html')) {
            const dirUrl = url.origin + url.pathname.slice(0, -'index.html'.length);
            return caches.match(dirUrl).then((dirCached) => dirCached || Response.error());
          }
          if (req.mode === 'navigate') {
            return caches.match(new URL('./', self.registration.scope).href);
          }
          return Response.error();
        })
      )
  );
});
