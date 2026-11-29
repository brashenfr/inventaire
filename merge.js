// Réunit les rééditions et les doublons parmi les livres d'un auteur.
import { norm } from './list.js';

// « Le cycle de Ki et Vandien » et « Ki & Vandien » désignent la même saga.
export const canon = (title = '') => norm(title.replace(/&/g, ' et '))
  .replace(/^((le|la) )?(cycle|saga|serie) (de |des |du )?/, '')
  .replace(/^(le|la|les|l|un|une) /, '');

const compare = (a, b) => a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' });
const count = (map, key, n = 1) => map.set(key, (map.get(key) ?? 0) + n);
const best = (map) => [...map].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
const addAll = (into, from) => { for (const [key, n] of from) count(into, key, n); };

function newGroup() {
  return {
    names: new Map(), volumes: new Map(), titles: new Set(), originals: new Map(),
    isbns: [], summaries: new Map(), size: 0
  };
}

// « first » : le tome 1, dont la couverture et le résumé passent en premier.
function addBook(group, name, book, first) {
  count(group.names, name);
  group.size++;
  if (book.original) count(group.originals, norm(book.original));
  if (book.isbn) group.isbns.push({ isbn: book.isbn, first, year: book.year });
  if (book.summary) group.summaries.set(book.summary, first);
}

function absorb(group, other) {
  addAll(group.names, other.names);
  addAll(group.originals, other.originals);
  for (const [number, titles] of other.volumes) {
    if (!group.volumes.has(number)) group.volumes.set(number, new Map());
    addAll(group.volumes.get(number), titles);
  }
  other.titles.forEach((t) => group.titles.add(t));
  group.isbns.push(...other.isbns);
  for (const entry of other.summaries) group.summaries.set(...entry);
  group.size += other.size;
}

const sharedOriginal = (a, b) => [...a.originals].some(([title, n]) =>
  b.originals.has(title) && Math.max(n, b.originals.get(title)) >= 2);

function sameSaga(a, b) {
  if ([...a.names.keys()].some((x) => [...b.names.keys()].some((y) => canon(x) === canon(y)))) return true;
  // Mêmes titres de tomes (au moins deux), ou même titre original.
  const common = [...a.titles].filter((t) => b.titles.has(t)).length;
  return common >= 2 || sharedOriginal(a, b);
}

const sameBook = (a, b) => [...a.originals.keys()].some((title) => b.originals.has(title)) ||
  [...a.names.keys()].some((x) => [...b.names.keys()].some((y) => canon(x) === canon(y)));

// Fusionne de proche en proche tant que deux groupes se correspondent.
function mergeAll(groups, same) {
  const result = [...groups].sort((a, b) => b.size - a.size);
  for (let i = 0; i < result.length; i++) {
    for (let j = i + 1; j < result.length; j++) {
      if (same(result[i], result[j])) {
        absorb(result[i], result[j]);
        result.splice(j, 1);
        j = i; // le groupe a grandi : on recompare
      }
    }
  }
  return result;
}

// Le nom le plus fréquent est affiché ; les autres sont gardés comme alias.
function describe(group) {
  const name = best(group.names);
  const aliases = new Map([...group.names.keys()].filter((n) => norm(n) !== norm(name)).map((n) => [norm(n), n]));
  const isbns = [...new Set(group.isbns
    .sort((a, b) => b.first - a.first || (b.year || '').localeCompare(a.year || ''))
    .map((i) => i.isbn))].slice(0, 4);
  const summaries = [...group.summaries].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length);
  return {
    name, aliases: [...aliases.values()], isbns,
    summary: summaries[0]?.[0] ?? '', summaryOfFirst: Boolean(summaries[0]?.[1])
  };
}

export function groupBooks(all) {
  // Une « série » dont tous les numéros dépassent 150 est le catalogue d'une collection
  // d'éditeur (« Le livre de poche » 27010), pas une saga.
  const lowest = new Map();
  for (const { series, volume } of all) {
    const number = volume ? Number(volume) : Infinity;
    lowest.set(norm(series), Math.min(number, lowest.get(norm(series)) ?? Infinity));
  }
  const books = all.map((book) => {
    const low = lowest.get(norm(book.series));
    return book.series && low > 150 && low !== Infinity ? { ...book, series: '', volume: '' } : book;
  });

  const sagas = new Map();
  for (const book of books) {
    const key = norm(book.series);
    if (!key) continue;
    if (!sagas.has(key)) sagas.set(key, newGroup());
    const saga = sagas.get(key);
    addBook(saga, book.series, book, Number(book.volume) === 1);
    if (norm(book.title) !== key) {
      saga.titles.add(norm(book.title));
      if (book.volume) {
        const number = Number(book.volume);
        if (!saga.volumes.has(number)) saga.volumes.set(number, new Map());
        count(saga.volumes.get(number), book.title);
      }
    }
  }
  // Un livre sans série qui porte le nom d'une saga en est une édition ; un tome connu aussi.
  const volumeTitles = new Set([...sagas.values()].flatMap((s) => [...s.titles]));
  const singles = new Map();
  for (const book of books) {
    const key = norm(book.title);
    if (book.series || !key) continue;
    if (sagas.has(key)) { addBook(sagas.get(key), sagas.get(key).names.keys().next().value, book, false); continue; }
    if (volumeTitles.has(key)) continue;
    if (!singles.has(key)) singles.set(key, newGroup());
    addBook(singles.get(key), book.title, book, true);
  }

  const mergedSagas = mergeAll(sagas.values(), sameSaga);
  const inSaga = new Set(mergedSagas.flatMap((s) => [...s.names.keys()].map(canon)));
  const others = mergeAll([...singles.values()].filter((g) =>
    ![...g.names.keys()].some((n) => inSaga.has(canon(n)))), sameBook);

  return {
    sagas: mergedSagas.map((saga) => ({
      ...describe(saga),
      volumes: [...saga.volumes].sort((a, b) => a[0] - b[0]).map(([n, titles]) => [n, best(titles)])
    })).sort((a, b) => compare(a.name, b.name)),
    others: others.map(describe).sort((a, b) => compare(a.name, b.name))
  };
}
