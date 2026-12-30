import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Download, Landmark, Printer } from 'lucide-react';
import '@/fiscal-print.css';
import { isSupabaseConfigured } from '@/lib/supabase';
import {
  getFiscalSettings, listPaidMissionsForPeriod, listUnpaidMissions, saveFiscalSettings, setMissionsPaid,
} from '@/lib/missionsApi';
import {
  DEFAULT_PAYMENT_METHOD, DEFAULT_SETTINGS, OVERDUE_DAYS, PERIODICITIES, computeContributions, computeReceipts,
  declarationDeadline, defaultFiscalPeriod, filterMissions, fiscalPeriodBounds, fiscalPeriodCode, fiscalPeriodLabel,
  isValidPaidAt, ledgerCsvRows, missionNature, missionReceived, outstanding, paymentLabel, pct, selectionTotal,
  settingsToForm, shiftFiscalPeriod, sortByPaidAt, validateSettingsForm,
} from '@/lib/fiscal';
import { csvNum, downloadCsv, eur, isoToFr, plural } from '@/lib/format';
import { rankClients } from '@/lib/clientSuggestions';
import { frError } from '@/lib/errors';
import { useSession } from '@/hooks/useSession';
import { useIsAdmin } from '@/hooks/useIsAdmin';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { AppHeader } from '@/components/missions/AppHeader';
import { LoginForm } from '@/components/missions/LoginForm';
import { ClientInput } from '@/components/missions/ClientInput';
import { DateInputFr, DatePickerButton, todayIso } from '@/components/missions/FrInputs';
import { PaymentFields, fieldClass } from '@/components/missions/PaymentControls';

const URSSAF_URL = 'https://www.autoentrepreneur.urssaf.fr';
const navBtn = 'h-10 w-10 inline-flex items-center justify-center border border-slate-300 rounded-sm hover:bg-slate-50';
const th = 'px-3 py-2 font-semibold text-[#0A192F]';
const btnOutline =
  'inline-flex items-center justify-center gap-1.5 px-3 h-10 border border-slate-300 rounded-sm text-sm text-[#0A192F] hover:bg-slate-50 disabled:opacity-50';
const btnPrimary =
  'inline-flex items-center justify-center gap-2 px-5 min-h-[44px] bg-[#0A192F] hover:bg-[#1E3A8A] text-white font-semibold rounded-sm transition-colors disabled:opacity-50';
const checkbox = 'h-5 w-5 shrink-0 accent-[#1E3A8A]';

const UrssafLink = ({ children = 'autoentrepreneur.urssaf.fr' }) => (
  <a href={URSSAF_URL} target="_blank" rel="noopener noreferrer" className="underline text-[#1E3A8A] hover:text-[#0A192F]">
    {children}
  </a>
);

const Section = ({ id, title, children, className = '' }) => (
  <section id={id} aria-labelledby={`${id}-titre`} className={`space-y-4 scroll-mt-4 ${className}`}>
    <h2 id={`${id}-titre`} className="text-lg font-headings font-bold text-[#0A192F]">{title}</h2>
    {children}
  </section>
);

const Kpi = ({ label, value, sub, dark, testId }) => (
  <div className={dark ? 'bg-[#0A192F] text-white rounded-sm p-3 sm:p-4' : 'bg-slate-50 border border-slate-200 rounded-sm p-3 sm:p-4'}>
    <p className={`text-xs ${dark ? 'text-slate-300' : 'text-slate-500'}`}>{label}</p>
    <p className={`text-xl sm:text-2xl font-bold whitespace-nowrap ${dark ? '' : 'text-[#0A192F]'}`} data-testid={testId}>{value}</p>
    {sub && <p className={`text-xs ${dark ? 'text-slate-300' : 'text-slate-500'}`}>{sub}</p>}
  </div>
);

const Line = ({ label, value, strong, testId }) => (
  <div className={`flex items-start justify-between gap-3 py-2 ${strong ? 'font-semibold text-[#0A192F]' : 'text-slate-700'}`}>
    <span>{label}</span>
    <span className="whitespace-nowrap" data-testid={testId}>{value}</span>
  </div>
);

// ---------------------------------------------------------------------------------------------------------
// Période de déclaration + CA à déclarer + cotisations estimées
// ---------------------------------------------------------------------------------------------------------
const PeriodNav = ({ period, onChange }) => (
  <div className="space-y-1.5">
    <div className="flex items-center gap-2 fiscal-no-print">
      <button type="button" aria-label="Période précédente" onClick={() => onChange(shiftFiscalPeriod(period, -1))} className={navBtn}>
        <ChevronLeft className="h-4 w-4" />
      </button>
      <span aria-live="polite" data-testid="fiscal-period"
        className="flex-1 sm:flex-none sm:min-w-[14rem] text-center text-sm font-semibold text-[#0A192F] first-letter:uppercase">
        {fiscalPeriodLabel(period)}
      </span>
      <button type="button" aria-label="Période suivante" onClick={() => onChange(shiftFiscalPeriod(period, 1))} className={navBtn}>
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
    <p className="text-sm text-[#0A192F]">
      Déclaration à faire au plus tard le{' '}
      <strong data-testid="fiscal-deadline">{isoToFr(declarationDeadline(period))}</strong>
      <span className="text-slate-500"> (date indicative : vérifie l'échéance exacte sur ton espace URSSAF, <UrssafLink />)</span>
    </p>
  </div>
);

const Contributions = ({ c }) => {
  if (!c.available) {
    return (
      <p data-testid="contrib-missing" className="text-sm border border-amber-200 bg-amber-50 text-amber-900 rounded-sm p-3">
        Renseigne ton taux de cotisations dans les <a href="#reglages-fiscaux" className="underline font-semibold">réglages fiscaux</a>{' '}
        pour obtenir une estimation des cotisations à payer.
      </p>
    );
  }
  return (
    <div className="border border-slate-200 rounded-sm px-3 divide-y divide-slate-200 text-sm">
      <Line label={`Cotisations sociales : ${pct(c.rate)} de ${eur(c.base)}`} value={eur(c.gross)} testId="contrib-gross" />
      {c.acre && (
        <Line
          label={`Réduction ACRE (${pct(c.acre.reduction)} du taux) sur ${eur(c.acre.base)} encaissés pendant l'ACRE${c.acre.partial ? ' (prorata)' : ''}`}
          value={`− ${eur(c.acre.saving)}`} testId="contrib-acre" />
      )}
      {c.vl && <Line label={`Versement libératoire de l'impôt : ${pct(c.vl.rate)} de ${eur(c.base)}`} value={eur(c.vl.amount)} testId="contrib-vl" />}
      <Line strong label="Total estimé à payer" value={eur(c.total)} testId="contrib-total" />
    </div>
  );
};

const Declaration = ({ period, onPeriodChange, receipts: r, contributions, loading }) => (
  <Section id="a-declarer" title="CA encaissé à déclarer">
    <PeriodNav period={period} onChange={onPeriodChange} />
    {loading ? (
      <p role="status" className="py-2 text-center text-sm text-slate-500">Chargement…</p>
    ) : (
      <>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
          <Kpi dark label="Montant à déclarer" value={eur(r.declared)} testId="fiscal-declared"
            sub={r.includeMeals ? 'repas inclus' : 'repas non inclus'} />
          <Kpi label="Missions encaissées" value={eur(r.missions)} sub={plural(r.count, 'mission')} testId="fiscal-missions" />
          <Kpi label="Forfaits repas encaissés" value={eur(r.meals)} testId="fiscal-meals"
            sub={r.includeMeals ? 'inclus dans le montant' : 'exclus (réglages)'} />
        </div>
        <p className="text-xs text-slate-500">
          CA par <strong className="font-semibold">date d'encaissement</strong> (et non par date de mission), avec les montants
          enregistrés lors de la saisie. Le forfait repas est compté comme recette (ce n'est pas un débours). À confirmer avec
          l'URSSAF ou un comptable.
        </p>
        <div className="space-y-2">
          <h3 className="font-semibold text-[#0A192F]">
            Cotisations estimées{' '}
            <span className="ml-1 align-middle inline-block px-1.5 py-0.5 rounded-sm border border-amber-200 bg-amber-50 text-amber-900 text-[11px] font-semibold uppercase tracking-wide">
              Estimation
            </span>
          </h3>
          <Contributions c={contributions} />
          {contributions.available && (
            <p className="text-xs text-slate-500">
              Estimation indicative calculée avec les taux que tu as saisis : le montant exact est calculé par l'URSSAF lors de ta
              déclaration.
            </p>
          )}
        </div>
      </>
    )}
  </Section>
);

// ---------------------------------------------------------------------------------------------------------
// Livre des recettes (missions encaissées dans la période, par date d'encaissement)
// ---------------------------------------------------------------------------------------------------------
const Ledger = ({ missions, period, receipts: r, loading }) => {
  const label = fiscalPeriodLabel(period);
  return (
    <Section id="livre-recettes" title="Livre des recettes">
      <div className="flex flex-wrap items-center justify-between gap-2 fiscal-no-print">
        <p className="text-sm text-slate-600 first-letter:uppercase">{label}</p>
        <div className="grid grid-cols-2 sm:flex gap-2 w-full sm:w-auto">
          <button type="button" className={btnOutline} disabled={!missions.length}
            onClick={() => downloadCsv(`livre-recettes-${fiscalPeriodCode(period)}.csv`, ledgerCsvRows(missions, csvNum))}>
            <Download className="h-4 w-4" aria-hidden="true" /> CSV
          </button>
          <button type="button" className={btnOutline} onClick={() => window.print()}>
            <Printer className="h-4 w-4" aria-hidden="true" /> Imprimer / PDF
          </button>
        </div>
      </div>

      {loading && <p role="status" className="py-4 text-center text-sm text-slate-500">Chargement…</p>}
      {!loading && !missions.length && (
        <p className="py-6 text-center text-slate-500 border border-slate-200 rounded-sm">Aucun encaissement enregistré sur cette période.</p>
      )}
      {!loading && missions.length > 0 && (
        <>
          {/* Mobile : liste */}
          <ul className="md:hidden fiscal-screen-only border border-slate-200 rounded-sm divide-y divide-slate-200" aria-label="Encaissements">
            {missions.map((m) => (
              <li key={m.id} className="p-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-[#0A192F]">Encaissé le {isoToFr(m.paid_at)}</p>
                  <p className="text-sm text-slate-600">{missionNature(m)}</p>
                  {m.client && <p className="text-sm text-slate-500 break-words">{m.client}</p>}
                  <p className="text-xs text-slate-500">{paymentLabel(m.payment_method)}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-bold text-[#0A192F] whitespace-nowrap">{eur(missionReceived(m))}</p>
                  {Number(m.meal_amount) > 0 && <p className="text-xs text-slate-500 whitespace-nowrap">dont repas {eur(m.meal_amount)}</p>}
                </div>
              </li>
            ))}
            <li className="p-3 flex items-start justify-between gap-3 bg-slate-50 font-semibold text-[#0A192F]">
              <span>Total encaissé · {plural(r.count, 'mission')}</span>
              <span className="whitespace-nowrap">{eur(r.total)}</span>
            </li>
          </ul>

          {/* ≥ md (et impression) : tableau */}
          <div className="hidden md:block fiscal-print-block overflow-x-auto">
            <table className="w-full text-sm border border-slate-200 rounded-sm overflow-hidden" data-testid="ledger-table">
              <thead className="bg-slate-50">
                <tr>
                  <th className={`text-left ${th}`}>Encaissé le</th>
                  <th className={`text-left ${th}`}>Client</th>
                  <th className={`text-left ${th}`}>Nature</th>
                  <th className={`text-right ${th}`}>Mission</th>
                  <th className={`text-right ${th}`}>Repas</th>
                  <th className={`text-right ${th}`}>Total</th>
                  <th className={`text-left ${th}`}>Mode</th>
                </tr>
              </thead>
              <tbody>
                {missions.map((m) => (
                  <tr key={m.id} className="border-t border-slate-200">
                    <td className="px-3 py-2 whitespace-nowrap">{isoToFr(m.paid_at)}</td>
                    <td className="px-3 py-2 text-slate-600 break-words">{m.client || '—'}</td>
                    <td className="px-3 py-2">{missionNature(m)}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">{eur(m.amount)}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap text-slate-600">{Number(m.meal_amount) > 0 ? eur(m.meal_amount) : '—'}</td>
                    <td className="px-3 py-2 text-right font-medium whitespace-nowrap">{eur(missionReceived(m))}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{paymentLabel(m.payment_method)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 font-semibold text-[#0A192F]">
                <tr className="border-t-2 border-slate-300">
                  <td colSpan={3} className="px-3 py-2">Total encaissé ({plural(r.count, 'mission')})</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{eur(r.missions)}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{eur(r.meals)}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap" data-testid="ledger-total">{eur(r.total)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </Section>
  );
};

// ---------------------------------------------------------------------------------------------------------
// Encours (missions non payées) + marquage « payées » par lot
// ---------------------------------------------------------------------------------------------------------
const AgeBadge = ({ m }) => (
  <span className={`text-xs whitespace-nowrap ${m.overdue ? 'font-semibold text-red-600' : 'text-slate-500'}`}>
    {plural(m.ageDays, 'jour')}{m.overdue ? ` (+${OVERDUE_DAYS} j)` : ''}
  </span>
);

const Outstanding = ({ unpaid, today, loading, onPaid }) => {
  const out = useMemo(() => outstanding(unpaid, today), [unpaid, today]);
  const clients = useMemo(() => rankClients(unpaid), [unpaid]);
  const [filters, setFilters] = useState({ from: '', to: '', client: '' });
  const [selected, setSelected] = useState(() => new Set());
  const [paidAt, setPaidAt] = useState(today);
  const [method, setMethod] = useState(DEFAULT_PAYMENT_METHOD);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const visible = useMemo(() => filterMissions(out.items, filters), [out.items, filters]);
  const chosen = visible.filter((m) => selected.has(m.id));
  const chosenTotal = selectionTotal(chosen, chosen.map((m) => m.id));
  const allChecked = visible.length > 0 && chosen.length === visible.length;
  const filtered = Boolean(filters.from || filters.to || filters.client.trim());

  const toggle = (id) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const toggleAll = () => setSelected(allChecked ? new Set() : new Set(visible.map((m) => m.id)));
  const setFilter = (k) => (v) => setFilters((f) => ({ ...f, [k]: v }));

  const submit = async () => {
    if (!chosen.length || !isValidPaidAt(paidAt) || busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const done = await setMissionsPaid(chosen.map((m) => m.id), { paidAt, method });
      const skipped = chosen.length - done.length;
      setMessage(
        `${plural(done.length, 'mission')} marquée${done.length > 1 ? 's' : ''} payée${done.length > 1 ? 's' : ''} le ${isoToFr(paidAt)} ` +
          `(${paymentLabel(method)}) : ${eur(chosenTotal)} sélectionnés.` +
          (skipped > 0 ? ` ${plural(skipped, 'mission')} déjà payée${skipped > 1 ? 's' : ''} entre-temps, non modifiée${skipped > 1 ? 's' : ''}.` : '')
      );
      setSelected(new Set());
      onPaid();
    } catch (e) {
      setError(`Enregistrement impossible : ${frError(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section id="encours" title="Encours : missions non payées" className="fiscal-no-print">
      {loading ? (
        <p role="status" className="py-2 text-center text-sm text-slate-500">Chargement…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
            <Kpi dark label="Total dû" value={eur(out.total)} sub={plural(out.count, 'mission')} testId="outstanding-total" />
            <Kpi label={`Plus de ${OVERDUE_DAYS} jours`} value={eur(out.overdueTotal)} sub={plural(out.overdueCount, 'mission')} testId="outstanding-overdue" />
          </div>

          {out.count === 0 ? (
            <p className="py-6 text-center text-slate-500 border border-slate-200 rounded-sm">Aucune mission en attente de paiement.</p>
          ) : (
            <>
              <fieldset className="border border-slate-200 rounded-sm p-3 space-y-3">
                <legend className="px-1 text-sm font-semibold text-[#0A192F]">Retrouver les missions d'un virement</legend>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="encours-from" className="text-sm font-semibold text-[#0A192F]">Missions du</label>
                    <DateInputFr id="encours-from" value={filters.from} onChange={setFilter('from')} className={fieldClass} />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="encours-to" className="text-sm font-semibold text-[#0A192F]">Au (inclus)</label>
                    <DateInputFr id="encours-to" value={filters.to} onChange={setFilter('to')} className={fieldClass} />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="encours-client" className="text-sm font-semibold text-[#0A192F]">Client</label>
                    <ClientInput id="encours-client" value={filters.client} onChange={setFilter('client')} suggestions={clients}
                      placeholder="Tous" className={fieldClass} />
                  </div>
                </div>
                {filtered && (
                  <button type="button" className={btnOutline} onClick={() => setFilters({ from: '', to: '', client: '' })}>
                    Effacer les filtres
                  </button>
                )}
              </fieldset>

              <label className="flex items-center gap-3 min-h-[44px] px-3 border border-slate-200 rounded-sm text-sm font-semibold text-[#0A192F] cursor-pointer">
                <input type="checkbox" className={checkbox} checked={allChecked} disabled={!visible.length} onChange={toggleAll} />
                Tout cocher ({plural(visible.length, 'mission')}{filtered ? ' filtrée' + (visible.length > 1 ? 's' : '') : ''})
              </label>

              {!visible.length && <p className="py-4 text-center text-slate-500">Aucune mission non payée pour ces filtres.</p>}

              {/* Mobile : cartes à cocher */}
              {visible.length > 0 && (
                <ul className="md:hidden border border-slate-200 rounded-sm divide-y divide-slate-200" aria-label="Missions non payées">
                  {visible.map((m) => (
                    <li key={m.id} className={m.overdue ? 'bg-red-50' : ''}>
                      <label className="flex items-start gap-3 p-3 cursor-pointer">
                        <input type="checkbox" className={`${checkbox} mt-0.5`} checked={selected.has(m.id)} onChange={() => toggle(m.id)}
                          aria-label={`Sélectionner : ${missionNature(m)}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold text-[#0A192F]">{missionNature(m)}</span>
                          {m.client && <span className="block text-sm text-slate-500 break-words">{m.client}</span>}
                          <AgeBadge m={m} />
                        </span>
                        <span className="font-bold text-[#0A192F] whitespace-nowrap">{eur(missionReceived(m))}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}

              {/* ≥ md : tableau */}
              {visible.length > 0 && (
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-sm border border-slate-200 rounded-sm overflow-hidden" data-testid="outstanding-table">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="w-12"><span className="sr-only">Sélection</span></th>
                        <th className={`text-left ${th}`}>Date de mission</th>
                        <th className={`text-left ${th}`}>Client</th>
                        <th className={`text-left ${th}`}>Nature</th>
                        <th className={`text-right ${th}`}>Ancienneté</th>
                        <th className={`text-right ${th}`}>Montant dû</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((m) => (
                        <tr key={m.id} className={`border-t border-slate-200 ${m.overdue ? 'bg-red-50' : ''}`}>
                          <td className="text-center">
                            <label className="inline-flex h-10 w-10 items-center justify-center cursor-pointer">
                              <input type="checkbox" className={checkbox} checked={selected.has(m.id)} onChange={() => toggle(m.id)}
                                aria-label={`Sélectionner : ${missionNature(m)}${m.client ? `, ${m.client}` : ''}`} />
                            </label>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">{isoToFr(m.mission_date)}</td>
                          <td className="px-3 py-2 text-slate-600 break-words">{m.client || '—'}</td>
                          <td className="px-3 py-2">{missionNature(m)}</td>
                          <td className="px-3 py-2 text-right"><AgeBadge m={m} /></td>
                          <td className="px-3 py-2 text-right font-medium whitespace-nowrap">{eur(missionReceived(m))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="border-2 border-[#1E3A8A] rounded-sm p-3 sm:p-4 space-y-3" aria-label="Paiement reçu">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm text-[#0A192F]">Sélection : {plural(chosen.length, 'mission')}</p>
                  <p className="text-2xl sm:text-3xl font-bold text-[#0A192F] whitespace-nowrap" data-testid="selection-total" aria-live="polite">
                    {eur(chosenTotal)}
                  </p>
                </div>
                <p className="text-xs text-slate-500">Compare ce total (prestations + repas) au montant du virement reçu avant de valider.</p>
                <PaymentFields idPrefix="lot" paidAt={paidAt} method={method} onPaidAt={setPaidAt} onMethod={setMethod} />
                {!isValidPaidAt(paidAt) && <p role="alert" className="text-sm text-red-600">Saisis une date d'encaissement valide (jj/mm/aaaa).</p>}
                <button type="button" className={`${btnPrimary} w-full sm:w-auto`} disabled={!chosen.length || !isValidPaidAt(paidAt) || busy}
                  onClick={submit} data-testid="mark-paid">
                  {busy ? 'Enregistrement…' : `Marquer payées (${chosen.length})`}
                </button>
              </div>
            </>
          )}
          {message && <p role="status" className="text-sm text-emerald-700">{message}</p>}
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        </>
      )}
    </Section>
  );
};

// ---------------------------------------------------------------------------------------------------------
// Réglages fiscaux (fiscal_settings) : aucun taux pré-rempli
// ---------------------------------------------------------------------------------------------------------
const RateField = ({ id, label, value, onChange, error, disabled }) => (
  <div className="space-y-1.5">
    <label htmlFor={id} className="text-sm font-semibold text-[#0A192F]">{label}</label>
    <div className="flex items-center gap-2">
      <input id={id} type="text" inputMode="decimal" autoComplete="off" value={value} disabled={disabled}
        onChange={(e) => onChange(e.target.value)} aria-invalid={Boolean(error)} placeholder="Taux en %"
        className={`${fieldClass} ${error ? 'border-red-500' : ''} disabled:opacity-50`} />
      <span className="text-sm text-slate-600" aria-hidden="true">%</span>
    </div>
    {error && <p className="text-sm text-red-600">{error}</p>}
  </div>
);

const DateField = ({ id, label, value, onChange, error }) => (
  <div className="space-y-1.5">
    <label htmlFor={id} className="text-sm font-semibold text-[#0A192F]">{label}</label>
    <div className="flex gap-2">
      <DateInputFr id={id} value={value} onChange={onChange} className={fieldClass} />
      <DatePickerButton value={value} onChange={onChange} label={`${label} : choisir dans le calendrier`} />
    </div>
    {error && <p className="text-sm text-red-600">{error}</p>}
  </div>
);

const CheckField = ({ checked, onChange, children }) => (
  <label className="flex items-start gap-3 min-h-[44px] py-2 text-sm text-[#0A192F] cursor-pointer">
    <input type="checkbox" className={`${checkbox} mt-0.5`} checked={checked} onChange={(e) => onChange(e.target.checked)} />
    <span>{children}</span>
  </label>
);

const SettingsForm = ({ userId, settings, onSaved }) => {
  const [form, setForm] = useState(() => settingsToForm(settings));
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const set = (k) => (v) => {
    setMessage('');
    setForm((f) => ({ ...f, [k]: v }));
  };

  const submit = async (e) => {
    e.preventDefault();
    const { settings: next, errors: errs } = validateSettingsForm(form);
    setErrors(errs);
    setMessage('');
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const saved = await saveFiscalSettings(userId, next);
      setForm(settingsToForm(saved));
      onSaved(saved);
      setMessage('Réglages enregistrés.');
    } catch (err) {
      setErrors({ form: `Enregistrement impossible : ${frError(err)}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section id="reglages-fiscaux" title="Réglages fiscaux" className="fiscal-no-print">
      <p className="text-sm text-slate-600">
        Les taux dépendent de ton activité et changent régulièrement : retrouve-les sur ton espace <UrssafLink />. Aucun taux
        n'est pré-rempli.
      </p>
      <form onSubmit={submit} className="space-y-5" aria-label="Réglages fiscaux" noValidate>
        <div className="space-y-1.5">
          <p id="periodicity-label" className="text-sm font-semibold text-[#0A192F]">Périodicité de déclaration</p>
          <div role="radiogroup" aria-labelledby="periodicity-label" className="grid grid-cols-2 sm:inline-grid sm:grid-cols-[auto_auto] border border-slate-300 rounded-sm overflow-hidden text-sm">
            {PERIODICITIES.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={form.periodicity === p.id} onClick={() => set('periodicity')(p.id)}
                className={`min-h-[44px] px-4 py-2 font-semibold transition-colors ${
                  form.periodicity === p.id ? 'bg-[#1E3A8A] text-white' : 'bg-white text-[#0A192F] hover:bg-slate-50'}`}>
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <RateField id="fiscal-rate" label="Taux de cotisations sociales" value={form.contribution_rate}
            onChange={set('contribution_rate')} error={errors.contribution_rate} />
        </div>

        <fieldset className="border border-slate-200 rounded-sm p-3 space-y-3">
          <legend className="px-1 text-sm font-semibold text-[#0A192F]">ACRE (facultatif)</legend>
          <p className="text-xs text-slate-500">La réduction s'applique aux sommes encaissées entre le début et la fin de l'ACRE (inclus).</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <DateField id="acre-start" label="Début" value={form.acre_start} onChange={set('acre_start')} error={errors.acre_start} />
            <DateField id="acre-end" label="Fin" value={form.acre_end} onChange={set('acre_end')} error={errors.acre_end} />
            <RateField id="acre-reduction" label="Réduction du taux" value={form.acre_reduction}
              onChange={set('acre_reduction')} error={errors.acre_reduction} />
          </div>
        </fieldset>

        <fieldset className="border border-slate-200 rounded-sm p-3 space-y-2">
          <legend className="px-1 text-sm font-semibold text-[#0A192F]">Versement libératoire de l'impôt sur le revenu</legend>
          <CheckField checked={form.vl_enabled} onChange={set('vl_enabled')}>J'ai opté pour le versement libératoire</CheckField>
          {form.vl_enabled && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <RateField id="vl-rate" label="Taux du versement libératoire" value={form.vl_rate} onChange={set('vl_rate')} error={errors.vl_rate} />
            </div>
          )}
        </fieldset>

        <CheckField checked={form.include_meals} onChange={set('include_meals')}>
          Inclure les forfaits repas dans le montant à déclarer
          <span className="block text-xs text-slate-500">Recommandé : le forfait repas est une recette, pas un débours (à confirmer avec l'URSSAF ou un comptable).</span>
        </CheckField>

        {errors.form && <p role="alert" className="text-sm text-red-600">{errors.form}</p>}
        {Object.keys(errors).some((k) => k !== 'form') && (
          <p role="alert" className="text-sm text-red-600">Corrige les champs signalés.</p>
        )}
        {message && <p role="status" className="text-sm text-emerald-700">{message}</p>}
        <button type="submit" className={`${btnPrimary} w-full sm:w-auto`} disabled={busy}>
          {busy ? 'Enregistrement…' : 'Enregistrer les réglages'}
        </button>
      </form>
    </Section>
  );
};

// ---------------------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------------------
export const FiscalContent = ({ userId }) => {
  const today = useMemo(() => todayIso(), []);
  const [settings, setSettings] = useState(undefined);
  const [settingsError, setSettingsError] = useState('');
  const [period, setPeriod] = useState(null);
  const [paid, setPaid] = useState([]);
  const [paidLoading, setPaidLoading] = useState(true);
  const [unpaid, setUnpaid] = useState([]);
  const [unpaidLoading, setUnpaidLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    getFiscalSettings(userId)
      .then((s) => alive && setSettings(s))
      .catch((e) => {
        if (!alive) return;
        setSettingsError(`Chargement des réglages impossible : ${frError(e)}`);
        setSettings({ ...DEFAULT_SETTINGS });
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  // Période par défaut (première échéance non dépassée) ; recalculée si la périodicité change
  const periodicity = settings?.periodicity;
  useEffect(() => {
    if (periodicity) setPeriod(defaultFiscalPeriod(periodicity, today));
  }, [periodicity, today]);

  const bounds = period ? fiscalPeriodBounds(period) : null;
  const from = bounds?.from;
  const to = bounds?.to;

  useEffect(() => {
    if (!from) return undefined;
    let alive = true;
    setPaidLoading(true);
    listPaidMissionsForPeriod(userId, from, to)
      .then((rows) => alive && setPaid(sortByPaidAt(rows || [])))
      .catch((e) => alive && setError(`Chargement des encaissements impossible : ${frError(e)}`))
      .finally(() => alive && setPaidLoading(false));
    return () => {
      alive = false;
    };
  }, [userId, from, to, reload]);

  useEffect(() => {
    let alive = true;
    setUnpaidLoading(true);
    listUnpaidMissions(userId)
      .then((rows) => alive && setUnpaid(rows || []))
      .catch((e) => alive && setError(`Chargement des missions non payées impossible : ${frError(e)}`))
      .finally(() => alive && setUnpaidLoading(false));
    return () => {
      alive = false;
    };
  }, [userId, reload]);

  const receipts = useMemo(() => computeReceipts(paid, { includeMeals: settings?.include_meals !== false }), [paid, settings]);
  const contributions = useMemo(() => computeContributions(paid, settings), [paid, settings]);

  if (!settings || !period) return <p role="status" className="py-6 text-center text-sm text-slate-500">Chargement…</p>;

  return (
    <div className="space-y-10">
      {settingsError && <p role="alert" className="text-sm text-red-600 fiscal-no-print">{settingsError}</p>}
      {error && <p role="alert" className="text-sm text-red-600 fiscal-no-print">{error}</p>}
      <div className="fiscal-print space-y-10">
        <p className="fiscal-print-only text-sm">
          Livre des recettes et CA encaissé — {fiscalPeriodLabel(period)} — édité le {isoToFr(today)}
        </p>
        <Declaration period={period} onPeriodChange={setPeriod} receipts={receipts} contributions={contributions} loading={paidLoading} />
        <Ledger missions={paid} period={period} receipts={receipts} loading={paidLoading} />
      </div>
      <Outstanding unpaid={unpaid} today={today} loading={unpaidLoading} onPaid={() => setReload((n) => n + 1)} />
      <SettingsForm userId={userId} settings={settings} onSaved={setSettings} />
    </div>
  );
};

export const FiscalPage = () => {
  const session = useSession();
  const isAdmin = useIsAdmin(session);
  useDocumentTitle('Suivi fiscal');

  return (
    <div className="min-h-screen bg-white">
      <div className="fiscal-no-print">
        <AppHeader title="Suivi fiscal (URSSAF)" icon={Landmark} session={session} isAdmin={isAdmin} />
      </div>
      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-6">
        {!isSupabaseConfigured && <p className="text-sm text-slate-600">Le suivi des missions n'est pas configuré sur ce site.</p>}
        {isSupabaseConfigured && session === undefined && (
          <p role="status" className="py-6 text-center text-sm text-slate-500">Chargement…</p>
        )}
        {isSupabaseConfigured && session === null && <LoginForm />}
        {session && <FiscalContent userId={session.user.id} />}
        <div className="pt-2 fiscal-no-print">
          <Link to="/calculateur-ca"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 bg-[#0A192F] hover:bg-[#1E3A8A] text-white font-semibold rounded-sm transition-colors">
            ← Retour au calculateur
          </Link>
        </div>
      </main>
    </div>
  );
};

export default FiscalPage;
