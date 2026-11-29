// Propose des couvertures : BnF et Open Library. Rien n'est choisi automatiquement.
import { getLookup } from './db.js';
import { get } from './lookup.js';
import { samePublisher } from './collections.js';

const BNF = 'https://openapi.bnf.fr/couverture/image/image/recupererImage?couverture=1' +
  '&taille=originale&largeur=800&hauteur=1200&';
const OL_IMG = 'https://covers.openlibrary.org/b/';
const MAX_OTHERS = 12;

const norm = (s = '') => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Couvertures liées à l'ISBN ou à la notice : affichables sans autre recherche.
export async function directCovers(book) {
  const found = [];
  if (!book.isbn) return found;
  found.push({ url: BNF + 'ISBN=' + book.isbn, source: 'BnF', detail: 'par ISBN' });
  const cache = await getLookup(book.isbn);
  const arks = new Set((cache?.bnf?.raw ?? []).flatMap((xml) => xml.match(/ark:\/12148\/cb\w+/) ?? []));
  for (const ark of arks) {
    found.push({ url: BNF + 'idArk=' + ark, source: 'BnF', detail: 'par notice' });
  }
  if (book.coverUrl) {
    found.push({
      url: book.coverUrl, source: book.coverUrl.startsWith(BNF) ? 'BnF' : 'Open Library',
      detail: 'image proposée au départ'
    });
  }
  found.push({
    url: OL_IMG + 'isbn/' + book.isbn + '-M.jpg?default=false',
    source: 'Open Library', detail: 'par ISBN'
  });
  return found;
}

// Autres éditions trouvées dans Open Library à partir du titre et de l'auteur.
async function otherEditions(book) {
  if (!book.title) return [];
  const query = new URLSearchParams({
    q: [book.title, book.author].filter(Boolean).join(' '), limit: '3',
    fields: 'key,title,editions,editions.key,editions.title,editions.cover_i,editions.publisher,editions.publish_date'
  });
  const works = JSON.parse(await get('https://openlibrary.org/search.json?' + query)).docs ?? [];
  const editions = works.flatMap((w) => w.editions?.docs ?? []).map((e) => ({
    id: e.cover_i, title: e.title, publisher: e.publisher?.[0], date: e.publish_date?.[0]
  }));
  const wanted = norm(book.title);
  if (works[0]?.key) {
    const data = JSON.parse(await get('https://openlibrary.org' + works[0].key + '/editions.json?limit=100'));
    for (const e of data.entries ?? []) {
      // Une œuvre regroupe des traductions : on garde celles qui portent ce titre.
      if (norm(e.title + ' ' + (e.subtitle ?? '')).includes(wanted)) {
        editions.push({ id: e.covers?.[0], title: e.title, publisher: e.publishers?.[0], date: e.publish_date });
      }
    }
  }
  // L'éditeur de ton livre ; s'il est inconnu, le principal éditeur de ta série.
  const mine = book.publisher || book.seriesPublisher;
  const same = (e) => Number(samePublisher(mine, e.publisher));
  const label = book.publisher ? 'même éditeur que ton livre' : 'même éditeur que ta série';
  const seen = new Set();
  return editions
    .filter((e) => e.id > 0 && !seen.has(e.id) && seen.add(e.id))
    .sort((a, b) => same(b) - same(a))
    .slice(0, MAX_OTHERS)
    .map((e) => ({
      url: OL_IMG + 'id/' + e.id + '-M.jpg', source: 'Open Library',
      detail: [same(e) ? label : 'titre/auteur', e.title, e.publisher, e.date].filter(Boolean).join(' · ')
    }));
}

export async function searchCovers(book, onResults) {
  const urls = new Set();
  const send = (list) => onResults(list.filter((c) => !urls.has(c.url) && urls.add(c.url)));
  send(await directCovers(book));
  send(await otherEditions(book));
}
