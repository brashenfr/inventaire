// La page d'une collection : les tomes possédés, en intégrale ou manquants.
import { volumeStates, groupLibrary } from './collections.js';
import { getCatalogue, authorKey } from './series.js';
import { showCover, releaseCover } from './cover.js';
import { coverColor, titleOf } from './design.js';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const LABELS = { single: 'Possédé', inside: 'Dans une intégrale', missing: 'Manquant' };

function row(label, title, detail, book, onOpen) {
  const li = element('li');
  const box = element(book ? 'button' : 'div', 'volume' + (book ? '' : ' absent'));
  const art = element('span', 'thumb', String(label));
  if (book) {
    box.type = 'button';
    box.onclick = () => onOpen(book);
    art.style.background = coverColor(book);
    const img = element('img');
    img.alt = '';
    img.onload = () => { if (img.naturalWidth > 20) img.classList.add('loaded'); };
    if (showCover(img, book)) art.append(img);
  }
  const text = element('span', 'volume-text');
  text.append(element('strong', '', title), element('small', '', detail));
  box.append(art, text);
  li.append(box);
  return li;
}

export function createSeriesPage({ title, summary, tiles, missingButton, status, list, openBook }) {
  let key = '';
  let onlyMissing = false;
  let catalogue = {};
  let books = [];
  let turn = 0;

  function draw() {
    const collection = groupLibrary(books).map((e) => e.collection).find((c) => c?.key === key);
    if (!collection) return false;
    const volumes = volumeStates(key, books, catalogue);
    const have = volumes.filter((v) => v.state !== 'missing').length;
    const missing = volumes.length - have;
    title.textContent = collection.name;
    const authors = [...new Map(collection.books.filter((b) => b.author)
      .map((b) => [authorKey(b.author), b.author])).values()];
    summary.textContent = [authors[0],
      volumes.length ? have + ' tome(s) sur les ' + volumes.length + ' affichés'
        : collection.books.length + ' livre(s)'].filter(Boolean).join(' · ');
    tiles.replaceChildren(...volumes.map((v) => {
      const book = v.singles[0] ?? v.wholes[0];
      const tile = element(book ? 'button' : 'span', 'tile ' + v.state, String(v.n));
      tile.setAttribute('aria-label', 'Tome ' + v.n + ' : ' + LABELS[v.state]);
      if (book) { tile.type = 'button'; tile.onclick = () => openBook(book); }
      return tile;
    }));
    if (!missing) onlyMissing = false;
    missingButton.hidden = !missing;
    missingButton.textContent = onlyMissing ? 'Voir tous les tomes' : 'Voir les ' + missing + ' tome(s) manquant(s)';
    const rows = volumes.filter((v) => !onlyMissing || v.state === 'missing').map((v) => {
      const book = v.singles[0] ?? v.wholes[0];
      const detail = v.state === 'single'
        ? 'Possédé' + (v.singles.length > 1 ? ' en ' + v.singles.length + ' exemplaires ou éditions' : '') +
          (v.wholes.length ? ', aussi dans une intégrale' : '') + (v.singles.some((b) => b.signed) ? ', dédicacé' : '')
        : v.state === 'inside' ? 'Dans ' + titleOf(v.wholes[0]) : 'Manquant';
      return row(v.n, v.title || 'Tome ' + v.n, detail, book, openBook);
    });
    // Les livres sans numéro et les intégrales gardent leur propre ligne.
    const listed = new Set(volumes.flatMap((v) => v.singles.map((b) => b.id)));
    const others = onlyMissing ? [] : collection.books.filter((b) => !listed.has(b.id));
    if (others.length) rows.push(element('li', 'volume-heading', 'Intégrales et autres livres'),
      ...others.map((b) => row('', titleOf(b), b.contains || 'Sans numéro de tome', b, openBook)));
    list.querySelectorAll('img').forEach(releaseCover);
    list.replaceChildren(...rows);
    return true;
  }

  missingButton.onclick = () => { onlyMissing = !onlyMissing; draw(); };

  async function loadCatalogue(mine) {
    const collection = groupLibrary(books).map((e) => e.collection).find((c) => c?.key === key);
    const author = collection.books.find((b) => b.author)?.author ?? '';
    status.textContent = 'Recherche des tomes à la BnF...';
    try {
      const found = await getCatalogue(collection.name, author);
      if (mine !== turn) return;
      catalogue = found;
      status.textContent = Object.keys(found).length
        ? 'Titres et nombre de tomes d\'après la BnF : à vérifier.'
        : 'La BnF ne donne pas la liste des tomes : seuls tes numéros sont utilisés.';
    } catch {
      if (mine !== turn) return;
      status.textContent = 'Liste complète indisponible pour le moment (réseau ou BnF).';
    }
    draw();
  }

  return {
    open(wanted, all) {
      key = wanted;
      books = all;
      catalogue = {};
      onlyMissing = false;
      if (draw()) loadCatalogue(++turn);
    },
    // Après une modification. Renvoie false si la collection n'existe plus.
    update(all) {
      books = all;
      return !key || draw();
    }
  };
}
