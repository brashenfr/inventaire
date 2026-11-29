// Lit un ISBN imprimé sur une image prise avec la caméra de l'appli (ouvrir l'appareil
// photo d'Android manquait de mémoire). La lecture se fait sur le téléphone
// (Tesseract, logiciel libre, dossier ocr/) : la photo n'est ni envoyée ni gardée.
import { findPrintedIsbns } from './printedisbn.js';

const LABELS = {
  volume: 'ISBN du volume', isbn: 'ISBN', other: 'Numéro trouvé',
  series: 'ISBN de la série entière : à éviter'
};
const folder = (file) => new URL('ocr/' + file, import.meta.url).href;

// Le lecteur n'est chargé qu'à la première utilisation.
let engine = null;
function load() {
  engine ??= (async () => {
    const { default: tesseract } = await import('./ocr/tesseract.esm.min.js');
    let failed;
    const failure = new Promise((_, reject) => { failed = reject; });
    return Promise.race([failure, tesseract.createWorker('eng', 1, {
      workerPath: folder('worker.min.js'), corePath: folder(''), langPath: folder(''),
      workerBlobURL: false, cacheMethod: 'none',
      errorHandler: (e) => failed(new Error(String(e)))
    })]);
  })();
  engine.catch(() => { engine = null; });
  return engine;
}

export async function readPrintedIsbns(canvas) {
  const worker = await load();
  const { data } = await worker.recognize(canvas);
  return findPrintedIsbns(data.text);
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

// parts : { button, panel, screen }. L'ajout n'a lieu qu'après confirmation du numéro.
// onAim : la caméra doit tourner, sans lire les codes-barres. grab : l'image en cours.
export function createReader({ button, panel, screen }, { onAim, grab, onShot, onDone, onChoose, onError }) {
  let turn = 0;
  const clear = () => {
    turn++;
    panel.replaceChildren();
    panel.hidden = true;
    screen.classList.remove('reading');
  };
  const close = () => { clear(); onDone(); };

  const message = (text) => {
    panel.hidden = false;
    panel.replaceChildren(element('p', text));
  };
  const action = (label, run, className = '') => {
    const node = element('button', label, className);
    node.type = 'button';
    node.onclick = run;
    panel.append(node);
  };

  function aim(text) {
    clear();
    screen.classList.add('reading');
    onAim();
    message(text);
    action('Prendre la photo', shoot, 'primary');
    action('Annuler', close);
  }

  async function shoot() {
    const canvas = grab();
    if (!canvas) {
      if (!panel.querySelector('.warning')) panel.append(element('p', 'La caméra n\'est pas encore prête.', 'warning'));
      return;
    }
    const current = ++turn;
    onShot(); // la caméra est coupée pendant la lecture, pour économiser la mémoire
    message('Lecture en cours... La première fois, le lecteur se télécharge (environ 7 Mo).');
    action('Annuler', close);
    try {
      const numbers = await readPrintedIsbns(canvas);
      if (current !== turn) return;
      if (!numbers.length) {
        message('Aucun ISBN lisible. Approche le livre : les lignes ISBN nettes, à l\'horizontale, bien éclairées.');
        action('Reprendre la photo', () => aim(AIM), 'primary');
        action('Fermer', close);
        return;
      }
      message('Vérifie le numéro sur le livre, puis touche-le pour l\'ajouter.');
      if (numbers.every((n) => n.kind === 'series')) {
        panel.append(element('p', 'Seul l\'ISBN de la série a été lu : cherche plutôt celui du volume.', 'warning'));
      }
      numbers.forEach((number, i) => {
        const choice = element('button', undefined, i === 0 && number.kind !== 'series' ? 'primary' : '');
        choice.type = 'button';
        choice.append(element('small', LABELS[number.kind]), element('span', number.printed));
        choice.onclick = () => { clear(); onChoose(number.isbn); };
        panel.append(choice);
      });
      action('Reprendre la photo', () => aim(AIM));
      action('Aucun, annuler', close);
    } catch (e) {
      if (current !== turn) return;
      close();
      onError(new Error(navigator.onLine ? 'lecture de l\'image impossible (' + e.message + ')'
        : 'le lecteur doit être téléchargé une première fois avec du réseau'));
    } finally {
      canvas.width = canvas.height = 0; // libère la mémoire de l'image
    }
  }

  button.onclick = () => aim(AIM);
  return { clear };
}

const AIM = 'Place les lignes ISBN dans le cadre, bien nettes et à l\'horizontale.';
