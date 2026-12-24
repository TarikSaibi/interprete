// Enregistrement du service worker + détection d'une nouvelle version (bandeau « Recharger »).
// Uniquement en production : avec `npm start` (NODE_ENV=development) rien n'est enregistré.

const UPDATE_INTERVAL_MS = 60 * 60 * 1000; // vérification horaire (appli installée laissée ouverte)

let waitingWorker = null;
const listeners = new Set();

// État du module (un seul par onglet) :
//   reloaded          : la page a déjà été rechargée (jamais deux rechargements) ;
//   updateRequested   : l'utilisateur a cliqué « Recharger » dans CET onglet ;
//   controllerChanged : le nouveau service worker contrôle déjà la page (activé depuis un autre onglet) ;
//   listening         : écouteur controllerchange déjà posé (une seule fois).
let reloaded = false;
let updateRequested = false;
let controllerChanged = false;
let listening = false;
let reloadPage = () => window.location.reload();

function reloadOnce(reload = reloadPage) {
  if (reloaded) return;
  reloaded = true;
  reload();
}

// Posé dès qu'une mise à jour est signalée : avec 2 onglets, le worker peut être activé par l'autre onglet ;
// on mémorise alors le changement de contrôleur pour que « Recharger » recharge immédiatement ici.
function listenControllerChange(nav) {
  if (listening || typeof nav?.serviceWorker?.addEventListener !== 'function') return;
  listening = true;
  nav.serviceWorker.addEventListener('controllerchange', () => {
    controllerChanged = true;
    if (updateRequested) reloadOnce(); // pas de rechargement sans action de l'utilisateur dans cet onglet
  });
}

function notify(worker, nav) {
  waitingWorker = worker;
  listenControllerChange(nav);
  listeners.forEach((cb) => cb(worker));
}

// Abonnement au signal « nouvelle version en attente » ; renvoie la fonction de désabonnement.
// Le callback reçoit le worker en attente (un nouveau worker = une nouvelle version).
export function onUpdateAvailable(cb) {
  listeners.add(cb);
  if (waitingWorker) cb(waitingWorker);
  return () => listeners.delete(cb);
}

// Action utilisateur « Recharger » : active le nouveau service worker puis recharge la page quand il a pris
// le contrôle (une seule fois). Recharge tout de suite si ce worker est déjà actif (activé depuis un autre
// onglet), devenu obsolète, ou si le contrôleur a déjà changé : aucun controllerchange n'arriverait.
export function applyUpdate({ nav = typeof navigator !== 'undefined' ? navigator : undefined, reload = () => window.location.reload() } = {}) {
  reloadPage = reload;
  const worker = waitingWorker;
  if (!worker || controllerChanged || worker.state === 'activated' || worker.state === 'redundant') {
    reloadOnce(reload);
    return;
  }
  listenControllerChange(nav);
  updateRequested = true;
  worker.postMessage({ type: 'SKIP_WAITING' });
}

// Suit une registration : signale un worker déjà en attente ou un nouveau worker installé.
export function watchRegistration(reg, nav) {
  if (reg.waiting && nav.serviceWorker.controller) notify(reg.waiting, nav);
  reg.addEventListener('updatefound', () => {
    const installing = reg.installing;
    if (!installing) return;
    installing.addEventListener('statechange', () => {
      // controller présent = mise à jour (et non première installation)
      if (installing.state === 'installed' && nav.serviceWorker.controller) notify(installing, nav);
    });
  });
}

export function registerServiceWorker({
  env = process.env.NODE_ENV,
  publicUrl = process.env.PUBLIC_URL || '',
  nav = typeof navigator !== 'undefined' ? navigator : undefined,
  win = typeof window !== 'undefined' ? window : undefined,
  doc = typeof document !== 'undefined' ? document : undefined,
} = {}) {
  if (env !== 'production' || !nav || !('serviceWorker' in nav) || !win) return false;
  const register = async () => {
    try {
      const reg = await nav.serviceWorker.register(`${publicUrl}/service-worker.js`);
      watchRegistration(reg, nav);
      const check = () => reg.update().catch(() => {});
      win.setInterval(check, UPDATE_INTERVAL_MS);
      doc?.addEventListener('visibilitychange', () => {
        if (doc.visibilityState === 'visible') check();
      });
    } catch {
      /* navigateur sans service worker exploitable : le site fonctionne normalement */
    }
  };
  if (doc?.readyState === 'complete') register();
  else win.addEventListener('load', register);
  return true;
}

// Réservé aux tests
export function __resetForTests() {
  waitingWorker = null;
  listeners.clear();
  reloaded = false;
  updateRequested = false;
  controllerChanged = false;
  listening = false;
  reloadPage = () => window.location.reload();
}
