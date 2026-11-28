// Base locale (IndexedDB). Chaque livre a un id unique et une date de
// modification, pour la future synchronisation avec un serveur.
const DB_NAME = 'inventaire';
const STORE = 'books';
const CACHE = 'lookups';
let dbPromise;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    // Les livres déjà enregistrés sont conservés lors du passage en version 2.
    req.onupgradeneeded = (event) => {
      if (event.oldVersion < 1) {
        const store = req.result.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('isbn', 'isbn');
      }
      if (event.oldVersion < 2) req.result.createObjectStore(CACHE, { keyPath: 'isbn' });
    };
    req.onblocked = () => reject(new Error('ferme les autres onglets de l\'appli puis recharge'));
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run(mode, action, name = STORE) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const req = action(tx.objectStore(name));
    // On attend la fin de la transaction : l'écriture est alors confirmée.
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

export function newBook(fields = {}) {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(), type: 'book',
    isbn: '', title: '', author: '', series: '', volume: '',
    publisher: '', publisherRef: '', year: '', contains: '', coverUrl: '',
    signed: false, signedNote: '', customCover: false, customCoverNote: '',
    ebook: false, ebookNote: '', lookup: '',
    category: '', genres: '', classChosen: false,
    addedAt: now, updatedAt: now, ...fields
  };
}

export const getBooks = () => run('readonly', (s) => s.getAll());
export const findByIsbn = (isbn) => run('readonly', (s) => s.index('isbn').getAll(isbn));
export const saveBook = (book) =>
  run('readwrite', (s) => s.put({ ...book, updatedAt: new Date().toISOString() }));
export const deleteBook = (id) => run('readwrite', (s) => s.delete(id));

// Lit puis modifie un livre dans la même transaction. Un livre supprimé le reste.
export async function updateBook(id, change) {
  let result;
  await run('readwrite', (s) => {
    const req = s.get(id);
    req.onsuccess = () => {
      if (!req.result) return;
      result = { ...change(req.result), updatedAt: new Date().toISOString() };
      s.put(result);
    };
    return req;
  });
  return result;
}

export const getLookup = (isbn) => run('readonly', (s) => s.get(isbn), CACHE);
export const saveLookup = (entry) => run('readwrite', (s) => s.put(entry), CACHE);
export const deleteLookup = (isbn) => run('readwrite', (s) => s.delete(isbn), CACHE);

export const getAllLookups = () => run('readonly', (s) => s.getAll(), CACHE);

// Restauration : ajoute seulement ce qui manque, en une seule transaction
// (tout passe, ou rien).
export async function addMissing(books, lookups) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE, CACHE], 'readwrite');
    let added = 0;
    const addIfAbsent = (name, key, value, done) => {
      const store = tx.objectStore(name);
      const req = store.get(key);
      req.onsuccess = () => { if (!req.result) { store.add(value); done?.(); } };
    };
    tx.oncomplete = () => resolve(added);
    tx.onabort = tx.onerror = () => reject(tx.error);
    for (const book of books) addIfAbsent(STORE, book.id, book, () => added++);
    for (const entry of lookups) addIfAbsent(CACHE, entry.isbn, entry);
  });
}
