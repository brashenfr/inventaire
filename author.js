// Du même auteur : pseudonymes, sagas et livres d'après la BnF.
// L'auteur est reconnu par son numéro BnF, ce qui évite de confondre des homonymes.
import { searchBnf, parseXml } from './lookup.js';
import { getLookup, saveLookup } from './db.js';
import { authorKey } from './series.js';
import { norm } from './list.js';

const PAGE = 200;
const MAX_PAGES = 3;  // 600 notices au plus par nom
const MAX_NAMES = 6;

const clean = (s = '') => s.replace(/[\u0088\u0089\u0098\u009c]/g, '').trim().replace(/\s*\.$/, '');

function fieldsOf(record) {
  const fields = [...record.getElementsByTagNameNS('*', 'datafield')].map((f) => ({
    tag: f.getAttribute('tag'),
    subs: [...f.getElementsByTagNameNS('*', 'subfield')]
      .map((s) => [s.getAttribute('code'), clean(s.textContent)])
  }));
  return (...tags) => fields.filter((f) => tags.includes(f.tag));
}
const sub = (field, code) => field?.subs.find((s) => s[0] === code)?.[1] ?? '';
const person = (field) => ({ id: sub(field, '3'), last: sub(field, 'a'), first: sub(field, 'b') });
export const fullName = (p) => [p.first, p.last].filter(Boolean).join(' ');

// Auteur principal d'après la notice BnF déjà mémorisée pour cet ISBN.
export async function authorOfIsbn(isbn) {
  const raw = isbn ? (await getLookup(isbn))?.bnf?.raw ?? [] : [];
  for (const xml of raw) {
    const author = person(fieldsOf(parseXml(xml))('700')[0]);
    if (author.id && author.last) return author;
  }
  return null;
}

// Identifiant pérenne (ARK) d'une notice d'auteur : le numéro suivi d'une lettre de contrôle.
export function authorArk(id) {
  const alphabet = '0123456789bcdfghjkmnpqrstvwxz';
  const name = 'cb' + id;
  const sum = [...name].reduce((total, c, i) => total + Math.max(alphabet.indexOf(c), 0) * (i + 1), 0);
  return 'ark:/12148/' + name + alphabet[sum % alphabet.length];
}

// Notice d'auteur : le nom, et les liens vers ses pseudonymes ou son vrai nom.
async function readAuthority(id) {
  const { records } = await searchBnf('aut.persistentid any "' + authorArk(id) + '"', 1);
  if (!records.length) return null;
  const tagged = fieldsOf(records[0]);
  const own = tagged('200')[0];
  const links = tagged('500')
    .map((f) => ({ ...person(f), kind: norm(sub(f, '0')) }))
    .filter((l) => l.id && /pseudonyme|nom reel/.test(l.kind));
  return { id, last: sub(own, 'a'), first: sub(own, 'b'), links };
}

// Tous les noms d'un auteur. En partant d'un pseudonyme, on passe aussi par le vrai nom.
async function penNames(start) {
  const names = new Map([[start.id, start]]);
  const queue = [start.id];
  const visited = new Set();
  while (queue.length && visited.size < MAX_NAMES) {
    const id = queue.shift();
    visited.add(id);
    // Seuls le point de départ et le vrai nom donnent la liste des autres noms.
    if (id !== start.id && !names.get(id).real) continue;
    const authority = await readAuthority(id);
    for (const link of authority?.links ?? []) {
      if (names.has(link.id) || names.size >= MAX_NAMES) continue;
      names.set(link.id, { id: link.id, last: link.last, first: link.first, real: link.kind.includes('nom reel') });
      queue.push(link.id);
    }
  }
  return [...names.values()].map(({ id, last, first }) => ({ id, last, first }));
}

// Une notice de livre, gardée seulement si cette personne en est l'auteur, en français.
function readBook(record, id) {
  const tagged = fieldsOf(record);
  const wrote = tagged('700', '701', '702')
    .some((f) => sub(f, '3') === id && ['070', ''].includes(sub(f, '4')));
  if (!wrote || !sub(tagged('101')[0], 'a').startsWith('fre')) return null;
  const heading = tagged('200')[0];
  const publisher = norm(sub(tagged('214')[0], 'c') || sub(tagged('210')[0], 'c'));
  // La saga est dans le champ « ensemble » (461) ou dans une mention numérotée (225),
  // sauf s'il s'agit d'une collection au nom de l'éditeur.
  const set = tagged('461').find((f) => sub(f, 't'));
  const numbered = tagged('225').find((f) => sub(f, 'v') && norm(sub(f, 'a')) !== publisher);
  const part = sub(heading, 'h');
  let series = sub(set, 't') || sub(numbered, 'a');
  let volume = sub(set, 'v') || sub(numbered, 'v');
  let title = sub(heading, 'a');
  if (part) {
    // « Série. 3, Titre du tome »
    series ||= title;
    volume ||= part;
    title = sub(heading, 'i') || title;
  }
  return { title, series, volume: volume.match(/\d+/)?.[0] ?? '' };
}

const mostFrequent = (map) => [...map].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
const count = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
const compare = (a, b) => a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' });

// Réunit les rééditions : une ligne par saga, puis les autres titres.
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
    if (!sagas.has(key)) sagas.set(key, { names: new Map(), volumes: new Map(), titles: new Set() });
    const saga = sagas.get(key);
    count(saga.names, book.series);
    if (norm(book.title) !== key) {
      saga.titles.add(norm(book.title));
      if (book.volume) {
        const number = Number(book.volume);
        if (!saga.volumes.has(number)) saga.volumes.set(number, new Map());
        count(saga.volumes.get(number), book.title);
      }
    }
  }
  const inSaga = new Set([...sagas].flatMap(([key, saga]) => [key, ...saga.titles]));
  const others = new Map();
  for (const book of books) {
    const key = norm(book.title);
    if (!book.series && key && !inSaga.has(key) && !others.has(key)) others.set(key, book.title);
  }
  return {
    sagas: [...sagas.values()].map((saga) => ({
      name: mostFrequent(saga.names),
      volumes: [...saga.volumes].sort((a, b) => a[0] - b[0]).map(([n, titles]) => [n, mostFrequent(titles)])
    })).sort((a, b) => compare(a.name, b.name)),
    others: [...others.values()].sort(compare)
  };
}

async function booksBy(name) {
  const words = authorKey(name.last + ' ' + name.first);
  const found = [];
  let partial = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { total, records } = await searchBnf(
      'bib.author all "' + words + '" and bib.doctype any "a"', PAGE, page * PAGE + 1);
    found.push(...records.map((r) => readBook(r, name.id)).filter(Boolean));
    partial = (page + 1) * PAGE < total;
    if (!partial) break;
  }
  return { ...groupBooks(found), partial };
}

const cacheKey = (id) => 'auteur:' + id;
const pending = new Map();

export const savedAuthor = (id) => getLookup(cacheKey(id));

// Tout ce que la BnF connaît de cet auteur. Le résultat reste sur le téléphone.
export function loadAuthor(author, refresh = false) {
  if (!pending.has(author.id)) {
    pending.set(author.id, (async () => {
      const saved = await savedAuthor(author.id);
      if (saved && !refresh) return saved;
      const names = [];
      for (const name of await penNames(author)) names.push({ ...name, ...await booksBy(name) });
      const result = { isbn: cacheKey(author.id), names, source: 'BnF', date: new Date().toISOString() };
      await saveLookup(result);
      return result;
    })().finally(() => pending.delete(author.id)));
  }
  return pending.get(author.id);
}

// Tes livres du même auteur, y compris sous ses autres noms.
// « ids » donne, pour chaque livre, le numéro d'auteur BnF quand il est connu.
export function ownedBy(books, current, names, ids) {
  const wantedIds = new Set(names.map((n) => n.id).filter(Boolean));
  const wantedNames = new Set(names.map((n) => authorKey(n.name)).filter(Boolean));
  return books.filter((book) => {
    if (book.id === current.id) return false;
    const id = ids.get(book.id);
    // Un numéro différent signale un homonyme, même si le nom est identique.
    return id && wantedIds.size ? wantedIds.has(id) : wantedNames.has(authorKey(book.author));
  }).sort((a, b) => compare(a.series, b.series) || compare(a.volume, b.volume) || compare(a.title, b.title));
}
