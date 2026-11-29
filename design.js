// Éléments visuels : couvertures de la bibliothèque, fiche, filtres rapides et scan.
import { showCover, releaseCover } from './cover.js';
import { ownedVolumes, mainPublisher, samePublisher } from './collections.js';

// Couleurs foncées : le texte blanc reste lisible dessus.
const COLORS = ['#4C3A8C', '#9A3412', '#1E3A8A', '#14532D', '#7F1D1D',
  '#334155', '#115E59', '#5B1730', '#8A4B12', '#9F1239'];

// Un même livre garde toujours la même couleur.
export function coverColor(book) {
  const key = book.title || book.isbn || '';
  let sum = 0;
  for (const letter of key) sum = (sum * 31 + letter.codePointAt(0)) % 100003;
  return COLORS[sum % COLORS.length];
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export const titleOf = (book) => book.title ||
  (book.lookup === 'notfound' ? 'Introuvable : à compléter' : book.isbn ? 'Recherche en attente' : 'À compléter');

function badgeText(notes) {
  if (notes.some((n) => /même ISBN|^Doublon/.test(n))) return 'Doublon ?';
  if (notes.some((n) => n.startsWith('Autre'))) return 'Autre édition';
  return 'Aussi ailleurs';
}

// La couverture de couleur reste visible tant que la vraie image n'est pas chargée.
function artwork(book, color = coverColor(book)) {
  const art = element('span', 'art');
  art.setAttribute('aria-hidden', 'true');
  art.style.background = color;
  art.append(element('span', 'art-title', titleOf(book)), element('span', 'art-volume', book.volume || ''));
  const img = element('img');
  img.alt = '';
  img.loading = 'lazy';
  img.onload = () => { if (img.naturalWidth > 20) img.classList.add('loaded'); };
  if (showCover(img, book)) {
    img.hidden = false;
    art.append(img);
  }
  return art;
}

export function bookCard(book, classing, notes, onOpen) {
  const li = element('li');
  const button = element('button', 'card');
  button.type = 'button';
  // Texte complet pour la lecture d'écran ; à l'écran, la couverture suffit.
  const text = element('span', 'sr', titleOf(book));
  text.append(element('small', '', [
    book.author,
    [classing.category, ...classing.genres].filter(Boolean).join(', '),
    book.series && book.series + (book.volume ? ' ' + book.volume : ''),
    book.publisher, book.isbn || 'sans ISBN',
    book.signed && 'dédicacé', book.customCover && 'couverture perso', book.ebook && 'numérique',
    new Date(book.addedAt).toLocaleDateString('fr-FR')
  ].filter(Boolean).join(' · ')));
  if (notes) text.append(element('small', 'relation', notes.join('. ')));
  const art = artwork(book);
  if (notes) art.append(element('span', 'badge', badgeText(notes)));
  button.append(text, art);
  button.onclick = onOpen;
  li.append(button);
  return li;
}

// Une collection : la couverture du premier tome de son édition principale
// (l'éditeur le plus présent chez toi), posée sur une pile.
export function collectionCard(collection, allBooks, onOpen) {
  const li = element('li');
  const button = element('button', 'card collection');
  button.type = 'button';
  const tomes = ownedVolumes(collection.key, allBooks).size;
  const plural = (n, word) => n + ' ' + word + (n > 1 ? 's' : '');
  const total = tomes ? plural(tomes, 'tome') : plural(collection.books.length, 'livre');
  const text = element('span', 'sr', collection.name);
  text.append(element('small', '', 'Collection, ' + total));
  const main = mainPublisher(collection.books);
  const rank = (b) => (b.photo || b.coverChoice || (b.coverUrl && !b.coverHidden) ? 0 : 10000) +
    (samePublisher(main, b.publisher) ? 0 : 1000) + (Number(b.volume) || 999);
  const first = [...collection.books].sort((a, b) => rank(a) - rank(b))[0];
  const art = artwork({ ...first, title: collection.name, volume: '' }, coverColor({ title: collection.name }));
  art.append(element('span', 'badge', total));
  const name = element('span', 'caption', collection.name);
  name.setAttribute('aria-hidden', 'true');
  button.append(text, art, name);
  button.onclick = onOpen;
  li.append(button);
  return li;
}

// Filtres rapides : « Tous » puis les genres présents dans la bibliothèque.
export function renderChips(box, classes, selected, all, onPick) {
  const counts = new Map();
  for (const { genres } of classes) for (const g of genres) counts.set(g, (counts.get(g) ?? 0) + 1);
  const genres = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a) || a.localeCompare(b, 'fr'));
  const chip = (label, value, pressed) => {
    const button = element('button', 'chip', label);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(pressed));
    button.onclick = () => onPick(value);
    return button;
  };
  const scroll = box.scrollLeft;
  box.replaceChildren(chip('Tous', '', all), ...genres.map((g) => {
    // La liste « Genre » utilise les mêmes valeurs que le menu de filtre.
    const option = [...document.getElementById('filterGenre').options].find((o) => o.text === g);
    const value = option?.value ?? g;
    return chip(g, value, selected === value);
  }));
  box.scrollLeft = scroll;
}

export function renderSheet({ title, sub, chips, info }, book, classing) {
  title.textContent = titleOf(book);
  sub.textContent = [book.author,
    book.series && book.series + (book.volume ? ', tome ' + book.volume : '')].filter(Boolean).join(' · ');
  chips.replaceChildren(...[
    classing?.category, ...(classing?.genres ?? []),
    book.signed && 'Dédicacé', book.customCover && 'Couverture perso', book.ebook && 'Numérique'
  ].filter(Boolean).map((text) => element('span', '', text)));
  const rows = [
    ['Éditeur', book.publisher], ['Référence', book.publisherRef], ['Année', book.year],
    ['ISBN', book.isbn || 'sans ISBN'], ['Tome', !book.series && book.volume], ['Contient', book.contains],
    ['Dédicace', book.signedNote], ['Couverture', book.customCoverNote], ['Numérique', book.ebookNote],
    ['Ajouté le', !book.isDraft && new Date(book.addedAt).toLocaleDateString('fr-FR')]
  ].filter(([, value]) => value);
  info.replaceChildren(...rows.map(([name, value]) => {
    const row = element('div');
    row.append(element('dt', '', name), element('dd', '', value));
    return row;
  }));
}

// Écran de scan : total de la séance et les deux dernières lectures.
export function renderSession(heading, list, session, books, onOpen) {
  const added = session.filter((item) => item.kind === 'added').length;
  heading.textContent = 'Cette session : ' + added + ' ajouté(s)';
  list.querySelectorAll('img').forEach(releaseCover);
  list.replaceChildren(...session.slice(0, 2).map((item) => {
    const book = books.find((b) => b.id === item.id) ?? { isbn: item.isbn };
    const li = element('li', item.kind);
    const duplicate = item.kind === 'duplicate';
    const color = duplicate ? artwork(book) : element('span', 'spine');
    if (duplicate) color.classList.add('session-cover');
    else color.style.background = coverColor(book);
    const text = element('div');
    text.append(element('strong', '', item.kind === 'added' ? 'Ajouté' : 'Déjà dans ta liste'),
      element('span', '', book.title ? book.title + (book.volume ? ', tome ' + book.volume : '') : item.isbn));
    if (duplicate) {
      const details = [book.series !== book.title && book.series, book.author, book.publisher, book.year]
        .filter(Boolean).join(' · ');
      text.append(element('small', '', details ||
        (book.title ? '' : 'Titre pas encore trouvé pour ce livre.')));
    }
    li.append(color, text);
    if (book.id !== undefined) {
      const open = element('button', 'session-open', 'Fiche ›');
      open.type = 'button';
      open.onclick = () => onOpen(book);
      li.append(open);
    }
    return li;
  }));
}
