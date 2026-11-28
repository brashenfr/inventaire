import { newBook, getBooks, findByIsbn, saveBook, deleteBook } from './db.js';
import { toIsbn13 } from './isbn.js';
import { startScanner, stopScanner } from './scanner.js';
import { settings, setSetting, unlockAudio, signal } from './feedback.js';

const $ = (id) => document.getElementById(id);
const form = $('editForm');
let editing = null;       // livre ouvert dans la fiche
let duplicateIsbn = null; // dernier doublon signalé

function status(msg) { $('status').textContent = msg; }

function offerCopy(isbn) {
  duplicateIsbn = isbn;
  $('btnCopy').hidden = !isbn;
}

async function refresh() {
  const books = (await getBooks()).sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  $('count').textContent = books.length;
  $('list').replaceChildren(...books.map((book) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    const details = document.createElement('small');
    button.textContent = book.title || 'À compléter';
    details.textContent = [
      book.series && book.series + (book.volume ? ' ' + book.volume : ''),
      book.publisher, book.isbn || 'sans ISBN',
      new Date(book.addedAt).toLocaleDateString('fr-FR')
    ].filter(Boolean).join(' · ');
    button.append(details);
    button.onclick = () => openEditor(book);
    li.append(button);
    return li;
  }));
}

// Enregistre un ISBN, sauf s'il est déjà dans la liste.
async function addIsbn(isbn) {
  const existing = await findByIsbn(isbn);
  if (existing.length) {
    signal('duplicate');
    status('Déjà dans la liste : ' + (existing[0].title || isbn));
    offerCopy(isbn);
    return null;
  }
  const book = newBook({ isbn });
  await saveBook(book);
  signal('success');
  status('Ajouté : ' + isbn);
  offerCopy(null);
  await refresh();
  return book;
}

function showError(e) {
  signal('error');
  status('Erreur : ' + e.message);
}

function stopScan() {
  stopScanner();
  $('video').hidden = true;
  $('btnStop').hidden = true;
  $('btnStart').hidden = false;
}

$('btnStart').onclick = async () => {
  unlockAudio();
  $('btnStart').hidden = true;
  $('btnStop').hidden = false;
  $('video').hidden = false;
  status('Vise un code-barres');
  try {
    await startScanner($('video'), async (raw) => {
      const isbn = toIsbn13(raw);
      if (!isbn) { signal('error'); status('Pas un ISBN : ' + raw); return; }
      try { await addIsbn(isbn); } catch (e) { showError(e); }
    }, (e) => { stopScan(); showError(e); });
  } catch (e) {
    stopScan();
    showError(e);
  }
};
$('btnStop').onclick = () => { stopScan(); status('Scan arrêté'); };
document.addEventListener('visibilitychange', () => { if (document.hidden) stopScan(); });

$('manualForm').onsubmit = async (event) => {
  event.preventDefault();
  unlockAudio();
  const isbn = toIsbn13($('manualIsbn').value);
  if (!isbn) { signal('error'); status('ISBN invalide : vérifie la saisie'); return; }
  stopScan();
  try {
    const book = await addIsbn(isbn);
    $('manualIsbn').value = '';
    if (book) openEditor(book);
  } catch (e) { showError(e); }
};

$('btnCopy').onclick = async () => {
  const isbn = duplicateIsbn;
  if (!isbn) return;
  offerCopy(null);
  try {
    const [first] = await findByIsbn(isbn);
    const { id, addedAt, updatedAt, ...fields } = first ?? { isbn };
    await saveBook(newBook(fields));
    status('2e exemplaire ou suivant ajouté');
    await refresh();
  } catch (e) { showError(e); }
};

function openEditor(book) {
  stopScan();
  editing = book;
  for (const input of form.querySelectorAll('input')) input.value = book[input.name] ?? '';
  $('editError').textContent = '';
  $('btnDelete').hidden = !book.addedAt || book.isDraft === true;
  $('editor').showModal();
}

$('btnNoIsbn').onclick = () => openEditor({ ...newBook(), isDraft: true });
$('btnCancel').onclick = () => $('editor').close();
form.onsubmit = (event) => { event.preventDefault(); $('btnSave').click(); };

$('btnSave').onclick = async () => {
  const fields = Object.fromEntries(new FormData(form));
  for (const key in fields) fields[key] = fields[key].trim();
  if (fields.isbn) {
    const isbn = toIsbn13(fields.isbn);
    if (!isbn) { $('editError').textContent = 'ISBN invalide'; return; }
    fields.isbn = isbn;
  }
  if (!fields.isbn && !fields.title) {
    $('editError').textContent = 'Saisis au moins un titre ou un ISBN';
    return;
  }
  const { isDraft, ...book } = editing;
  try {
    if (fields.isbn && fields.isbn !== book.isbn && (await findByIsbn(fields.isbn)).length) {
      if (!confirm('Cet ISBN est déjà dans la liste. Enregistrer quand même ?')) return;
    }
    await saveBook({ ...book, ...fields });
    $('editor').close();
    status('Livre enregistré');
    await refresh();
  } catch (e) { $('editError').textContent = 'Erreur : ' + e.message; }
};

$('btnDelete').onclick = async () => {
  if (!confirm('Supprimer ce livre ? Cette action est définitive.')) return;
  try {
    await deleteBook(editing.id);
    $('editor').close();
    offerCopy(null);
    status('Livre supprimé');
    await refresh();
  } catch (e) { $('editError').textContent = 'Erreur : ' + e.message; }
};

for (const [id, name] of [['optSound', 'sound'], ['optVibration', 'vibration']]) {
  $(id).checked = settings[name];
  $(id).onchange = () => { unlockAudio(); setSetting(name, $(id).checked); };
}

// Demande à Chrome de ne pas effacer les données s'il manque de place.
navigator.storage?.persist?.();
refresh().catch(showError);
