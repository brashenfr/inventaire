// Couverture et résumé d'une découverte.
import { coverColor } from './design.js';

const BNF = 'https://openapi.bnf.fr/couverture/image/image/recupererImage?couverture=1' +
  '&taille=originale&largeur=300&hauteur=450&ISBN=';
const OPEN_LIBRARY = (isbn) => 'https://covers.openlibrary.org/b/isbn/' + isbn + '-M.jpg?default=false';

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

// Les images trouvées pendant la visite : pas de nouveaux essais après un choix.
const working = new Map();

// Essaie les éditions une à une ; sans image, la case de couleur reste.
export function discoveryCover(item) {
  const box = element('span', 'Sans image', 'found-cover');
  box.style.background = coverColor({ title: item.title });
  const key = item.isbns.join();
  const addresses = working.has(key) ? [working.get(key)]
    : item.isbns.flatMap((isbn) => [OPEN_LIBRARY(isbn), BNF + isbn]);
  if (!addresses.length) return box;
  const img = element('img');
  img.alt = 'Couverture : ' + item.title;
  // Les images hors de l'écran ne sont pas demandées (Open Library limite les requêtes).
  img.loading = 'lazy';
  let next = 0;
  const tryNext = () => {
    if (next < addresses.length) img.src = addresses[next++];
    else img.remove();
  };
  img.onerror = tryNext;
  img.onload = () => {
    if (img.naturalWidth <= 20) { tryNext(); return; }
    img.classList.add('loaded');
    working.set(key, img.src);
  };
  box.append(img);
  tryNext();
  return box;
}

export function discoverySummary(item, wiki, opened) {
  const box = element('div', undefined, 'summary');
  const text = wiki?.text || item.summary;
  if (!text) {
    box.append(element('small', 'Pas de résumé trouvé dans les sources utilisées.'));
    return box;
  }
  const ofFirst = wiki ? wiki.ofFirst : item.type === 'saga' && item.summaryOfFirst;
  const paragraph = element('p', (ofFirst ? 'Tome 1 : ' : '') + text, 'summary-text');
  paragraph.classList.toggle('clamped', !opened.has(item.title));
  box.append(paragraph);
  if (text.length > 180) {
    const more = element('button', opened.has(item.title) ? 'Réduire' : 'Lire la suite');
    more.type = 'button';
    more.onclick = () => {
      const closed = paragraph.classList.toggle('clamped');
      if (closed) opened.delete(item.title);
      else opened.add(item.title);
      more.textContent = closed ? 'Lire la suite' : 'Réduire';
    };
    box.append(more);
  }
  if (wiki) {
    const link = element('a', 'Extrait de Wikipédia, licence CC BY-SA ›');
    link.href = wiki.url;
    link.target = '_blank';
    link.rel = 'noopener';
    box.append(link);
  } else {
    // Le résumé d'une notice peut concerner un autre tome de la saga.
    box.append(element('small', item.type === 'saga' && !ofFirst
      ? 'Résumé d\'un volume, source BnF' : 'Source : BnF'));
  }
  return box;
}
