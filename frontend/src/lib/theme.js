// Thème clair / sombre : préférence « system » (défaut), « light » ou « dark », mémorisée en localStorage.
// Le script public/theme-init.js (chargé de façon synchrone dans <head>) applique la même logique AVANT le rendu (pas de flash blanc) :
// garder THEME_KEY et THEME_COLORS synchronisés avec ce fichier.

export const THEME_KEY = 'theme';
export const THEME_PREFS = ['system', 'light', 'dark'];
export const THEME_LABELS = { system: 'Système', light: 'Clair', dark: 'Sombre' };
// Couleur de la barre du navigateur / de l'appli installée (<meta name="theme-color">)
export const THEME_COLORS = { light: '#0A192F', dark: '#0B1120' };

const safeStorage = () => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null; // accès refusé (navigation privée, cookies bloqués…)
  }
};

export function readThemePref(storage = safeStorage()) {
  try {
    const v = storage?.getItem(THEME_KEY);
    return THEME_PREFS.includes(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

export function writeThemePref(pref, storage = safeStorage()) {
  try {
    if (pref === 'system') storage?.removeItem(THEME_KEY);
    else storage?.setItem(THEME_KEY, pref);
  } catch {
    /* stockage indisponible : préférence gardée pour la session en cours seulement */
  }
}

export const resolveTheme = (pref, systemDark) => (pref === 'system' ? (systemDark ? 'dark' : 'light') : pref);

const darkQuery = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

export const systemPrefersDark = () => Boolean(darkQuery()?.matches);

export function applyTheme(resolved, doc = typeof document !== 'undefined' ? document : null) {
  if (!doc) return;
  const root = doc.documentElement;
  root.classList.toggle('dark', resolved === 'dark');
  root.style.colorScheme = resolved;
  doc.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', THEME_COLORS[resolved]));
}

// ---- Store partagé (useSyncExternalStore) : tous les sélecteurs restent synchronisés ----
let pref = null;
const listeners = new Set();
let synced = false;

const snapshot = () => {
  if (pref === null) pref = readThemePref();
  return `${pref}:${resolveTheme(pref, systemPrefersDark())}`;
};

const emit = () => {
  const [, resolved] = snapshot().split(':');
  applyTheme(resolved);
  listeners.forEach((l) => l());
};

// Suivi du thème système (mode « Système ») et des autres onglets : écouteurs attachés UNE fois, au chargement
// du module (importé par App via l'en-tête), jamais détachés -> l'OS est suivi sur toutes les pages, même
// sans sélecteur de thème monté. Idempotent ; rappelé par subscribeTheme si matchMedia n'existait pas encore.
export function startThemeSync(win = typeof window !== 'undefined' ? window : null) {
  if (synced || !win) return false;
  const mq = typeof win.matchMedia === 'function' ? win.matchMedia('(prefers-color-scheme: dark)') : null;
  if (!mq) return false;
  synced = true;
  const onSystem = () => emit();
  if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onSystem);
  else mq.addListener?.(onSystem); // Safari < 14
  win.addEventListener('storage', (e) => {
    if (e.key === THEME_KEY || e.key === null) {
      pref = readThemePref();
      emit();
    }
  });
  return true;
}

export function subscribeTheme(listener) {
  listeners.add(listener);
  startThemeSync();
  return () => listeners.delete(listener);
}

export const getThemeSnapshot = snapshot;

export function setThemePref(next) {
  if (!THEME_PREFS.includes(next)) return;
  pref = next;
  writeThemePref(next);
  emit();
}

// Réservé aux tests
export function __resetThemeForTests() {
  pref = null;
}

startThemeSync();
