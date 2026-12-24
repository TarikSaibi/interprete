// Mode sombre (préférence 3 états mémorisée, suivi du thème système) et bandeau « Nouvelle version ».
// Routeur simulé (react-router-dom 7 n'est pas résolu par Jest/CRA) : mockPath = page courante
const mockPath = { current: '/' };
jest.mock('react-router-dom', () => {
  const R = require('react');
  const Link = ({ to, children, ...p }) => R.createElement('a', { href: to, ...p }, children);
  const NavLink = ({ to, children, className, end, ...p }) => {
    const isActive = to === mockPath.current;
    return R.createElement('a', {
      href: to, 'aria-current': isActive ? 'page' : undefined,
      className: typeof className === 'function' ? className({ isActive }) : className, ...p,
    }, children);
  };
  return { Link, NavLink };
});

const React = require('react');
const { act } = require('react');
const { createRoot } = require('react-dom/client');
const theme = require('@/lib/theme');
const sw = require('@/lib/swRegistration');
const { ThemeToggle } = require('@/components/ThemeToggle');
const { UpdateBanner } = require('@/components/UpdateBanner');
const { chartColors } = require('@/hooks/useTheme');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// matchMedia simulé (absent de jsdom)
let systemDark = false;
const mqListeners = new Set();
window.matchMedia = (q) => ({
  media: q,
  get matches() {
    return systemDark;
  },
  addEventListener: (_t, cb) => mqListeners.add(cb),
  removeEventListener: (_t, cb) => mqListeners.delete(cb),
});
const setSystemDark = (v) => {
  systemDark = v;
  mqListeners.forEach((cb) => cb());
};

let container;
let root;
beforeEach(() => {
  systemDark = false;
  localStorage.clear();
  theme.__resetThemeForTests();
  document.documentElement.className = '';
  document.head.innerHTML = '<meta name="theme-color" content="#0A192F">';
  sw.__resetForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const isDark = () => document.documentElement.classList.contains('dark');
const radios = () => [...container.querySelectorAll('[role="radio"]')];

describe('préférence de thème (lib)', () => {
  test('lecture : défaut « system », valeurs inconnues ignorées, stockage indisponible toléré', () => {
    expect(theme.readThemePref(localStorage)).toBe('system');
    localStorage.setItem('theme', 'dark');
    expect(theme.readThemePref(localStorage)).toBe('dark');
    localStorage.setItem('theme', 'violet');
    expect(theme.readThemePref(localStorage)).toBe('system');
    const broken = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('QuotaExceeded'); }, removeItem: () => { throw new Error('x'); } };
    expect(theme.readThemePref(broken)).toBe('system');
    expect(() => theme.writeThemePref('dark', broken)).not.toThrow();
    expect(() => theme.writeThemePref('system', broken)).not.toThrow();
    expect(theme.readThemePref(null)).toBe('system');
  });

  test('écriture : « system » efface la clé', () => {
    theme.writeThemePref('light', localStorage);
    expect(localStorage.getItem('theme')).toBe('light');
    theme.writeThemePref('system', localStorage);
    expect(localStorage.getItem('theme')).toBeNull();
  });

  test('résolution et application (classe dark, color-scheme, theme-color)', () => {
    expect(theme.resolveTheme('system', true)).toBe('dark');
    expect(theme.resolveTheme('system', false)).toBe('light');
    expect(theme.resolveTheme('light', true)).toBe('light');
    theme.applyTheme('dark');
    expect(isDark()).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.querySelector('meta[name="theme-color"]').getAttribute('content')).toBe(theme.THEME_COLORS.dark);
    theme.applyTheme('light');
    expect(isDark()).toBe(false);
    expect(document.querySelector('meta[name="theme-color"]').getAttribute('content')).toBe('#0A192F');
  });

  test('couleurs des graphiques distinctes en clair et en sombre', () => {
    expect(chartColors(false).primary).not.toBe(chartColors(true).primary);
    expect(chartColors(true).tooltip.backgroundColor).toMatch(/^#1E293B$/i);
  });
});

describe('sélecteur de thème', () => {
  test('3 boutons libellés en français, « Système » par défaut', () => {
    act(() => root.render(<ThemeToggle />));
    expect(container.querySelector('[role="radiogroup"]').getAttribute('aria-label')).toBe("Thème d'affichage");
    expect(radios().map((b) => b.getAttribute('title'))).toEqual(['Thème : Système', 'Thème : Clair', 'Thème : Sombre']);
    expect(radios().map((b) => b.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    radios().forEach((b) => expect(b.className).toMatch(/\bh-10\b.*\bw-10\b/)); // cible 40 × 40 px
  });

  test('choix Sombre / Clair mémorisé et appliqué ; retour à Système', () => {
    act(() => root.render(<ThemeToggle />));
    act(() => radios()[2].click());
    expect(localStorage.getItem('theme')).toBe('dark');
    expect(isDark()).toBe(true);
    expect(radios()[2].getAttribute('aria-checked')).toBe('true');
    act(() => radios()[1].click());
    expect(localStorage.getItem('theme')).toBe('light');
    expect(isDark()).toBe(false);
    act(() => radios()[0].click());
    expect(localStorage.getItem('theme')).toBeNull();
  });

  test('« Système » suit le changement de thème du système', () => {
    act(() => root.render(<ThemeToggle />));
    act(() => setSystemDark(true));
    expect(isDark()).toBe(true);
    act(() => setSystemDark(false));
    expect(isDark()).toBe(false);
  });

  test('préférence explicite prioritaire sur le système', () => {
    localStorage.setItem('theme', 'light');
    theme.__resetThemeForTests();
    act(() => root.render(<ThemeToggle />));
    act(() => setSystemDark(true));
    expect(isDark()).toBe(false);
    expect(radios()[1].getAttribute('aria-checked')).toBe('true');
  });

  test('« Système » suit l\'OS sur toutes les pages, même sans sélecteur de thème monté', () => {
    theme.startThemeSync(); // appelé au démarrage (src/index.js) ; idempotent
    expect(theme.startThemeSync()).toBe(false);
    act(() => setSystemDark(true));
    expect(isDark()).toBe(true);
    expect(document.querySelector('meta[name="theme-color"]').getAttribute('content')).toBe('#0B1120');
    act(() => setSystemDark(false));
    expect(isDark()).toBe(false);
  });

  test('plusieurs sélecteurs restent synchronisés', () => {
    act(() => root.render(<><ThemeToggle /><ThemeToggle variant="onDark" /></>));
    act(() => radios()[2].click());
    expect(radios().filter((b) => b.getAttribute('aria-checked') === 'true')).toHaveLength(2);
  });
});

describe('bandeau « Nouvelle version disponible »', () => {
  function fakeUpdate() {
    const listeners = {};
    const nav = { serviceWorker: { controller: {}, addEventListener: (t, cb) => { listeners[t] = cb; } } };
    const r = { waiting: { postMessage: jest.fn() }, addEventListener: () => {} };
    return { nav, r, listeners };
  }

  test('masqué tant qu\'aucune nouvelle version n\'attend', () => {
    act(() => root.render(<UpdateBanner />));
    expect(container.querySelector('[data-testid="update-banner"]')).toBeNull();
  });

  test('affiché quand un service worker attend ; « Recharger » demande l\'activation', () => {
    act(() => root.render(<UpdateBanner />));
    const { nav, r } = fakeUpdate();
    Object.defineProperty(window.navigator, 'serviceWorker', { value: nav.serviceWorker, configurable: true });
    act(() => sw.watchRegistration(r, nav));
    const banner = container.querySelector('[data-testid="update-banner"]');
    expect(banner.textContent).toContain('Nouvelle version disponible');
    const reloadBtn = [...banner.querySelectorAll('button')].find((b) => b.textContent.includes('Recharger'));
    expect(reloadBtn.className).toMatch(/\bh-10\b/);
    act(() => reloadBtn.click());
    expect(r.waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    delete window.navigator.serviceWorker;
  });

  test('« Plus tard » masque le bandeau', () => {
    const { nav, r } = fakeUpdate();
    sw.watchRegistration(r, nav);
    act(() => root.render(<UpdateBanner />));
    act(() => container.querySelector('[aria-label="Plus tard"]').click());
    expect(container.querySelector('[data-testid="update-banner"]')).toBeNull();
  });

  test('« Plus tard » ne masque que la version en attente : un nouveau worker réaffiche le bandeau', () => {
    const { nav, r } = fakeUpdate();
    sw.watchRegistration(r, nav);
    act(() => root.render(<UpdateBanner />));
    act(() => container.querySelector('[aria-label="Plus tard"]').click());
    expect(container.querySelector('[data-testid="update-banner"]')).toBeNull();
    // nouvelle version installée plus tard (2e déploiement)
    let onFound;
    r.addEventListener = (t, cb) => { if (t === 'updatefound') onFound = cb; };
    act(() => sw.watchRegistration(r, nav));
    expect(container.querySelector('[data-testid="update-banner"]')).toBeNull(); // même version : reste masqué
    const next = { state: 'installing', postMessage: jest.fn(), addEventListener: (t, cb) => { next.onState = cb; } };
    r.installing = next;
    onFound();
    next.state = 'installed';
    act(() => next.onState());
    expect(container.querySelector('[data-testid="update-banner"]')).not.toBeNull();
  });
});

describe('états actifs lisibles en mode sombre', () => {
  const { AppHeader } = require('@/components/missions/AppHeader');
  const { ModeSwitch } = require('@/components/missions/ModeSwitch');

  test('onglet actif, bascule de mode et pastille d\'icône : variantes dark: explicites', () => {
    mockPath.current = '/calculateur-ca/stats';
    act(() => root.render(<AppHeader title="Statistiques" session={{ user: { email: 'a@b.c' } }} isAdmin />));
    const links = [...container.querySelectorAll('nav[aria-label="Pages du suivi"] a')];
    const active = links.find((a) => a.getAttribute('aria-current') === 'page');
    const inactive = links.find((a) => a !== active);
    expect(active.textContent).toContain('Statistiques');
    expect(active.className).toMatch(/\bdark:bg-blue-600\b/);
    expect(active.className).toMatch(/\bdark:text-white\b/);
    expect(inactive.className).not.toMatch(/dark:bg-blue-600/);
    expect(inactive.className).toMatch(/\bdark:text-slate-200\b/);
    // pastille d'icône : reste claire (pas remappée vers le fond sombre)
    const box = container.querySelector('header [aria-hidden="true"].p-2');
    expect(box.className).toMatch(/\bdark:bg-slate-200\b/);
    // bascule Mode utilisateur / admin
    const mode = container.querySelector('nav[aria-label="Changer de mode"] a[aria-current="page"]');
    expect(mode.className).toMatch(/\bdark:bg-blue-600\b/);
  });

  test('ModeSwitch admin : seul le mode courant est mis en avant', () => {
    act(() => root.render(<ModeSwitch mode="admin" />));
    const [user, admin] = container.querySelectorAll('a');
    expect(admin.className).toMatch(/dark:bg-blue-600/);
    expect(user.className).not.toMatch(/dark:bg-blue-600/);
  });
});
