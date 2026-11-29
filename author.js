// Du même auteur : pseudonymes, sagas et livres d'après la BnF.
// L'auteur est reconnu par son numéro BnF, ce qui évite de confondre des homonymes.
import { searchBnf, parseXml } from './lookup.js';
import { getLookup, saveLookup } from './db.js';
import { authorKey } from './series.js';
import { norm } from './list.js';
import { groupBooks, canon } from './merge.js';
import { addSummaries } from './summaries.js';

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
  return {
    title, series, volume: volume.match(/\d+/)?.[0] ?? '',
    original: sub(tagged('454')[0], 't'),
    isbn: tagged('010').map((f) => sub(f, 'a').replace(/[^\dX]/gi, '')).find((i) => i.length >= 10) ?? '',
    summary: sub(tagged('330')[0], 'a'),
    year: (sub(tagged('214')[0], 'd') || sub(tagged('210')[0], 'd')).match(/\d{4}/)?.[0] ?? ''
  };
}

const compare = (a, b) => a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' });

// Retire la saga consultée : tous ses noms, et tout ce qui ne reprend que ses titres.
export function withoutSaga(names, keys, titles) {
  const known = new Set(titles);
  const named = (item) => [item.name, ...item.aliases].some((n) => keys.has(norm(n)));
  for (const name of names) {
    for (const saga of name.sagas) {
      if (named(saga)) saga.volumes.forEach(([, title]) => known.add(norm(title)));
    }
  }
  const same = (title) => keys.has(norm(title)) || known.has(norm(title));
  return names.map((name) => ({
    ...name,
    sagas: name.sagas.filter((saga) => !named(saga) &&
      !(saga.volumes.length && saga.volumes.every(([, title]) => same(title)))),
    others: name.others.filter((book) => !named(book) && ![book.name, ...book.aliases].some(same))
  }));
}

// Auteur d'un de tes livres. Sans ISBN, on reprend le numéro d'un autre livre au même nom,
// à condition qu'il n'y en ait qu'un.
export async function identify(book, books) {
  const found = new Map();
  for (const other of books) {
    const author = await authorOfIsbn(other.isbn);
    if (author) found.set(other.id, author);
  }
  let author = found.get(book.id) ?? null;
  if (!author && authorKey(book.author)) {
    const same = new Map(books.filter((b) => found.has(b.id) && authorKey(b.author) === authorKey(book.author))
      .map((b) => [found.get(b.id).id, found.get(b.id)]));
    if (same.size === 1) [author] = same.values();
  }
  return { author, ids: new Map([...found].map(([id, a]) => [id, a.id])) };
}

// Les découvertes : sagas puis autres livres, une seule ligne par titre même s'il paraît
// sous plusieurs noms.
export function discoveries(names) {
  const items = new Map();
  const add = (type, entry, name) => {
    const key = type + '|' + canon(entry.name);
    if (!items.has(key)) {
      items.set(key, { volumes: [], ...entry, type, title: entry.name, under: [] });
    }
    const item = items.get(key);
    if ((entry.volumes?.length ?? 0) > item.volumes.length) item.volumes = entry.volumes;
    item.aliases = [...new Set([...item.aliases, ...entry.aliases])];
    item.isbns = [...new Set([...item.isbns, ...entry.isbns])].slice(0, 4);
    if (!item.summary) Object.assign(item, { summary: entry.summary, summaryOfFirst: entry.summaryOfFirst });
    if (!item.under.includes(fullName(name))) item.under.push(fullName(name));
  };
  for (const name of names) {
    for (const saga of name.sagas) add('saga', saga, name);
    for (const book of name.others) add('book', book, name);
  }
  return [...items.values()].sort((a, b) =>
    (a.type === 'book') - (b.type === 'book') || compare(a.title, b.title));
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

// « auteur2 » : les listes mémorisées par l'ancienne version sont refaites.
const cacheKey = (id) => 'auteur2:' + id;
const pending = new Map();

// Les résumés arrivent après la liste. S'ils échouent, on réessaiera à la prochaine visite.
async function completeSummaries(result) {
  const items = discoveries(result.names);
  // Au nouvel essai, on ne recherche plus par leur nom les sagas déjà servies.
  for (const item of items) item.wiki = wikiOf(result, item) ?? undefined;
  try {
    await addSummaries(items, result.names.map(fullName));
    result.summariesDone = true;
  } catch { result.summariesDone = false; }
  // Ce qui a été reçu est mémorisé, même après une erreur.
  result.wiki = { ...result.wiki, ...Object.fromEntries(items.filter((i) => i.wiki).map((i) => [i.type + '|' + canon(i.title), i.wiki])) };
  await saveLookup(result);
  return result;
}

export const wikiOf = (result, item) => result.wiki?.[item.type + '|' + canon(item.title)] ?? null;

export const savedAuthor = (id) => getLookup(cacheKey(id));

// Tout ce que la BnF connaît de cet auteur. Le résultat reste sur le téléphone.
export function loadAuthor(author, refresh = false) {
  if (!pending.has(author.id)) {
    pending.set(author.id, (async () => {
      const saved = await savedAuthor(author.id);
      if (saved && !refresh) return saved.summariesDone ? saved : completeSummaries(saved);
      const names = [];
      for (const name of await penNames(author)) names.push({ ...name, ...await booksBy(name) });
      const result = { isbn: cacheKey(author.id), names, source: 'BnF', date: new Date().toISOString() };
      await saveLookup(result);
      return completeSummaries(result);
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
