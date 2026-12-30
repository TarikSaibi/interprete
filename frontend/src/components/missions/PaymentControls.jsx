import React from 'react';
import { isoToFr } from '@/lib/format';
import { isPaid } from '@/lib/missionsApi';

// Badge « Payée » (vert) / « Non payée » (ambre) + « Payée le jj/mm/aaaa » en discret sous le badge
export const PaymentBadge = ({ mission, className = '' }) =>
  isPaid(mission) ? (
    <span className={`inline-flex flex-col items-start ${className}`}>
      <span data-testid="payment-badge"
        className="inline-block px-1.5 py-0.5 rounded-sm border border-emerald-200 bg-emerald-50 text-emerald-700 text-xs font-semibold whitespace-nowrap">
        Payée
      </span>
      <span data-testid="paid-at" className="text-xs text-slate-500 whitespace-nowrap">Payée le {isoToFr(mission.paid_at)}</span>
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

// Filtre de l'historique : Toutes / Payées / Non payées
export const PAYMENT_FILTERS = [
  { id: 'all', label: 'Toutes' },
  { id: 'paid', label: 'Payées' },
  { id: 'unpaid', label: 'Non payées' },
];
export const filterByPayment = (missions, filter) =>
  filter === 'paid' ? missions.filter(isPaid) : filter === 'unpaid' ? missions.filter((m) => !isPaid(m)) : missions;

export const PaymentFilter = ({ value, onChange }) => (
  <div role="radiogroup" aria-label="Filtrer par paiement"
    className="grid grid-cols-3 sm:inline-grid sm:grid-cols-[auto_auto_auto] border border-slate-300 rounded-sm overflow-hidden text-sm">
    {PAYMENT_FILTERS.map((f) => (
      <button key={f.id} type="button" role="radio" aria-checked={value === f.id} onClick={() => onChange(f.id)}
        className={`h-10 px-3 font-semibold transition-colors ${
          value === f.id ? 'bg-[#1E3A8A] text-white' : 'bg-white text-[#0A192F] hover:bg-slate-50'}`}>
        {f.label}
      </button>
    ))}
  </div>
);
