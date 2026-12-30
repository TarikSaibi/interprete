// Suivi fiscal auto-entrepreneur (fonctions pures, testées dans __tests__/fiscal.test.js).
// Le CA à déclarer à l'URSSAF est le CA ENCAISSÉ : chaque mission compte à sa date de paiement (paid_at),
// avec ses montants ENREGISTRÉS à la saisie (amount + meal_amount, jamais recalculés).
// Les cotisations sont une ESTIMATION à partir des taux saisis par l'utilisatrice (aucun taux codé en dur).
import { isoToFr, isPages, plural } from '@/lib/format';
import { clientKey } from '@/lib/clientSuggestions';

const pad = (n) => String(n).padStart(2, '0');
const isIso = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const num = (n) => {
  const v = n === null || n === undefined || n === '' ? NaN : Number(n);
  return Number.isFinite(v) ? v : 0;
};
// Centimes entiers (évite les erreurs d'arrondi des flottants dans les sommes)
const cents = (n) => Math.round(num(n) * 100);
// Arrondi au centime le plus proche (moitié vers le haut), robuste au bruit des flottants (ex. 1,005)
const roundCents = (c) => Math.round(Number(c.toFixed(6)));
const fromCents = (c) => c / 100;

// ---------------------------------------------------------------------------
// Modes de paiement (valeurs de la contrainte missions_payment_method_check, migration 007)
// ---------------------------------------------------------------------------
export const PAYMENT_METHODS = [
  { id: 'virement', label: 'Virement' },
  { id: 'cheque', label: 'Chèque' },
  { id: 'especes', label: 'Espèces' },
  { id: 'autre', label: 'Autre' },
];
export const DEFAULT_PAYMENT_METHOD = 'virement';
export const isPaymentMethod = (id) => PAYMENT_METHODS.some((m) => m.id === id);
export const paymentLabel = (id) => PAYMENT_METHODS.find((m) => m.id === id)?.label ?? '—';
export const isPaid = (m) => Boolean(m?.paid_at);

// Date d'encaissement acceptée : ISO valide, >= 2000-01-01 (contrainte missions_paid_at_min)
export function isValidPaidAt(iso) {
  if (!isIso(iso) || iso < '2000-01-01') return false;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

// ---------------------------------------------------------------------------
// Réglages fiscaux (table fiscal_settings)
// ---------------------------------------------------------------------------
export const PERIODICITIES = [
  { id: 'quarterly', label: 'Trimestrielle' },
  { id: 'monthly', label: 'Mensuelle' },
];
export const DEFAULT_SETTINGS = Object.freeze({
  periodicity: 'quarterly',
  contribution_rate: null,
  acre_start: null,
  acre_end: null,
  acre_reduction: null,
  vl_enabled: false,
  vl_rate: null,
  include_meals: true,
});

const rateOrNull = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// Ligne lue en base (numeric renvoyés en texte par l'API) -> réglages normalisés ; null -> valeurs par défaut
export function normalizeSettings(row) {
  const r = row || {};
  return {
    periodicity: r.periodicity === 'monthly' ? 'monthly' : 'quarterly',
    contribution_rate: rateOrNull(r.contribution_rate),
    acre_start: isIso(r.acre_start) ? r.acre_start : null,
    acre_end: isIso(r.acre_end) ? r.acre_end : null,
    acre_reduction: rateOrNull(r.acre_reduction),
    vl_enabled: r.vl_enabled === true,
    vl_rate: rateOrNull(r.vl_rate),
    include_meals: r.include_meals !== false,
  };
}

// Taux saisi au format français (« 24,6 », « 24.6 », « 24,6 % ») -> nombre ; '' -> null ; invalide -> NaN
export function parseRate(text) {
  const s = String(text ?? '').replace(/%/g, '').replace(/\s/g, '').replace(',', '.');
  if (!s) return null;
  if (!/^\d{1,3}(\.\d{1,3})?$/.test(s)) return NaN;
  return Number(s);
}
// Nombre -> texte du champ (« 24,6 ») ; null -> ''
export const rateToText = (n) => (n === null || n === undefined ? '' : String(Number(n)).replace('.', ','));
// Taux affiché : « 24,6 % »
export const pct = (n) => `${Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 3 })} %`;

// Formulaire (textes) -> { settings, errors } ; errors : { champ: message } (vide si tout est valide)
export function validateSettingsForm(form) {
  const errors = {};
  const rate = (key, label, required) => {
    const v = parseRate(form[key]);
    if (Number.isNaN(v) || (v !== null && (v < 0 || v > 100))) errors[key] = `${label} : saisis un pourcentage entre 0 et 100 (ex. 12,5).`;
    else if (required && v === null) errors[key] = `${label} : obligatoire.`;
    return Number.isNaN(v) ? null : v;
  };
  const contribution_rate = rate('contribution_rate', 'Taux de cotisations', false);
  const acreAny = Boolean(form.acre_start || form.acre_end || String(form.acre_reduction ?? '').trim());
  const acre_reduction = rate('acre_reduction', 'Réduction ACRE', acreAny);
  const acre_start = form.acre_start || null;
  const acre_end = form.acre_end || null;
  if (acreAny) {
    if (!acre_start || !isValidPaidAt(acre_start)) errors.acre_start = 'Début ACRE : saisis une date valide (jj/mm/aaaa).';
    if (!acre_end || !isValidPaidAt(acre_end)) errors.acre_end = 'Fin ACRE : saisis une date valide (jj/mm/aaaa).';
    else if (acre_start && acre_end < acre_start) errors.acre_end = 'Fin ACRE : doit être postérieure ou égale au début.';
  }
  const vl_enabled = Boolean(form.vl_enabled);
  // VL désactivé : le taux saisi est conservé s'il est valide (réactivation), ignoré sinon
  const quietRate = (v) => (v === null || Number.isNaN(v) || v < 0 || v > 100 ? null : v);
  const vl_rate = vl_enabled ? rate('vl_rate', 'Taux du versement libératoire', true) : quietRate(parseRate(form.vl_rate));
  const settings = {
    periodicity: form.periodicity === 'monthly' ? 'monthly' : 'quarterly',
    contribution_rate,
    acre_start: acreAny ? acre_start : null,
    acre_end: acreAny ? acre_end : null,
    acre_reduction: acreAny ? acre_reduction : null,
    vl_enabled,
    vl_rate,
    include_meals: form.include_meals !== false,
  };
  return { settings, errors };
}

// Réglages -> textes du formulaire
export const settingsToForm = (s) => ({
  periodicity: s.periodicity,
  contribution_rate: rateToText(s.contribution_rate),
  acre_start: s.acre_start || '',
  acre_end: s.acre_end || '',
  acre_reduction: rateToText(s.acre_reduction),
  vl_enabled: s.vl_enabled,
  vl_rate: rateToText(s.vl_rate),
  include_meals: s.include_meals,
});

// ---------------------------------------------------------------------------
// Périodes de déclaration : { periodicity: 'quarterly', year, index: 1-4 } | { periodicity: 'monthly', year, index: 1-12 }
// ---------------------------------------------------------------------------
const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const perYear = (periodicity) => (periodicity === 'monthly' ? 12 : 4);

export function periodContaining(periodicity, iso) {
  const [y, m] = iso.split('-').map(Number);
  return { periodicity, year: y, index: periodicity === 'monthly' ? m : Math.ceil(m / 3) };
}

export function shiftFiscalPeriod(p, delta) {
  const n = perYear(p.periodicity);
  const k = p.year * n + (p.index - 1) + delta;
  return { periodicity: p.periodicity, year: Math.floor(k / n), index: (((k % n) + n) % n) + 1 };
}

// Bornes [from, to[ (ISO)
export function fiscalPeriodBounds(p) {
  const months = p.periodicity === 'monthly' ? 1 : 3;
  const firstMonth = p.periodicity === 'monthly' ? p.index : (p.index - 1) * 3 + 1;
  const end = firstMonth + months; // mois suivant la période (peut valoir 13)
  const to = end > 12 ? `${p.year + 1}-${pad(end - 12)}-01` : `${p.year}-${pad(end)}-01`;
  return { from: `${p.year}-${pad(firstMonth)}-01`, to };
}

export function fiscalPeriodLabel(p) {
  if (p.periodicity === 'monthly') {
    return new Date(p.year, p.index - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  }
  const first = (p.index - 1) * 3;
  return `T${p.index} ${p.year} (${MONTHS_SHORT[first]} – ${MONTHS_SHORT[first + 2]})`;
}

// Code court pour les noms de fichiers : « 2026-T4 » / « 2026-12 »
export const fiscalPeriodCode = (p) => (p.periodicity === 'monthly' ? `${p.year}-${pad(p.index)}` : `${p.year}-T${p.index}`);

// Date limite de déclaration (ISO). Règles indicatives (à vérifier sur l'espace URSSAF) :
//   trimestriel : T1 -> 30/04, T2 -> 31/07, T3 -> 31/10, T4 -> 31/01 de l'année suivante ;
//   mensuel     : dernier jour du mois suivant.
export function declarationDeadline(p) {
  if (p.periodicity === 'monthly') {
    const next = shiftFiscalPeriod(p, 1);
    const last = new Date(next.year, next.index, 0).getDate(); // jour 0 du mois d'après = dernier jour
    return `${next.year}-${pad(next.index)}-${pad(last)}`;
  }
  return [`${p.year}-04-30`, `${p.year}-07-31`, `${p.year}-10-31`, `${p.year + 1}-01-31`][p.index - 1];
}

// Période proposée par défaut : la première dont l'échéance n'est pas dépassée
// (ex. le 10/01 en trimestriel : T4 de l'année passée, à déclarer avant le 31/01).
export function defaultFiscalPeriod(periodicity, today) {
  const current = periodContaining(periodicity, today);
  const previous = shiftFiscalPeriod(current, -1);
  return declarationDeadline(previous) >= today ? previous : current;
}

// ---------------------------------------------------------------------------
// Missions : nature, ancienneté, filtres
// ---------------------------------------------------------------------------
export const missionNature = (m) =>
  isPages(m) ? `Traduction écrite (${plural(num(m.pages_count), 'page')})` : `Interprétariat du ${isoToFr(m.mission_date)}`;

// Nombre de jours entre deux dates ISO (b - a), indépendant des changements d'heure
export function daysBetween(a, b) {
  const utc = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((utc(b) - utc(a)) / 86400000);
}

export const OVERDUE_DAYS = 90;

const missionCents = (m) => cents(m.amount) + cents(m.meal_amount);
export const missionReceived = (m) => fromCents(missionCents(m));

// Encours : missions non payées, ancienneté en jours depuis la date de mission, triées de la plus ancienne
// à la plus récente ; overdue = plus de 90 jours.
export function outstanding(missions, today) {
  const items = (missions || [])
    .filter((m) => !isPaid(m))
    .map((m) => {
      const ageDays = Math.max(0, daysBetween(m.mission_date, today));
      return { ...m, ageDays, overdue: ageDays > OVERDUE_DAYS };
    })
    .sort((a, b) => b.ageDays - a.ageDays || String(a.id).localeCompare(String(b.id)));
  const totalCents = items.reduce((s, m) => s + missionCents(m), 0);
  const overdueItems = items.filter((m) => m.overdue);
  return {
    items,
    count: items.length,
    total: fromCents(totalCents),
    overdueCount: overdueItems.length,
    overdueTotal: fromCents(overdueItems.reduce((s, m) => s + missionCents(m), 0)),
  };
}

// Filtre du marquage par lot : date de mission dans [from, to] (inclus, ISO ou vide) + client (contient,
// sans tenir compte de la casse ni des accents)
export function filterMissions(missions, { from, to, client } = {}) {
  const q = clientKey(client);
  return (missions || []).filter(
    (m) =>
      (!from || m.mission_date >= from) &&
      (!to || m.mission_date <= to) &&
      (!q || clientKey(m.client).includes(q))
  );
}

// Total d'une sélection (prestations + repas), au centime
export function selectionTotal(missions, ids) {
  const set = ids instanceof Set ? ids : new Set(ids);
  return fromCents((missions || []).filter((m) => set.has(m.id)).reduce((s, m) => s + missionCents(m), 0));
}

// ---------------------------------------------------------------------------
// Livre des recettes, CA à déclarer, cotisations estimées
// ---------------------------------------------------------------------------
export const sortByPaidAt = (missions) =>
  [...(missions || [])].sort(
    (a, b) =>
      String(a.paid_at).localeCompare(String(b.paid_at)) ||
      a.mission_date.localeCompare(b.mission_date) ||
      String(a.id).localeCompare(String(b.id))
  );

// Encaissements d'un ensemble de missions payées : prestations, repas, total encaissé, et montant à déclarer
// (repas inclus si includeMeals, par défaut oui).
export function computeReceipts(missions, { includeMeals = true } = {}) {
  let amountC = 0;
  let mealsC = 0;
  for (const m of missions || []) {
    amountC += cents(m.amount);
    mealsC += cents(m.meal_amount);
  }
  return {
    count: (missions || []).length,
    missions: fromCents(amountC),
    meals: fromCents(mealsC),
    total: fromCents(amountC + mealsC),
    declared: fromCents(amountC + (includeMeals ? mealsC : 0)),
    includeMeals,
  };
}

const validRate = (r) => r !== null && r !== undefined && Number.isFinite(Number(r)) && Number(r) >= 0 && Number(r) <= 100;
const inAcre = (iso, s) => Boolean(s.acre_start && s.acre_end && iso && iso >= s.acre_start && iso <= s.acre_end);

// Estimation des cotisations sur les missions encaissées de la période.
//   base         = montant à déclarer (prestations + repas si include_meals) ;
//   cotisations  = base hors ACRE × taux + base ACRE × taux × (1 − réduction) ; la base ACRE est la part des
//                  encaissements dont paid_at ∈ [acre_start, acre_end] (prorata exact, mission par mission) ;
//   VL           = base × taux VL (si activé ; l'ACRE ne réduit pas le versement libératoire) ;
//   chaque montant est arrondi au centime.
// Taux non saisi -> { available: false } (aucun calcul).
export function computeContributions(missions, settings) {
  const s = normalizeSettings(settings);
  const includeMeals = s.include_meals;
  const base = (m) => cents(m.amount) + (includeMeals ? cents(m.meal_amount) : 0);
  let baseC = 0;
  let acreC = 0;
  for (const m of missions || []) {
    baseC += base(m);
    if (inAcre(m.paid_at, s)) acreC += base(m);
  }
  if (!validRate(s.contribution_rate)) return { available: false, base: fromCents(baseC) };

  const rate = Number(s.contribution_rate);
  const reduction = validRate(s.acre_reduction) ? Number(s.acre_reduction) : 0;
  const acreApplies = acreC > 0 && reduction > 0;
  const normalC = baseC - (acreApplies ? acreC : 0);
  const normalPartC = roundCents((normalC * rate) / 100);
  const acreFullC = acreApplies ? roundCents((acreC * rate) / 100) : 0;
  const acrePartC = acreApplies ? roundCents((acreC * rate * (100 - reduction)) / 10000) : 0;
  const contributionsC = normalPartC + acrePartC;
  const vlApplies = s.vl_enabled && validRate(s.vl_rate);
  const vlC = vlApplies ? roundCents((baseC * Number(s.vl_rate)) / 100) : 0;

  return {
    available: true,
    base: fromCents(baseC),
    rate,
    gross: fromCents(normalPartC + acreFullC), // cotisations avant réduction ACRE
    acre: acreApplies
      ? { base: fromCents(acreC), reduction, saving: fromCents(acreFullC - acrePartC), partial: acreC < baseC }
      : null,
    contributions: fromCents(contributionsC),
    vl: vlApplies ? { rate: Number(s.vl_rate), amount: fromCents(vlC) } : null,
    total: fromCents(contributionsC + vlC),
  };
}

// Lignes CSV du livre des recettes (séparateur ';' et nombres « 12,50 » comme l'export de l'historique)
export function ledgerCsvRows(missions, csvNum) {
  const sorted = sortByPaidAt(missions);
  const r = computeReceipts(sorted);
  return [
    ["Date d'encaissement", 'Client', 'Nature', 'Montant mission (EUR)', 'Repas (EUR)', 'Total (EUR)', 'Mode de paiement'],
    ...sorted.map((m) => [
      isoToFr(m.paid_at), m.client || '', missionNature(m),
      csvNum(m.amount), csvNum(m.meal_amount), csvNum(missionReceived(m)), paymentLabel(m.payment_method),
    ]),
    [],
    ['Total encaissé', '', `${r.count} mission${r.count > 1 ? 's' : ''}`, csvNum(r.missions), csvNum(r.meals), csvNum(r.total), ''],
  ];
}
