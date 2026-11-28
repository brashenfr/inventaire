// Sauvegarde complète (JSON), restauration et export tableur (CSV).
import { getBooks, getAllLookups, addMissing, newBook } from './db.js';
import { classifyAll } from './classify.js';

const FORMAT = 'inventaire';
const VERSION = 1;

const toDataUrl = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

export async function makeBackup() {
  const books = await getBooks();
  const lookups = await getAllLookups();
  const data = {
    format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(),
    books: await Promise.all(books.map(async (b) =>
      (b.photo ? { ...b, photo: await toDataUrl(b.photo) } : b))),
    lookups
  };
  return {
    blob: new Blob([JSON.stringify(data)], { type: 'application/json' }),
    count: books.length,
    photos: books.filter((b) => b.photo).length
  };
}

// Vérifie un livre lu dans un fichier et reconstitue sa photo.
async function restoreBook(raw) {
  const empty = newBook();
  if (!raw || typeof raw.id !== 'string' || !raw.id) throw new Error('livre sans identifiant');
  const book = { ...empty, ...raw };
  for (const [key, value] of Object.entries(empty)) {
    if (typeof book[key] !== typeof value) throw new Error('champ « ' + key + ' » incorrect');
  }
  if (book.coverUrl && !book.coverUrl.startsWith('https://')) book.coverUrl = '';
  if (book.coverChoice && !String(book.coverChoice.url).startsWith('https://')) book.coverChoice = null;
  if (book.photo) {
    if (typeof book.photo !== 'string' || !book.photo.startsWith('data:image/')) {
      throw new Error('photo illisible');
    }
    book.photo = await (await fetch(book.photo)).blob();
  }
  return book;
}

// Lit tout le fichier avant d'écrire quoi que ce soit.
export async function readBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); }
  catch { throw new Error('ce fichier n\'est pas une sauvegarde lisible'); }
  if (data?.format !== FORMAT || !Array.isArray(data.books) || !Array.isArray(data.lookups)) {
    throw new Error('ce fichier n\'est pas une sauvegarde de l\'inventaire');
  }
  if (data.version !== VERSION) throw new Error('version de sauvegarde non reconnue');

  const books = await Promise.all(data.books.map(restoreBook));
  const current = await getBooks();
  const ids = new Set(current.map((b) => b.id));
  const isbns = new Set(current.map((b) => b.isbn).filter(Boolean));
  const missing = books.filter((b) => !ids.has(b.id));
  return {
    exportedAt: data.exportedAt,
    books,
    lookups: data.lookups.filter((l) => typeof l?.isbn === 'string'),
    total: books.length,
    photos: books.filter((b) => b.photo).length,
    missing: missing.length,
    sameIsbn: missing.filter((b) => b.isbn && isbns.has(b.isbn)).length
  };
}

export const applyBackup = (backup) => addMissing(backup.books, backup.lookups);

const COLUMNS = [
  ['isbn', 'ISBN'], ['title', 'Titre'], ['author', 'Auteur'], ['series', 'Série'],
  ['volume', 'Tome'], ['publisher', 'Éditeur'], ['publisherRef', 'Référence éditeur'],
  ['year', 'Année'], ['contains', 'Contient'], ['category', 'Catégorie'], ['genres', 'Genres'], ['signed', 'Dédicacé'],
  ['signedNote', 'Note dédicace'], ['customCover', 'Couverture personnalisée'],
  ['customCoverNote', 'Note couverture'], ['ebook', 'Version numérique'],
  ['ebookNote', 'Note numérique'], ['photo', 'Photo personnelle'],
  ['coverUrl', 'Image proposée'], ['coverHidden', 'Image masquée'], ['coverChoice', 'Couverture choisie'], ['lookup', 'Recherche'], ['classChosen', 'Classement choisi'],
  ['type', 'Type'], ['addedAt', 'Ajouté le'], ['updatedAt', 'Modifié le'], ['id', 'Identifiant']
];

function cell(key, value) {
  let text;
  if (key === 'photo') text = value ? 'oui' : 'non';
  else if (['signed', 'customCover', 'ebook', 'coverHidden', 'classChosen'].includes(key)) text = value ? 'oui' : 'non';
  else if ((key === 'addedAt' || key === 'updatedAt') && value) text = new Date(value).toLocaleString('fr-FR');
  else if (key === 'coverChoice') text = value ? value.source + ' ' + value.url + ' ' + value.date : '';
  else text = String(value ?? '');
  // L'apostrophe empêche le tableur d'exécuter un texte comme une formule.
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

export async function makeCsv() {
  const books = await getBooks();
  const lines = [COLUMNS.map(([, label]) => '"' + label + '"').join(';')];
  const classes = classifyAll(books);
  for (const book of books) {
    const shown = classes.get(book.id);
    const row = { ...book, category: shown.category, genres: shown.genres.join(', ') };
    lines.push(COLUMNS.map(([key]) => cell(key, row[key])).join(';'));
  }
  // Le caractère de tête permet à Excel de lire correctement les accents.
  return new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
}

export function download(blob, prefix, extension) {
  const now = new Date();
  const two = (n) => String(n).padStart(2, '0');
  const stamp = now.getFullYear() + '-' + two(now.getMonth() + 1) + '-' + two(now.getDate()) +
    '_' + two(now.getHours()) + 'h' + two(now.getMinutes()) + 'm' + two(now.getSeconds());
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = prefix + '_' + stamp + '.' + extension;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
