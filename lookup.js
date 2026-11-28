// Recherche automatique : BnF d'abord, Open Library en complément.
// Une requête à la fois, au moins 1,1 s entre deux. Chaque réponse est mémorisée.
import { getBooks, updateBook, getLookup, saveLookup, deleteLookup } from './db.js';

const GAP_MS = 1100;
const RETRY_MS = 60000;
let lastRequest = 0;
let running = false;
let again = false;
let timer = 0;
let listener = () => {};
const retryAt = new Map();  // isbn -> pas de nouvel essai avant cet instant
const cooldown = {};        // source -> pause après une erreur

export async function get(url) {
  // On réserve son créneau avant d'attendre, même si deux recherches se croisent.
  lastRequest = Math.max(Date.now(), lastRequest + GAP_MS);
  const wait = lastRequest - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 15000);
  try {
    const res = await fetch(url, { signal: abort.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  } finally {
    clearTimeout(timeout);
  }
}

const all = (root, tag) => [...root.getElementsByTagNameNS('*', tag)];
const clean = (s = '') => s.replace(/[\u0088\u0089\u0098\u009c]/g, '').trim();
const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// Lit une notice UNIMARC.
function parseRecord(record) {
  const fields = all(record, 'datafield').map((f) => ({
    tag: f.getAttribute('tag'),
    subs: all(f, 'subfield').map((s) => [s.getAttribute('code'), clean(s.textContent)])
  }));
  const sub = (field, code) => field?.subs.find((s) => s[0] === code)?.[1] ?? '';
  const tagged = (tag) => fields.filter((f) => f.tag === tag);
  const first = (tag, code) => tagged(tag).map((f) => sub(f, code)).find(Boolean) ?? '';

  const set = tagged('461').find((f) => sub(f, 't'));
  const numbered = tagged('225').find((f) => sub(f, 'v'));
  const publisher = first('214', 'c') || first('210', 'c');
  const ref = tagged('410').find((f) => norm(sub(f, 't')) === norm(publisher) && sub(f, 'v'));
  return {
    title: [first('200', 'a'), first('200', 'i')].filter(Boolean).join(' : '),
    author: first('200', 'f'),
    series: (sub(set, 't') || sub(numbered, 'a')).replace(/\s*\.$/, ''),
    volume: sub(set, 'v') || sub(numbered, 'v') || first('200', 'h'),
    publisher,
    year: (first('214', 'd') || first('210', 'd')).match(/\d{4}/)?.[0] ?? '',
    publisherRef: sub(ref, 'v')
  };
}

export const parseXml = (text) => new DOMParser().parseFromString(text, 'text/xml');

// Une requête au catalogue de la BnF.
export async function searchBnf(query, max, start = 1) {
  const text = await get('https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve' +
    '&recordSchema=unimarcXchange&maximumRecords=' + max + '&startRecord=' + start +
    '&query=' + encodeURIComponent(query));
  const xml = parseXml(text);
  const total = all(xml, 'numberOfRecords')[0];
  if (!total) throw new Error('réponse BnF inattendue');
  return { total: Number(total.textContent), records: all(xml, 'recordData') };
}

async function askBnf(isbn) {
  const { records } = await searchBnf('bib.fuzzyISBN all "' + isbn + '"', 5);
  return {
    notices: records.map(parseRecord),
    // Les notices complètes sont conservées : aucune information n'est perdue.
    raw: records.map((r) => new XMLSerializer().serializeToString(r))
  };
}

async function askOpenLibrary(isbn) {
  const text = await get('https://openlibrary.org/api/books?format=json&jscmd=data&bibkeys=ISBN:' + isbn);
  const data = JSON.parse(text)['ISBN:' + isbn];
  if (!data) return { book: null, raw: null };
  return {
    raw: data,
    book: {
      title: data.title ?? '',
      author: (data.authors ?? []).map((a) => a.name).join(', '),
      publisher: data.publishers?.[0]?.name ?? '',
      year: data.publish_date?.match(/\d{4}/)?.[0] ?? '',
      coverUrl: data.cover?.medium ?? ''
    }
  };
}

const SOURCES = { bnf: askBnf, ol: askOpenLibrary };

// Interroge seulement les sources qui n'ont pas encore répondu pour cet ISBN.
async function fetchIsbn(isbn) {
  const cache = (await getLookup(isbn)) ?? { isbn };
  let failed = false;
  for (const [name, ask] of Object.entries(SOURCES)) {
    if (cache[name]) continue;
    if (Date.now() < (cooldown[name] ?? 0)) { failed = true; continue; }
    try {
      cache[name] = await ask(isbn);
      await saveLookup(cache);
    } catch (e) {
      failed = true;
      if (/HTTP (429|503)/.test(e.message)) cooldown[name] = Date.now() + RETRY_MS;
    }
  }
  return { cache, failed };
}

// Ne remplit que les champs vides : une saisie manuelle n'est jamais écrasée.
function fillEmpty(book, ...sources) {
  const result = { ...book };
  for (const source of sources) {
    for (const [key, value] of Object.entries(source ?? {})) {
      if (value && !result[key]) result[key] = value;
    }
  }
  return result;
}

const isPending = (book) => book.isbn && !book.lookup;

async function processQueue() {
  if (running) { again = true; return; }
  running = true;
  clearTimeout(timer);
  try {
    while (navigator.onLine) {
      const book = (await getBooks()).find((b) => isPending(b) && Date.now() >= (retryAt.get(b.isbn) ?? 0));
      if (!book) break;
      const { cache, failed } = await fetchIsbn(book.isbn);
      const notices = cache.bnf?.notices ?? [];
      const found = notices.length > 0 || Boolean(cache.ol?.book);
      const updated = await updateBook(book.id, (current) => {
        if (current.isbn !== book.isbn) return current;
        // BnF en échec : on attend avant de remplir avec Open Library seul.
        const next = cache.bnf ? fillEmpty(current, notices[0], cache.ol?.book) : { ...current };
        if (!failed) next.lookup = found ? 'done' : 'notfound';
        return next;
      });
      if (failed) retryAt.set(book.isbn, Date.now() + RETRY_MS);
      listener(updated, failed);
    }
  } finally {
    running = false;
    const waiting = (await getBooks()).filter(isPending);
    if (again) { again = false; processQueue(); }
    else if (waiting.length) timer = setTimeout(processQueue, RETRY_MS + 500);
  }
}

export function startLookups(onUpdate) {
  listener = onUpdate;
  window.addEventListener('online', () => { retryAt.clear(); processQueue(); });
  processQueue();
}

export const queueLookups = () => { processQueue(); };

// Relance demandée à la main : on oublie la réponse mémorisée.
export async function retryLookup(book) {
  await deleteLookup(book.isbn);
  retryAt.delete(book.isbn);
  await updateBook(book.id, (current) => ({ ...current, lookup: '', auto: null }));
  processQueue();
}
