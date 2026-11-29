// Regroupement par collection et état de chaque tome. Ne modifie jamais les livres.
import { norm } from './list.js';
import { parseContains } from './duplicates.js';
import { ownCollection } from './series.js';

const number = (volume = '') => (/^\s*\d+\s*$/.test(volume) ? Number(volume) : 0);

// La collection d'un livre : sa série. Une intégrale dont la série porte son propre titre
// rejoint la série qu'elle contient.
export function collectionOf(book) {
  const own = ownCollection(book);
  if (own || !book.series) {
    const [inside] = parseContains(book.contains).parts;
    if (inside) return { key: inside.series, name: inside.name };
  }
  return book.series ? { key: norm(book.series), name: book.series } : null;
}

// « Kana » et « Dargaud Bénélux-Kana » désignent le même éditeur.
export function samePublisher(a, b) {
  const [short, long] = [norm(a ?? ''), norm(b ?? '')].sort((x, y) => x.length - y.length);
  return Boolean(short) && (' ' + long + ' ').includes(' ' + short + ' ');
}

// L'éditeur le plus présent dans une série (chaîne vide si aucun n'est connu).
export function mainPublisher(books) {
  const names = books.map((b) => b.publisher).filter(Boolean);
  const count = (name) => names.filter((other) => samePublisher(name, other)).length;
  return names.reduce((best, name) => (count(name) > count(best) ? name : best), names[0] ?? '');
}

// Garde l'ordre de la liste : une collection prend la place de son premier livre.
export function groupLibrary(books) {
  const entries = [];
  const found = new Map();
  for (const book of books) {
    const collection = collectionOf(book);
    if (!collection) { entries.push({ book }); continue; }
    if (!found.has(collection.key)) {
      found.set(collection.key, { ...collection, books: [] });
      entries.push({ collection: found.get(collection.key) });
    }
    found.get(collection.key).books.push(book);
  }
  return entries;
}

// Tes tomes d'une collection : à part, ou dans une intégrale.
export function ownedVolumes(key, books) {
  const volumes = new Map(); // numéro -> { singles, wholes }
  const at = (n) => {
    if (!volumes.has(n)) volumes.set(n, { singles: [], wholes: [] });
    return volumes.get(n);
  };
  for (const book of books) {
    if (norm(book.series) === key && number(book.volume)) at(number(book.volume)).singles.push(book);
    for (const part of parseContains(book.contains).parts) {
      if (part.series !== key) continue;
      for (const n of part.volumes) if (Number(n)) at(Number(n)).wholes.push(book);
    }
  }
  return volumes;
}

// Tous les tomes à afficher, d'après le catalogue BnF et ta bibliothèque.
export function volumeStates(key, books, catalogue = {}) {
  const owned = ownedVolumes(key, books);
  const last = Math.min(300, Math.max(0, ...owned.keys(), ...Object.keys(catalogue).map(Number)));
  return Array.from({ length: last }, (_, i) => {
    const n = i + 1;
    const { singles = [], wholes = [] } = owned.get(n) ?? {};
    const state = singles.length ? 'single' : wholes.length ? 'inside' : 'missing';
    return { n, state, singles, wholes, title: singles[0]?.title || catalogue[n]?.title || '' };
  });
}

// Noms et titres de tes livres : une découverte ne doit pas les reproposer.
export function knownWorks(books) {
  const keys = new Set();
  const titles = [];
  for (const book of books) {
    const collection = collectionOf(book);
    if (collection) keys.add(collection.key);
    if (book.series) keys.add(norm(book.series));
    // Le titre d'une intégrale désigne aussi sa saga.
    if (collection && book.contains) keys.add(norm(book.title));
    if (book.title) titles.push(norm(book.title));
  }
  keys.delete('');
  return { keys, titles };
}
