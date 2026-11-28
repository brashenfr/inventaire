// Installation sur l'écran d'accueil et mode hors connexion.
export function setupInstall({ button, offline, state }) {
  const showNetwork = () => { offline.hidden = navigator.onLine; };
  window.addEventListener('online', showNetwork);
  window.addEventListener('offline', showNetwork);
  showNetwork();

  // Certains navigateurs proposent l'installation ; sinon on passe par leur menu.
  let offer = null;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    offer = event;
    button.hidden = false;
  });
  button.onclick = async () => {
    button.hidden = true;
    await offer?.prompt();
    offer = null;
  };
  window.addEventListener('appinstalled', () => { button.hidden = true; });

  // Demande au navigateur de ne pas effacer les livres s'il manque de place.
  navigator.storage?.persist?.().catch(() => {});

  if (!('serviceWorker' in navigator)) {
    state.textContent = 'Hors connexion : non disponible dans ce navigateur.';
    return;
  }
  navigator.serviceWorker.register('./sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then(() => { state.textContent = 'Hors connexion : l\'appli est prête.'; })
    .catch(() => { state.textContent = 'Hors connexion : préparation impossible pour le moment.'; });
}
