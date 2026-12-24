// Thème clair / sombre appliqué AVANT le rendu (pas de flash blanc).
// Chargé de façon SYNCHRONE dans <head> de index.html (pas de defer / async).
// Même logique que src/lib/theme.js : garder la clé 'theme' et les couleurs synchronisées.
(function () {
  var pref = 'system';
  try {
    var v = localStorage.getItem('theme');
    if (v === 'light' || v === 'dark') pref = v;
  } catch (e) {}
  var dark = pref === 'dark' || (pref === 'system' && !!window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  var root = document.documentElement;
  if (dark) root.classList.add('dark');
  root.style.colorScheme = dark ? 'dark' : 'light';
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#0B1120' : '#0A192F');
})();
