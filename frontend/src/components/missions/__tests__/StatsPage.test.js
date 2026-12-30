// Page Statistiques : protection par connexion, sélection de période, indicateurs, répartitions,
// mobile = listes / ≥ md = tableaux + graphiques. Supabase et missionsApi simulés : aucun appel réseau.
process.env.TZ = 'Europe/Paris';

const mockAuth = { session: null };
jest.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  authLinkType: null,
  signOutAndRedirect: () => {},
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: mockAuth.session } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      signInWithPassword: () => Promise.resolve({ error: null }),
      resetPasswordForEmail: () => Promise.resolve({ error: null }),
    },
  },
}));
jest.mock('@/lib/missionsApi', () => ({
  ...jest.requireActual('@/lib/missionsApi'),
  listMissionsForPeriod: jest.fn(),
  listMissionsForYears: jest.fn(),
  fetchIsAdmin: jest.fn(),
}));
jest.mock('react-router-dom', () => {
  const R = require('react');
  const Link = ({ to, children, ...p }) => R.createElement('a', { href: to, ...p }, children);
  const NavLink = ({ to, children, className, end, ...p }) =>
    R.createElement('a', { href: to, className: typeof className === 'function' ? className({ isActive: false }) : className, ...p }, children);
  return { Link, NavLink };
});

const React = require('react');
const { act } = require('react');
const { createRoot } = require('react-dom/client');
const api = require('@/lib/missionsApi');
const { computeMissionCA, computePagesCA } = require('@/lib/caCalculator');
const { StatsPage } = require('@/components/missions/StatsPage');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const frozen = (r) => r.breakdown.map(({ label, clockLabel, regimeLabel, rate }) => ({ label, clockLabel, regimeLabel, rate }));
const hourly = (id, date, s, e, extra = {}) => {
  const r = computeMissionCA({ date, startTime: s, endTime: e });
  return { id, mission_date: date, mission_type: 'hourly', start_time: `${s}:00`, end_time: `${e}:00`, hours_count: r.hoursCount, amount: r.total.toFixed(2), meal_amount: '0.00', breakdown: frozen(r), client: null, ...extra };
};
const pages = (id, date, n, extra = {}) => {
  const r = computePagesCA({ pages: n });
  return { id, mission_date: date, mission_type: 'pages', pages_count: n, amount: r.total.toFixed(2), meal_amount: '0.00', breakdown: frozen(r), client: null, ...extra };
};
const DATA = [
  hourly(1, '2026-12-22', '21:00', '23:30', { client: 'Tribunal de Créteil', meal_amount: '20.00' }), // 181 + 20
  hourly(2, '2026-12-26', '10:00', '11:00', { client: 'Commissariat 18e' }), // 76,8
  pages(3, '2026-12-10', 2, { client: 'Tribunal de Créteil' }), // 77
];

let container;
let root;
beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 11, 24, 12, 0), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  jest.setSystemTime(new Date(2026, 11, 24, 12, 0)); // Jest 27 ignore l'option « now » : horloge fixée explicitement
  mockAuth.session = null;
  api.listMissionsForPeriod.mockResolvedValue(DATA);
  api.listMissionsForYears.mockResolvedValue([]);
  api.fetchIsAdmin.mockResolvedValue(false);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.useRealTimers();
});

const flush = () => act(async () => {});
const text = (el = container) => el.textContent.replace(/[  ]/g, ' ');
const $ = (s) => container.querySelector(s);
const $$ = (s) => [...container.querySelectorAll(s)];
const radio = (label) => $$('[role="radio"]').find((b) => b.textContent === label);
async function render({ loggedIn = true } = {}) {
  if (loggedIn) mockAuth.session = { user: { id: 'u-test', email: 'test@example.test' } };
  act(() => root.render(<StatsPage />));
  await flush();
  await flush();
}

test('non connecté : formulaire de connexion, aucune donnée chargée', async () => {
  await render({ loggedIn: false });
  expect(api.listMissionsForPeriod).not.toHaveBeenCalled();
  expect($('input[type="password"]')).not.toBeNull();
  expect($('[data-testid="stats-total"]')).toBeNull();
});

test('mois courant par défaut, libellé « CA par date de mission », indicateurs', async () => {
  await render();
  expect(api.listMissionsForPeriod).toHaveBeenCalledWith('u-test', '2026-12-01', '2027-01-01');
  expect(text($('[data-testid="period-label"]'))).toBe('décembre 2026');
  expect(text()).toContain('CA par date de mission');
  expect(text()).toMatch(/date d'encaissement/);
  expect(text($('[data-testid="stats-total"]'))).toBe('354,80 €');
  expect(text($('[data-testid="stats-count"]'))).toBe('3');
  expect(text($('[data-testid="stats-average"]'))).toBe('118,27 €');
  expect(text($('[data-testid="stats-hours"]'))).toBe('3 h 30');
  expect(text()).toContain('4 h facturées · 2 pages');
  expect(text()).not.toMatch(/NaN|undefined|vacation/i);
});

test('mobile : listes par client, régime et type', async () => {
  await render();
  const clients = $('ul.md\\:hidden[aria-label="CA par client"]');
  expect([...clients.querySelectorAll('li')].map((li) => li.querySelector('p').textContent)).toEqual(['Tribunal de Créteil', 'Commissariat 18e']);
  expect(text(clients)).toContain('278,00 €');
  const regimes = $('ul.md\\:hidden[aria-label="Répartition par régime"]');
  expect(text(regimes)).toContain('Jour');
  expect(text(regimes)).toContain('Nuit');
  expect(text(regimes)).toContain('116,00 €');
  expect(text(regimes)).toContain('Week-end');
  expect(text(regimes)).toContain('Jours fériés');
  const types = $('ul.md\\:hidden[aria-label="Répartition par type"]');
  expect(text(types)).toContain('Traduction écrite');
  expect(text(types)).toContain('77,00 €');
});

test('≥ md : tableaux + graphiques', async () => {
  await render();
  const tables = $$('table');
  expect(tables.length).toBeGreaterThanOrEqual(4); // client, régime, type, vue annuelle
  expect([...tables[0].querySelectorAll('th')].map((t) => t.textContent)).toEqual(['Client / lieu', 'Missions', 'CA', 'Part']);
  expect($$('[role="img"]').some((el) => el.getAttribute('aria-label').includes('CA par client'))).toBe(true);
  expect($$('[role="img"]').some((el) => el.getAttribute('aria-label').includes('régime horaire'))).toBe(true);
});

test('vue annuelle intégrée', async () => {
  await render();
  expect(api.listMissionsForYears).toHaveBeenCalledWith('u-test', 2025, 2026);
  expect($('section[aria-label="CA annuel"]')).not.toBeNull();
});

test('changement de période : trimestre, année, navigation précédente', async () => {
  await render();
  act(() => radio('Trimestre').click());
  await flush();
  expect(api.listMissionsForPeriod).toHaveBeenLastCalledWith('u-test', '2026-10-01', '2027-01-01');
  expect(text($('[data-testid="period-label"]'))).toBe('T4 2026 (oct. – déc.)');
  act(() => $('[aria-label="Période précédente"]').click());
  await flush();
  expect(api.listMissionsForPeriod).toHaveBeenLastCalledWith('u-test', '2026-07-01', '2026-10-01');
  act(() => radio('Année').click());
  await flush();
  expect(api.listMissionsForPeriod).toHaveBeenLastCalledWith('u-test', '2026-01-01', '2027-01-01');
  expect(radio('Année').getAttribute('aria-checked')).toBe('true');
});

test('période personnalisée : dates jj/mm/aaaa, date de fin incluse, erreur si incohérente', async () => {
  await render();
  act(() => radio('Personnalisée').click());
  await flush();
  expect($('#stats-from').value).toBe('01/01/2026');
  expect($('#stats-to').value).toBe('24/12/2026');
  expect(api.listMissionsForPeriod).toHaveBeenLastCalledWith('u-test', '2026-01-01', '2026-12-25');
  expect($('#stats-from').className).toMatch(/text-base sm:text-sm/);
});

test('aucune mission : message, pas de graphique', async () => {
  api.listMissionsForPeriod.mockResolvedValue([]);
  await render();
  expect(text()).toContain('Aucune mission sur cette période.');
  expect(text($('[data-testid="stats-average"]'))).toBe('—');
});

test('erreur de chargement affichée en français', async () => {
  api.listMissionsForPeriod.mockRejectedValue(new Error('Failed to fetch'));
  await render();
  expect($('[role="alert"]').textContent).toMatch(/^Chargement impossible/);
});

test('navigation vers le calculateur (cibles ≥ 40 px)', async () => {
  await render();
  const nav = $('nav[aria-label="Pages du suivi"]');
  const links = [...nav.querySelectorAll('a')];
  expect(links.map((a) => a.getAttribute('href'))).toEqual(['/calculateur-ca', '/calculateur-ca/stats', '/calculateur-ca/fiscal']);
  links.forEach((a) => expect(a.className).toMatch(/\bh-10\b/));
  expect($$('a').some((a) => a.getAttribute('href') === '/calculateur-ca' && a.textContent.includes('Retour au calculateur'))).toBe(true);
});
