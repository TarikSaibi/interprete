// Routes profondes sur GitHub Pages (/calculateur-ca, /admin…) : public/404.html mémorise l'URL demandée
// dans sessionStorage.redirect puis renvoie vers « / » ; ici, on restaure cette URL avant le démarrage de React.
// Chargé de façon synchrone dans <head> de index.html.
(function () {
  try {
    var redirect = sessionStorage.redirect;
    delete sessionStorage.redirect;
    if (redirect && redirect !== location.href) {
      history.replaceState(null, null, redirect);
    }
  } catch (e) {}
})();
