import React, { useEffect } from 'react';
import { RefreshCw } from 'lucide-react';
import { claimAutoReload, clearAutoReload, isChunkLoadError } from '@/lib/chunkReload';
import { applyUpdate } from '@/lib/swRegistration';

// Placé DANS le <Suspense>, à côté de la page lazy : monté seulement quand la page est chargée.
export const ChunkLoaded = () => {
  useEffect(() => clearAutoReload(), []);
  return null;
};

const box = 'max-w-md mx-auto my-10 p-6 text-center border border-slate-200 rounded-sm bg-white';
const btn =
  'inline-flex items-center justify-center gap-2 h-11 sm:h-10 px-4 rounded-sm bg-[#0A192F] text-white text-sm font-semibold hover:bg-[#1E3A8A]';

// Erreur de rendu ou de chargement d'une page chargée à la demande (statistiques…).
// ChunkLoadError (nouvelle version déployée) : un rechargement automatique au plus, puis message + bouton.
export class ChunkErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, reloading: false };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    if (isChunkLoadError(error) && claimAutoReload(this.props.storage)) {
      this.setState({ reloading: true });
      (this.props.onReload || applyUpdate)();
    }
  }

  render() {
    const { error, reloading } = this.state;
    if (!error) return this.props.children;
    const reload = () => (this.props.onReload || applyUpdate)();
    if (isChunkLoadError(error)) {
      return (
        <div role="alert" className={box} data-testid="chunk-error">
          <p className="font-semibold text-[#0A192F]">Une nouvelle version du site est disponible</p>
          <p className="mt-1 text-sm text-slate-600">
            {reloading ? 'Rechargement en cours…' : 'Recharge la page pour afficher la dernière version.'}
          </p>
          {!reloading && (
            <button type="button" onClick={reload} className={`mt-4 ${btn}`}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" /> Recharger
            </button>
          )}
        </div>
      );
    }
    return (
      <div role="alert" className={box} data-testid="page-error">
        <p className="font-semibold text-[#0A192F]">Cette page n'a pas pu s'afficher</p>
        <p className="mt-1 text-sm text-slate-600">Recharge la page ; si le problème persiste, réessaie plus tard.</p>
        <button type="button" onClick={reload} className={`mt-4 ${btn}`}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Recharger
        </button>
      </div>
    );
  }
}
