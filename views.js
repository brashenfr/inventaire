// Les écrans : bibliothèque, collection, auteur, réglages et scan.
// Le bouton Retour d'Android revient à l'écran précédent.
export function createViews({ screens, nav, buttons, onLeave, onEnter }) {
  let current = { view: 'home', arg: '', depth: 0 };

  function render(next) {
    const previous = current;
    current = next;
    if (next.view === previous.view && next.arg === previous.arg) return;
    for (const [key, screen] of Object.entries(screens)) screen.hidden = key !== next.view;
    nav.hidden = next.view === 'scan';
    const section = ['series', 'author'].includes(next.view) ? 'home' : next.view;
    for (const [key, button] of Object.entries(buttons)) {
      if (key === section) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    window.scrollTo(0, 0);
    onLeave(previous.view);
    onEnter(next.view, next.arg);
  }

  const home = () => ({ view: 'home', arg: '', depth: 0 });

  function show(view, arg = '') {
    if (view === current.view && arg === current.arg) return;
    if (view === 'home') {
      if (current.depth) history.go(-current.depth);
      render(home());
      return;
    }
    const next = { view, arg, depth: current.depth + 1 };
    history.pushState(next, '');
    render(next);
  }

  // Après un rechargement de la page, on repart de la bibliothèque.
  if (history.state?.view) history.replaceState(null, '');
  window.addEventListener('popstate', () => {
    const state = history.state;
    // La caméra ne redémarre pas toute seule avec le bouton Suivant.
    render(state?.view && state.view !== 'scan' ? state : home());
  });
  buttons.home.onclick = () => show('home');
  buttons.settings.onclick = () => show('settings');
  return { show, back: () => history.back(), current: () => current.view };
}
