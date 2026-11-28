// Base locale (IndexedDB). Chaque livre a un id unique et une date de
// modification, pour la future synchronisation avec un serveur.
const DB_NAME = 'inventaire';
const STORE = 'books';
let dbPromise;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore(STORE, { keyPath: 'id' });
      store.createIndex('isbn', 'isbn');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run(mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = action(tx.objectStore(STORE));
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
    publisher: '', publisherRef: '', contains: '',
    addedAt: now, updatedAt: now, ...fields
  };
}

export const getBooks = () => run('readonly', (s) => s.getAll());
export const findByIsbn = (isbn) => run('readonly', (s) => s.index('isbn').getAll(isbn));
export const saveBook = (book) =>
  run('readwrite', (s) => s.put({ ...book, updatedAt: new Date().toISOString() }));
export const deleteBook = (id) => run('readwrite', (s) => s.delete(id));
