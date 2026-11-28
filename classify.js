// Classement : catégorie (Roman, Manga...) et genres (Fantasy, Aventure...).
// Les propositions viennent des bases ; un choix fait à la main a toujours priorité.
import { parseXml } from './lookup.js';
import { getLookup, updateBook } from './db.js';
import { parseContains } from './duplicates.js';
import { norm } from './list.js';

// Libellés simples, proches des rayons de librairie (sans les codes CLIL ou Thema).
export const CATEGORIES = ['Roman', 'Manga', 'Bande dessinée', 'Comics', 'Cuisine', 'Documentaire'];
export const GENRES = ['Fantasy', 'Science-fiction', 'Fantastique', 'Aventure', 'Policier',
  'Thriller', 'Horreur', 'Historique', 'Romance'];

const GENRE_WORDS = {
  'fantasy': 'Fantasy', 'science fiction': 'Science-fiction', 'sf': 'Science-fiction',
  'fantastique': 'Fantastique', 'aventure': 'Aventure', 'aventures': 'Aventure',
  'policier': 'Policier', 'policiers': 'Policier', 'thriller': 'Thriller', 'thrillers': 'Thriller',
  'horreur': 'Horreur', 'epouvante': 'Horreur', 'historique': 'Historique', 'romance': 'Romance'
};
const CATEGORY_WORDS = {
  'manga': 'Manga', 'mangas': 'Manga', 'bd': 'Bande dessinée', 'bande dessinee': 'Bande dessinée',
  'bandes dessinees': 'Bande dessinée', 'roman graphique': 'Bande dessinée', 'comics': 'Comics'
};

export const splitGenres = (text = '') => text.split(',').map((g) => g.trim()).filter(Boolean);

// Ce que les réponses mémorisées disent du classement d'un livre.
export function suggest(cache) {
  const genres = new Set();
  const sources = new Set();
  let category = '';
  const take = (label, source) => {
    const key = norm(label);
    if (GENRE_WORDS[key]) { genres.add(GENRE_WORDS[key]); sources.add(source); }
    if (CATEGORY_WORDS[key]) { category ||= CATEGORY_WORDS[key]; sources.add(source); }
  };
  const xml = cache?.bnf?.raw?.[0];
  let novel = false;
  for (const field of xml ? parseXml(xml).getElementsByTagNameNS('*', 'datafield') : []) {
    const tag = field.getAttribute('tag');
    for (const sub of field.getElementsByTagNameNS('*', 'subfield')) {
      const code = sub.getAttribute('code');
      const value = sub.textContent.trim();
      // Sous-collection de l'éditeur : « J'ai lu. Fantasy ».
      if (tag === '225' && code === 'i') take(value, 'la collection de l\'éditeur (BnF)');
      if (tag === '410' && code === 't') {
        value.split('.').slice(1).forEach((part) => take(part, 'la collection de l\'éditeur (BnF)'));
      }
      // Indication de genre ou de forme, quand la BnF en donne une.
      if (tag === '608' && code === 'a') {
        const text = ' ' + norm(value) + ' ';
        for (const word of [...Object.keys(GENRE_WORDS), ...Object.keys(CATEGORY_WORDS)]) {
          if (text.includes(' ' + word + ' ')) take(word, 'le genre indiqué par la BnF');
        }
      }
      if (tag === '200' && code === 'e' && /^romans?\b/.test(norm(value))) novel = true;
    }
  }
  for (const subject of cache?.ol?.raw?.subjects ?? []) take(subject.name ?? '', 'Open Library');
  if (!category && novel) { category = 'Roman'; sources.add('la notice BnF'); }
  return { category, genres: [...genres], source: [...sources].join(' et ') };
}

// Complète les livres déjà enregistrés, sans nouvelle requête.
export async function ensureSuggestions(books) {
  return Promise.all(books.map(async (book) => {
    if (book.auto || !book.isbn || !book.lookup) return book;
    const cache = await getLookup(book.isbn);
    if (!cache) return book;
    const auto = suggest(cache);
    return (await updateBook(book.id, (current) =>
      (current.isbn === book.isbn ? { ...current, auto } : current))) ?? book;
  }));
}

// Séries auxquelles un livre se rattache, y compris celles qu'il réunit.
export function seriesKeys(book) {
  const parts = parseContains(book.contains).parts.map((p) => p.series);
  // « La citadelle des ombres », série d'elle-même, ne compte pas si on connaît son contenu.
  const own = norm(book.series);
  if (own && !(parts.length && own === norm(book.title))) parts.push(own);
  return [...new Set(parts)];
}

const sameAuthor = (a, b) => {
  const key = (x) => norm(x.author).split(' ').sort().join(' ');
  return !a.author || !b.author || key(a) === key(b);
};

export function relatives(book, books) {
  const keys = new Set(seriesKeys(book));
  return books.filter((b) => b.id !== book.id && sameAuthor(book, b) &&
    seriesKeys(b).some((k) => keys.has(k)));
}

const mostFrequent = (values) => {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
};

// Classement affiché : ton choix, sinon la proposition du livre, sinon celle de sa série.
function effective(book, family) {
  if (book.classChosen) {
    return { category: book.category, genres: splitGenres(book.genres), source: 'ton choix' };
  }
  let category = book.auto?.category ?? '';
  let genres = book.auto?.genres ?? [];
  const sources = category || genres.length ? [book.auto.source] : [];
  if (!category || !genres.length) {
    const others = family();
    // Tes choix sur la série passent avant les propositions automatiques.
    const chosen = others.filter((b) => b.classChosen);
    const values = (read) => {
      const fromChoice = chosen.map(read).filter(Boolean);
      return fromChoice.length ? fromChoice : others.filter((b) => !b.classChosen).map(read).filter(Boolean);
    };
    let borrowed = false;
    if (!category) {
      category = mostFrequent(values((b) => (b.classChosen ? b.category : b.auto?.category)));
      borrowed ||= Boolean(category);
    }
    if (!genres.length) {
      genres = splitGenres(mostFrequent(values((b) =>
        (b.classChosen ? b.genres : (b.auto?.genres ?? []).join(', ')))));
      borrowed ||= genres.length > 0;
    }
    if (borrowed) sources.push('les autres livres de la série');
  }
  return { category, genres, source: sources.join(' et ') };
}

export const classifyOne = (book, books) => effective(book, () => relatives(book, books));

export function classifyAll(books) {
  const bySeries = new Map();
  for (const book of books) {
    for (const key of seriesKeys(book)) {
      if (!bySeries.has(key)) bySeries.set(key, []);
      bySeries.get(key).push(book);
    }
  }
  return new Map(books.map((book) => [book.id, effective(book, () =>
    [...new Set(seriesKeys(book).flatMap((k) => bySeries.get(k) ?? []))]
      .filter((b) => b.id !== book.id && sameAuthor(book, b)))]));
}
