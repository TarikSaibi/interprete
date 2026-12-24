import React from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { THEME_LABELS, THEME_PREFS } from '@/lib/theme';
import { useTheme } from '@/hooks/useTheme';

const ICONS = { system: Monitor, light: Sun, dark: Moon };

// Sélecteur de thème 3 états (Système / Clair / Sombre), boutons de 40 × 40 px.
// variant 'onDark' : posé sur un fond bleu nuit (en-tête des pages privées) ; 'default' : en-tête de la vitrine.
export const ThemeToggle = ({ variant = 'default', className = '' }) => {
  const { pref, setPref } = useTheme();
  const onDark = variant === 'onDark';
  const frame = onDark ? 'border-slate-600' : 'border-slate-300';
  const item = (active) => {
    if (onDark) return active ? 'bg-white/20 text-white' : 'text-slate-300 hover:bg-white/10';
    return active ? 'bg-[#0A192F] text-white dark:bg-slate-200 dark:text-slate-900' : 'text-slate-600 hover:bg-slate-100';
  };
  return (
    <div role="radiogroup" aria-label="Thème d'affichage" data-testid="theme-toggle"
      className={`inline-flex shrink-0 border rounded-sm overflow-hidden ${frame} ${className}`}>
      {THEME_PREFS.map((p) => {
        const Icon = ICONS[p];
        const active = pref === p;
        return (
          <button key={p} type="button" role="radio" aria-checked={active}
            aria-label={`Thème ${THEME_LABELS[p].toLowerCase()}`} title={`Thème : ${THEME_LABELS[p]}`}
            onClick={() => setPref(p)}
            className={`h-10 w-10 inline-flex items-center justify-center transition-colors ${item(active)}`}>
            <Icon className="h-4 w-4" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
};
