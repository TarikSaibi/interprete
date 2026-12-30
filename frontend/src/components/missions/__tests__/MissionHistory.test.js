// Historique utilisateur : totaux mixtes heures / pages, badges, quantité, suppression, export CSV, erreurs.
// missionsApi simulé : aucun appel réseau. Données fictives.
process.env.TZ = 'Europe/Paris';

jest.mock('@/lib/supabase', () => ({ supabase: null, isSupabaseConfigured: false }));
jest.mock('@/lib/missionsApi', () => ({
  ...jest.requireActual('@/lib/missionsApi'),
  listMissionsForMonth: jest.fn(),
  deleteMission: jest.fn(),
  setMissionPaid: jest.fn(),
  setMissionUnpaid: jest.fn(),
}));
jest.mock('@/lib/format', () => ({
  ...jest.requireActual('@/lib/format'),
  downloadCsv: jest.fn(),
}));

const React = require('react');
const { act } = require('react');
const { createRoot } = require('react-dom/client');
const api = require('@/lib/missionsApi');
const format = require('@/lib/format');
const { MissionHistory } = require('@/components/missions/MissionHistory');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const HOURLY = {
  id: 'h1', mission_date: '2026-11-13', mission_type: 'hourly', start_time: '21:00:00', end_time: '01:00:00',
  hours_count: 4, pages_count: null, amount: '250.80', meal_amount: '20.00', client: 'Tribunal X', notes: null,
  breakdown: [{ label: '1ère heure', clockLabel: 'ven. 21:00', regimeLabel: 'Lundi au vendredi, de 7h à 22h', rate: 65 }],
};
const PAGES = {
  id: 'p1', mission_date: '2026-11-20', mission_type: 'pages', start_time: null, end_time: null,
  hours_count: null, pages_count: 3, amount: '115.50', meal_amount: '0.00', client: null, notes: 'Jugement',
  breakdown: [{ label: 'Traduction écrite', clockLabel: '3 pages × 38,50 €', regimeLabel: 'Page de 250 mots (texte en français)', rate: 115.5 }],
};
const LEGACY = { // ancienne ligne sans mission_type
  id: 'l1', mission_date: '2026-11-02', start_time: '09:00:00', end_time: '10:00:00', hours_count: 1,
  amount: '65.00', meal_amount: null, client: null, notes: null, breakdown: [],
};

let container;
let root;
let confirmSpy;
beforeEach(() => {
  api.listMissionsForMonth.mockResolvedValue([HOURLY, PAGES]);
  api.deleteMission.mockResolvedValue(undefined);
  confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  confirmSpy.mockRestore();
});

const flush = () => act(async () => {});
const text = (el = container) => el.textContent.replace(/[  ]/g, ' ');
const table = () => container.querySelector('table');
const mobile = () => container.querySelector('.md\\:hidden');
async function renderHistory(props = {}) {
  act(() => root.render(<MissionHistory month="2026-11" onMonthChange={() => {}} refreshToken={0} {...props} />));
  await flush();
}

test('charge le mois demandé et affiche les totaux mixtes heures + pages', async () => {
  await renderHistory();
  expect(api.listMissionsForMonth).toHaveBeenCalledWith('2026-11');
  const t = text();
  expect(t).toContain('Missions2');
  expect(t).toContain('4 h');
  expect(t).toContain('+ 3 pages traduites');
  expect(t).toContain('CA du mois386,30 €'); // prestations 366,30 + repas 20
  expect(t).toContain('dont prestations 366,30 €');
  expect(t).toContain('dont repas 20,00 €');
  expect(t).toContain('Interprétariat : 4 hCA 270,80 € (dont repas 20,00 €)');
  expect(t).toContain('Traduction écrite : 3 pagesCA 115,50 €');
  expect(t).not.toMatch(/NaN|undefined|vacation/i);
});

test('tableau : badges Oral / Écrit, colonne Quantité, horaires 24 h, « — » sans repas', async () => {
  await renderHistory();
  const headers = [...table().querySelectorAll('th')].map((th) => th.textContent);
  expect(headers).toEqual(['', 'Date', 'Type / horaires', 'Client / lieu', 'Quantité', 'Prestations', 'Repas', 'CA', 'Paiement', '']);
  const rows = [...table().querySelectorAll('tbody tr')].map((r) => text(r));
  expect(rows[0]).toContain('Oral');
  expect(rows[0]).toContain('21:00 → 01:00');
  expect(rows[0]).toContain('4 h');
  expect(rows[0]).toMatch(/13\/11\/2026/);
  expect(rows[1]).toContain('Écrit');
  expect(rows[1]).toContain('Traduction écrite');
  expect(rows[1]).toContain('3 pages');
  expect(rows[1]).toContain('115,50 €');
  const cells = [...table().querySelectorAll('tbody tr')[1].querySelectorAll('td')].map((td) => text(td));
  expect(cells[6]).toBe('—'); // repas
  const foot = text(table().querySelector('tfoot'));
  expect(foot).toContain('Sous-total interprétariat4 h250,80 €20,00 €270,80 €');
  expect(foot).toContain('Sous-total traduction écrite3 pages115,50 €—115,50 €');
  expect(foot).toContain('4 h · 3 p.366,30 €20,00 €386,30 €');
});

test('mobile : cartes avec quantité et total', async () => {
  await renderHistory();
  const t = text(mobile());
  expect(t).toContain('Traduction écrite · 3 pages');
  expect(t).toContain('21:00 → 01:00 · 4 h');
  expect(t).toContain('4 h · 3 pages');
});

test('ancienne mission sans type : badge Oral, quantité en heures', async () => {
  api.listMissionsForMonth.mockResolvedValue([LEGACY]);
  await renderHistory();
  const row = text(table().querySelector('tbody tr'));
  expect(row).toContain('Oral');
  expect(row).toContain('1 h');
  expect(row).toContain('09:00 → 10:00');
  expect(text()).not.toContain('pages traduites');
});

test('mois vide : message et export CSV désactivé', async () => {
  api.listMissionsForMonth.mockResolvedValue([]);
  await renderHistory();
  expect(text()).toContain('Aucune mission ce mois-ci.');
  expect(container.querySelector('[aria-label="Exporter le mois en CSV"]').disabled).toBe(true);
});

test('erreur de chargement traduite en français', async () => {
  api.listMissionsForMonth.mockRejectedValue(new Error('JWT expired'));
  await renderHistory();
  expect(container.querySelector('[role="alert"]').textContent).toBe('Chargement impossible : Session expirée : reconnecte-toi.');
});

test('suppression confirmée : deleteMission(id) et ligne retirée', async () => {
  await renderHistory();
  const del = container.querySelector('[aria-label="Supprimer la mission du 20/11/2026"]');
  await act(async () => del.click());
  expect(confirmSpy.mock.calls[0][0]).toMatch(/Traduction écrite/);
  expect(api.deleteMission).toHaveBeenCalledWith('p1');
  expect(container.querySelector('[aria-label="Supprimer la mission du 20/11/2026"]')).toBeNull();
  expect(text()).toContain('Missions1');
});

test('suppression annulée : aucun appel', async () => {
  confirmSpy.mockReturnValue(false);
  await renderHistory();
  await act(async () => container.querySelector('[aria-label="Supprimer la mission du 13/11/2026"]').click());
  expect(api.deleteMission).not.toHaveBeenCalled();
});

test('export CSV : colonnes Type / Pages, montants à virgule, dates jj/mm/aaaa', async () => {
  await renderHistory();
  act(() => container.querySelector('[aria-label="Exporter le mois en CSV"]').click());
  const [filename, rows] = format.downloadCsv.mock.calls[0];
  expect(filename).toBe('missions-2026-11.csv');
  expect(rows[0]).toEqual(['Date', 'Type', 'Début', 'Fin', 'Heures facturées', 'Pages', 'Prestations (EUR)', 'Repas (EUR)', 'CA (EUR)', 'Client / lieu', 'Notes']);
  expect(rows[1]).toEqual(['13/11/2026', 'Interprétariat', '21:00', '01:00', 4, '', '250,80', '20,00', '270,80', 'Tribunal X', null]);
  expect(rows[2]).toEqual(['20/11/2026', 'Traduction écrite', '', '', '', 3, '115,50', '0,00', '115,50', null, 'Jugement']);
});

test('détail dépliable : montant figé du breakdown affiché', async () => {
  await renderHistory();
  const toggles = container.querySelectorAll('table [aria-expanded]');
  act(() => toggles[1].click());
  expect(text(table())).toContain('3 pages × 38,50 €');
  expect(text(table())).toContain('Notes : Jugement');
});

test('navigation : mois précédent / suivant', async () => {
  const months = [];
  await renderHistory({ onMonthChange: (m) => months.push(m) });
  act(() => container.querySelector('[aria-label="Mois précédent"]').click());
  act(() => container.querySelector('[aria-label="Mois suivant"]').click());
  expect(months).toEqual(['2026-10', '2026-12']);
});

describe('modification', () => {
  test('sans onEdit : aucun bouton Modifier', async () => {
    await renderHistory();
    expect(container.querySelector('[aria-label^="Modifier la mission"]')).toBeNull();
    expect(text(mobile())).not.toContain('Modifier');
  });

  test('tableau : bouton Modifier (≥ 40 px) par ligne -> onEdit(mission)', async () => {
    const onEdit = jest.fn();
    await renderHistory({ onEdit });
    const btn = container.querySelector('[aria-label="Modifier la mission du 13/11/2026"]');
    expect(btn.className).toContain('h-10 w-10');
    act(() => btn.click());
    expect(onEdit).toHaveBeenCalledWith(HOURLY);
  });

  test('carte mobile dépliée : bouton Modifier -> onEdit(mission)', async () => {
    const onEdit = jest.fn();
    await renderHistory({ onEdit });
    const card = mobile().querySelector('article');
    act(() => card.querySelector('button').click()); // déplie
    const btn = [...card.querySelectorAll('button')].find((b) => b.textContent.includes('Modifier'));
    expect(btn.className).toContain('h-11');
    act(() => btn.click());
    expect(onEdit).toHaveBeenCalledWith(HOURLY);
  });

  test('ligne en cours de modification surlignée ; suppression -> onDeleted', async () => {
    const onDeleted = jest.fn();
    await renderHistory({ onEdit: () => {}, editingId: 'p1', onDeleted });
    expect(table().querySelectorAll('tbody tr')[1].className).toContain('bg-amber-50');
    await act(async () => container.querySelector('[aria-label="Supprimer la mission du 20/11/2026"]').click());
    expect(onDeleted).toHaveBeenCalledWith(PAGES);
  });
});

describe('paiement (badge « Payée » / « Non payée » + interrupteur + filtre)', () => {
  const PAID = { ...HOURLY, id: 'h2', mission_date: '2026-11-14', paid_at: '2026-12-15', payment_method: 'virement' };
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 30, 12, 0));
    api.listMissionsForMonth.mockResolvedValue([HOURLY, PAID]);
    api.setMissionPaid.mockImplementation(async (id, paidAt) => ({ id, paid_at: paidAt, payment_method: 'virement' }));
    api.setMissionUnpaid.mockImplementation(async (id) => ({ id, paid_at: null, payment_method: null }));
  });
  afterEach(() => jest.useRealTimers());
  const switches = (scope) => [...scope.querySelectorAll('[role="switch"]')];
  const filterBtn = (label) => [...container.querySelectorAll('[role="radiogroup"][aria-label="Filtrer par paiement"] button')]
    .find((b) => b.textContent === label);

  test('tableau et cartes : badges, date discrète et interrupteurs (cibles 40 px)', async () => {
    await renderHistory();
    const rows = [...table().querySelectorAll('tbody tr')];
    expect(text(rows[0])).toContain('Non payée');
    expect(text(rows[1])).toContain('Payée');
    expect(rows[1].querySelector('[data-testid="paid-at"]').textContent).toBe('Payée le 15/12/2026');
    expect(switches(table()).map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    switches(table()).forEach((b) => expect(b.className).toMatch(/\bh-10\b/));
    expect(text(mobile())).toContain('Non payée');
    expect(text(mobile())).toContain('Payée le 15/12/2026');
    expect(switches(mobile())).toHaveLength(2);
  });

  test('activation : payée aujourd\'hui, sans formulaire ni confirmation, montants intacts', async () => {
    await renderHistory();
    await act(async () => switches(mobile())[0].click());
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(container.querySelector('form')).toBeNull();
    expect(api.setMissionPaid).toHaveBeenCalledWith('h1', '2026-12-30');
    const row = table().querySelectorAll('tbody tr')[0];
    expect(row.querySelector('[data-testid="paid-at"]').textContent).toBe('Payée le 30/12/2026');
    expect(text(row)).toContain('270,80 €'); // montant inchangé
    expect(switches(table())[0].getAttribute('aria-checked')).toBe('true');
  });

  test('désactivation : confirmation, puis « Non payée »', async () => {
    await renderHistory();
    confirmSpy.mockReturnValueOnce(false);
    act(() => switches(table())[1].click());
    await flush();
    expect(api.setMissionUnpaid).not.toHaveBeenCalled();
    act(() => switches(table())[1].click());
    await flush();
    expect(confirmSpy.mock.calls[1][0]).toMatch(/non payée.*15\/12\/2026/);
    expect(api.setMissionUnpaid).toHaveBeenCalledWith('h2');
    expect(text(table().querySelectorAll('tbody tr')[1])).toContain('Non payée');
  });

  test('filtre Toutes / Payées / Non payées (cibles 40 px), totaux du mois inchangés', async () => {
    await renderHistory();
    const ca = () => text(table().querySelector('tfoot'));
    const before = ca();
    expect(['Toutes', 'Payées', 'Non payées'].map((l) => filterBtn(l).getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    filterBtn('Toutes').parentElement.querySelectorAll('button').forEach((b) => expect(b.className).toMatch(/\bh-10\b/));
    act(() => filterBtn('Payées').click());
    expect(table().querySelectorAll('tbody tr')).toHaveLength(1);
    expect(switches(mobile())).toHaveLength(1);
    expect(text(table().querySelector('tbody'))).toContain('Payée le 15/12/2026');
    act(() => filterBtn('Non payées').click());
    expect(text(table().querySelector('tbody'))).toContain('Non payée');
    expect(table().querySelector('[data-testid="paid-at"]')).toBeNull();
    expect(ca()).toBe(before);
    // Plus aucune mission non payée -> message dédié
    await act(async () => switches(table())[0].click());
    expect(text(table())).toContain('Aucune mission non payée ce mois-ci.');
    act(() => filterBtn('Toutes').click());
    expect(table().querySelectorAll('[role="switch"]')).toHaveLength(2);
  });

  test('erreur serveur : message en français', async () => {
    api.setMissionPaid.mockRejectedValue(new Error('permission denied for table missions'));
    await renderHistory();
    await act(async () => switches(table())[0].click());
    expect(text()).toContain('Enregistrement du paiement impossible : Action non autorisée pour ce compte.');
    expect(switches(table())[0].getAttribute('aria-checked')).toBe('false');
  });
});
