// Règles de routage du service worker (fonctions pures, testées dans __tests__/swRules.test.js).
// Principe : le service worker ne gère QUE des fichiers statiques du site (même origine).
// Tout le reste — en particulier Supabase (REST, Auth, Functions, Storage) — n'est jamais intercepté :
// la requête part directement sur le réseau (network-only), sans aucune mise en cache de jetons ni de données.

const toUrl = (url) => (url instanceof URL ? url : new URL(String(url)));

// API Supabase (projet hébergé *.supabase.co / *.supabase.in)
export function isSupabaseUrl(url) {
  const { hostname } = toUrl(url);
  return /(^|\.)supabase\.(co|in)$/i.test(hostname);
}

export const isSameOrigin = (url, origin) => toUrl(url).origin === origin;

// Le service worker ne touche jamais à une requête qui n'est pas un GET de même origine.
export function shouldBypass({ url, method = 'GET' }, origin) {
  return method !== 'GET' || isSupabaseUrl(url) || !isSameOrigin(url, origin);
}

// Navigation vers une route de l'application (/, /calculateur-ca, /calculateur-ca/stats…) :
// servie depuis index.html en cache. Exclut les fichiers (robots.txt, 404.html, sitemap.xml…).
export function isAppNavigation({ url, mode, method = 'GET' }, origin) {
  if (mode !== 'navigate' || shouldBypass({ url, method }, origin)) return false;
  const { pathname } = toUrl(url);
  if (pathname.startsWith('/_') || pathname.startsWith('/static/')) return false;
  return !/\/[^/?]+\.[^/]+$/.test(pathname);
}

// Fichiers de public/ mis en cache à l'installation du service worker (ouverture de l'appli installée)
export const PUBLIC_WARMUP = [
  '/manifest.webmanifest',
  '/favicon.svg',
  '/apple-touch-icon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-192.png',
  '/icons/icon-maskable-512.png',
  '/theme-init.js',
  '/spa-redirect.js',
];

// Scripts de démarrage de public/ (chargés dans <head>) : liste fermée, jamais /service-worker.js
const BOOT_SCRIPTS = new Set(['/theme-init.js', '/spa-redirect.js']);

// Fichiers statiques de public/ (icônes, favicon, manifest, scripts de démarrage) : mis en cache, rafraîchis en arrière-plan.
export function isPublicStaticAsset({ url, method = 'GET' }, origin) {
  if (shouldBypass({ url, method }, origin)) return false;
  const { pathname } = toUrl(url);
  return /\.(png|svg|ico|webmanifest)$/i.test(pathname) || BOOT_SCRIPTS.has(pathname);
}

// Fichiers du build (noms hachés, contenu immuable) chargés à la demande : /static/js|css|media/…
// Ceux du précache sont servis avant par precacheAndRoute ; les autres (chunks lazy) passent ici.
export function isLazyStaticAsset({ url, method = 'GET' }, origin) {
  if (shouldBypass({ url, method }, origin)) return false;
  const { pathname } = toUrl(url);
  return /^\/static\/(js|css|media)\/[^/]+$/.test(pathname) && !/\.map$/i.test(pathname);
}

// Seules les réponses 200 « normales » (même origine) sont mises en cache : ni 404.html, ni redirection, ni opaque.
export const isCacheableResponse = (res) => Boolean(res) && res.status === 200 && (!res.type || res.type === 'basic' || res.type === 'default');
