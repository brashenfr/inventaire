// Rattache à une collection les tomes arrivés sans nom de série. Trois indices :
// le titre (« Hunter X Hunter, tome 12 »), la notice BnF (série citée sans numéro) et,
// à défaut de collection, plusieurs titres « Cycle de Dune, Tome 2 », « Dune - tome 7 ».
// Seuls des champs vides sont remplis ; les titres ne sont pas modifiés.
import { norm } from './list.js';
import { canon } from './merge.js';
import { authorKey } from './series.js';
import { collectionOf } from './collections.js';
import { getLookup } from './db.js';
import { parseXml } from './lookup.js';

const ROLES = new Set(['dessin', 'dessins', 'dessinateur', 'scenario', 'scenariste', 'texte', 'textes',
  'studio', 'auteur', 'illustrations', 'illustrateur', 'trad', 'traduction', 'adaptation']);
// Les noms en caractères non latins (japonais...) ne peuvent pas être comparés.
const names = (author) => authorKey(author).split(' ')
  .filter((w) => w.length > 2 && /[a-z]/.test(w) && !ROLES.has(w));

// Au moins un nom en commun ; une fiche sans auteur ne dit ni oui ni non.
function sameAuthor(book, others) {
  const mine = names(book.author);
  const theirs = new Set(others.flatMap((b) => names(b.author)));
  return !mine.length || !theirs.size || mine.some((w) => theirs.has(w));
}

// Répare un texte mal décodé par sa source (« hÃ©rÃ©tiques »), pour le comparer.
function repair(text) {
  if (!/Ã[\u0080-\u00bf]/.test(text)) return text;
  try { return decodeURIComponent(escape(text)); } catch { return text; }
}

// « Dune - tome 7 La maison des mères » -> { base: 'Dune', number: 7, explicit: true }.
export function parseTitle(title = '') {
  const clean = repair(title).replace(/\s*\((french edition|édition française)\)/i, '').trim();
  const marked = clean.match(/^(.+?)\s*(?:,|-|–|:)?\s+(?:tome|volume|vol\.|t\.)\s*(\d{1,3})\b/i);
  if (marked) return { base: marked[1], number: Number(marked[2]), explicit: true };
  const bare = clean.match(/^(.*[^\d\s])\s+(\d{1,3})$/);
  if (bare) return { base: bare[1], number: Number(bare[2]), explicit: false };
  return { base: clean, number: 0, explicit: false };
}

export const numberOf = (volume = '') => (/^\s*\d+\s*$/.test(volume) ? Number(volume) : 0);
const unfiled = (book) => !book.series && !book.contains && book.title;

// Le numéro d'un livre : son champ « Tome », sinon celui de son titre.
function numbered(book) {
  const parsed = parseTitle(book.title);
  const field = numberOf(book.volume);
  const clash = Boolean(book.volume) && parsed.number && field !== parsed.number;
  return { ...parsed, own: field || parsed.number, clash };
}

// « Une aventure d'Astérix le Gaulois » (notice) désigne « Une aventure d'Astérix ».
const namesSet = (set, series) => {
  const a = canon(set);
  const b = canon(series);
  return a === b || (b.split(' ').length > 1 && a.startsWith(b + ' '));
};

function changesFor(book, series, number) {
  const changes = { series, seriesJoined: true };
  if (!book.volume && number) changes.volume = String(number);
  return { book, changes };
}

// Les cas sûrs. « hints » : identifiant du livre -> { sets, number } d'après le cache.
export function findJoins(books, hints = new Map()) {
  const series = new Map();
  for (const book of books) {
    if (!book.series) continue;
    const key = canon(book.series);
    if (!series.has(key)) series.set(key, []);
    series.get(key).push(book);
  }
  const waiting = books.filter((b) => unfiled(b) && !b.seriesJoined);
  const joins = [];
  const left = [];
  for (const book of waiting) {
    const { base, own, clash } = numbered(book);
    const members = series.get(canon(base));
    const hint = hints.get(book.id);
    const declared = hint && [...series.values()]
      .find((list) => hint.sets.some((set) => namesSet(set, list[0].series)));
    if (own && !clash && members && sameAuthor(book, members)) {
      joins.push(changesFor(book, members[0].series, own));
    } else if (declared) {
      joins.push(changesFor(book, declared[0].series, own || hint.number));
    } else left.push(book);
  }
  // Pas encore de collection : il faut au moins deux numéros différents écrits dans les titres.
  const fresh = new Map();
  for (const book of left) {
    const { base, number, explicit, clash } = numbered(book);
    const key = canon(base);
    if (!explicit || clash || series.has(key)) continue;
    if (!fresh.has(key)) fresh.set(key, []);
    fresh.get(key).push({ book, base: base.replace(/^(le )?cycle (de |du |des )?/i, ''), number });
  }
  for (const group of fresh.values()) {
    const agree = group.every((g) => sameAuthor(g.book, [group[0].book]));
    if (!agree || new Set(group.map((g) => g.number)).size < 2) continue;
    const name = group.map((g) => g.base).sort((x, y) => x.length - y.length)[0];
    joins.push(...group.map((g) => changesFor(g.book, name, g.number)));
  }
  return joins;
}

const known = new Map(); // ISBN -> indices tirés des réponses mémorisées

// Séries citées par la notice BnF, et numéro écrit dans le titre d'Open Library.
export async function readHints(books) {
  const hints = new Map();
  for (const book of books) {
    if (!unfiled(book) || book.seriesJoined || !book.isbn) continue;
    if (!known.has(book.isbn)) {
      const cache = await getLookup(book.isbn);
      if (!cache?.bnf) continue; // recherche pas encore faite
      const sets = (cache.bnf.raw ?? []).flatMap((xml) =>
        [...parseXml(xml).getElementsByTagNameNS('*', 'datafield')].flatMap((field) => {
          const code = { 225: 'a', 461: 't' }[field.getAttribute('tag')];
          return [...field.getElementsByTagNameNS('*', 'subfield')]
            .filter((sub) => sub.getAttribute('code') === code)
            .map((sub) => sub.textContent.replace(/[\u0088\u0089\u0098\u009c]/g, ''));
        }));
      known.set(book.isbn, { sets, number: parseTitle(cache.ol?.raw?.title).number });
    }
    hints.set(book.id, known.get(book.isbn));
  }
  return hints;
}

// Le numéro qu'un livre sans série occuperait dans la collection ; 0 s'il n'en fait pas partie.
export function placeOf(book, collection, catalogue = {}) {
  if (!unfiled(book) || !sameAuthor(book, collection.books)) return 0;
  const { base, own, clash } = numbered(book);
  if (clash) return 0;
  if (canon(base) === canon(collection.name)) return own;
  // Sinon le titre doit être celui d'un tome connu de la BnF.
  const title = norm(base);
  const match = Object.entries(catalogue)
    .find(([, v]) => v.titles.some((t) => norm(t) === title && canon(t) !== canon(collection.name)));
  return match ? own || Number(match[0]) : 0;
}

// Que faire quand un scan lancé depuis une collection tombe sur un livre déjà enregistré ?
// wanted : { key, name, number } (number : 0 si aucun tome précis n'était visé).
// Renvoie null (rien à ranger) ou { changes, sure, number } : « sure » s'applique sans demander.
export function joinPlan(book, wanted, books, catalogue = {}) {
  const current = collectionOf(book);
  const own = numberOf(book.volume) || parseTitle(book.title).number;
  if (current?.key === wanted.key) {
    // Déjà dans la collection : il ne manque peut-être que son numéro.
    return !own && !book.contains && wanted.number
      ? { changes: { volume: String(wanted.number) }, sure: false, number: wanted.number } : null;
  }
  if (book.contains) return null;
  const collection = {
    name: wanted.name, books: books.filter((b) => collectionOf(b)?.key === wanted.key)
  };
  const place = placeOf(book, collection, catalogue);
  const number = own || place || wanted.number;
  const changes = { series: wanted.name, seriesJoined: true };
  if (!book.volume && number) changes.volume = String(number);
  const sure = Boolean(place) && (!wanted.number || place === wanted.number);
  return { changes, sure, number };
}
