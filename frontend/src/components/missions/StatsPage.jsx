import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, ChevronLeft, ChevronRight } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { isSupabaseConfigured } from '@/lib/supabase';
import { listMissionsForPeriod } from '@/lib/missionsApi';
import {
  PERIOD_KINDS, computeStats, defaultPeriod, formatDuration, pctShare, periodBounds, periodLabel, shiftPeriod,
} from '@/lib/stats';
import { eur, plural } from '@/lib/format';
import { frError } from '@/lib/errors';
import { useSession } from '@/hooks/useSession';
import { useIsAdmin } from '@/hooks/useIsAdmin';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useChartColors } from '@/hooks/useTheme';
import { AppHeader } from '@/components/missions/AppHeader';
import { LoginForm } from '@/components/missions/LoginForm';
import { DateInputFr } from '@/components/missions/FrInputs';
import { YearlyCA } from '@/components/missions/YearlyCA';

const fieldClass =
  'flex h-11 sm:h-10 w-full rounded-sm border border-slate-300 bg-white px-3 py-1 text-base sm:text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#1E3A8A]';
const navBtn = 'h-10 w-10 inline-flex items-center justify-center border border-slate-300 rounded-sm hover:bg-slate-50';
const th = 'px-3 py-2 font-semibold text-[#0A192F]';

// Axe compact : « 1,5 k€ »
const axisEur = (v) =>
  v >= 1000 ? `${(v / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} k€` : `${v} €`;

// Barre de part (mobile) : la valeur est toujours écrite à côté, la barre n'est qu'un repère visuel
const ShareBar = ({ value }) => (
  <div className="mt-1.5 h-1.5 bg-slate-100 rounded-full overflow-hidden" aria-hidden="true">
    <div className="h-full bg-blue-600 dark:bg-blue-500 rounded-full" style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
  </div>
);

// Graphique en barres horizontales (≥ md), une seule série : le détail chiffré est dans le tableau voisin
const HBarChart = ({ data, dataKey, nameKey, label }) => {
  const c = useChartColors();
  const height = Math.max(120, data.length * 40 + 24);
  return (
    <div className="border border-slate-200 rounded-sm p-3" style={{ height }} role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 360, height: height - 24 }}>
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }} barCategoryGap={8}>
          <CartesianGrid horizontal={false} stroke={c.grid} />
          <XAxis type="number" tickFormatter={axisEur} tickLine={false} axisLine={{ stroke: c.axis }} tick={{ fontSize: 12, fill: c.tick }} />
          <YAxis type="category" dataKey={nameKey} width={120} tickLine={false} axisLine={false}
            tick={{ fontSize: 12, fill: c.tick }} tickFormatter={(v) => (v.length > 18 ? `${v.slice(0, 17)}…` : v)} />
          <Tooltip cursor={{ fill: c.cursor }} contentStyle={c.tooltip} labelStyle={{ color: c.tooltip.color }}
            itemStyle={{ color: c.tooltip.color }} formatter={(v) => [eur(v), 'CA']} />
          <Bar dataKey={dataKey} fill={c.primary} radius={[0, 4, 4, 0]} maxBarSize={22}>
            {data.map((d) => <Cell key={d.key ?? d.id ?? d[nameKey]} fill={c.primary} fillOpacity={d.other ? 0.55 : 1} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};

const Kpi = ({ label, value, sub, dark, testId }) => (
  <div className={dark ? 'bg-[#0A192F] text-white rounded-sm p-3 sm:p-4' : 'bg-slate-50 border border-slate-200 rounded-sm p-3 sm:p-4'}>
    <p className={`text-xs ${dark ? 'text-slate-300' : 'text-slate-500'}`}>{label}</p>
    <p className={`text-xl sm:text-2xl font-bold whitespace-nowrap ${dark ? '' : 'text-[#0A192F]'}`} data-testid={testId}>{value}</p>
    {sub && <p className={`text-xs ${dark ? 'text-slate-300' : 'text-slate-500'}`}>{sub}</p>}
  </div>
);

const PeriodPicker = ({ period, onChange }) => {
  const isCustom = period.kind === 'custom';
  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label="Type de période"
        className="grid grid-cols-2 sm:grid-cols-4 border border-slate-300 rounded-sm overflow-hidden text-sm">
        {PERIOD_KINDS.map((k) => (
          <button key={k.id} type="button" role="radio" aria-checked={period.kind === k.id}
            onClick={() => period.kind !== k.id && onChange(defaultPeriod(k.id))}
            className={`min-h-[44px] px-2 py-2 font-semibold transition-colors ${
              period.kind === k.id ? 'bg-[#1E3A8A] text-white' : 'bg-white text-[#0A192F] hover:bg-slate-50'
            }`}>
            {k.label}
          </button>
        ))}
      </div>
      {isCustom ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="stats-from" className="text-sm font-semibold text-[#0A192F]">Du (inclus)</label>
            <DateInputFr id="stats-from" value={period.from} onChange={(from) => onChange({ ...period, from })} className={fieldClass} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="stats-to" className="text-sm font-semibold text-[#0A192F]">Au (inclus)</label>
            <DateInputFr id="stats-to" value={period.to} onChange={(to) => onChange({ ...period, to })} className={fieldClass} />
          </div>
          {!periodBounds(period) && (
            <p role="alert" className="sm:col-span-2 text-sm text-red-600">
              Saisis deux dates valides (jj/mm/aaaa), la première antérieure ou égale à la seconde.
            </p>
          )}
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Période précédente" onClick={() => onChange(shiftPeriod(period, -1))} className={navBtn}>
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span aria-live="polite" data-testid="period-label"
            className="flex-1 sm:flex-none sm:min-w-[14rem] text-center text-sm font-semibold text-[#0A192F] first-letter:uppercase">
            {periodLabel(period)}
          </span>
          <button type="button" aria-label="Période suivante" onClick={() => onChange(shiftPeriod(period, 1))} className={navBtn}>
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
};

const Section = ({ title, children, note }) => (
  <section className="space-y-3" aria-label={title}>
    <h2 className="text-lg font-headings font-bold text-[#0A192F]">{title}</h2>
    {children}
    {note && <p className="text-xs text-slate-500">{note}</p>}
  </section>
);

export const StatsContent = ({ userId }) => {
  const [period, setPeriod] = useState(() => defaultPeriod('month'));
  const [missions, setMissions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const bounds = periodBounds(period);
  const from = bounds?.from;
  const to = bounds?.to;

  useEffect(() => {
    if (!from) return undefined;
    let alive = true;
    setLoading(true);
    setError('');
    listMissionsForPeriod(userId, from, to)
      .then((rows) => alive && setMissions(rows || []))
      .catch((e) => alive && setError(`Chargement impossible : ${frError(e)}`))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [userId, from, to]);

  const s = useMemo(() => computeStats(missions), [missions]);
  const label = periodLabel(period);
  const ready = bounds && !loading && !error;

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <PeriodPicker period={period} onChange={setPeriod} />
        <p className="text-xs text-slate-500">
          <strong className="font-semibold">CA par date de mission</strong> : chaque mission est comptée à sa date de réalisation
          (et non à sa date d'encaissement), avec les montants enregistrés lors de sa saisie.
        </p>
      </div>

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {bounds && loading && <p role="status" className="py-2 text-center text-sm text-slate-500">Chargement…</p>}

      {ready && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <Kpi dark label="CA par date de mission" value={eur(s.total)} testId="stats-total"
              sub={s.meals > 0 ? `dont repas ${eur(s.meals)}` : undefined} />
            <Kpi label="Missions" value={s.count} testId="stats-count" />
            <Kpi label="CA moyen par mission" value={s.count ? eur(s.average) : '—'} testId="stats-average" />
            <Kpi label="Heures travaillées" value={formatDuration(s.workedMinutes)} testId="stats-hours"
              sub={`${s.billedHours} h facturées${s.pages ? ` · ${plural(s.pages, 'page')}` : ''}`} />
          </div>

          {s.count === 0 ? (
            <p className="py-6 text-center text-slate-500 border border-slate-200 rounded-sm">Aucune mission sur cette période.</p>
          ) : (
            <>
              <Section title="CA par client / juridiction"
                note={s.clientCount > 5 ? 'Les 5 premiers clients, puis les autres regroupés.' : undefined}>
                <ul className="md:hidden border border-slate-200 rounded-sm divide-y divide-slate-200" aria-label="CA par client">
                  {s.byClient.map((c) => (
                    <li key={c.key} className="p-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className={`text-sm font-medium break-words ${c.other ? 'text-slate-600 italic' : 'text-[#0A192F]'}`}>{c.name}</p>
                          <p className="text-xs text-slate-500">{plural(c.count, 'mission')} · {pctShare(c.share)}</p>
                        </div>
                        <p className="text-sm font-semibold text-[#0A192F] whitespace-nowrap">{eur(c.ca)}</p>
                      </div>
                      <ShareBar value={c.share} />
                    </li>
                  ))}
                </ul>
                <div className="hidden md:grid grid-cols-2 gap-4 items-start">
                  <table className="w-full text-sm border border-slate-200 rounded-sm overflow-hidden">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className={`text-left ${th}`}>Client / lieu</th>
                        <th className={`text-right ${th}`}>Missions</th>
                        <th className={`text-right ${th}`}>CA</th>
                        <th className={`text-right ${th}`}>Part</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.byClient.map((c) => (
                        <tr key={c.key} className="border-t border-slate-200">
                          <td className={`px-3 py-2 break-words ${c.other ? 'text-slate-600 italic' : ''}`}>{c.name}</td>
                          <td className="px-3 py-2 text-right">{c.count}</td>
                          <td className="px-3 py-2 text-right font-medium whitespace-nowrap">{eur(c.ca)}</td>
                          <td className="px-3 py-2 text-right whitespace-nowrap text-slate-600">{pctShare(c.share)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <HBarChart data={s.byClient} dataKey="ca" nameKey="name"
                    label={`Graphique du CA par client, ${label} (détail dans le tableau)`} />
                </div>
              </Section>

              {s.regimeTotal > 0 && (
                <Section title="Répartition jour / nuit / week-end / jours fériés"
                  note={`Interprétariat uniquement, hors frais de repas : ${eur(s.regimeTotal)} de prestations, d'après le détail heure par heure enregistré à la saisie de chaque mission.`}>
                  <ul className="md:hidden border border-slate-200 rounded-sm divide-y divide-slate-200" aria-label="Répartition par régime">
                    {s.byRegime.map((r) => (
                      <li key={r.id} className="p-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#0A192F]">{r.label} <span className="font-normal text-slate-500">· {r.hint}</span></p>
                            <p className="text-xs text-slate-500">{r.hours} h facturée{r.hours > 1 ? 's' : ''} · {pctShare(r.share)}</p>
                          </div>
                          <p className="text-sm font-semibold text-[#0A192F] whitespace-nowrap">{eur(r.amount)}</p>
                        </div>
                        <ShareBar value={r.share} />
                      </li>
                    ))}
                  </ul>
                  <div className="hidden md:grid grid-cols-2 gap-4 items-start">
                    <table className="w-full text-sm border border-slate-200 rounded-sm overflow-hidden">
                      <thead className="bg-slate-50">
                        <tr>
                          <th className={`text-left ${th}`}>Régime</th>
                          <th className={`text-right ${th}`}>Heures</th>
                          <th className={`text-right ${th}`}>Prestations</th>
                          <th className={`text-right ${th}`}>Part</th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.byRegime.map((r) => (
                          <tr key={r.id} className="border-t border-slate-200">
                            <td className="px-3 py-2">{r.label} <span className="text-slate-500">· {r.hint}</span></td>
                            <td className="px-3 py-2 text-right">{r.hours} h</td>
                            <td className="px-3 py-2 text-right font-medium whitespace-nowrap">{eur(r.amount)}</td>
                            <td className="px-3 py-2 text-right whitespace-nowrap text-slate-600">{pctShare(r.share)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <HBarChart data={s.byRegime} dataKey="amount" nameKey="label"
                      label={`Graphique des prestations par régime horaire, ${label} (détail dans le tableau)`} />
                  </div>
                </Section>
              )}

              <Section title="Répartition par type de mission">
                <ul className="md:hidden border border-slate-200 rounded-sm divide-y divide-slate-200" aria-label="Répartition par type">
                  {s.byType.map((t) => (
                    <li key={t.id} className="p-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#0A192F]">{t.label}</p>
                          <p className="text-xs text-slate-500">
                            {plural(t.count, 'mission')} · {t.unit === 'h' ? `${t.qty} h` : plural(t.qty, 'page')} · {pctShare(t.share)}
                          </p>
                        </div>
                        <p className="text-sm font-semibold text-[#0A192F] whitespace-nowrap">{eur(t.ca)}</p>
                      </div>
                      <ShareBar value={t.share} />
                    </li>
                  ))}
                </ul>
                <table className="hidden md:table w-full text-sm border border-slate-200 rounded-sm overflow-hidden">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className={`text-left ${th}`}>Type</th>
                      <th className={`text-right ${th}`}>Missions</th>
                      <th className={`text-right ${th}`}>Quantité</th>
                      <th className={`text-right ${th}`}>CA</th>
                      <th className={`text-right ${th}`}>Part</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.byType.map((t) => (
                      <tr key={t.id} className="border-t border-slate-200">
                        <td className="px-3 py-2">{t.label}</td>
                        <td className="px-3 py-2 text-right">{t.count}</td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">{t.unit === 'h' ? `${t.qty} h` : plural(t.qty, 'page')}</td>
                        <td className="px-3 py-2 text-right font-medium whitespace-nowrap">{eur(t.ca)}</td>
                        <td className="px-3 py-2 text-right whitespace-nowrap text-slate-600">{pctShare(t.share)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Section>
            </>
          )}
        </>
      )}

      <div className="pt-4 border-t border-slate-200">
        <YearlyCA userId={userId} />
      </div>
    </div>
  );
};

export const StatsPage = () => {
  const session = useSession();
  const isAdmin = useIsAdmin(session);
  useDocumentTitle('Statistiques du CA');

  return (
    <div className="min-h-screen bg-white">
      <AppHeader title="Statistiques du CA" icon={BarChart3} session={session} isAdmin={isAdmin} />
      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-6">
        {!isSupabaseConfigured && (
          <p className="text-sm text-slate-600">Le suivi des missions n'est pas configuré sur ce site.</p>
        )}
        {isSupabaseConfigured && session === undefined && (
          <p role="status" className="py-6 text-center text-sm text-slate-500">Chargement…</p>
        )}
        {isSupabaseConfigured && session === null && <LoginForm />}
        {session && <StatsContent userId={session.user.id} />}
        <div className="pt-2">
          <Link to="/calculateur-ca"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 bg-[#0A192F] hover:bg-[#1E3A8A] text-white font-semibold rounded-sm transition-colors">
            ← Retour au calculateur
          </Link>
        </div>
      </main>
    </div>
  );
};

export default StatsPage;
