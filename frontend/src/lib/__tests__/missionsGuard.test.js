// Migration 006 (trigger missions_guard_amounts) : la règle SQL est répliquée ici en JS, puis appliquée aux
// payloads RÉELLEMENT envoyés par createMission / updateMission (client Supabase simulé, aucun réseau).
// Objectif : tout ce que l'appli envoie légitimement passe ; les montants incohérents ou réécrits sont refusés.
process.env.TZ = 'Europe/Paris';
const fs = require('fs');
const path = require('path');

const mockCalls = [];
function mockBuilder() {
  const b = {};
  ['from', 'select', 'insert', 'update', 'eq', 'in', 'is', 'single'].forEach((m) => {
    b[m] = (...args) => {
      mockCalls.push([m, ...args]);
      return b;
    };
  });
  b.then = (resolve, reject) => Promise.resolve({ data: { id: 'x' }, error: null }).then(resolve, reject);
  return b;
}
jest.mock('@/lib/supabase', () => ({ supabase: { from: (...a) => mockBuilder().from(...a) } }));

const api = require('../missionsApi');
const { computeMissionCA, computePagesCA, MEAL_ALLOWANCE } = require('../caCalculator');
const { frError } = require('../errors');

// ---------------------------------------------------------------------------------------------------------
// Réplique de la règle SQL (numeric exact : décimaux en BigInt, pas de flottants)
// ---------------------------------------------------------------------------------------------------------
const SCALE = 20;
function dec(v) {
  // v : nombre JSON tel qu'envoyé sur le réseau (représentation décimale la plus courte, comme JSON.stringify)
  const s = typeof v === 'number' ? JSON.stringify(v) : String(v);
  const m = /^(-)?(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(s);
  if (!m) throw new Error(`décimal invalide : ${s}`);
  const digits = m[2] + (m[3] || '');
  const exp = (m[4] ? Number(m[4]) : 0) - (m[3] || '').length + SCALE;
  if (exp < 0) throw new Error(`trop de décimales : ${s}`);
  const big = BigInt(digits) * 10n ** BigInt(exp);
  return m[1] ? -big : big;
}
const UNIT = 10n ** BigInt(SCALE);
const STEP = 10n ** BigInt(SCALE - 2);
// round(x, 2) de Postgres : arrondi au plus proche, moitié vers l'extérieur
const round2 = (x) => {
  const sign = x < 0n ? -1n : 1n;
  const a = x * sign;
  return ((a + STEP / 2n) / STEP) * STEP * sign;
};
// Colonne numeric(10, 2) : valeur stockée arrondie à 2 décimales
const col2 = (v) => (v === null || v === undefined ? null : round2(dec(v)));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const sameNum = (a, b) => (a === null || a === undefined || b === null || b === undefined ? a == b : col2(a) === col2(b)); // eslint-disable-line eqeqeq
const sameTime = (a, b) => (a ? String(a).slice(0, 5) : null) === (b ? String(b).slice(0, 5) : null);

function guard(oldRow, row) {
  if (oldRow) {
    const amountsSame = sameNum(row.amount, oldRow.amount) && same(row.breakdown, oldRow.breakdown);
    const qtySame =
      sameNum(row.meal_amount, oldRow.meal_amount) && row.hours_count == oldRow.hours_count && // eslint-disable-line eqeqeq
      row.pages_count == oldRow.pages_count && row.mission_type === oldRow.mission_type; // eslint-disable-line eqeqeq
    if (amountsSame && qtySame) return null;
    const inputSame =
      row.mission_date === oldRow.mission_date && row.mission_type === oldRow.mission_type &&
      sameTime(row.start_time, oldRow.start_time) && sameTime(row.end_time, oldRow.end_time) &&
      row.hours_count == oldRow.hours_count && row.pages_count == oldRow.pages_count && // eslint-disable-line eqeqeq
      sameNum(row.meal_amount, oldRow.meal_amount);
    if (!amountsSame && inputSame) return 'montant modifié sans changement de la saisie';
  }
  const b = row.breakdown;
  if (!Array.isArray(b)) return 'breakdown absent ou invalide';
  if (!b.length || b.some((e) => !e || typeof e !== 'object' || Array.isArray(e) || typeof e.rate !== 'number')) return 'breakdown invalide';
  if (b.some((e) => e.rate < 0)) return 'tarif négatif';
  const expected = row.mission_type === 'pages' ? 1 : row.hours_count;
  if (expected === null || expected === undefined || b.length !== expected) return 'nombre de lignes';
  const sum = b.reduce((s, e) => s + dec(e.rate), 0n);
  if (col2(row.amount) !== round2(sum)) return 'montant différent de la somme du détail';
  return null;
}

// Ligne telle que stockée après INSERT (valeurs par défaut de la table) / UPDATE (ancienne ligne + patch)
const DEFAULTS = { mission_type: 'hourly', pages_count: null, meal_amount: 0, client: null, notes: null };
const wire = (o) => JSON.parse(JSON.stringify(o)); // sérialisation réseau (supabase-js -> PostgREST)
const lastPayload = (kind) => wire(mockCalls.filter((c) => c[0] === kind).pop()[1]);

async function insertedRow(input, result) {
  await api.createMission(input, result);
  return { ...DEFAULTS, ...lastPayload('insert') };
}
async function updatedRow(original, input, result) {
  mockCalls.length = 0;
  const out = await api.updateMission(original, input, result);
  if (out === original) return original; // aucune modification : aucun appel réseau
  return { ...original, ...lastPayload('update') };
}

const toInput = (row) =>
  row.mission_type === 'pages'
    ? { type: 'pages', date: row.mission_date, pages: String(row.pages_count), mealAmount: 0, client: row.client || '', notes: row.notes || '' }
    : { type: 'hourly', date: row.mission_date, startTime: String(row.start_time).slice(0, 5), endTime: String(row.end_time).slice(0, 5),
        mealAmount: Number(row.meal_amount), client: row.client || '', notes: row.notes || '' };
const compute = (input) => (input.type === 'pages' ? computePagesCA({ pages: input.pages }) : computeMissionCA(input));

beforeEach(() => {
  mockCalls.length = 0;
});

// Dates : semaine, week-end, fériés, changements d'heure (été / hiver), nuit de la Saint-Sylvestre
const DATES = ['2026-01-05', '2026-01-03', '2026-03-28', '2026-03-29', '2026-10-24', '2026-10-25', '2026-12-25', '2026-12-31', '2026-05-01'];
const TIMES = [];
for (let m = 0; m < 24 * 60; m += 95) TIMES.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);

describe('trigger 006 : payloads légitimes de l\'appli acceptés', () => {
  test('création : interprétariat (tous régimes, minuit, changements d\'heure, avec / sans repas)', async () => {
    let n = 0;
    for (const date of DATES) {
      for (const startTime of TIMES) {
        for (const endTime of TIMES) {
          const input = { type: 'hourly', date, startTime, endTime, mealAmount: n % 2 ? MEAL_ALLOWANCE : 0 };
          const result = computeMissionCA(input);
          if (!result || result.hoursCount > 24) continue; // > 24 h : contrainte 004, hors sujet
          const row = await insertedRow(input, result);
          expect([row.amount, guard(null, row)]).toEqual([row.amount, null]);
          // Le repas n'est jamais inclus dans amount
          expect(row.amount).toBe(result.total);
          n += 1;
        }
      }
    }
    expect(n).toBeGreaterThan(1000);
  });

  test('création : traduction écrite (1 à 1000 pages)', async () => {
    for (let p = 1; p <= 1000; p += 1) {
      const row = await insertedRow({ type: 'pages', date: '2026-02-02' }, computePagesCA({ pages: p }));
      expect(guard(null, row)).toBeNull();
      expect(row.meal_amount).toBe(0);
      expect(row.breakdown).toHaveLength(1);
    }
  });

  test('modification : client / notes seuls, recalculs (horaires, date, repas, type) acceptés', async () => {
    const base = await insertedRow({ type: 'hourly', date: '2026-01-05', startTime: '21:00', endTime: '01:30', mealAmount: 0 },
      computeMissionCA({ date: '2026-01-05', startTime: '21:00', endTime: '01:30' }));
    // ligne relue depuis la base : heures 'HH:MM:SS', montants numeric renvoyés en nombre
    const original = { ...base, id: 'm1', start_time: '21:00:00', end_time: '01:30:00' };
    const edits = [
      (i) => ({ ...i, client: 'TJ Paris', notes: 'PV 12' }), // meta
      (i) => ({ ...i, mealAmount: MEAL_ALLOWANCE }), // repas
      (i) => ({ ...i, startTime: '22:00' }), // horaires
      (i) => ({ ...i, date: '2026-03-28', endTime: '06:00' }), // nuit du passage à l'heure d'été
      (i) => ({ ...i, date: '2026-01-12' }), // même jour de semaine : détail identique
      (i) => ({ ...i, type: 'pages', pages: '12' }), // horaire -> pages
    ];
    for (const edit of edits) {
      const input = edit(toInput(original));
      const row = await updatedRow(original, input, compute(input));
      expect(guard(original, row)).toBeNull();
    }
    // pages -> horaire, pages -> autre nombre de pages
    const pages = await insertedRow({ type: 'pages', date: '2026-02-02' }, computePagesCA({ pages: 3 }));
    const pagesOrig = { ...pages, id: 'p1', start_time: null, end_time: null };
    for (const input of [
      { ...toInput(pagesOrig), pages: '7' },
      { type: 'hourly', date: '2026-02-07', startTime: '08:00', endTime: '11:10', mealAmount: MEAL_ALLOWANCE, client: '', notes: '' },
    ]) {
      const row = await updatedRow(pagesOrig, input, compute(input));
      expect(guard(pagesOrig, row)).toBeNull();
    }
  });

  test('ancienne ligne au format / barème différent : modifiable tant que ses montants ne changent pas', async () => {
    const legacy = {
      id: 'old', mission_type: 'hourly', mission_date: '2023-05-02', start_time: '09:00:00', end_time: '11:00:00',
      hours_count: 2, pages_count: null, amount: 100, meal_amount: 0, client: null, notes: null,
      breakdown: [{ index: 1, rate: 50 }, { index: 2, rate: 40 }], // incohérent (90 ≠ 100) : ancien format
    };
    const row = await updatedRow(legacy, { ...toInput(legacy), client: 'Commissariat' }, null);
    expect(guard(legacy, row)).toBeNull();
    // recalcul (date changée) : nouvelle ligne complète, cohérente
    const input = { ...toInput(legacy), date: '2026-05-05' };
    expect(guard(legacy, await updatedRow(legacy, input, compute(input)))).toBeNull();
  });
});

describe('trigger 006 : montants refusés', () => {
  const ok = { mission_type: 'hourly', mission_date: '2026-01-05', start_time: '09:00', end_time: '10:30', hours_count: 2,
    pages_count: null, meal_amount: 20, amount: 111.5, breakdown: [{ rate: 65 }, { rate: 46.5 }] };

  test('réplique cohérente avec la migration', () => {
    expect(guard(null, ok)).toBeNull();
    expect(guard(null, { ...ok, amount: 111.51 })).toMatch(/somme/);
    expect(guard(null, { ...ok, amount: 131.5 })).toMatch(/somme/); // repas inclus dans amount : refusé
    expect(guard(null, { ...ok, hours_count: 3 })).toMatch(/lignes/);
    expect(guard(null, { ...ok, breakdown: [] })).toMatch(/invalide/);
    expect(guard(null, { ...ok, breakdown: [{ rate: '65' }, { rate: 46.5 }] })).toMatch(/invalide/);
    expect(guard(null, { ...ok, amount: 0, breakdown: [{ rate: 65 }, { rate: -65 }] })).toMatch(/négatif/);
    expect(guard(null, { ...ok, mission_type: 'pages', hours_count: null, pages_count: 2 })).toMatch(/lignes/);
    // réécriture sans changement de saisie, même cohérente
    expect(guard(ok, { ...ok, amount: 500, breakdown: [{ rate: 250 }, { rate: 250 }] })).toMatch(/sans changement/);
    // saisie modifiée mais montant incohérent
    expect(guard(ok, { ...ok, mission_date: '2026-01-06', amount: 999 })).toMatch(/somme/);
    // heures relues 'HH:MM:SS' = 'HH:MM' envoyé
    expect(guard({ ...ok, start_time: '09:00:00' }, { ...ok, client: 'x' })).toBeNull();
  });

  test('message français clair si le serveur refuse', () => {
    const e = { message: 'missions_guard: montant (999.00) différent de la somme du détail (111.50)', code: '42501' };
    expect(frError(e)).toMatch(/^Enregistrement refusé : le montant ne correspond pas à la saisie/);
    expect(frError({ message: 'missions_guard: montant modifié sans changement de la saisie' })).toMatch(/Enregistrement refusé/);
  });
});

describe('migration 006 : fichier SQL', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../../../../supabase/migrations/006_missions_guard_amounts.sql'), 'utf8');
  const code = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

  test('trigger before insert or update, search_path figé, EXECUTE révoqué, errcode 42501', () => {
    expect(code).toMatch(/before insert or update on public\.missions/i);
    expect(code).toMatch(/language plpgsql\s+set search_path = ''/i);
    expect(code).not.toMatch(/security definer/i);
    expect(code).toMatch(/revoke all on function public\.missions_guard_amounts\(\) from public, anon, authenticated/i);
    expect(code.match(/errcode = '42501'/g).length).toBeGreaterThanOrEqual(5);
    expect(code).toMatch(/round\(v_sum, 2\)/);
    // Préfixe reconnu par src/lib/errors.js
    expect(code.match(/'missions_guard: /g).length).toBeGreaterThanOrEqual(5);
  });

  test('en-tête : explication + « tester d\'abord »', () => {
    expect(sql.slice(0, 600)).toMatch(/TESTER D'ABORD/);
    expect(sql).toMatch(/rollback;/);
  });
});

describe('migration 007 : marquage « payée » sans toucher aux montants figés', () => {
  const legacy = {
    id: 'old', mission_type: 'hourly', mission_date: '2023-05-02', start_time: '09:00:00', end_time: '11:00:00',
    hours_count: 2, pages_count: null, amount: 100, meal_amount: 0, client: null, notes: null,
    breakdown: [{ index: 1, rate: 50 }, { index: 2, rate: 40 }], paid_at: null, payment_method: null,
  };
  const patched = (row) => ({ ...row, ...lastPayload('update') });
  test('setMissionPaid / setMissionsPaid / setMissionUnpaid : payload limité à paid_at / payment_method, accepté par 006', async () => {
    const input = toInput({ mission_type: 'hourly', mission_date: '2026-12-25', start_time: '21:00', end_time: '23:30', meal_amount: 20 });
    const fresh = await insertedRow(input, compute(input));
    for (const row of [legacy, fresh]) {
      await api.setMissionPaid(row.id, { paidAt: '2026-12-30', method: 'virement' });
      expect(Object.keys(lastPayload('update')).sort()).toEqual(['paid_at', 'payment_method']);
      const paid = patched(row);
      expect(guard(row, paid)).toBeNull();
      await api.setMissionsPaid([row.id], { paidAt: '2026-12-30', method: 'cheque' });
      expect(guard(row, patched(row))).toBeNull();
      await api.setMissionUnpaid(row.id);
      expect(lastPayload('update')).toEqual({ paid_at: null, payment_method: null });
      expect(guard(paid, patched(paid))).toBeNull();
    }
  });
});

describe('migration 007 : fichier SQL', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../../../../supabase/migrations/007_payments_fiscal.sql'), 'utf8');
  const code = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

  test('missions : colonnes, contraintes (modes, cohérence, date min), index, droit UPDATE limité', () => {
    expect(code).toMatch(/add column if not exists paid_at\s+date/i);
    expect(code).toMatch(/add column if not exists payment_method text/i);
    expect(code).toMatch(/payment_method in \('virement', 'cheque', 'especes', 'autre'\)/);
    expect(code).toMatch(/\(paid_at is null\) = \(payment_method is null\)/);
    expect(code).toMatch(/paid_at >= date '2000-01-01'/);
    expect(code).toMatch(/create index if not exists missions_user_paid_idx on public\.missions \(user_id, paid_at\)/);
    expect(code).toMatch(/grant update \(paid_at, payment_method\) on public\.missions to authenticated;/);
    expect(code).not.toMatch(/grant [^;]* to anon/i);
  });
  test('fiscal_settings : RLS + policies propriétaire (select / insert / update), pas de delete, aucun taux par défaut', () => {
    expect(code).toMatch(/alter table public\.fiscal_settings enable row level security/);
    expect(code).toMatch(/revoke all on public\.fiscal_settings from anon, authenticated/);
    expect(code).toMatch(/grant select, insert, update on public\.fiscal_settings to authenticated/);
    for (const op of ['select', 'insert', 'update']) expect(code).toMatch(new RegExp(`for ${op} to authenticated`));
    expect(code).not.toMatch(/for delete/);
    expect(code.match(/\(select auth\.uid\(\)\) = user_id/g).length).toBe(4);
    expect(code).toMatch(/references auth\.users \(id\) on delete cascade/);
    expect(code).toMatch(/contribution_rate numeric\(6, 3\),/);
    expect(code).not.toMatch(/contribution_rate[^,\n]*default/i);
    expect(code).toMatch(/include_meals\s+boolean not null default true/);
    expect(code).toMatch(/acre_end >= acre_start/);
    expect(code).toMatch(/between 0 and 100/);
    expect(code).not.toMatch(/security definer/i);
  });
  test('idempotente, transaction, tests annulés par rollback, retour arrière documenté', () => {
    expect(code).toMatch(/^begin;/m);
    expect(code).toMatch(/^commit;/m);
    expect(code.match(/drop constraint if exists/g).length).toBe(code.match(/add constraint/g).length);
    expect(code.match(/drop policy if exists/g).length).toBe(code.match(/create policy/g).length);
    expect(code).toMatch(/create table if not exists public\.fiscal_settings/);
    expect(sql).toMatch(/Tests après migration[\s\S]*set local role authenticated[\s\S]*--   rollback;/);
    expect(sql).toMatch(/Retour arrière/);
  });
});
