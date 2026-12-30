import React from 'react';
import { NavLink } from 'react-router-dom';
import { BarChart3, Calculator, Landmark, LogOut } from 'lucide-react';
import { signOutAndRedirect } from '@/lib/supabase';
import { ModeSwitch } from '@/components/missions/ModeSwitch';
import { ThemeToggle } from '@/components/ThemeToggle';
import { ACTIVE_ON_DARK, ICON_BOX, INACTIVE_ON_DARK } from '@/components/missions/onDarkStyles';

export const APP_LINKS = [
  { to: '/calculateur-ca', label: 'Calculateur', icon: Calculator },
  { to: '/calculateur-ca/stats', label: 'Statistiques', icon: BarChart3 },
  { to: '/calculateur-ca/fiscal', label: 'Fiscal', icon: Landmark },
];

// En-tête des pages privées (calculateur, statistiques, fiscal) : titre, navigation, mode admin, déconnexion.
export const AppHeader = ({ title, icon: Icon = Calculator, session, isAdmin }) => (
  <header className="bg-[#0A192F] text-white py-4 sm:py-6 border-b border-slate-800">
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className={`p-2 rounded-sm ${ICON_BOX}`} aria-hidden="true">
            <Icon className="h-5 w-5" />
          </div>
          <h1 className="font-headings font-bold text-lg sm:text-xl">{title}</h1>
        </div>
        <div className="flex items-center gap-2 sm:gap-3 text-sm text-slate-300">
          {session && <span className="hidden lg:inline">{session.user.email}</span>}
          <ThemeToggle variant="onDark" />
          {session && isAdmin && <ModeSwitch mode="user" />}
          {session && (
            <button type="button" onClick={signOutAndRedirect} aria-label="Déconnexion"
              className="inline-flex items-center gap-1.5 px-3 h-10 border border-slate-600 rounded-sm hover:bg-white/10">
              <LogOut className="h-4 w-4" /> <span className="hidden sm:inline">Déconnexion</span>
            </button>
          )}
        </div>
      </div>
      {session && (
        <nav aria-label="Pages du suivi" className="grid grid-cols-3 sm:inline-grid sm:grid-cols-[auto_auto_auto] border border-slate-600 rounded-sm overflow-hidden text-sm">
          {APP_LINKS.map(({ to, label, icon: LinkIcon }) => (
            <NavLink key={to} to={to} end
              className={({ isActive }) =>
                `inline-flex items-center justify-center gap-1.5 h-10 px-2 sm:px-4 transition-colors ${
                  isActive ? ACTIVE_ON_DARK : INACTIVE_ON_DARK
                }`
              }>
              <LinkIcon className="hidden min-[400px]:block h-4 w-4 shrink-0" aria-hidden="true" /> {label}
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  </header>
);
