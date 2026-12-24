// Statistiques du CA par DATE DE MISSION (et non par date d'encaissement).
// Toutes les sommes partent des montants ENREGISTRÉS à la saisie (amount, meal_amount, breakdown[].rate) :
// aucun montant passé n'est recalculé avec le barème actuel.
import { isPages, isoToFr, missionTotal } from '@/lib/format';
import { clientKey } from '@/lib/clientSuggestions';
import { missionInterval } from '@/lib/caCalculator';

const round2 = (n) => Math.round(n * 100) / 100;
const num = (n) => {
  const v = Number(n);
  return Number.isFinite(v) ? v : 0;
};
const pad = (n) => String(n).padStart(2, '0');
const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

// ---------------------------------------------------------------------------
// Périodes
// period = { kind: 'month', year, month (1-12) } | { kind: 'quarter', year, quarter (1-4) }
//        | { kind: 'year', year } | { kind: 'custom', from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' (inclus) }
// ---------------------------------------------------------------------------
export const PERIOD_KINDS = [
  { id: 'month', label: 'Mois' },
  { id: 'quarter', label: 'Trimestre' },
  { id: 'year', label: 'Année' },
  { id: 'custom', label: 'Personnalisée' },
];

const isIso = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

// Lendemain d'une date ISO (borne exclusive)
export function nextDay(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + 1);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

export function defaultPeriod(kind, today = new Date()) {
  const year = today.getFullYear();
  const month = today.getMonth() + 1;
  switch (kind) {
    case 'quarter':
      return { kind, year, quarter: Math.ceil(month / 3) };
    case 'year':
      return { kind, year };
    case 'custom':
      return { kind, from: `${year}-01-01`, to: `${year}-${pad(month)}-${pad(today.getDate())}` };
    default:
      return { kind: 'month', year, month };
  }
}

// Bornes [from, to[ (ISO) ; null si période personnalisée invalide
export function periodBounds(p) {
  switch (p.kind) {
    case 'month': {
      const next = p.month === 12 ? `${p.year + 1}-01` : `${p.year}-${pad(p.month + 1)}`;
      return { from: `${p.year}-${pad(p.month)}-01`, to: `${next}-01` };
    }
    case 'quarter': {
      const first = (p.quarter - 1) * 3 + 1;
      const to = p.quarter === 4 ? `${p.year + 1}-01-01` : `${p.year}-${pad(first + 3)}-01`;
      return { from: `${p.year}-${pad(first)}-01`, to };
    }
    case 'year':
      return { from: `${p.year}-01-01`, to: `${p.year + 1}-01-01` };
    case 'custom':
      if (!isIso(p.from) || !isIso(p.to) || p.from > p.to) return null;
      return { from: p.from, to: nextDay(p.to) };
    default:
      return null;
  }
}

export function periodLabel(p) {
  switch (p.kind) {
    case 'month':
      return new Date(p.year, p.month - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    case 'quarter': {
      const first = (p.quarter - 1) * 3;
      return `T${p.quarter} ${p.year} (${MONTHS_SHORT[first]} – ${MONTHS_SHORT[first + 2]})`;
    }
    case 'year':
      return String(p.year);
    case 'custom':
      return periodBounds(p) ? `du ${isoToFr(p.from)} au ${isoToFr(p.to)}` : 'Période invalide';
    default:
      return '';
  }
}

// Période précédente / suivante (sans objet pour une période personnalisée)
export function shiftPeriod(p, delta) {
  switch (p.kind) {
    case 'month': {
      const d = new Date(p.year, p.month - 1 + delta, 1);
      return { kind: 'month', year: d.getFullYear(), month: d.getMonth() + 1 };
    }
    case 'quarter': {
      const idx = p.year * 4 + (p.quarter - 1) + delta;
      return { kind: 'quarter', year: Math.floor(idx / 4), quarter: (idx % 4) + 1 };
    }
    case 'year':
      return { kind: 'year', year: p.year + delta };
    default:
      return p;
  }
}

// ---------------------------------------------------------------------------
// Répartition par régime horaire, d'après le détail ENREGISTRÉ (breakdown)
// breakdown[] : { label, clockLabel ('sam. 14:00'), regimeLabel ('Lundi au vendredi, de 7h à 22h'…), rate }
// ---------------------------------------------------------------------------
export const REGIMES = [
  { id: 'day', label: 'Jour', hint: 'lun.–ven., 7h–22h' },
  { id: 'night', label: 'Nuit', hint: 'lun.–ven., 22h–7h' },
  { id: 'weekend', label: 'Week-end', hint: 'sam.–dim.' },
  { id: 'holiday', label: 'Jours fériés', hint: 'en semaine' },
  { id: 'other', label: 'Non classé', hint: 'détail absent ou inconnu' },
];

// Classe une tranche horaire enregistrée. Les fériés se distinguent du week-end par le jour de la
// tranche (clockLabel) : régime « samedi, dimanche ou jour férié » un jour de semaine = jour férié.
export function classifySlot(slot) {
  const regime = String(slot?.regimeLabel || '');
  if (!regime) return 'other';
  const night = /22\s*h\s*à\s*7\s*h/i.test(regime);
  const day = /7\s*h\s*à\s*22\s*h/i.test(regime);
  if (!night && !day) return 'other';
  if (!/samedi|dimanche|f[ée]ri[ée]/i.test(regime)) return night ? 'night' : 'day';
  return /^\s*(sam|dim)/i.test(String(slot.clockLabel || '')) ? 'weekend' : 'holiday';
}

function parseBreakdown(b) {
  if (Array.isArray(b)) return b;
  if (typeof b === 'string') {
    try {
      const v = JSON.parse(b);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }
  return [];
}

// Durée réelle (minutes) d'une mission horaire, d'après la date et les horaires enregistrés ('HH:mm[:ss]').
// Même calcul que le CA (missionInterval de caCalculator) : écart réel entre début et fin, passage de minuit
// et changements d'heure (nuit de 23 h ou de 25 h) compris.
export function workedMinutes(m) {
  if (isPages(m) || !m.start_time || !m.end_time) return 0;
  // date absente (donnée incomplète) : jour sans changement d'heure, durée « murale »
  const date = m.mission_date || '2000-01-15';
  const interval = missionInterval({ date, startTime: m.start_time, endTime: m.end_time });
  const minutes = interval?.durationMinutes;
  return Number.isFinite(minutes) && minutes > 0 ? minutes : 0;
}

// « 12 h 30 » / « 3 h » / « 0 h »
export function formatDuration(minutes) {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m ? `${h} h ${pad(m)}` : `${h} h`;
}

const share = (part, total) => (total > 0 ? (part / total) * 100 : 0);

// « 42,5 % »
export const pctShare = (v) =>
  `${(Number.isFinite(v) ? v : 0).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;

// ---------------------------------------------------------------------------
// Agrégat principal
// ---------------------------------------------------------------------------
export function computeStats(missions, { topClients = 5 } = {}) {
  const list = missions || [];
  let total = 0;
  let amount = 0;
  let meals = 0;
  let minutes = 0;
  let billedHours = 0;
  let pages = 0;

  const clients = new Map();
  const regimes = new Map(REGIMES.map((r) => [r.id, { ...r, amount: 0, hours: 0 }]));
  const types = {
    hourly: { id: 'hourly', label: 'Interprétariat (à l’heure)', count: 0, ca: 0, qty: 0, unit: 'h' },
    pages: { id: 'pages', label: 'Traduction écrite (à la page)', count: 0, ca: 0, qty: 0, unit: 'pages' },
  };

  for (const m of list) {
    const ca = missionTotal(m);
    total += ca;
    amount += num(m.amount);
    meals += num(m.meal_amount);

    const t = isPages(m) ? types.pages : types.hourly;
    t.count += 1;
    t.ca += ca;
    if (isPages(m)) {
      t.qty += num(m.pages_count);
      pages += num(m.pages_count);
    } else {
      t.qty += num(m.hours_count);
      billedHours += num(m.hours_count);
      minutes += workedMinutes(m);
      const slots = parseBreakdown(m.breakdown);
      if (slots.length) {
        for (const slot of slots) {
          const r = regimes.get(classifySlot(slot));
          r.amount += num(slot.rate);
          r.hours += 1;
        }
      } else if (num(m.amount) > 0) {
        const r = regimes.get('other');
        r.amount += num(m.amount);
        r.hours += num(m.hours_count);
      }
    }

    const label = String(m.client || '').replace(/\s+/g, ' ').trim();
    const key = clientKey(label) || '';
    const c = clients.get(key);
    if (!c) clients.set(key, { key, name: label || 'Sans client renseigné', ca, count: 1, last: m.mission_date || '', none: !key });
    else {
      c.ca += ca;
      c.count += 1;
      // libellé retenu : saisie la plus récente
      if (key && (m.mission_date || '') > c.last) Object.assign(c, { last: m.mission_date, name: label });
    }
  }

  total = round2(total);
  const sorted = [...clients.values()]
    .map((c) => ({ ...c, ca: round2(c.ca) }))
    .sort((a, b) => b.ca - a.ca || b.count - a.count || a.name.localeCompare(b.name, 'fr'));
  // Les missions sans client ne prennent jamais une place du top
  const named = sorted.filter((c) => !c.none);
  const none = sorted.find((c) => c.none);
  const top = named.slice(0, topClients);
  const rest = named.slice(topClients);
  // key : identifiant React unique (clé normalisée du client ; marqueur dédié pour les lignes synthétiques)
  const byClient = top.map(({ key, name, ca, count }) => ({ key: `client:${key}`, name, ca, count, share: share(ca, total) }));
  if (rest.length) {
    const ca = round2(rest.reduce((s, c) => s + c.ca, 0));
    const count = rest.reduce((s, c) => s + c.count, 0);
    byClient.push({ key: 'synthetic:others', name: `Autres (${rest.length} client${rest.length > 1 ? 's' : ''})`, ca, count, share: share(ca, total), other: true });
  }
  if (none) byClient.push({ key: 'synthetic:no-client', name: none.name, ca: none.ca, count: none.count, share: share(none.ca, total), other: true });

  const regimeTotal = round2([...regimes.values()].reduce((s, r) => s + r.amount, 0));
  const byRegime = [...regimes.values()]
    .map((r) => ({ ...r, amount: round2(r.amount), share: share(r.amount, regimeTotal) }))
    .filter((r) => r.id !== 'other' || r.hours > 0 || r.amount > 0);

  const byType = Object.values(types).map((t) => ({ ...t, ca: round2(t.ca), share: share(t.ca, total) }));

  return {
    count: list.length,
    total,
    amount: round2(amount),
    meals: round2(meals),
    average: list.length ? round2(total / list.length) : 0,
    workedMinutes: minutes,
    billedHours,
    pages,
    clientCount: named.length,
    byClient,
    byRegime,
    regimeTotal,
    byType,
  };
}
