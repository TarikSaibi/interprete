// Statistiques du CA (fonctions pures) : périodes, répartitions client / régime / type.
// Données fictives. Les montants viennent TOUJOURS des valeurs enregistrées (jamais recalculés).
process.env.TZ = 'Europe/Paris';

const {
  PERIOD_KINDS, defaultPeriod, periodBounds, periodLabel, shiftPeriod, nextDay,
  classifySlot, workedMinutes, formatDuration, pctShare, computeStats,
} = require('../stats');
const { computeMissionCA, computePagesCA } = require('../caCalculator');

const frozen = (r) => r.breakdown.map(({ label, clockLabel, regimeLabel, rate }) => ({ label, clockLabel, regimeLabel, rate }));
let seq = 0;
function hourly(date, start, end, extra = {}) {
  const r = computeMissionCA({ date, startTime: start, endTime: end });
  seq += 1;
  return {
    id: seq, mission_date: date, mission_type: 'hourly', start_time: `${start}:00`, end_time: `${end}:00`,
    hours_count: r.hoursCount, pages_count: null, amount: r.total.toFixed(2), meal_amount: '0.00',
    breakdown: frozen(r), client: null, ...extra,
  };
}
function pages(date, n, extra = {}) {
  const r = computePagesCA({ pages: n });
  seq += 1;
  return {
    id: seq, mission_date: date, mission_type: 'pages', start_time: null, end_time: null, hours_count: null,
    pages_count: n, amount: r.total.toFixed(2), meal_amount: '0.00', breakdown: frozen(r), client: null, ...extra,
  };
}
const nb = (s) => s.replace(/[  ]/g, ' ');

describe('périodes', () => {
  const today = new Date(2026, 11, 24); // 24/12/2026

  test('types proposés', () => {
    expect(PERIOD_KINDS.map((k) => k.label)).toEqual(['Mois', 'Trimestre', 'Année', 'Personnalisée']);
  });

  test('période par défaut de chaque type', () => {
    expect(defaultPeriod('month', today)).toEqual({ kind: 'month', year: 2026, month: 12 });
    expect(defaultPeriod('quarter', today)).toEqual({ kind: 'quarter', year: 2026, quarter: 4 });
    expect(defaultPeriod('year', today)).toEqual({ kind: 'year', year: 2026 });
    expect(defaultPeriod('custom', today)).toEqual({ kind: 'custom', from: '2026-01-01', to: '2026-12-24' });
    expect(defaultPeriod('inconnu', today).kind).toBe('month');
  });

  test('bornes [from, to[', () => {
    expect(periodBounds({ kind: 'month', year: 2026, month: 2 })).toEqual({ from: '2026-02-01', to: '2026-03-01' });
    expect(periodBounds({ kind: 'month', year: 2026, month: 12 })).toEqual({ from: '2026-12-01', to: '2027-01-01' });
    expect(periodBounds({ kind: 'quarter', year: 2026, quarter: 1 })).toEqual({ from: '2026-01-01', to: '2026-04-01' });
    expect(periodBounds({ kind: 'quarter', year: 2026, quarter: 3 })).toEqual({ from: '2026-07-01', to: '2026-10-01' });
    expect(periodBounds({ kind: 'quarter', year: 2026, quarter: 4 })).toEqual({ from: '2026-10-01', to: '2027-01-01' });
    expect(periodBounds({ kind: 'year', year: 2025 })).toEqual({ from: '2025-01-01', to: '2026-01-01' });
    // personnalisée : date de fin incluse
    expect(periodBounds({ kind: 'custom', from: '2026-02-10', to: '2026-02-28' })).toEqual({ from: '2026-02-10', to: '2026-03-01' });
    expect(periodBounds({ kind: 'custom', from: '2026-03-01', to: '2026-03-01' })).toEqual({ from: '2026-03-01', to: '2026-03-02' });
  });

  test('période personnalisée invalide -> null', () => {
    expect(periodBounds({ kind: 'custom', from: '2026-03-02', to: '2026-03-01' })).toBeNull();
    expect(periodBounds({ kind: 'custom', from: '', to: '2026-03-01' })).toBeNull();
    expect(periodBounds({ kind: 'custom', from: '01/03/2026', to: '2026-03-01' })).toBeNull();
    expect(periodBounds({ kind: 'autre' })).toBeNull();
  });

  test('lendemain (fin de mois, fin d\'année, bissextile)', () => {
    expect(nextDay('2026-12-31')).toBe('2027-01-01');
    expect(nextDay('2028-02-28')).toBe('2028-02-29');
    expect(nextDay('2026-03-28')).toBe('2026-03-29'); // passage à l'heure d'été sans effet
  });

  test('libellés en français, dates jj/mm/aaaa', () => {
    expect(periodLabel({ kind: 'month', year: 2026, month: 8 })).toBe('août 2026');
    expect(periodLabel({ kind: 'quarter', year: 2026, quarter: 4 })).toBe('T4 2026 (oct. – déc.)');
    expect(periodLabel({ kind: 'year', year: 2026 })).toBe('2026');
    expect(periodLabel({ kind: 'custom', from: '2026-01-05', to: '2026-02-28' })).toBe('du 05/01/2026 au 28/02/2026');
    expect(periodLabel({ kind: 'custom', from: '2026-03-02', to: '2026-03-01' })).toBe('Période invalide');
  });

  test('période précédente / suivante', () => {
    expect(shiftPeriod({ kind: 'month', year: 2026, month: 1 }, -1)).toEqual({ kind: 'month', year: 2025, month: 12 });
    expect(shiftPeriod({ kind: 'month', year: 2026, month: 12 }, 1)).toEqual({ kind: 'month', year: 2027, month: 1 });
    expect(shiftPeriod({ kind: 'quarter', year: 2026, quarter: 1 }, -1)).toEqual({ kind: 'quarter', year: 2025, quarter: 4 });
    expect(shiftPeriod({ kind: 'quarter', year: 2026, quarter: 4 }, 1)).toEqual({ kind: 'quarter', year: 2027, quarter: 1 });
    expect(shiftPeriod({ kind: 'year', year: 2026 }, -1)).toEqual({ kind: 'year', year: 2025 });
    const custom = { kind: 'custom', from: '2026-01-01', to: '2026-01-31' };
    expect(shiftPeriod(custom, 1)).toBe(custom);
  });
});

describe('classement des tranches horaires enregistrées', () => {
  test('jour / nuit en semaine', () => {
    expect(classifySlot({ regimeLabel: 'Lundi au vendredi, de 7h à 22h', clockLabel: 'lun. 10:00' })).toBe('day');
    expect(classifySlot({ regimeLabel: 'Lundi au vendredi, de 22h à 7h', clockLabel: 'mar. 23:00' })).toBe('night');
  });
  test('week-end (jour et nuit) vs jour férié en semaine', () => {
    const we = 'Samedi, dimanche ou jour férié, de 7h à 22h';
    const weN = 'Samedi, dimanche ou jour férié, de 22h à 7h';
    expect(classifySlot({ regimeLabel: we, clockLabel: 'sam. 10:00' })).toBe('weekend');
    expect(classifySlot({ regimeLabel: weN, clockLabel: 'dim. 03:00' })).toBe('weekend');
    expect(classifySlot({ regimeLabel: we, clockLabel: 'mar. 10:00' })).toBe('holiday');
    expect(classifySlot({ regimeLabel: weN, clockLabel: 'ven. 23:00' })).toBe('holiday');
  });
  test('détail absent ou inconnu -> non classé', () => {
    expect(classifySlot({})).toBe('other');
    expect(classifySlot(null)).toBe('other');
    expect(classifySlot({ regimeLabel: 'Page de 250 mots (texte en français)' })).toBe('other');
  });
  test('les sorties réelles du calculateur sont bien classées', () => {
    // 14/07/2026 = mardi férié ; 26/12/2026 = samedi ; 22/12/2026 = mardi
    const ids = (date, s, e) => computeMissionCA({ date, startTime: s, endTime: e }).breakdown.map(classifySlot);
    expect(ids('2026-12-22', '21:00', '23:30')).toEqual(['day', 'night', 'night']);
    expect(ids('2026-07-14', '10:00', '12:00')).toEqual(['holiday', 'holiday']);
    expect(ids('2026-12-26', '21:30', '23:00')).toEqual(['weekend', 'weekend']);
    // vendredi 23h -> samedi : nuit de semaine puis week-end
    expect(ids('2026-12-25', '23:00', '01:00')).toEqual(['holiday', 'weekend']); // 25/12 = férié (vendredi)
    expect(ids('2026-12-18', '23:00', '01:00')).toEqual(['night', 'weekend']);
  });
});

describe('durées', () => {
  test('durée réelle (heures travaillées), y compris à cheval sur minuit', () => {
    expect(workedMinutes({ mission_type: 'hourly', start_time: '09:00:00', end_time: '10:30:00' })).toBe(90);
    expect(workedMinutes({ mission_type: 'hourly', start_time: '23:00', end_time: '01:15' })).toBe(135);
    expect(workedMinutes({ start_time: '09:00', end_time: '09:00' })).toBe(0);
    expect(workedMinutes({ mission_type: 'pages', start_time: null, end_time: null })).toBe(0);
    expect(workedMinutes({ mission_type: 'hourly', start_time: null })).toBe(0);
  });
  test('changement d\'heure : durée réelle, identique au calcul du CA (caCalculator)', () => {
    const { computeMissionCA } = require('../caCalculator');
    // nuit du passage à l'heure d'été (29/03/2026, 2 h -> 3 h) : 22:00 -> 06:00 = 7 h réelles
    const spring = { mission_type: 'hourly', mission_date: '2026-03-28', start_time: '22:00:00', end_time: '06:00:00' };
    expect(workedMinutes(spring)).toBe(7 * 60);
    expect(workedMinutes(spring)).toBe(computeMissionCA({ date: '2026-03-28', startTime: '22:00', endTime: '06:00' }).durationMinutes);
    // nuit du passage à l'heure d'hiver (25/10/2026, 3 h -> 2 h) : 22:00 -> 06:00 = 9 h réelles
    expect(workedMinutes({ ...spring, mission_date: '2026-10-24' })).toBe(9 * 60);
    // nuit ordinaire : 8 h
    expect(workedMinutes({ ...spring, mission_date: '2026-03-21' })).toBe(8 * 60);
    // agrégat : somme des durées réelles
    expect(computeStats([spring, { ...spring, id: 2, mission_date: '2026-03-21' }]).workedMinutes).toBe(15 * 60);
  });
  test('format « 12 h 05 »', () => {
    expect(formatDuration(0)).toBe('0 h');
    expect(formatDuration(180)).toBe('3 h');
    expect(formatDuration(725)).toBe('12 h 05');
  });
  test('part en %', () => {
    expect(nb(pctShare(42.456))).toBe('42,5 %');
    expect(nb(pctShare(NaN))).toBe('0,0 %');
  });
});

describe('computeStats', () => {
  test('aucune mission : zéros, pas de NaN', () => {
    const s = computeStats([]);
    expect(s).toMatchObject({ count: 0, total: 0, average: 0, workedMinutes: 0, billedHours: 0, pages: 0, regimeTotal: 0 });
    expect(s.byClient).toEqual([]);
    expect(s.byRegime.map((r) => r.id)).toEqual(['day', 'night', 'weekend', 'holiday']);
    expect(JSON.stringify(s)).not.toMatch(/NaN|null/);
    expect(computeStats(undefined).count).toBe(0);
  });

  test('totaux, moyenne, heures travaillées / facturées, pages', () => {
    const list = [
      hourly('2026-12-22', '09:00', '10:30', { meal_amount: '20.00' }), // 2 h facturées, 1 h 30 réelles : 65 + 46,5
      hourly('2026-12-26', '14:00', '15:00'), // samedi : 76,8
      pages('2026-12-10', 4), // 154
    ];
    const s = computeStats(list);
    expect(s.count).toBe(3);
    expect(s.amount).toBe(342.3);
    expect(s.meals).toBe(20);
    expect(s.total).toBe(362.3);
    expect(s.average).toBe(120.77);
    expect(s.workedMinutes).toBe(150);
    expect(s.billedHours).toBe(3);
    expect(s.pages).toBe(4);
  });

  test('montants ENREGISTRÉS uniquement : un détail figé à un ancien barème n\'est pas recalculé', () => {
    const m = hourly('2026-12-22', '09:00', '11:00');
    // Mission saisie sous un barème fictif plus ancien : montants différents du barème actuel
    m.amount = '100.00';
    m.breakdown = [
      { label: '1ère heure', clockLabel: 'mar. 09:00', regimeLabel: 'Lundi au vendredi, de 7h à 22h', rate: 60 },
      { label: 'Heure suivante n°2', clockLabel: 'mar. 10:00', regimeLabel: 'Lundi au vendredi, de 7h à 22h', rate: 40 },
    ];
    const s = computeStats([m]);
    expect(s.total).toBe(100);
    expect(s.byRegime.find((r) => r.id === 'day')).toMatchObject({ amount: 100, hours: 2, share: 100 });
  });

  test('répartition jour / nuit / week-end / férié (prestations, hors repas et hors pages)', () => {
    const list = [
      hourly('2026-12-22', '21:00', '23:30', { meal_amount: '20.00' }), // jour 65 + nuit 58 + nuit 58
      hourly('2026-12-26', '10:00', '11:00'), // week-end 76,8
      hourly('2026-07-14', '10:00', '11:00'), // férié 76,8
      pages('2026-12-10', 2),
    ];
    const s = computeStats(list);
    const by = Object.fromEntries(s.byRegime.map((r) => [r.id, r]));
    expect(by.day).toMatchObject({ amount: 65, hours: 1 });
    expect(by.night).toMatchObject({ amount: 116, hours: 2 });
    expect(by.weekend).toMatchObject({ amount: 76.8, hours: 1 });
    expect(by.holiday).toMatchObject({ amount: 76.8, hours: 1 });
    expect(by.other).toBeUndefined();
    expect(s.regimeTotal).toBe(334.6);
    expect(s.byRegime.reduce((a, r) => a + r.share, 0)).toBeCloseTo(100, 6);
  });

  test('détail absent ou illisible -> « Non classé » (montant enregistré conservé)', () => {
    const a = hourly('2026-12-22', '09:00', '10:00');
    a.breakdown = null;
    const b = hourly('2026-12-22', '11:00', '12:00');
    b.breakdown = JSON.stringify(b.breakdown); // jsonb reçu sous forme de texte
    const c = hourly('2026-12-22', '13:00', '14:00');
    c.breakdown = '{pas du json';
    c.amount = '0';
    const s = computeStats([a, b, c]);
    const other = s.byRegime.find((r) => r.id === 'other');
    expect(other).toMatchObject({ amount: 65, hours: 1, label: 'Non classé' });
    expect(s.byRegime.find((r) => r.id === 'day').amount).toBe(65);
  });

  test('par client : regroupement (casse, accents, espaces), top 5 + « Autres » + sans client', () => {
    const list = [
      hourly('2026-01-05', '09:00', '10:00', { client: 'Tribunal  de Créteil' }),
      hourly('2026-02-05', '09:00', '10:00', { client: 'tribunal de creteil' }), // libellé le plus récent retenu
      hourly('2026-01-06', '09:00', '12:00', { client: 'Commissariat 18e' }),
      hourly('2026-01-07', '09:00', '10:00', { client: 'C' }),
      hourly('2026-01-08', '09:00', '10:00', { client: 'D' }),
      hourly('2026-01-09', '09:00', '10:00', { client: 'E' }),
      hourly('2026-01-12', '09:00', '10:00', { client: 'F' }),
      hourly('2026-01-13', '09:00', '10:00', { client: 'G' }),
      hourly('2026-01-14', '09:00', '10:00', { client: '   ' }),
      hourly('2026-01-15', '09:00', '10:00'),
    ];
    const s = computeStats(list, { topClients: 5 });
    expect(s.clientCount).toBe(7);
    expect(s.byClient.map((c) => c.name)).toEqual([
      'Commissariat 18e', 'tribunal de creteil', 'C', 'D', 'E', 'Autres (2 clients)', 'Sans client renseigné',
    ]);
    expect(s.byClient[0]).toMatchObject({ ca: 158, count: 1 });
    expect(s.byClient[1]).toMatchObject({ ca: 130, count: 2 });
    expect(s.byClient[5]).toMatchObject({ ca: 130, count: 2, other: true });
    expect(s.byClient[6]).toMatchObject({ ca: 130, count: 2, other: true });
    expect(s.byClient.reduce((a, c) => a + c.ca, 0)).toBeCloseTo(s.total, 6);
    expect(s.byClient.reduce((a, c) => a + c.share, 0)).toBeCloseTo(100, 6);
  });

  test('« Autres » au singulier ; pas de ligne « Autres » si tout tient dans le top', () => {
    const list = ['A', 'B', 'C'].map((c, i) => hourly(`2026-01-0${i + 5}`, '09:00', '10:00', { client: c }));
    expect(computeStats(list, { topClients: 2 }).byClient.map((c) => c.name)).toEqual(['A', 'B', 'Autres (1 client)']);
    expect(computeStats(list).byClient.some((c) => c.other)).toBe(false);
  });

  test('par type de mission (repas compris dans le CA)', () => {
    const list = [
      hourly('2026-12-22', '09:00', '11:00', { meal_amount: '20.00' }),
      pages('2026-12-10', 3),
      pages('2026-12-11', 1),
    ];
    const s = computeStats(list);
    const [oral, written] = s.byType;
    expect(oral).toMatchObject({ id: 'hourly', count: 1, qty: 2, ca: 131.5 });
    expect(written).toMatchObject({ id: 'pages', count: 2, qty: 4, ca: 154 });
    expect(oral.share + written.share).toBeCloseTo(100, 6);
    expect(written.label).toMatch(/page/);
  });

  test('anciennes missions sans type = interprétariat', () => {
    const m = hourly('2026-12-22', '09:00', '10:00');
    delete m.mission_type;
    expect(computeStats([m]).byType[0].count).toBe(1);
  });
});

describe('clés React des lignes clients', () => {
  test('uniques, y compris si un client porte le nom d\'une ligne synthétique', () => {
    const mk = (id, client, amount) => ({ id, mission_type: 'hourly', mission_date: '2026-01-05', amount, meal_amount: 0, hours_count: 1, client });
    const missions = [
      mk(1, 'Sans client renseigné', 500),
      mk(2, 'Autres (1 client)', 400),
      mk(3, 'TJ Paris', 300),
      mk(4, 'tj  paris', 10), // même client (clé normalisée)
      mk(5, 'Commissariat Nord', 50),
      mk(6, null, 20),
    ];
    const { byClient } = computeStats(missions, { topClients: 2 });
    const keys = byClient.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(byClient.map((c) => c.name)).toEqual(['Sans client renseigné', 'Autres (1 client)', 'Autres (2 clients)', 'Sans client renseigné']);
    expect(keys).toEqual(['client:sans client renseigne', 'client:autres (1 client)', 'synthetic:others', 'synthetic:no-client']);
  });
});

