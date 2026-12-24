// Échec de chargement d'un morceau de code (chunk) chargé à la demande (React.lazy).
// Cas typique : après un déploiement, l'ancien index.html référence un chunk supprimé ; GitHub Pages
// renvoie alors 404.html (HTML, statut 404) -> webpack lève une ChunkLoadError.
// Remède : recharger la page (nouvelle version). Un seul rechargement AUTOMATIQUE par session d'onglet,
// mémorisé en sessionStorage, pour ne jamais boucler si le chunk reste introuvable.

export const CHUNK_RELOAD_KEY = 'chunk-reload-done';

export function isChunkLoadError(error) {
  if (!error) return false;
  const name = String(error.name || '');
  const msg = String(error.message || error);
  return (
    name === 'ChunkLoadError' ||
    /Loading (CSS )?chunk [\w-]+ failed/i.test(msg) ||
    /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i.test(msg)
  );
}

const safeSession = () => {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
};

// true (et mémorise le rechargement) si aucun rechargement automatique n'a encore eu lieu ;
// false si déjà fait OU si le stockage est indisponible (dans le doute : pas de rechargement automatique).
export function claimAutoReload(storage = safeSession()) {
  try {
    if (!storage || storage.getItem(CHUNK_RELOAD_KEY)) return false;
    storage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    return true;
  } catch {
    return false;
  }
}

// Page chargée avec succès : un futur déploiement pourra de nouveau déclencher UN rechargement automatique.
export function clearAutoReload(storage = safeSession()) {
  try {
    storage?.removeItem(CHUNK_RELOAD_KEY);
  } catch {
    /* stockage indisponible */
  }
}
