// Filtre du précache du service worker (option manifestTransforms d'InjectManifest, branchée dans craco.config.js).
// Ne précache que le strict nécessaire à l'ouverture du site :
//   - index.html ;
//   - fichiers du point d'entrée « main » (runtime, bundle principal et ses chunks initiaux, CSS principale)
//     et les médias qu'ils référencent.
// Les chunks chargés à la demande (statistiques / recharts…) ne sont PAS précachés : ils sont mis en cache
// à la première utilisation par la route « static-chunks » de src/service-worker.js.
// Les fichiers de public/ (manifest, icônes, scripts de démarrage) ne passent pas par webpack : voir
// PUBLIC_WARMUP dans src/service-worker.js.

const strip = (url) => String(url).replace(/^\.?\//, '');

// entries : [{ url, revision, size }] ; keep : noms de fichiers (sans « / » initial) à conserver ;
// chunkFiles : tous les fichiers produits par un chunk (initial ou à la demande).
function filterPrecacheEntries(entries, { keep, chunkFiles, entryName = 'index.html' }) {
  return entries.filter(({ url }) => {
    const f = strip(url);
    if (f === entryName) return true;
    if (keep.has(f)) return true;
    // Fichier hors chunk (ex. favicon importé par l'index) : conservé s'il n'appartient à aucun chunk
    return !chunkFiles.has(f) && !/^static\/(js|css)\//.test(f);
  });
}

// Fichiers du point d'entrée (chunks initiaux) d'après la compilation webpack
function entrypointFiles(compilation, name = 'main') {
  const keep = new Set();
  const ep = compilation.entrypoints.get(name);
  if (ep) {
    for (const chunk of ep.chunks) {
      for (const f of chunk.files) keep.add(f);
      for (const f of chunk.auxiliaryFiles || []) keep.add(f);
    }
  }
  const chunkFiles = new Set();
  for (const chunk of compilation.chunks) {
    for (const f of chunk.files) chunkFiles.add(f);
    for (const f of chunk.auxiliaryFiles || []) chunkFiles.add(f);
  }
  return { keep, chunkFiles };
}

// Transform Workbox : (manifestEntries, compilation) -> { manifest, warnings }
function precacheTransform(entries, compilation) {
  if (!compilation) return { manifest: entries, warnings: [] };
  const sets = entrypointFiles(compilation);
  if (!sets.keep.size) {
    return { manifest: entries, warnings: ['precacheFilter : point d\'entrée « main » introuvable, précache complet conservé.'] };
  }
  return { manifest: filterPrecacheEntries(entries, sets), warnings: [] };
}

module.exports = { filterPrecacheEntries, entrypointFiles, precacheTransform };
