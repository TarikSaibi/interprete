/* eslint-disable no-restricted-globals */
// Service worker (PWA étape 1 : application installable, pas de saisie hors-ligne).
// Compilé uniquement par `npm run build` (InjectManifest de CRA 5) : jamais actif avec `npm start`.
//
// - Précache MINIMAL (self.__WB_MANIFEST filtré par config/precacheFilter.js) : index.html, bundle principal
//   (runtime + chunks initiaux) et CSS principale. Manifest, icônes et scripts de démarrage de public/ :
//   mis en cache à l'installation (PUBLIC_WARMUP), puis rafraîchis en arrière-plan.
// - Chunks chargés à la demande (statistiques / recharts…) : cache runtime à la première utilisation
//   (même origine, GET, réponses 200 uniquement ; noms hachés = contenu immuable).
// - Navigation vers une route de l'appli -> index.html en cache (équivalent du mécanisme 404.html de GitHub Pages).
// - Supabase et toute requête d'une autre origine ou non-GET : jamais interceptées (network-only, rien en cache).
// - Nouvelle version : le nouveau service worker attend ; il ne s'active (skipWaiting) que lorsque
//   l'utilisateur clique « Recharger » dans le bandeau (message SKIP_WAITING).
import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst, StaleWhileRevalidate } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { PUBLIC_WARMUP, isAppNavigation, isCacheableResponse, isLazyStaticAsset, isPublicStaticAsset } from './lib/swRules';

clientsClaim();
cleanupOutdatedCaches();

precacheAndRoute(self.__WB_MANIFEST);

const origin = self.location.origin;
const PUBLIC_CACHE = 'static-public';

// Ne stocke que les réponses 200 de même origine (jamais une page 404.html servie à la place d'un chunk supprimé)
const only200 = { cacheWillUpdate: async ({ response }) => (isCacheableResponse(response) ? response : null) };

// Routes de l'appli (/, /calculateur-ca, /calculateur-ca/stats…) -> index.html précaché
registerRoute(
  ({ request, url }) => isAppNavigation({ url, mode: request.mode, method: request.method }, origin),
  createHandlerBoundToURL(`${process.env.PUBLIC_URL}/index.html`),
);

// Chunks JS / CSS / médias non précachés (pages chargées à la demande)
registerRoute(
  ({ request, url }) => isLazyStaticAsset({ url, method: request.method }, origin),
  new CacheFirst({
    cacheName: 'static-chunks',
    plugins: [only200, new ExpirationPlugin({ maxEntries: 60, maxAgeSeconds: 30 * 24 * 60 * 60 })],
  }),
);

registerRoute(
  ({ request, url }) => isPublicStaticAsset({ url, method: request.method }, origin),
  new StaleWhileRevalidate({
    cacheName: PUBLIC_CACHE,
    plugins: [only200, new ExpirationPlugin({ maxEntries: 30 })],
  }),
);

// Manifest / icônes / scripts de démarrage : en cache dès l'installation (un échec n'empêche pas l'installation)
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(PUBLIC_CACHE).then((cache) =>
      Promise.all(
        PUBLIC_WARMUP.map((p) =>
          fetch(`${process.env.PUBLIC_URL}${p}`, { cache: 'no-cache' })
            .then((res) => (isCacheableResponse(res) ? cache.put(`${process.env.PUBLIC_URL}${p}`, res) : null))
            .catch(() => null),
        ),
      ),
    ),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});
