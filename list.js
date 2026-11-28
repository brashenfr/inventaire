// Recherche, filtres et tri de la liste. Ne modifie jamais les livres.
export const norm = (s = '') => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const SEARCHED = ['title', 'author', 'series', 'volume', 'publisher', 'publisherRef', 'year',
  'isbn', 'contains', 'category', 'genres', 'signedNote', 'customCoverNote', 'ebookNote'];

const FLAGS = {
  signed: (b) => b.signed,
  customCover: (b) => b.customCover,
  ebook: (b) => b.ebook,
  incomplete: (b) => !b.title || b.lookup === 'notfound',
  related: (b, related) => related?.has(b.id)
};

function matches(book, { text, series, publisher, category, genre, flag, related, classes }) {
  // Classement affiché (ton choix ou proposition), sans modifier le livre.
  const shown = classes?.get(book.id) ?? { category: '', genres: [] };
  const values = { ...book, category: shown.category, genres: shown.genres.join(' ') };
  if (category && norm(shown.category) !== category) return false;
  if (genre && !shown.genres.some((g) => norm(g) === genre)) return false;
  if (series && norm(book.series) !== series) return false;
  if (publisher && norm(book.publisher) !== publisher) return false;
  if (flag && !FLAGS[flag](book, related)) return false;
  const haystack = norm(SEARCHED.map((key) => values[key]).join(' '));
  const compact = (book.isbn ?? '') + ' ';
  // Tous les mots doivent être présents ; un ISBN peut être saisi avec des tirets.
  const digits = text.replace(/[\s-]/g, '');
  if (/^\d{6,}$/.test(digits) && compact.includes(digits)) return true;
  return norm(text).split(' ').every((word) => haystack.includes(word));
}

const compare = (a, b) => a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' });
// Les champs vides sont placés à la fin.
const by = (key) => (a, b) =>
  (!a[key] - !b[key]) || compare(a[key] ?? '', b[key] ?? '');
const chain = (...sorts) => (a, b) => {
  for (const sort of sorts) {
    const result = sort(a, b);
    if (result) return result;
  }
  return 0;
};
const newest = (a, b) => b.addedAt.localeCompare(a.addedAt);

const SORTS = {
  recent: newest,
  oldest: (a, b) => newest(b, a),
  series: chain(by('series'), by('volume'), by('title')),
  title: chain(by('title'), newest),
  author: chain(by('author'), by('series'), by('volume'), by('title'))
};

export const selectBooks = (books, options) =>
  books.filter((b) => matches(b, options)).sort(SORTS[options.sort] ?? newest);

// Valeurs d'un filtre, sans répéter les variantes de majuscules ou d'accents.
export function choices(books, key) {
  const found = new Map();
  for (const book of books) {
    const id = norm(book[key]);
    if (id && !found.has(id)) found.set(id, book[key]);
  }
  return [...found].sort((a, b) => compare(a[1], b[1]));
}
