// États sur fond bleu nuit, avec variantes dark: explicites (le remappage global de theme-dark.css
// rendrait sinon l'onglet actif « bg-white » presque identique au fond de l'en-tête en mode sombre).
// Contrastes : clair #0A192F sur blanc ~17:1 ; sombre blanc sur blue-600 ~5,2:1 (AA), slate-200 sur l'en-tête ~11:1.
export const ACTIVE_ON_DARK = 'bg-white text-[#0A192F] font-semibold dark:bg-blue-600 dark:text-white';
export const INACTIVE_ON_DARK = 'text-slate-300 hover:bg-white/10 dark:text-slate-200 dark:hover:bg-white/10';
// Pastille d'icône du titre (non interactive) : reste claire en mode sombre
export const ICON_BOX = 'bg-white text-[#0A192F] dark:bg-slate-200 dark:text-[#0A192F]';
