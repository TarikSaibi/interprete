// PWA : règles du service worker (Supabase jamais intercepté), enregistrement (production uniquement),
// détection d'une nouvelle version et activation sur action de l'utilisateur. Aucun réseau.
const fs = require('fs');
const path = require('path');
const { isSupabaseUrl, shouldBypass, isAppNavigation, isPublicStaticAsset, isLazyStaticAsset, isCacheableResponse, PUBLIC_WARMUP } = require('../swRules');
const { filterPrecacheEntries, precacheTransform } = require('../../../config/precacheFilter');
const reg = require('../swRegistration');

const ORIGIN = 'https://kenzaalim-interprete.fr';
const SB = 'https://fqhvxpvxtivkerwflewg.supabase.co';

describe('règles du service worker', () => {
  test('Supabase reconnu (REST, Auth, Functions, Storage, Realtime)', () => {
    for (const p of ['/rest/v1/missions?select=*', '/auth/v1/token?grant_type=refresh_token', '/functions/v1/invite-user', '/storage/v1/x', '/realtime/v1/websocket']) {
      expect(isSupabaseUrl(`${SB}${p}`)).toBe(true);
    }
    expect(isSupabaseUrl(new URL(`${SB}/rest/v1/x`))).toBe(true);
    expect(isSupabaseUrl('https://abc.supabase.in/rest/v1/x')).toBe(true);
    expect(isSupabaseUrl(`${ORIGIN}/supabase.co`)).toBe(false);
    expect(isSupabaseUrl('https://supabase.co.evil.example/x')).toBe(false);
  });

  test('Supabase, autres origines et requêtes non-GET : jamais interceptés (network-only)', () => {
    expect(shouldBypass({ url: `${SB}/rest/v1/missions` }, ORIGIN)).toBe(true);
    expect(shouldBypass({ url: `${SB}/auth/v1/token`, method: 'POST' }, ORIGIN)).toBe(true);
    expect(shouldBypass({ url: 'https://fonts.googleapis.com/css2?family=Outfit' }, ORIGIN)).toBe(true);
    expect(shouldBypass({ url: `${ORIGIN}/calculateur-ca`, method: 'POST' }, ORIGIN)).toBe(true);
    expect(shouldBypass({ url: `${ORIGIN}/static/js/main.js` }, ORIGIN)).toBe(false);
  });

  test('aucune règle de cache ne s\'applique à Supabase', () => {
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
      for (const mode of ['navigate', 'cors', 'same-origin']) {
        const url = `${SB}/rest/v1/missions.png`;
        expect(isAppNavigation({ url, mode, method }, ORIGIN)).toBe(false);
        expect(isPublicStaticAsset({ url, method }, ORIGIN)).toBe(false);
        expect(isLazyStaticAsset({ url: `${SB}/static/js/1.chunk.js`, method }, ORIGIN)).toBe(false);
      }
    }
  });

  test('navigation vers une route de l\'appli -> index.html (y compris /calculateur-ca/stats)', () => {
    for (const p of ['/', '/calculateur-ca', '/calculateur-ca/stats', '/calculateur-ca/fiscal', '/admin', '/definir-mot-de-passe', '/mentions-legales?x=1']) {
      expect(isAppNavigation({ url: `${ORIGIN}${p}`, mode: 'navigate' }, ORIGIN)).toBe(true);
    }
  });

  test('fichiers et requêtes non-navigation : pas de repli sur index.html', () => {
    for (const p of ['/robots.txt', '/sitemap.xml', '/404.html', '/manifest.webmanifest', '/static/js/main.js', '/__/auth']) {
      expect(isAppNavigation({ url: `${ORIGIN}${p}`, mode: 'navigate' }, ORIGIN)).toBe(false);
    }
    expect(isAppNavigation({ url: `${ORIGIN}/calculateur-ca`, mode: 'cors' }, ORIGIN)).toBe(false);
  });

  test('fichiers statiques publics mis en cache : icônes, favicon, manifest (même origine)', () => {
    expect(isPublicStaticAsset({ url: `${ORIGIN}/icons/icon-192.png` }, ORIGIN)).toBe(true);
    expect(isPublicStaticAsset({ url: `${ORIGIN}/favicon.svg` }, ORIGIN)).toBe(true);
    expect(isPublicStaticAsset({ url: `${ORIGIN}/manifest.webmanifest` }, ORIGIN)).toBe(true);
    expect(isPublicStaticAsset({ url: 'https://images.pexels.com/photo.png' }, ORIGIN)).toBe(false);
    expect(isPublicStaticAsset({ url: `${ORIGIN}/calculateur-ca` }, ORIGIN)).toBe(false);
  });

  test('le service worker n\'utilise que des routes de même origine et ne met rien d\'autre en cache', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../service-worker.js'), 'utf8');
    expect(src).toMatch(/isAppNavigation/);
    expect(src).toMatch(/isPublicStaticAsset/);
    expect(src).not.toMatch(/NetworkFirst/); // aucune stratégie qui stockerait des réponses d'API
    // CacheFirst uniquement pour les chunks du build (même origine, /static/, réponses 200)
    expect(src.match(/new CacheFirst/g)).toHaveLength(1);
    expect(src).toMatch(/isLazyStaticAsset\(\{ url, method: request\.method \}, origin\),\s*new CacheFirst/);
    expect(src).toMatch(/only200/);
    expect(src).not.toMatch(/supabase\.co|registerRoute\([^)]*https?:/); // aucune route vers une autre origine
    expect(src).toMatch(/SKIP_WAITING/);
    expect(src).not.toMatch(/^\s*self\.skipWaiting\(\);?\s*$/m); // jamais d'activation forcée
  });
});

describe('cache runtime des chunks et précache minimal', () => {
  test('chunks du build (/static/js|css|media) de même origine : cache runtime ; jamais Supabase ni autre origine', () => {
    expect(isLazyStaticAsset({ url: `${ORIGIN}/static/js/195.8c1a038e.chunk.js` }, ORIGIN)).toBe(true);
    expect(isLazyStaticAsset({ url: `${ORIGIN}/static/css/195.abcd1234.chunk.css` }, ORIGIN)).toBe(true);
    expect(isLazyStaticAsset({ url: `${ORIGIN}/static/media/logo.1234abcd.svg` }, ORIGIN)).toBe(true);
    expect(isLazyStaticAsset({ url: `${ORIGIN}/static/js/main.js.map` }, ORIGIN)).toBe(false);
    expect(isLazyStaticAsset({ url: `${ORIGIN}/static/js/1.chunk.js`, method: 'POST' }, ORIGIN)).toBe(false);
    expect(isLazyStaticAsset({ url: 'https://cdn.example.com/static/js/1.chunk.js' }, ORIGIN)).toBe(false);
    expect(isLazyStaticAsset({ url: `${ORIGIN}/calculateur-ca/stats` }, ORIGIN)).toBe(false);
    expect(isLazyStaticAsset({ url: `${ORIGIN}/service-worker.js` }, ORIGIN)).toBe(false);
  });

  test('seules les réponses 200 de même origine sont mises en cache (pas la page 404.html d\'un chunk supprimé)', () => {
    expect(isCacheableResponse({ status: 200, type: 'basic' })).toBe(true);
    expect(isCacheableResponse({ status: 404, type: 'basic' })).toBe(false);
    expect(isCacheableResponse({ status: 0, type: 'opaque' })).toBe(false);
    expect(isCacheableResponse({ status: 200, type: 'opaque' })).toBe(false);
    expect(isCacheableResponse({ status: 301, type: 'basic' })).toBe(false);
    expect(isCacheableResponse(null)).toBe(false);
  });

  test('scripts de démarrage et fichiers publics : liste fermée, jamais le service worker lui-même', () => {
    expect(isPublicStaticAsset({ url: `${ORIGIN}/theme-init.js` }, ORIGIN)).toBe(true);
    expect(isPublicStaticAsset({ url: `${ORIGIN}/spa-redirect.js` }, ORIGIN)).toBe(true);
    expect(isPublicStaticAsset({ url: `${ORIGIN}/service-worker.js` }, ORIGIN)).toBe(false);
    expect(isPublicStaticAsset({ url: `${ORIGIN}/autre.js` }, ORIGIN)).toBe(false);
    const pub = path.join(__dirname, '../../../public');
    for (const p of PUBLIC_WARMUP) {
      expect(fs.existsSync(path.join(pub, p))).toBe(true);
      expect(isPublicStaticAsset({ url: `${ORIGIN}${p}` }, ORIGIN)).toBe(true);
    }
  });

  test('précache : index.html + fichiers du point d\'entrée principal, pas les chunks chargés à la demande', () => {
    const chunk = (files, aux = []) => ({ files: new Set(files), auxiliaryFiles: new Set(aux) });
    const initial = [chunk(['static/js/main.abc.js', 'static/css/main.abc.css'], ['static/media/font.woff2']), chunk(['static/js/12.vendor.chunk.js'])];
    const lazy = [chunk(['static/js/195.stats.chunk.js', 'static/css/195.stats.chunk.css']), chunk(['static/js/5.recharts.chunk.js'], ['static/media/lazy.png'])];
    const compilation = { entrypoints: new Map([['main', { chunks: initial }]]), chunks: [...initial, ...lazy] };
    const entries = [
      'index.html', 'static/js/main.abc.js', 'static/css/main.abc.css', 'static/js/12.vendor.chunk.js', 'static/media/font.woff2',
      'static/js/195.stats.chunk.js', 'static/css/195.stats.chunk.css', 'static/js/5.recharts.chunk.js', 'static/media/lazy.png',
    ].map((f) => ({ url: `/${f}`, revision: null, size: 1 }));
    const { manifest, warnings } = precacheTransform(entries, compilation);
    expect(warnings).toEqual([]);
    expect(manifest.map((e) => e.url)).toEqual([
      '/index.html', '/static/js/main.abc.js', '/static/css/main.abc.css', '/static/js/12.vendor.chunk.js', '/static/media/font.woff2',
    ]);
    // point d'entrée introuvable : précache complet conservé (jamais un site qui ne s'ouvre plus)
    expect(precacheTransform(entries, { entrypoints: new Map(), chunks: [] }).manifest).toHaveLength(entries.length);
    expect(filterPrecacheEntries([{ url: '/index.html' }], { keep: new Set(), chunkFiles: new Set() })).toHaveLength(1);
  });

  test('craco : précache filtré et runtime non inliné (build uniquement)', () => {
    const craco = fs.readFileSync(path.join(__dirname, '../../../craco.config.js'), 'utf8');
    expect(craco).toMatch(/InlineChunkHtmlPlugin/);
    expect(craco).toMatch(/manifestTransforms/);
    expect(craco).toMatch(/precacheTransform/);
  });
});

describe('manifest et index.html', () => {
  const pub = path.join(__dirname, '../../../public');
  const manifest = JSON.parse(fs.readFileSync(path.join(pub, 'manifest.webmanifest'), 'utf8'));
  const html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');

  test('manifest : installable, ouvre le calculateur', () => {
    expect(manifest).toMatchObject({ start_url: '/calculateur-ca', display: 'standalone', scope: '/', lang: 'fr' });
    expect(manifest.short_name.length).toBeLessThanOrEqual(12);
    const sizes = manifest.icons.map((i) => `${i.sizes}:${i.purpose}`);
    expect(sizes).toEqual(expect.arrayContaining(['192x192:any', '512x512:any', '192x192:maskable', '512x512:maskable']));
    for (const i of manifest.icons) expect(fs.existsSync(path.join(pub, i.src))).toBe(true);
  });

  test('index.html : manifest, balises iOS, script de thème avant le rendu', () => {
    expect(html).toMatch(/rel="manifest"/);
    expect(html).toMatch(/rel="apple-touch-icon"/);
    expect(html).toMatch(/apple-mobile-web-app-capable/);
    expect(html).toMatch(/apple-mobile-web-app-title/);
    expect(html).toMatch(/apple-mobile-web-app-status-bar-style/);
    expect(fs.existsSync(path.join(pub, 'apple-touch-icon.png'))).toBe(true);
    // Thème appliqué avant le rendu par un script EXTERNE synchrone dans <head> (aucun script inline exécutable)
    const tag = '<script src="%PUBLIC_URL%/theme-init.js"></script>';
    expect(html.indexOf(tag)).toBeGreaterThan(html.indexOf('name="theme-color"'));
    expect(html.indexOf(tag)).toBeLessThan(html.indexOf('</head>'));
    const init = fs.readFileSync(path.join(pub, 'theme-init.js'), 'utf8');
    expect(init).toMatch(/localStorage\.getItem\('theme'\)/);
    expect(init).toMatch(/#0B1120/);
    expect(init).toMatch(/#0A192F/);
    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>/g)].map((m) => m[1]);
    expect(inline.every((attrs) => /type="application\/ld\+json"/.test(attrs))).toBe(true);
  });

  test('routes profondes GitHub Pages : 404.html mémorise l\'URL, spa-redirect.js la restaure', () => {
    const notFound = fs.readFileSync(path.join(pub, '404.html'), 'utf8');
    expect(notFound).toMatch(/sessionStorage\.redirect = location\.href/);
    expect(html).toMatch(/<script src="%PUBLIC_URL%\/spa-redirect\.js"><\/script>/);
    expect(html.indexOf('spa-redirect.js')).toBeLessThan(html.indexOf('</head>'));
    const src = fs.readFileSync(path.join(pub, 'spa-redirect.js'), 'utf8');
    // Exécution réelle du script : l'URL mémorisée est restaurée puis effacée
    window.history.replaceState(null, '', '/');
    sessionStorage.redirect = `${window.location.origin}/calculateur-ca/stats?x=1`;
    new Function(src)(); // eslint-disable-line no-new-func
    expect(window.location.pathname + window.location.search).toBe('/calculateur-ca/stats?x=1');
    expect(sessionStorage.redirect).toBeUndefined();
    window.history.replaceState(null, '', '/');
  });

  test('theme-init.js : applique le thème mémorisé avant le rendu', () => {
    const src = fs.readFileSync(path.join(pub, 'theme-init.js'), 'utf8');
    document.head.innerHTML = '<meta name="theme-color" content="#0A192F">';
    document.documentElement.className = '';
    localStorage.setItem('theme', 'dark');
    new Function(src)(); // eslint-disable-line no-new-func
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.querySelector('meta[name="theme-color"]').getAttribute('content')).toBe('#0B1120');
    localStorage.clear();
    document.documentElement.className = '';
    document.documentElement.style.colorScheme = '';
  });
});

describe('enregistrement du service worker', () => {
  function fakeNav() {
    const listeners = {};
    const r = {
      waiting: null,
      installing: null,
      update: jest.fn(() => Promise.resolve()),
      listeners: {},
      addEventListener: (t, cb) => { r.listeners[t] = cb; },
    };
    const nav = {
      serviceWorker: {
        controller: {},
        register: jest.fn(() => Promise.resolve(r)),
        addEventListener: (t, cb) => { listeners[t] = cb; },
        listeners,
      },
    };
    return { nav, r };
  }
  const win = () => ({ addEventListener: jest.fn(), setInterval: jest.fn() });
  const doc = () => ({ readyState: 'complete', addEventListener: jest.fn(), visibilityState: 'visible' });
  const flush = () => new Promise((res) => setTimeout(res, 0));

  beforeEach(() => reg.__resetForTests());

  test('jamais en développement ni en test', () => {
    const { nav } = fakeNav();
    expect(reg.registerServiceWorker({ env: 'development', nav, win: win(), doc: doc() })).toBe(false);
    expect(reg.registerServiceWorker({ env: 'test', nav, win: win(), doc: doc() })).toBe(false);
    expect(nav.serviceWorker.register).not.toHaveBeenCalled();
  });

  test('navigateur sans service worker : rien', () => {
    expect(reg.registerServiceWorker({ env: 'production', nav: {}, win: win(), doc: doc() })).toBe(false);
  });

  test('production : enregistre /service-worker.js et vérifie les mises à jour', async () => {
    const { nav, r } = fakeNav();
    const w = win();
    const d = doc();
    expect(reg.registerServiceWorker({ env: 'production', publicUrl: '', nav, win: w, doc: d })).toBe(true);
    await flush();
    expect(nav.serviceWorker.register).toHaveBeenCalledWith('/service-worker.js');
    expect(w.setInterval).toHaveBeenCalled();
    const onVisible = d.addEventListener.mock.calls.find((c) => c[0] === 'visibilitychange')[1];
    onVisible();
    expect(r.update).toHaveBeenCalled();
  });

  test('attend la fin du chargement de la page', async () => {
    const { nav } = fakeNav();
    const w = win();
    reg.registerServiceWorker({ env: 'production', nav, win: w, doc: { ...doc(), readyState: 'loading' } });
    expect(nav.serviceWorker.register).not.toHaveBeenCalled();
    expect(w.addEventListener).toHaveBeenCalledWith('load', expect.any(Function));
  });

  test('nouvelle version installée -> signal ; « Recharger » -> SKIP_WAITING puis un seul rechargement', () => {
    const { nav, r } = fakeNav();
    const cb = jest.fn();
    const off = reg.onUpdateAvailable(cb);
    reg.watchRegistration(r, nav);
    const worker = { state: 'installing', postMessage: jest.fn(), addEventListener: (t, fn) => { worker.onState = fn; } };
    r.installing = worker;
    r.listeners.updatefound();
    worker.state = 'installed';
    worker.onState();
    expect(cb).toHaveBeenCalledWith(worker);

    const reload = jest.fn();
    reg.applyUpdate({ nav, reload });
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(reload).not.toHaveBeenCalled();
    nav.serviceWorker.listeners.controllerchange();
    nav.serviceWorker.listeners.controllerchange();
    expect(reload).toHaveBeenCalledTimes(1);
    off();
  });

  test('2 onglets : worker activé depuis l\'autre onglet -> « Recharger » recharge immédiatement, une seule fois', () => {
    const { nav, r } = fakeNav();
    r.waiting = { state: 'installed', postMessage: jest.fn() };
    reg.watchRegistration(r, nav);
    // écouteur controllerchange posé dès le signal de mise à jour (avant tout clic)
    expect(typeof nav.serviceWorker.listeners.controllerchange).toBe('function');
    // l'autre onglet active le worker : changement de contrôleur, sans rechargement ici (pas d'action utilisateur)
    r.waiting.state = 'activated';
    const reload = jest.fn();
    nav.serviceWorker.listeners.controllerchange();
    expect(reload).not.toHaveBeenCalled();
    reg.applyUpdate({ nav, reload });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(r.waiting.postMessage).not.toHaveBeenCalled();
    reg.applyUpdate({ nav, reload });
    nav.serviceWorker.listeners.controllerchange();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test('contrôleur déjà changé (état du worker non encore à jour) : rechargement immédiat', () => {
    const { nav, r } = fakeNav();
    r.waiting = { state: 'installed', postMessage: jest.fn() };
    reg.watchRegistration(r, nav);
    nav.serviceWorker.listeners.controllerchange();
    const reload = jest.fn();
    reg.applyUpdate({ nav, reload });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test('worker remplacé (redundant) : rechargement immédiat', () => {
    const { nav, r } = fakeNav();
    r.waiting = { state: 'redundant', postMessage: jest.fn() };
    reg.watchRegistration(r, nav);
    const reload = jest.fn();
    reg.applyUpdate({ nav, reload });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test('un seul écouteur controllerchange, même après plusieurs signaux et clics', () => {
    const { nav, r } = fakeNav();
    const add = jest.fn();
    nav.serviceWorker.addEventListener = add;
    r.waiting = { state: 'installed', postMessage: jest.fn() };
    reg.watchRegistration(r, nav);
    reg.watchRegistration(r, nav);
    reg.applyUpdate({ nav, reload: jest.fn() });
    reg.applyUpdate({ nav, reload: jest.fn() });
    expect(add.mock.calls.filter((c) => c[0] === 'controllerchange')).toHaveLength(1);
  });

  test('première installation (pas encore de contrôleur) : pas de bandeau', () => {
    const { nav, r } = fakeNav();
    nav.serviceWorker.controller = null;
    const cb = jest.fn();
    reg.onUpdateAvailable(cb);
    reg.watchRegistration(r, nav);
    const worker = { state: 'installed', addEventListener: (t, fn) => { worker.onState = fn; } };
    r.installing = worker;
    r.listeners.updatefound();
    worker.onState();
    expect(cb).not.toHaveBeenCalled();
  });

  test('worker déjà en attente au chargement : signalé aux abonnés, même tardifs', () => {
    const { nav, r } = fakeNav();
    r.waiting = { postMessage: jest.fn() };
    reg.watchRegistration(r, nav);
    const late = jest.fn();
    reg.onUpdateAvailable(late);
    expect(late).toHaveBeenCalledWith(r.waiting);
  });

  test('« Recharger » sans worker en attente : simple rechargement', () => {
    const reload = jest.fn();
    reg.applyUpdate({ nav: undefined, reload });
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
