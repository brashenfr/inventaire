// Lit un ISBN imprimé à partir d'une photo. La lecture se fait sur le téléphone
// (Tesseract, logiciel libre, dossier ocr/) : la photo n'est ni envoyée ni gardée.
import { findPrintedIsbns } from './printedisbn.js';

const MAX_SIDE = 2400; // pixels : assez pour les petits caractères, sans ralentir la lecture
const LABELS = {
  volume: 'ISBN du volume', isbn: 'ISBN', other: 'Numéro trouvé',
  series: 'ISBN de la série entière : à éviter'
};
const folder = (file) => new URL('ocr/' + file, import.meta.url).href;

async function prepare(file) {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas;
}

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

export async function readPrintedIsbns(file) {
  const canvas = await prepare(file);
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

// parts : { button, input, panel }. L'ajout n'a lieu qu'après confirmation du numéro.
export function createReader({ button, input, panel }, { onStart, onShot, onDone, onChoose, onError }) {
  let turn = 0;
  const clear = () => { turn++; panel.replaceChildren(); panel.hidden = true; };
  const close = () => { clear(); onDone(); };

  const message = (text) => {
    panel.hidden = false;
    panel.replaceChildren(element('p', text));
  };
  const cancel = (label) => {
    const node = element('button', label);
    node.type = 'button';
    node.onclick = close;
    panel.append(node);
  };

  button.onclick = () => {
    clear();
    onStart();
    input.value = '';
    input.click();
  };
  input.addEventListener('cancel', onDone);
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) { onDone(); return; }
    onShot();
    const current = ++turn;
    message('Lecture de la photo... La première fois, le lecteur se télécharge (environ 7 Mo).');
    cancel('Annuler');
    try {
      const numbers = await readPrintedIsbns(file);
      if (current !== turn) return;
      if (!numbers.length) {
        message('Aucun ISBN lisible. Reprends la photo de près, bien nette, les lignes à l\'horizontale, ou tape le numéro à la main.');
        cancel('Fermer');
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
      cancel('Aucun, annuler');
    } catch (e) {
      if (current !== turn) return;
      clear();
      onDone();
      onError(new Error(navigator.onLine ? 'lecture de la photo impossible (' + e.message + ')'
        : 'le lecteur doit être téléchargé une première fois avec du réseau'));
    }
  };
  return { clear };
}
