// Lampe du téléphone pendant le scan. Tous les navigateurs ne la proposent pas.
export function createTorch({ button, note, video }) {
  let track = null;
  let lit = false;
  let timer = 0;

  function show() {
    button.textContent = lit ? 'Éteindre la lampe' : 'Allumer la lampe';
    button.setAttribute('aria-pressed', String(lit));
  }

  button.onclick = async () => {
    try {
      await track.applyConstraints({ advanced: [{ torch: !lit }] });
      lit = !lit;
      show();
    } catch {
      note.textContent = 'La lampe n\'a pas pu être allumée.';
    }
  };

  return {
    // À appeler quand la caméra est démarrée.
    attach(attempt = 0) {
      track = video.srcObject?.getVideoTracks()[0] ?? null;
      if (!track) return;
      if (track.getCapabilities?.().torch) {
        note.textContent = '';
        button.hidden = false;
        show();
      } else if (attempt < 3) {
        // Certains téléphones l'annoncent avec un léger retard.
        timer = setTimeout(() => this.attach(attempt + 1), 500);
      } else {
        note.textContent = 'Lampe non disponible dans ce navigateur.';
      }
    },
    // L'arrêt de la caméra éteint la lampe.
    reset() {
      clearTimeout(timer);
      track = null;
      lit = false;
      button.hidden = true;
      note.textContent = '';
    }
  };
}
