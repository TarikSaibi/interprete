import React, { useState } from 'react';
import { DateInputFr, DatePickerButton, todayIso } from '@/components/missions/FrInputs';
import { isoToFr } from '@/lib/format';
import { DEFAULT_PAYMENT_METHOD, PAYMENT_METHODS, isPaid, isValidPaidAt, paymentLabel } from '@/lib/fiscal';

export const fieldClass =
  'flex h-11 sm:h-10 w-full rounded-sm border border-slate-300 bg-white px-3 py-1 text-base sm:text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#1E3A8A]';

// « Payée le jj/mm/aaaa » (vert) / « Non payée » (ambre)
export const PaymentBadge = ({ mission, className = '' }) =>
  isPaid(mission) ? (
    <span data-testid="payment-badge" title={`Mode : ${paymentLabel(mission.payment_method)}`}
      className={`inline-block px-1.5 py-0.5 rounded-sm border border-emerald-200 bg-emerald-50 text-emerald-700 text-xs font-semibold whitespace-nowrap ${className}`}>
      Payée le {isoToFr(mission.paid_at)}
    </span>
  ) : (
    <span data-testid="payment-badge"
      className={`inline-block px-1.5 py-0.5 rounded-sm border border-amber-200 bg-amber-50 text-amber-900 text-xs font-semibold whitespace-nowrap ${className}`}>
      Non payée
    </span>
  );

// Interrupteur « Payée » (cible tactile 40 px)
export const PaidSwitch = ({ checked, onToggle, disabled, label }) => (
  <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={onToggle} disabled={disabled}
    className="inline-flex items-center gap-2 h-10 px-1 text-sm text-[#0A192F] disabled:opacity-50">
    <span aria-hidden="true"
      className={`relative inline-block h-6 w-11 rounded-full transition-colors ${checked ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-600'}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white dark:bg-slate-100 shadow transition-transform ${checked ? 'translate-x-5' : 'translate-x-0.5'}`} />
    </span>
    Payée
  </button>
);

// Date d'encaissement (jj/mm/aaaa + calendrier) et mode de paiement, partagés par le formulaire unitaire et le lot
export const PaymentFields = ({ idPrefix, paidAt, method, onPaidAt, onMethod }) => (
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
    <div className="space-y-1.5">
      <label htmlFor={`${idPrefix}-date`} className="text-sm font-semibold text-[#0A192F]">Date d'encaissement</label>
      <div className="flex gap-2">
        <DateInputFr id={`${idPrefix}-date`} value={paidAt} onChange={onPaidAt} className={fieldClass} />
        <DatePickerButton value={paidAt} onChange={onPaidAt} label="Choisir la date d'encaissement" />
      </div>
    </div>
    <div className="space-y-1.5">
      <label htmlFor={`${idPrefix}-method`} className="text-sm font-semibold text-[#0A192F]">Mode de paiement</label>
      <select id={`${idPrefix}-method`} value={method} onChange={(e) => onMethod(e.target.value)} className={fieldClass}>
        {PAYMENT_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
      </select>
    </div>
  </div>
);

// Petit formulaire affiché à l'activation de « Payée » : date (aujourd'hui par défaut) + mode (virement par défaut).
// idPrefix : unique dans la page (la liste mobile et le tableau coexistent dans le DOM).
export const PaymentForm = ({ mission, onSubmit, onCancel, busy, idPrefix = `pay-${mission.id}` }) => {
  const [paidAt, setPaidAt] = useState(todayIso);
  const [method, setMethod] = useState(DEFAULT_PAYMENT_METHOD);
  const valid = isValidPaidAt(paidAt);
  return (
    <form data-testid="payment-form" aria-label={`Encaissement de la mission du ${isoToFr(mission.mission_date)}`}
      className="rounded-sm border border-slate-200 bg-slate-50 p-3 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !busy) onSubmit({ paidAt, method });
      }}>
      <PaymentFields idPrefix={idPrefix} paidAt={paidAt} method={method} onPaidAt={setPaidAt} onMethod={setMethod} />
      {!valid && <p role="alert" className="text-sm text-red-600">Saisis une date d'encaissement valide (jj/mm/aaaa).</p>}
      <div className="grid grid-cols-2 sm:flex gap-2">
        <button type="submit" disabled={!valid || busy}
          className="h-11 sm:h-10 px-4 bg-[#0A192F] hover:bg-[#1E3A8A] text-white text-sm font-semibold rounded-sm disabled:opacity-50">
          {busy ? 'Enregistrement…' : 'Enregistrer'}
        </button>
        <button type="button" onClick={onCancel}
          className="h-11 sm:h-10 px-4 border border-slate-300 text-[#0A192F] text-sm rounded-sm hover:bg-slate-50">
          Annuler
        </button>
      </div>
    </form>
  );
};
