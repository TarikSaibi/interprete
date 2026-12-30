// Échec de chargement d'une page lazy (ChunkLoadError après un déploiement) : message FR + bouton « Recharger »,
// un seul rechargement automatique (mémorisé en sessionStorage, stockage indisponible toléré).
const React = require('react');
const { act } = require('react');
const { createRoot } = require('react-dom/client');
const { ChunkErrorBoundary, ChunkLoaded } = require('@/components/ChunkErrorBoundary');
const { CHUNK_RELOAD_KEY, isChunkLoadError, claimAutoReload, clearAutoReload } = require('@/lib/chunkReload');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const chunkError = () => Object.assign(new Error('Loading chunk 195 failed.\n(error: https://x/static/js/195.abc.chunk.js)'), { name: 'ChunkLoadError' });
const Boom = ({ error }) => {
  throw error;
};

let container;
let root;
let consoleError;
beforeEach(() => {
  sessionStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  consoleError = jest.spyOn(console, 'error').mockImplementation(() => {}); // erreurs attendues (React les journalise)
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  consoleError.mockRestore();
});

describe('détection', () => {
  test('ChunkLoadError webpack, CSS et import dynamique reconnus ; autres erreurs non', () => {
    expect(isChunkLoadError(chunkError())).toBe(true);
    expect(isChunkLoadError(new Error('Loading CSS chunk 5 failed. (/static/css/5.css)'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /x.js'))).toBe(true);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  test('un seul rechargement automatique ; stockage indisponible -> aucun rechargement automatique', () => {
    expect(claimAutoReload()).toBe(true);
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).not.toBeNull();
    expect(claimAutoReload()).toBe(false);
    clearAutoReload();
    expect(claimAutoReload()).toBe(true);
    const broken = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => {} };
    expect(claimAutoReload(broken)).toBe(false);
    expect(claimAutoReload(null)).toBe(false);
    expect(() => clearAutoReload({ removeItem: () => { throw new Error('x'); } })).not.toThrow();
  });
});

describe('ChunkErrorBoundary', () => {
  test('1re erreur : rechargement automatique (une fois) ; 2e : message FR + bouton « Recharger », sans boucle', () => {
    const onReload = jest.fn();
    act(() => root.render(<ChunkErrorBoundary onReload={onReload}><Boom error={chunkError()} /></ChunkErrorBoundary>));
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Une nouvelle version du site est disponible');
    expect(container.textContent).toContain('Rechargement en cours');

    // après le rechargement, le chunk est toujours introuvable : pas de 2e rechargement automatique
    act(() => root.unmount());
    root = createRoot(container);
    const onReload2 = jest.fn();
    act(() => root.render(<ChunkErrorBoundary onReload={onReload2}><Boom error={chunkError()} /></ChunkErrorBoundary>));
    expect(onReload2).not.toHaveBeenCalled();
    const alert = container.querySelector('[role="alert"]');
    expect(alert.textContent).toContain('Une nouvelle version du site est disponible');
    const btn = [...alert.querySelectorAll('button')].find((b) => b.textContent.includes('Recharger'));
    expect(btn.className).toMatch(/\bh-11\b/); // cible tactile ≥ 40 px
    act(() => btn.click());
    expect(onReload2).toHaveBeenCalledTimes(1);
  });

  test('autre erreur de rendu : message générique, aucun rechargement automatique', () => {
    const onReload = jest.fn();
    act(() => root.render(<ChunkErrorBoundary onReload={onReload}><Boom error={new Error('bug')} /></ChunkErrorBoundary>));
    expect(onReload).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="page-error"]').textContent).toContain("Cette page n'a pas pu s'afficher");
  });

  test('page chargée : le compteur de rechargement automatique est remis à zéro', () => {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
    act(() => root.render(<ChunkErrorBoundary><p>ok</p><ChunkLoaded /></ChunkErrorBoundary>));
    expect(container.textContent).toBe('ok');
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
  });

  test('App : la page Fiscal (lazy) est protégée par la boundary, route /calculateur-ca/fiscal', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../../App.js'), 'utf8');
    expect(src).toMatch(/lazy\(\(\) => import\("@\/components\/missions\/FiscalPage"\)\)/);
    expect(src).toMatch(/FISCAL_PATH = "\/calculateur-ca\/fiscal"/);
    expect(src).toMatch(/<ChunkErrorBoundary>\s*<Suspense fallback=\{<p[^}]*\}>\s*<FiscalPage \/>\s*<ChunkLoaded \/>\s*<\/Suspense>\s*<\/ChunkErrorBoundary>/);
  });

  test('App : la page Statistiques (lazy) est protégée par la boundary', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../../App.js'), 'utf8');
    expect(src).toMatch(/<ChunkErrorBoundary>\s*<Suspense[\s\S]*<StatsPage \/>\s*<ChunkLoaded \/>\s*<\/Suspense>\s*<\/ChunkErrorBoundary>/);
  });
});
