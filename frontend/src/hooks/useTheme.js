import { useSyncExternalStore } from 'react';
import { getThemeSnapshot, setThemePref, subscribeTheme } from '@/lib/theme';

// { pref: 'system' | 'light' | 'dark', resolved: 'light' | 'dark', isDark, setPref }
export function useTheme() {
  const snap = useSyncExternalStore(subscribeTheme, getThemeSnapshot, () => 'system:light');
  const [pref, resolved] = snap.split(':');
  return { pref, resolved, isDark: resolved === 'dark', setPref: setThemePref };
}

// Couleurs des graphiques recharts, lisibles sur fond clair et sombre.
// Séries validées (daltonisme, contraste ≥ 3:1 sur la surface) : bleu + ambre ; en sombre, pas plus clair que blue-500.
export function chartColors(isDark) {
  return isDark
    ? {
        primary: '#3B82F6', secondary: '#D97706', grid: '#334155', axis: '#475569', tick: '#CBD5E1',
        cursor: 'rgba(148, 163, 184, 0.15)', tooltip: { backgroundColor: '#1E293B', border: '1px solid #475569', color: '#F1F5F9' },
      }
    : {
        primary: '#2563EB', secondary: '#D97706', grid: '#E2E8F0', axis: '#CBD5E1', tick: '#475569',
        cursor: '#F1F5F9', tooltip: { backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', color: '#0A192F' },
      };
}

export const useChartColors = () => chartColors(useTheme().isDark);
