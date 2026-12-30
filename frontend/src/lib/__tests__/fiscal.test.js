// Suivi fiscal (fonctions pures) : échéances URSSAF, périodes, CA encaissé, cotisations estimées (ACRE, VL),
// encours, filtres du marquage par lot, réglages, livre des recettes CSV. Données fictives.
process.env.TZ = 'Europe/Paris';
const f = require('../fiscal');
const { csvNum } = require('../format');

const Q = (year, index) => ({ periodicity: 'quarterly', year, index });
const M = (year, index) => ({ periodicity: 'monthly', year, index });
const mission = (id, extra = {}) => ({
  id, mission_date: '2026-10-05', mission_type: 'hourly', amount: '100.00', meal_amount: '0.00', client: null,
  paid_at: null, payment_method: null, ...extra,
});

describe('échéances de déclaration', () => {
  test('trimestriel : T1 30/04, T2 31/07, T3 31/10, T4 31/01 de l\'année suivante', () => {
    expect([1, 2, 3, 4].map((q) => f.declarationDeadline(Q(2026, q)))).toEqual([
      '2026-04-30', '2026-07-31', '2026-10-31', '2027-01-31',
    ]);
  });
  test('mensuel : dernier jour du mois suivant (février bissextile, décembre -> janvier)', () => {
    expect(f.declarationDeadline(M(2026, 1))).toBe('2026-02-28');
    expect(f.declarationDeadline(M(2028, 1))).toBe('2028-02-29');
    expect(f.declarationDeadline(M(2026, 3))).toBe('2026-04-30');
    expect(f.declarationDeadline(M(2026, 7))).toBe('2026-08-31');
    expect(f.declarationDeadline(M(2026, 11))).toBe('2026-12-31');
    expect(f.declarationDeadline(M(2026, 12))).toBe('2027-01-31');
  });
  test('période par défaut : première échéance non dépassée', () => {
    expect(f.defaultFiscalPeriod('quarterly', '2026-12-30')).toEqual(Q(2026, 4));
    expect(f.defaultFiscalPeriod('quarterly', '2027-01-10')).toEqual(Q(2026, 4));
    expect(f.defaultFiscalPeriod('quarterly', '2027-01-31')).toEqual(Q(2026, 4));
    expect(f.defaultFiscalPeriod('quarterly', '2027-02-01')).toEqual(Q(2027, 1));
    expect(f.defaultFiscalPeriod('quarterly', '2026-04-15')).toEqual(Q(2026, 1));
    expect(f.defaultFiscalPeriod('monthly', '2026-12-30')).toEqual(M(2026, 11));
    expect(f.defaultFiscalPeriod('monthly', '2027-01-31')).toEqual(M(2026, 12));
    expect(f.defaultFiscalPeriod('monthly', '2027-02-01')).toEqual(M(2027, 1));
  });
});

describe('périodes', () => {
  test('bornes [from, to[', () => {
    expect(f.fiscalPeriodBounds(Q(2026, 1))).toEqual({ from: '2026-01-01', to: '2026-04-01' });
    expect(f.fiscalPeriodBounds(Q(2026, 4))).toEqual({ from: '2026-10-01', to: '2027-01-01' });
    expect(f.fiscalPeriodBounds(M(2026, 2))).toEqual({ from: '2026-02-01', to: '2026-03-01' });
    expect(f.fiscalPeriodBounds(M(2026, 12))).toEqual({ from: '2026-12-01', to: '2027-01-01' });
  });
  test('décalage, y compris changement d\'année', () => {
    expect(f.shiftFiscalPeriod(Q(2026, 4), 1)).toEqual(Q(2027, 1));
    expect(f.shiftFiscalPeriod(Q(2026, 1), -1)).toEqual(Q(2025, 4));
    expect(f.shiftFiscalPeriod(Q(2026, 2), -9)).toEqual(Q(2024, 1));
    expect(f.shiftFiscalPeriod(M(2026, 1), -1)).toEqual(M(2025, 12));
    expect(f.shiftFiscalPeriod(M(2026, 12), 13)).toEqual(M(2028, 1));
  });
  test('libellés et codes', () => {
    expect(f.fiscalPeriodLabel(Q(2026, 4))).toBe('T4 2026 (oct. – déc.)');
    expect(f.fiscalPeriodLabel(M(2026, 3))).toBe('mars 2026');
    expect(f.fiscalPeriodCode(Q(2026, 4))).toBe('2026-T4');
    expect(f.fiscalPeriodCode(M(2026, 3))).toBe('2026-03');
    expect(f.periodContaining('quarterly', '2026-09-30')).toEqual(Q(2026, 3));
  });
});

describe('CA encaissé', () => {
  const paid = [
    mission(1, { amount: '250.80', meal_amount: '20.00', paid_at: '2026-10-10' }),
    mission(2, { amount: '115.50', meal_amount: '0.00', paid_at: '2026-11-02', mission_type: 'pages', pages_count: 3 }),
    mission(3, { amount: '0.1', meal_amount: '0.2', paid_at: '2026-12-01' }),
  ];
  test('missions + repas au centime (pas d\'erreur de flottant)', () => {
    expect(f.computeReceipts(paid)).toEqual({
      count: 3, missions: 366.4, meals: 20.2, total: 386.6, declared: 386.6, includeMeals: true,
    });
  });
  test('repas exclus si includeMeals = false', () => {
    const r = f.computeReceipts(paid, { includeMeals: false });
    expect(r.declared).toBe(366.4);
    expect(r.total).toBe(386.6);
  });
  test('valeurs absentes = 0', () => {
    expect(f.computeReceipts([{ id: 1 }]).total).toBe(0);
    expect(f.computeReceipts(undefined).count).toBe(0);
  });
});

describe('cotisations estimées', () => {
  const settings = (extra) => ({ ...f.DEFAULT_SETTINGS, ...extra });
  const paid = [
    mission(1, { amount: '1000.00', meal_amount: '20.00', paid_at: '2026-10-10' }),
    mission(2, { amount: '500.00', meal_amount: '0.00', paid_at: '2026-11-20' }),
  ];
  test('taux non saisi : aucun calcul', () => {
    const c = f.computeContributions(paid, settings());
    expect(c.available).toBe(false);
    expect(c.contributions).toBeUndefined();
    expect(f.computeContributions(paid, null).available).toBe(false);
  });
  test('taux simple, repas inclus par défaut, arrondi au centime', () => {
    const c = f.computeContributions(paid, settings({ contribution_rate: '24.6' }));
    expect(c).toMatchObject({ available: true, base: 1520, rate: 24.6, contributions: 373.92, gross: 373.92, acre: null, vl: null, total: 373.92 });
    const r = f.computeContributions([mission(1, { amount: '123.45', paid_at: '2026-10-01' })], settings({ contribution_rate: 21.2 }));
    expect(r.contributions).toBe(26.17); // 26,1714
    const half = f.computeContributions([mission(1, { amount: '1.25', paid_at: '2026-10-01' })], settings({ contribution_rate: 10 }));
    expect(half.contributions).toBe(0.13); // 0,125 -> 0,13
  });
  test('repas exclus de la base', () => {
    const c = f.computeContributions(paid, settings({ contribution_rate: 20, include_meals: false }));
    expect(c.base).toBe(1500);
    expect(c.contributions).toBe(300);
  });
  test('ACRE au prorata des encaissements dans [début, fin] (bornes incluses)', () => {
    const s = settings({ contribution_rate: 20, acre_start: '2025-11-20', acre_end: '2026-11-19', acre_reduction: 50 });
    const c = f.computeContributions(paid, s);
    // mission 1 (1020 €, payée le 10/10) dans l'ACRE : 1020 × 20 % × 50 % = 102 ; mission 2 (500 €, le 20/11) hors ACRE : 100
    expect(c.acre).toEqual({ base: 1020, reduction: 50, saving: 102, partial: true });
    expect(c.gross).toBe(304);
    expect(c.contributions).toBe(202);
    expect(c.total).toBe(202);
    const incl = f.computeContributions(paid, { ...s, acre_end: '2026-11-20' });
    expect(incl.acre.partial).toBe(false);
    expect(incl.contributions).toBe(152);
  });
  test('ACRE incomplète ou sans réduction : ignorée', () => {
    expect(f.computeContributions(paid, settings({ contribution_rate: 20, acre_start: '2026-01-01', acre_reduction: 50 })).acre).toBeNull();
    expect(f.computeContributions(paid, settings({ contribution_rate: 20, acre_start: '2026-01-01', acre_end: '2026-12-31', acre_reduction: 0 })).acre).toBeNull();
    expect(f.computeContributions(paid, settings({ contribution_rate: 20, acre_start: '2027-01-01', acre_end: '2027-12-31', acre_reduction: 50 })).acre).toBeNull();
  });
  test('versement libératoire (non réduit par l\'ACRE), seulement si activé', () => {
    const s = settings({ contribution_rate: 20, acre_start: '2026-01-01', acre_end: '2026-12-31', acre_reduction: 50, vl_enabled: true, vl_rate: '2.2' });
    const c = f.computeContributions(paid, s);
    expect(c.contributions).toBe(152);
    expect(c.vl).toEqual({ rate: 2.2, amount: 33.44 });
    expect(c.total).toBe(185.44);
    expect(f.computeContributions(paid, { ...s, vl_enabled: false }).vl).toBeNull();
    expect(f.computeContributions(paid, { ...s, vl_rate: null }).vl).toBeNull();
  });
  test('aucune mission : 0 €', () => {
    expect(f.computeContributions([], settings({ contribution_rate: 20 }))).toMatchObject({ available: true, base: 0, total: 0 });
  });
});

describe('encours et lot', () => {
  const unpaid = [
    mission('a', { mission_date: '2026-12-20', amount: '65.00', client: 'Tribunal de Créteil' }),
    mission('b', { mission_date: '2026-09-01', amount: '111.50', meal_amount: '20.00', client: 'Commissariat 18e' }),
    mission('c', { mission_date: '2026-10-01', amount: '76.80', client: 'TRIBUNAL de creteil' }),
    mission('d', { mission_date: '2026-08-01', paid_at: '2026-09-01', payment_method: 'virement' }),
  ];
  test('ancienneté en jours (indépendante de l\'heure d\'été), tri du plus ancien au plus récent, > 90 j', () => {
    expect(f.daysBetween('2026-03-28', '2026-03-30')).toBe(2);
    expect(f.daysBetween('2026-10-24', '2026-10-26')).toBe(2);
    const o = f.outstanding(unpaid, '2026-12-30');
    expect(o.items.map((m) => [m.id, m.ageDays, m.overdue])).toEqual([['b', 120, true], ['c', 90, false], ['a', 10, false]]);
    expect(o).toMatchObject({ count: 3, total: 273.3, overdueCount: 1, overdueTotal: 131.5 });
  });
  test('mission datée dans le futur : ancienneté 0', () => {
    expect(f.outstanding([mission('x', { mission_date: '2027-01-05' })], '2026-12-30').items[0].ageDays).toBe(0);
  });
  test('filtre par période de mission (bornes incluses) et client (casse / accents ignorés)', () => {
    expect(f.filterMissions(unpaid, { from: '2026-09-01', to: '2026-10-01' }).map((m) => m.id)).toEqual(['b', 'c']);
    expect(f.filterMissions(unpaid, { client: 'tribunal de créteil' }).map((m) => m.id)).toEqual(['a', 'c']);
    expect(f.filterMissions(unpaid, { client: '  ' })).toHaveLength(4);
    expect(f.filterMissions(unpaid, {})).toHaveLength(4);
  });
  test('total de la sélection = prestations + repas', () => {
    expect(f.selectionTotal(unpaid, ['b', 'c'])).toBe(208.3);
    expect(f.selectionTotal(unpaid, new Set(['a']))).toBe(65);
    expect(f.selectionTotal(unpaid, [])).toBe(0);
  });
});

describe('paiement : modes et dates', () => {
  test('modes de la contrainte SQL', () => {
    expect(f.PAYMENT_METHODS.map((m) => m.id)).toEqual(['virement', 'cheque', 'especes', 'autre']);
    expect(f.DEFAULT_PAYMENT_METHOD).toBe('virement');
    expect(f.paymentLabel('cheque')).toBe('Chèque');
    expect(f.paymentLabel(null)).toBe('—');
    expect(f.isPaymentMethod('bitcoin')).toBe(false);
  });
  test('date d\'encaissement valide à partir de 2000', () => {
    expect(f.isValidPaidAt('2026-12-30')).toBe(true);
    expect(f.isValidPaidAt('2000-01-01')).toBe(true);
    expect(f.isValidPaidAt('1999-12-31')).toBe(false);
    expect(f.isValidPaidAt('2026-02-30')).toBe(false);
    expect(f.isValidPaidAt('')).toBe(false);
    expect(f.isValidPaidAt(undefined)).toBe(false);
  });
  test('nature de la mission', () => {
    expect(f.missionNature(mission(1, { mission_date: '2026-11-13' }))).toBe('Interprétariat du 13/11/2026');
    expect(f.missionNature(mission(1, { mission_type: 'pages', pages_count: 3 }))).toBe('Traduction écrite (3 pages)');
    expect(f.missionNature(mission(1, { mission_type: 'pages', pages_count: 1 }))).toBe('Traduction écrite (1 page)');
  });
});

describe('réglages fiscaux', () => {
  test('aucun taux par défaut ; trimestriel et repas inclus par défaut', () => {
    expect(f.DEFAULT_SETTINGS).toMatchObject({ periodicity: 'quarterly', contribution_rate: null, vl_enabled: false, include_meals: true });
    expect(f.normalizeSettings(null)).toEqual(f.DEFAULT_SETTINGS);
  });
  test('ligne lue en base (numeric en texte)', () => {
    expect(f.normalizeSettings({ periodicity: 'monthly', contribution_rate: '24.600', acre_start: '2026-01-01', acre_end: '2026-12-31',
      acre_reduction: '50.000', vl_enabled: true, vl_rate: '2.200', include_meals: false, user_id: 'u' })).toEqual({
      periodicity: 'monthly', contribution_rate: 24.6, acre_start: '2026-01-01', acre_end: '2026-12-31', acre_reduction: 50,
      vl_enabled: true, vl_rate: 2.2, include_meals: false,
    });
  });
  test('taux au format français', () => {
    expect(f.parseRate('24,6')).toBe(24.6);
    expect(f.parseRate(' 24.6 % ')).toBe(24.6);
    expect(f.parseRate('')).toBeNull();
    expect(f.parseRate('abc')).toBeNaN();
    expect(f.parseRate('1,2345')).toBeNaN();
    expect(f.rateToText(24.6)).toBe('24,6');
    expect(f.rateToText(null)).toBe('');
    expect(f.pct(24.6)).toBe('24,6 %');
  });
  const form = (extra) => ({ ...f.settingsToForm(f.DEFAULT_SETTINGS), ...extra });
  test('formulaire vide : valide, aucun taux', () => {
    const { settings, errors } = f.validateSettingsForm(form());
    expect(errors).toEqual({});
    expect(settings).toEqual(f.DEFAULT_SETTINGS);
  });
  test('formulaire complet', () => {
    const { settings, errors } = f.validateSettingsForm(form({ periodicity: 'monthly', contribution_rate: '24,6', acre_start: '2026-01-01',
      acre_end: '2026-12-31', acre_reduction: '50', vl_enabled: true, vl_rate: '2,2', include_meals: false }));
    expect(errors).toEqual({});
    expect(settings).toEqual({ periodicity: 'monthly', contribution_rate: 24.6, acre_start: '2026-01-01', acre_end: '2026-12-31',
      acre_reduction: 50, vl_enabled: true, vl_rate: 2.2, include_meals: false });
  });
  test('erreurs : taux hors plage, ACRE incomplète ou inversée, VL sans taux', () => {
    expect(Object.keys(f.validateSettingsForm(form({ contribution_rate: '120' })).errors)).toEqual(['contribution_rate']);
    expect(Object.keys(f.validateSettingsForm(form({ contribution_rate: 'x' })).errors)).toEqual(['contribution_rate']);
    expect(Object.keys(f.validateSettingsForm(form({ acre_start: '2026-01-01' })).errors).sort()).toEqual(['acre_end', 'acre_reduction']);
    expect(f.validateSettingsForm(form({ acre_start: '2026-06-01', acre_end: '2026-01-01', acre_reduction: '50' })).errors.acre_end)
      .toMatch(/postérieure/);
    expect(Object.keys(f.validateSettingsForm(form({ vl_enabled: true })).errors)).toEqual(['vl_rate']);
  });
  test('VL désactivé : taux valide conservé, taux invalide ignoré', () => {
    expect(f.validateSettingsForm(form({ vl_rate: '2,2' })).settings.vl_rate).toBe(2.2);
    const r = f.validateSettingsForm(form({ vl_rate: 'n/a' }));
    expect(r.errors).toEqual({});
    expect(r.settings.vl_rate).toBeNull();
  });
  test('aller-retour réglages -> formulaire -> réglages', () => {
    const s = { ...f.DEFAULT_SETTINGS, contribution_rate: 21.2, acre_start: '2026-01-01', acre_end: '2026-12-31', acre_reduction: 50 };
    expect(f.validateSettingsForm(f.settingsToForm(s)).settings).toEqual(s);
  });
});

describe('livre des recettes CSV', () => {
  test('trié par date d\'encaissement, format FR, total', () => {
    const rows = f.ledgerCsvRows([
      mission(2, { paid_at: '2026-11-02', mission_type: 'pages', pages_count: 3, amount: '115.50', client: 'Cour d\'appel', payment_method: 'cheque' }),
      mission(1, { paid_at: '2026-10-10', mission_date: '2026-09-15', amount: '250.80', meal_amount: '20.00', payment_method: 'virement' }),
    ], csvNum);
    expect(rows[0]).toEqual(["Date d'encaissement", 'Client', 'Nature', 'Montant mission (EUR)', 'Repas (EUR)', 'Total (EUR)', 'Mode de paiement']);
    expect(rows[1]).toEqual(['10/10/2026', '', 'Interprétariat du 15/09/2026', '250,80', '20,00', '270,80', 'Virement']);
    expect(rows[2]).toEqual(['02/11/2026', "Cour d'appel", 'Traduction écrite (3 pages)', '115,50', '0,00', '115,50', 'Chèque']);
    expect(rows[3]).toEqual([]);
    expect(rows[4]).toEqual(['Total encaissé', '', '2 missions', '366,30', '20,00', '386,30', '']);
  });
});
