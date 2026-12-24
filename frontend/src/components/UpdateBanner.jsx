import React, { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { applyUpdate, onUpdateAvailable } from '@/lib/swRegistration';

// Bandeau affiché quand une nouvelle version du site est prête (service worker en attente).
// Le rechargement n'a lieu que sur action de l'utilisateur (pas de perte de saisie en cours).
export const UpdateBanner = () => {
  // worker : version en attente actuelle ; dismissed : version masquée par « Plus tard ».
  // Un NOUVEAU worker en attente (version plus récente) réaffiche le bandeau.
  const [worker, setWorker] = useState(null);
  const [dismissed, setDismissed] = useState(null);

  useEffect(() => onUpdateAvailable((w) => setWorker(w)), []);

  if (!worker || worker === dismissed) return null;
  return (
    <div role="status" aria-live="polite" data-testid="update-banner"
      className="fixed z-[70] bottom-4 inset-x-4 sm:inset-x-auto sm:left-4 sm:max-w-md mb-[env(safe-area-inset-bottom)] flex items-center gap-3 p-3 pl-4 rounded-sm shadow-lg bg-[#0A192F] text-white border border-slate-700">
      <p className="flex-1 text-sm">Nouvelle version disponible</p>
      <button type="button" onClick={() => applyUpdate()}
        className="inline-flex items-center gap-1.5 h-10 px-3 rounded-sm bg-white text-[#0A192F] text-sm font-semibold hover:bg-slate-100 dark:bg-blue-600 dark:text-white dark:hover:bg-blue-500">
        <RefreshCw className="h-4 w-4" aria-hidden="true" /> Recharger
      </button>
      <button type="button" onClick={() => setDismissed(worker)} aria-label="Plus tard"
        className="h-10 w-10 inline-flex items-center justify-center rounded-sm text-slate-300 hover:bg-white/10">
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
};
