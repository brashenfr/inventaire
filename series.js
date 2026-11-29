// Séries : liste des tomes (titres) et reconnaissance du contenu d'un volume
// regroupé, à partir de la BnF. Chaque liste obtenue est mémorisée.
import { searchBnf, parseXml } from './lookup.js';
import { getLookup, saveLookup } from './db.js';
import { norm } from './list.js';
import { canon } from './merge.js';

const PAGE = 200;
const MAX_PAGES = 3;
const MAX_AGE = 30 * 24 * 3600 * 1000; // passé un mois, on guette les nouveaux tomes
const NOTE = /^\s*(r[ée]unit|contient|comprend)\b\s*:?/i;

const clean = (s = '') => s.replace(/[\u0088\u0089\u0098\u009c]/g, '').trim().replace(/\s*\.$/, '');
const quoted = (s) => s.replace(/["\\]/g, ' ').trim();

// « Hobb, Robin » et « Robin Hobb » désignent le même auteur.
export const authorKey = (author = '') =>
  norm(author).split(' ').filter((w) => w && !/\d/.test(w)).sort().join(' ');

function readRecord(record) {
  const fields = [...record.getElementsByTagNameNS('*', 'datafield')].map((f) => ({
    tag: f.getAttribute('tag'),
    subs: [...f.getElementsByTagNameNS('*', 'subfield')]
      .map((s) => [s.getAttribute('code'), clean(s.textContent)])
  }));
  const sub = (field, code) => field.subs.find((s) => s[0] === code)?.[1] ?? '';
  const first = (tag, code) =>
    fields.filter((f) => f.tag === tag).map((f) => sub(f, code)).find(Boolean) ?? '';
  return {
    title: first('200', 'a'),
    // Une notice peut citer plusieurs ensembles (série et collection).
    sets: fields.flatMap((f) =>
      f.tag === '461' ? [{ name: sub(f, 't'), volume: sub(f, 'v') }]
        : f.tag === '225' ? [{ name: sub(f, 'a'), volume: sub(f, 'v') }] : [])
      .filter((s) => s.name && s.volume)
  };
}

async function search(titleWords, author, maxPages = 1) {
  let query = 'bib.title all "' + quoted(titleWords) + '"';
  const who = authorKey(author);
  if (who) query += ' and bib.author all "' + who + '"';
  const records = [];
  for (let page = 0; page < maxPages; page++) {
    const { total, records: found } = await searchBnf(query, PAGE, page * PAGE + 1);
    records.push(...found.map(readRecord));
    if ((page + 1) * PAGE >= total) break;
  }
  return records;
}

const mostFrequent = (counts) => [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
const count = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);

// D'une édition à l'autre un titre varie : on retient le plus fréquent par tome,
// et chaque titre est rattaché au numéro qu'il porte le plus souvent.
function buildVolumes(records, name) {
  const key = norm(name);
  // « Dune » et « Le cycle de Dune » désignent la même série.
  const same = (set) => canon(set.name) === canon(name) && /^\[?\d+\]?$/.test(set.volume);
  const titles = new Map(); // titre normalisé -> { numbers, spellings }
  for (const record of records) {
    const set = record.sets.find(same);
    const id = norm(record.title);
    if (!set || !id || id === key) continue;
    const number = Number(set.volume.match(/\d+/)[0]);
    if (number < 1 || number > 300) continue;
    if (!titles.has(id)) titles.set(id, { numbers: new Map(), spellings: new Map() });
    count(titles.get(id).numbers, number);
    count(titles.get(id).spellings, record.title);
  }
  const volumes = {};
  const weight = {};
  for (const { numbers, spellings } of titles.values()) {
    const number = mostFrequent(numbers);
    const title = mostFrequent(spellings);
    volumes[number] ??= { title, titles: [] };
    volumes[number].titles.push(title);
    if (numbers.get(number) > (weight[number] ?? 0)) {
      weight[number] = numbers.get(number);
      volumes[number].title = title;
    }
  }
  // Série aux tomes sans titre propre (« Last man » 1, 2, 3...) : seuls les numéros comptent.
  if (!Object.keys(volumes).length) {
    for (const record of records) {
      const number = Number(record.sets.find(same)?.volume.match(/\d+/)[0]);
      if (norm(record.title) === key && number >= 1 && number <= 300) volumes[number] = { title: '', titles: [] };
    }
  }
  return volumes;
}

const pending = new Map();

// Tomes connus d'une série : { numéro: { title, titles } }.
export function getCatalogue(name, author = '') {
  const key = 'serie2:' + norm(name) + '|' + authorKey(author);
  if (!pending.has(key)) {
    pending.set(key, (async () => {
      const saved = await getLookup(key);
      if (saved && Date.now() - Date.parse(saved.date) < MAX_AGE) return saved.volumes;
      let volumes;
      try {
        volumes = buildVolumes(await search(name, author, MAX_PAGES), name);
        // La mention d'auteur d'une fiche (« scénario, ... ») peut ne rien trouver.
        if (!Object.keys(volumes).length && authorKey(author)) {
          volumes = buildVolumes(await search(name, '', MAX_PAGES), name);
        }
      } catch (e) {
        // Hors connexion : l'ancienne liste vaut mieux que rien.
        if (saved) return saved.volumes;
        throw e;
      }
      if (Object.keys(volumes).length) {
        await saveLookup({ isbn: key, name, volumes, source: 'BnF', date: new Date().toISOString() });
      } else if (saved) return saved.volumes;
      return volumes;
    })().finally(() => pending.delete(key)));
  }
  return pending.get(key);
}

// Numéros des tomes dont le titre est cité dans un texte.
export function matchVolumes(volumes, text) {
  let haystack = ' ' + norm(text) + ' ';
  const candidates = Object.entries(volumes)
    .flatMap(([number, v]) => v.titles.map((title) => ({ number: Number(number), id: norm(title) })))
    .sort((a, b) => b.id.length - a.id.length); // les titres longs d'abord
  const found = new Set();
  const used = new Set();
  for (const { number, id } of candidates) {
    if (used.has(id) || !haystack.includes(' ' + id + ' ')) continue;
    used.add(id);
    haystack = haystack.replaceAll(' ' + id + ' ', ' | ');
    found.add(number);
  }
  return found;
}

// Note de la notice BnF mémorisée pour cet ISBN : « Réunit : ... ».
export async function containedNote(isbn) {
  const raw = isbn ? (await getLookup(isbn))?.bnf?.raw ?? [] : [];
  for (const xml of raw) {
    for (const field of parseXml(xml).getElementsByTagNameNS('*', 'datafield')) {
      if (!['300', '327'].includes(field.getAttribute('tag'))) continue;
      const text = [...field.getElementsByTagNameNS('*', 'subfield')]
        .map((s) => clean(s.textContent)).join(' ; ');
      if (NOTE.test(text)) return text;
    }
  }
  return '';
}

export function firstTitle(note) {
  const first = note.replace(NOTE, '').split(';')[0].split(/,?\s*trad\. de/i)[0].trim();
  const match = first.match(/^["«“]\s*(.+?)\s*["»”]/);
  return (match ? match[1] : first).trim();
}

async function seriesOfTitle(title, author, excluded) {
  const names = new Map();
  const spelling = new Map();
  for (const record of await search(title, author)) {
    if (norm(record.title) !== norm(title)) continue;
    for (const key of new Set(record.sets.map((s) => norm(s.name)))) {
      if (key === excluded) continue;
      count(names, key);
      spelling.set(key, record.sets.find((s) => norm(s.name) === key).name);
    }
  }
  return spelling.get(mostFrequent(names)) ?? '';
}

// Série dont le nom est celui du volume regroupé lui-même (« La citadelle des ombres ») :
// ce n'est pas la série qu'il contient.
export const ownCollection = (book) =>
  book.series && norm(book.series) === norm(book.title) ? norm(book.series) : '';

// Reconnaît la série et les tomes contenus. Renvoie null s'il n'y a rien à reconnaître.
export async function detectContents(book, books) {
  const note = await containedNote(book.isbn);
  const text = [note, book.contains].filter(Boolean).join(' ; ');
  if (!text) return null;
  const excluded = ownCollection(book);
  const author = authorKey(book.author);
  // D'abord les tomes déjà dans la liste : aucune recherche nécessaire pour la série.
  const haystack = ' ' + norm(text) + ' ';
  const owned = books.find((b) => b.id !== book.id && b.series && b.title &&
    norm(b.series) !== excluded && norm(b.title) !== norm(b.series) &&
    (!author || authorKey(b.author) === author) && haystack.includes(' ' + norm(b.title) + ' '));
  let name = owned?.series ?? '';
  if (!name && note) name = await seriesOfTitle(firstTitle(note), book.author, excluded);
  if (!name) return null;
  const numbers = matchVolumes(await getCatalogue(name, book.author), text);
  return numbers.size ? { name, numbers, fromNote: Boolean(note) } : null;
}
