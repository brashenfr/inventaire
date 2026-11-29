// Les trois écrans : bibliothèque, réglages et scan.
// Le bouton Retour d'Android revient à la bibliothèque.
export function createViews({ screens, nav, buttons, onLeave }) {
  let current = 'home';

  function render(name) {
    if (name === current) return;
    const previous = current;
    current = name;
    for (const [key, screen] of Object.entries(screens)) screen.hidden = key !== name;
    nav.hidden = name === 'scan';
    for (const [key, button] of Object.entries(buttons)) {
      if (key === name) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    window.scrollTo(0, 0);
    onLeave(previous);
  }

  function show(name) {
    if (name === current) return;
    if (name === 'home') {
      if (history.state?.view) history.back();
    } else if (history.state?.view) {
      history.replaceState({ view: name }, '');
    } else {
      history.pushState({ view: name }, '');
    }
    render(name);
  }

  // Après un rechargement de la page, on repart de la bibliothèque.
  if (history.state?.view) history.replaceState(null, '');
  window.addEventListener('popstate', () => {
    // La caméra ne redémarre pas toute seule avec le bouton Suivant.
    const name = history.state?.view;
    render(name && name !== 'scan' ? name : 'home');
  });
  buttons.home.onclick = () => show('home');
  buttons.settings.onclick = () => show('settings');
  return { show, current: () => current };
}
