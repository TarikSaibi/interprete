// Page Fiscal : protection par connexion, période de déclaration + échéance, CA encaissé (repas inclus ou non),
// cotisations estimées (taux absent, ACRE, VL), livre des recettes (tri, CSV, impression), encours (> 90 jours),
// marquage par lot, réglages fiscaux. Supabase et missionsApi simulés : aucun appel réseau. Données fictives.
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
  getFiscalSettings: jest.fn(),
  saveFiscalSettings: jest.fn(),
  listPaidMissionsForPeriod: jest.fn(),
  listUnpaidMissions: jest.fn(),
  setMissionsPaid: jest.fn(),
  fetchIsAdmin: jest.fn(),
}));
jest.mock('@/lib/format', () => ({
  ...jest.requireActual('@/lib/format'),
  downloadCsv: jest.fn(),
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
const format = require('@/lib/format');
const { DEFAULT_SETTINGS } = require('@/lib/fiscal');
const { FiscalPage } = require('@/components/missions/FiscalPage');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const row = (id, extra) => ({
  id, mission_type: 'hourly', start_time: '09:00:00', end_time: '10:00:00', hours_count: 1, pages_count: null,
  amount: '65.00', meal_amount: '0.00', client: null, paid_at: null, payment_method: null, ...extra,
});
const PAID = [
  row('p1', { mission_date: '2026-09-15', amount: '250.80', meal_amount: '20.00', paid_at: '2026-11-10', payment_method: 'virement', client: 'Tribunal de Créteil' }),
  row('p2', { mission_date: '2026-09-20', mission_type: 'pages', pages_count: 3, start_time: null, end_time: null, hours_count: null,
    amount: '115.50', paid_at: '2026-10-05', payment_method: 'cheque' }),
];
const UNPAID = [
  row('u1', { mission_date: '2026-12-20', amount: '65.00', client: 'Tribunal de Créteil' }),
  row('u2', { mission_date: '2026-09-01', amount: '111.50', meal_amount: '20.00', client: 'Commissariat 18e' }),
  row('u3', { mission_date: '2026-10-01', amount: '76.80', client: 'TRIBUNAL de creteil' }),
];

let container;
let root;
let printSpy;
beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 30, 12, 0));
  mockAuth.session = null;
  api.getFiscalSettings.mockResolvedValue({ ...DEFAULT_SETTINGS });
  api.saveFiscalSettings.mockImplementation(async (_u, s) => s);
  api.listPaidMissionsForPeriod.mockResolvedValue(PAID);
  api.listUnpaidMissions.mockResolvedValue(UNPAID);
  api.setMissionsPaid.mockImplementation(async (ids) => ids.map((id) => ({ id })));
  api.fetchIsAdmin.mockResolvedValue(false);
  printSpy = jest.spyOn(window, 'print').mockImplementation(() => {});
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  printSpy.mockRestore();
  jest.useRealTimers();
});

const flush = () => act(async () => {});
const text = (el = container) => el.textContent.replace(/[\u00a0\u202f]/g, ' ');
const $ = (s) => container.querySelector(s);
const $$ = (s) => [...container.querySelectorAll(s)];
const byText = (sel, t) => $$(sel).find((el) => el.textContent.includes(t));
const typeInto = (el, value) => {
  const proto = el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
};
async function render({ loggedIn = true } = {}) {
  if (loggedIn) mockAuth.session = { user: { id: 'u-test', email: 'test@example.test' } };
  act(() => root.render(<FiscalPage />));
  for (let i = 0; i < 4; i += 1) await flush();
}

test('non connecté : formulaire de connexion, aucune donnée chargée', async () => {
  await render({ loggedIn: false });
  expect($('input[type="password"]')).not.toBeNull();
  expect(api.getFiscalSettings).not.toHaveBeenCalled();
  expect(api.listPaidMissionsForPeriod).not.toHaveBeenCalled();
  expect(api.listUnpaidMissions).not.toHaveBeenCalled();
});

test('trimestriel par défaut : T4 2026, échéance 31/01/2027, CA encaissé repas inclus, pas de taux -> pas d\'estimation', async () => {
  await render();
  expect(api.listPaidMissionsForPeriod).toHaveBeenCalledWith('u-test', '2026-10-01', '2027-01-01');
  expect(text($('[data-testid="fiscal-period"]'))).toBe('T4 2026 (oct. – déc.)');
  expect(text($('[data-testid="fiscal-deadline"]'))).toBe('31/01/2027');
  expect(text()).toMatch(/vérifie l'échéance exacte sur ton espace URSSAF/);
  expect(text($('[data-testid="fiscal-declared"]'))).toBe('386,30 €');
  expect(text($('[data-testid="fiscal-missions"]'))).toBe('366,30 €');
  expect(text($('[data-testid="fiscal-meals"]'))).toBe('20,00 €');
  expect(text()).toContain("Le forfait repas est compté comme recette (ce n'est pas un débours). À confirmer avec l'URSSAF ou un comptable.");
  expect($('[data-testid="contrib-missing"]')).not.toBeNull();
  expect($('[data-testid="contrib-total"]')).toBeNull();
  expect(text()).not.toMatch(/NaN|undefined|vacation/i);
});

test('navigation entre trimestres', async () => {
  await render();
  act(() => $('[aria-label="Période précédente"]').click());
  await flush();
  expect(api.listPaidMissionsForPeriod).toHaveBeenLastCalledWith('u-test', '2026-07-01', '2026-10-01');
  expect(text($('[data-testid="fiscal-deadline"]'))).toBe('31/10/2026');
  act(() => $('[aria-label="Période suivante"]').click());
  act(() => $('[aria-label="Période suivante"]').click());
  await flush();
  expect(text($('[data-testid="fiscal-period"]'))).toBe('T1 2027 (janv. – mars)');
  expect(text($('[data-testid="fiscal-deadline"]'))).toBe('30/04/2027');
});

test('mensuel : novembre 2026 (échéance 31/12/2026)', async () => {
  api.getFiscalSettings.mockResolvedValue({ ...DEFAULT_SETTINGS, periodicity: 'monthly' });
  await render();
  expect(api.listPaidMissionsForPeriod).toHaveBeenCalledWith('u-test', '2026-11-01', '2026-12-01');
  expect(text($('[data-testid="fiscal-period"]'))).toBe('novembre 2026');
  expect(text($('[data-testid="fiscal-deadline"]'))).toBe('31/12/2026');
});

test('cotisations estimées : taux + ACRE au prorata + versement libératoire', async () => {
  api.getFiscalSettings.mockResolvedValue({
    ...DEFAULT_SETTINGS, contribution_rate: 20, acre_start: '2026-11-01', acre_end: '2027-10-31', acre_reduction: 50, vl_enabled: true, vl_rate: 2.2,
  });
  await render();
  // base 386,30 ; dans l'ACRE : p1 (payée le 10/11) = 270,80 -> 54,16 réduit de moitié ; hors ACRE : 115,50 × 20 % = 23,10
  expect(text($('[data-testid="contrib-gross"]'))).toBe('77,26 €');
  expect(text($('[data-testid="contrib-acre"]'))).toBe('− 27,08 €');
  expect(text($('[data-testid="contrib-vl"]'))).toBe('8,50 €');
  expect(text($('[data-testid="contrib-total"]'))).toBe('58,68 €');
  expect(text()).toMatch(/Estimation/);
  expect(text()).toContain('(prorata)');
});

test('repas exclus (réglage) : montant à déclarer hors repas', async () => {
  api.getFiscalSettings.mockResolvedValue({ ...DEFAULT_SETTINGS, include_meals: false, contribution_rate: 10 });
  await render();
  expect(text($('[data-testid="fiscal-declared"]'))).toBe('366,30 €');
  expect(text($('[data-testid="contrib-total"]'))).toBe('36,63 €');
});

test('livre des recettes : tri par date d\'encaissement, nature, mode, total ; liste mobile + tableau', async () => {
  await render();
  const table = $('[data-testid="ledger-table"]');
  expect(table.parentElement.className).toMatch(/hidden md:block/);
  expect([...table.querySelectorAll('th')].map((t) => t.textContent)).toEqual(['Encaissé le', 'Client', 'Nature', 'Mission', 'Repas', 'Total', 'Mode']);
  const rows = [...table.querySelectorAll('tbody tr')].map((r) => text(r));
  expect(rows[0]).toBe('05/10/2026—Traduction écrite (3 pages)115,50 €—115,50 €Chèque');
  expect(rows[1]).toBe('10/11/2026Tribunal de CréteilInterprétariat du 15/09/2026250,80 €20,00 €270,80 €Virement');
  expect(text($('[data-testid="ledger-total"]'))).toBe('386,30 €');
  const mobile = $('ul.md\\:hidden[aria-label="Encaissements"]');
  expect(text(mobile)).toContain('Encaissé le 05/10/2026');
  expect(text(mobile)).toContain('Total encaissé · 2 missions386,30 €');
});

test('export CSV et impression', async () => {
  await render();
  act(() => byText('button', 'CSV').click());
  expect(format.downloadCsv).toHaveBeenCalledTimes(1);
  const [name, rows] = format.downloadCsv.mock.calls[0];
  expect(name).toBe('livre-recettes-2026-T4.csv');
  expect(rows[1]).toEqual(['05/10/2026', '', 'Traduction écrite (3 pages)', '115,50', '0,00', '115,50', 'Chèque']);
  expect(rows[rows.length - 1]).toEqual(['Total encaissé', '', '2 missions', '366,30', '20,00', '386,30', '']);
  act(() => byText('button', 'Imprimer / PDF').click());
  expect(printSpy).toHaveBeenCalled();
  // zones imprimées / masquées
  expect($('.fiscal-print #livre-recettes')).not.toBeNull();
  expect($('#encours').className).toMatch(/fiscal-no-print/);
  expect($('#reglages-fiscaux').className).toMatch(/fiscal-no-print/);
});

test('aucun encaissement : message, CSV désactivé', async () => {
  api.listPaidMissionsForPeriod.mockResolvedValue([]);
  await render();
  expect(text()).toContain('Aucun encaissement enregistré sur cette période.');
  expect(byText('button', 'CSV').disabled).toBe(true);
  expect(text($('[data-testid="fiscal-declared"]'))).toBe('0,00 €');
});

test('encours : total dû, tri par ancienneté, mise en évidence au-delà de 90 jours', async () => {
  await render();
  expect(api.listUnpaidMissions).toHaveBeenCalledWith('u-test');
  expect(text($('[data-testid="outstanding-total"]'))).toBe('273,30 €');
  expect(text($('[data-testid="outstanding-overdue"]'))).toBe('131,50 €');
  const rows = [...$('[data-testid="outstanding-table"]').querySelectorAll('tbody tr')];
  expect(rows.map((r) => r.children[1].textContent)).toEqual(['01/09/2026', '01/10/2026', '20/12/2026']);
  expect(text(rows[0])).toContain('120 jours (+90 j)');
  expect(rows[0].className).toMatch(/bg-red-50/);
  expect(text(rows[1])).toContain('90 jours');
  expect(rows[1].className).not.toMatch(/bg-red-50/);
  const cards = $('ul.md\\:hidden[aria-label="Missions non payées"]');
  expect(cards.querySelectorAll('li')).toHaveLength(3);
  expect(cards.querySelector('li').className).toMatch(/bg-red-50/);
});

test('marquage par lot : filtre client, tout cocher, total de la sélection, une requête', async () => {
  await render();
  typeInto($('#encours-client'), 'creteil');
  await flush();
  expect($$('[data-testid="outstanding-table"] tbody tr')).toHaveLength(2);
  const btn = $('[data-testid="mark-paid"]');
  expect(btn.disabled).toBe(true);
  expect(text(btn)).toBe('Marquer payées (0)');
  act(() => byText('label', 'Tout cocher').querySelector('input').click());
  expect(text($('[data-testid="selection-total"]'))).toBe('141,80 €');
  expect(text(btn)).toBe('Marquer payées (2)');
  // mode « Chèque », date par défaut = aujourd'hui
  expect($('#lot-date').value).toBe('30/12/2026');
  typeInto($('#lot-method'), 'cheque');
  act(() => btn.click());
  await flush();
  await flush();
  expect(api.setMissionsPaid).toHaveBeenCalledTimes(1);
  expect(api.setMissionsPaid).toHaveBeenCalledWith(['u3', 'u1'], { paidAt: '2026-12-30', method: 'cheque' });
  expect(text()).toContain('2 missions marquées payées le 30/12/2026 (Chèque) : 141,80 € sélectionnés.');
  expect(api.listUnpaidMissions).toHaveBeenCalledTimes(2); // rechargement
  expect(api.listPaidMissionsForPeriod).toHaveBeenCalledTimes(2);
});

test('marquage par lot : filtre par période de mission, case individuelle', async () => {
  await render();
  typeInto($('#encours-from'), '01092026');
  typeInto($('#encours-to'), '30092026');
  await flush();
  const rows = $$('[data-testid="outstanding-table"] tbody tr');
  expect(rows).toHaveLength(1);
  act(() => rows[0].querySelector('input[type="checkbox"]').click());
  expect(text($('[data-testid="selection-total"]'))).toBe('131,50 €');
  act(() => byText('button', 'Effacer les filtres').click());
  expect($$('[data-testid="outstanding-table"] tbody tr')).toHaveLength(3);
});

test('réglages : aucun taux pré-rempli, lien URSSAF, validation puis enregistrement (upsert)', async () => {
  await render();
  expect($('#fiscal-rate').value).toBe('');
  expect($('#fiscal-rate').className).toMatch(/text-base sm:text-sm/);
  expect($$('a').some((a) => a.getAttribute('href') === 'https://www.autoentrepreneur.urssaf.fr' && a.getAttribute('rel').includes('noopener'))).toBe(true);
  const save = byText('button', 'Enregistrer les réglages');
  typeInto($('#fiscal-rate'), '120');
  act(() => save.click());
  await flush();
  expect(api.saveFiscalSettings).not.toHaveBeenCalled();
  expect(text()).toContain('Taux de cotisations : saisis un pourcentage entre 0 et 100');
  typeInto($('#fiscal-rate'), '24,6');
  act(() => byText('[role="radio"]', 'Mensuelle').click());
  act(() => save.click());
  await flush();
  await flush();
  expect(api.saveFiscalSettings).toHaveBeenCalledWith('u-test', expect.objectContaining({ periodicity: 'monthly', contribution_rate: 24.6, include_meals: true }));
  expect(text()).toContain('Réglages enregistrés.');
  // la périodicité enregistrée s'applique au sélecteur
  expect(text($('[data-testid="fiscal-period"]'))).toBe('novembre 2026');
  expect($('[data-testid="contrib-total"]')).not.toBeNull();
});

test('réglages indisponibles (migration non exécutée) : message, valeurs par défaut', async () => {
  api.getFiscalSettings.mockRejectedValue(new Error('relation "public.fiscal_settings" does not exist'));
  await render();
  expect(text()).toContain('Chargement des réglages impossible');
  expect(text($('[data-testid="fiscal-period"]'))).toBe('T4 2026 (oct. – déc.)');
});

test('navigation : lien Fiscal dans l\'en-tête (cibles ≥ 40 px)', async () => {
  await render();
  const links = [...$('nav[aria-label="Pages du suivi"]').querySelectorAll('a')];
  expect(links.map((a) => a.getAttribute('href'))).toEqual(['/calculateur-ca', '/calculateur-ca/stats', '/calculateur-ca/fiscal']);
  expect(links.map((a) => a.textContent.trim())).toEqual(['Calculateur', 'Statistiques', 'Fiscal']);
  links.forEach((a) => expect(a.className).toMatch(/\bh-10\b/));
});
