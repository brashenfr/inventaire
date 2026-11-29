import { newBook, getBooks, findByIsbn, saveBook, updateBook, deleteBook, getLookup } from './db.js';
import { startLookups, queueLookups, retryLookup } from './lookup.js';
import { toIsbn13 } from './isbn.js';
import { makeBackup, readBackup, applyBackup, makeCsv, download } from './backup.js';
import { shrinkPhoto, showCover, releaseCover } from './cover.js';
import { selectBooks, choices, norm } from './list.js';
import { findRelations, parseContains, describe } from './duplicates.js';
import { createTomePicker } from './tomepicker.js';
import { setupInstall } from './install.js';
import { createClassBox } from './classbox.js';
import { ensureSuggestions, classifyAll } from './classify.js';
import { searchCovers } from './coversearch.js';
import { createAutoCover } from './autocover.js';
import { startScanner, stopScanner, pauseDetection, grabFrame } from './scanner.js';
import { settings, setSetting, unlockAudio, signal } from './feedback.js';
import { createViews } from './views.js';
import { createAuthorPage } from './authorpage.js';
import { identify, fullName } from './author.js';
import { groupLibrary, collectionOf, ownedVolumes, mainPublisher } from './collections.js';
import { showCompletion } from './completion.js';
import { findJoins, readHints, joinPlan } from './join.js';
import { createReader } from './reader.js';
import { authorKey, getCatalogue } from './series.js';
import { createSeriesPage } from './seriespage.js';
import { createTorch } from './torch.js';
import { bookCard, collectionCard, coverColor, renderChips, renderSheet, renderSession } from './design.js';

const $ = (id) => document.getElementById(id);
const form = $('editForm');
let editing = null;       // livre ouvert dans la fiche
let duplicateIsbn = null; // dernier doublon signalé

let toastTimer = 0;
// Le message s'affiche sur l'écran de scan et, quelques secondes, sur l'accueil.
function status(msg) {
  $('status').textContent = msg;
  $('toast').textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 5000);
}

let session = []; // ce qui a été lu depuis l'ouverture du scan

async function showSession() {
  renderSession($('sessionCount'), $('session'), session, await getBooks(), openEditor);
}

let pendingJoin = null; // rangement proposé après un doublon

function offerJoin(join) {
  pendingJoin = join;
  $('btnJoin').hidden = !join;
  if (!join) return;
  $('btnJoin').textContent = 'Ranger dans « ' + join.name + ' »' +
    (join.number ? ' (tome ' + join.number + ')' : '');
}

async function applyJoin({ id, name, number, changes }) {
  offerJoin(null);
  offerCopy(null);
  await updateBook(id, (current) => ({ ...current, ...changes }));
  signal('success');
  await refresh();
  await showSession();
  status('Rangé dans « ' + name + ' »' + (number ? ', tome ' + number : '') +
    ' : ce livre était déjà dans ta liste.');
}

// Renvoie true si le doublon a été rangé dans la collection d'où part le scan.
async function handleWanted(book) {
  offerJoin(null);
  if (!wanted) return false;
  const books = await getBooks();
  // Le tome visé a été trouvé entre-temps : on ne le propose plus au livre suivant.
  if (wanted.number && ownedVolumes(wanted.key, books).has(wanted.number)) wanted.number = 0;
  const member = books.find((b) => collectionOf(b)?.key === wanted.key);
  let catalogue = {};
  try { catalogue = await getCatalogue(wanted.name, member?.author ?? ''); } catch {}
  const plan = joinPlan(book, wanted, books, catalogue);
  if (!plan) return false;
  const join = { id: book.id, name: wanted.name, number: plan.number, changes: plan.changes };
  if (!plan.sure) { offerJoin(join); return false; }
  await applyJoin(join);
  return true;
}

$('btnJoin').onclick = () => { if (pendingJoin) applyJoin(pendingJoin).catch(showError); };

function offerCopy(isbn) {
  duplicateIsbn = isbn;
  $('btnCopy').hidden = !isbn;
}

function fillFilter(select, books, key, allLabel) {
  const selected = select.value;
  const options = choices(books, key);
  select.replaceChildren(new Option(allLabel, ''), ...options.map(([id, label]) => new Option(label, id)));
  // Si la valeur filtrée n'existe plus, on revient à « tout ».
  select.value = options.some(([id]) => id === selected) ? selected : '';
}

let rendering = 0;

// Les tomes dont la série manque rejoignent la collection qui porte leur titre.
async function joinStrays(books) {
  // Deux tours : une collection créée au premier peut accueillir d'autres livres au second.
  for (let round = 0; round < 2; round++) {
    const joins = findJoins(books, await readHints(books));
    if (!joins.length) break;
    for (const { book, changes } of joins) {
      await updateBook(book.id, (current) => (current.series ? current : { ...current, ...changes }));
    }
    books = await getBooks();
  }
  return books;
}

async function refresh() {
  const turn = ++rendering;
  const all = await ensureSuggestions(await joinStrays(await getBooks()));
  if (turn !== rendering) return; // un affichage plus récent est en route
  $('count').textContent = all.length;
  if (views.current() === 'scan') showSession().catch(showError);
  fillFilter($('filterSeries'), all, 'series', 'Toutes les séries');
  fillFilter($('filterPublisher'), all, 'publisher', 'Tous les éditeurs');
  const classes = classifyAll(all);
  const shownClasses = [...classes.values()];
  fillFilter($('filterCategory'), shownClasses, 'category', 'Toutes les catégories');
  fillFilter($('filterGenre'), shownClasses.flatMap((c) => c.genres.map((genre) => ({ genre }))),
    'genre', 'Tous les genres');
  const options = {
    category: $('filterCategory').value, genre: $('filterGenre').value, classes,
    text: $('searchText').value, series: $('filterSeries').value,
    publisher: $('filterPublisher').value, flag: $('filterFlag').value, sort: $('sort').value
  };
  const relations = findRelations(all);
  const books = selectBooks(all, { ...options, related: relations });
  const filtered = Boolean(norm(options.text) || options.series || options.publisher ||
    options.category || options.genre || options.flag);
  $('shownCount').textContent = !filtered ? ''
    : books.length ? books.length + ' livre(s) affiché(s) sur ' + all.length : 'Aucun livre ne correspond';
  $('btnReset').hidden = !filtered;
  renderChips($('chips'), shownClasses, options.genre, !options.genre && !options.category, (genre) => {
    $('filterGenre').value = genre;
    if (!genre) $('filterCategory').value = '';
    refresh().catch(showError);
  });
  $('list').querySelectorAll('img').forEach(releaseCover);
  const card = (book) =>
    bookCard(book, classes.get(book.id), relations.get(book.id), () => openEditor(book));
  $('modeCollections').setAttribute('aria-pressed', String(mode === 'collections'));
  $('modeBooks').setAttribute('aria-pressed', String(mode === 'books'));
  $('list').replaceChildren(...(mode === 'books' ? books.map(card)
    : groupLibrary(books).map(({ book, collection }) => (book ? card(book)
      : collectionItem(collection, all)))));
  if (!seriesPage.update(all) && views.current() === 'series') views.show('home');
  if (!authorPage.update(all) && views.current() === 'author') views.show('home');
  autoCover.run();
}

const autoCover = createAutoCover({
  getBooks,
  // L'écran est redessiné de temps en temps, pas à chaque image.
  onFound: async (book, count) => {
    updateOpenCover(book);
    if (count % 6 === 1) await refresh();
  },
  onEnd: () => refresh()
});

function updateOpenCover(book) {
  if (!$('editor').open || editing?.id !== book.id) return;
  editing = { ...editing, coverUrl: book.coverUrl, coverDate: book.coverDate, coverHidden: book.coverHidden };
  renderCover();
}

function collectionItem(collection, all) {
  const item = collectionCard(collection, all, () => openSeries(collection.key));
  showCompletion(item, collection, all);
  return item;
}

let mode = 'collections';
try { if (localStorage.getItem('homeView') === 'books') mode = 'books'; } catch {}
for (const [id, value] of [['modeCollections', 'collections'], ['modeBooks', 'books']]) {
  $(id).onclick = () => {
    mode = value;
    try { localStorage.setItem('homeView', value); } catch {}
    refresh().catch(showError);
  };
}

const seriesPage = createSeriesPage({
  title: $('seriesTitle'), summary: $('seriesSummary'), tiles: $('seriesTiles'),
  missingButton: $('btnMissing'), scanButton: $('btnSeriesScan'), status: $('seriesStatus'),
  list: $('seriesList'), openBook: (book) => openEditor(book), scan: (target) => openScan(target),
  join: async (id, changes) => {
    await updateBook(id, (current) => ({ ...current, ...changes }));
    await refresh();
    status('Livre rangé dans la collection');
  }
});

const openSeries = (key) => views.show('series', key);

// Le bouton « Découvrir » porte le nom de l'auteur ; il ouvre sa page.
async function authorButton(button, book, isCurrent) {
  button.hidden = true;
  if (!book || book.isDraft) return;
  const { author } = await identify(book, await getBooks());
  const name = author ? fullName(author) : book.author;
  if (!authorKey(name) || !isCurrent()) return;
  button.textContent = 'Découvrir ' + name + ' ›';
  button.onclick = () => {
    if ($('editor').open) $('editor').close();
    views.show('author', book.id);
  };
  button.hidden = false;
}

async function enterScreen(name, arg) {
  if (name === 'series') {
    const books = await ensureSuggestions(await getBooks());
    seriesPage.open(arg, books);
    const example = books.find((b) => b.author && collectionOf(b)?.key === arg);
    await authorButton($('btnSeriesAuthor'), example,
      () => views.current() === 'series');
  } else if (name === 'author') {
    if (!await authorPage.open(arg, await getBooks())) views.show('home');
  }
}

const authorPage = createAuthorPage({
  title: $('authorTitle'), alias: $('authorAlias'), ownedList: $('authorOwned'),
  wishSection: $('wishSection'), wishList: $('authorWishes'), status: $('authorStatus'),
  foundList: $('authorFound'), hiddenBox: $('hiddenBox'), hiddenSummary: $('hiddenSummary'),
  hiddenList: $('authorHidden'), refreshButton: $('btnAuthorRefresh'),
  openBook: (book) => openEditor(book), openCollection: openSeries
});
$('btnAuthorBack').onclick = () => views.back();
$('btnSeriesBack').onclick = () => views.back();

// Enregistre un ISBN, sauf s'il est déjà dans la liste.
async function addIsbn(isbn) {
  const existing = await findByIsbn(isbn);
  if (existing.length) {
    signal('duplicate');
    session.unshift({ kind: 'duplicate', isbn, id: existing[0].id });
    showSession().catch(showError);
    status('Déjà dans la liste : ' + describe(existing[0]));
    offerCopy(isbn);
    if (existing.length === 1) await handleWanted(existing[0]);
    return null;
  }
  const book = newBook({ isbn });
  await saveBook(book);
  signal('success');
  offerJoin(null);
  session.unshift({ kind: 'added', isbn, id: book.id });
  showSession().catch(showError);
  status('Ajouté : ' + isbn);
  offerCopy(null);
  await refresh();
  queueLookups();
  return book;
}

function showError(e) {
  signal('error');
  status('Erreur : ' + e.message);
}

const torch = createTorch({ button: $('btnTorch'), note: $('torchNote'), video: $('video') });

function stopCamera() {
  cameraTurn++;
  torch.reset();
  stopScanner();
  $('video').hidden = true;
}

const resumeCamera = () => {
  if (views.current() === 'scan' && !$('manualBox').open && !$('editor').open) startCamera();
};
const reader = createReader({ button: $('btnRead'), panel: $('readPanel'), screen: $('viewScan') }, {
  onAim: () => {
    pauseDetection(true);
    status('Lecture d\'un ISBN imprimé');
    if ($('manualBox').open) $('manualBox').open = false; // la caméra repart avec le volet fermé
    else if (!$('video').srcObject) startCamera();
  },
  grab: grabFrame,
  onShot: () => stopCamera(),
  onDone: () => { pauseDetection(false); resumeCamera(); status('Place le code-barres dans le cadre'); },
  onChoose: (isbn) => {
    pauseDetection(false);
    addIsbn(isbn).catch(showError).finally(resumeCamera);
  },
  onError: showError
});

// Ferme l'écran de scan s'il est ouvert, et revient à l'écran d'où il a été lancé.
function stopScan() {
  stopCamera();
  if (views.current() === 'scan') views.back();
}

const views = createViews({
  screens: { home: $('viewHome'), series: $('viewSeries'), author: $('viewAuthor'), settings: $('viewSettings'), scan: $('viewScan') },
  nav: $('nav'), buttons: { home: $('navHome'), settings: $('navSettings') },
  onLeave: (name) => {
    if (name !== 'scan') return;
    reader.clear();
    pauseDetection(false);
    stopCamera();
  },
  onEnter: (name, arg) => { enterScreen(name, arg).catch(showError); }
});

let cameraTurn = 0;

let wanted = null; // la collection (et le tome) visés quand le scan part de sa page
const wantedLabel = () => (!wanted ? '' : '« ' + wanted.name + ' »' + (wanted.number ? ', tome ' + wanted.number : ''));

async function startCamera() {
  const turn = ++cameraTurn;
  $('camera').hidden = false;
  $('video').hidden = false;
  status((wanted ? wantedLabel() + ' : place' : 'Place') + ' le code-barres dans le cadre');
  try {
    await startScanner($('video'), async (raw) => {
      const isbn = toIsbn13(raw);
      if (!isbn) { signal('error'); status('Pas un ISBN : ' + raw); return; }
      try { await addIsbn(isbn); } catch (e) { showError(e); }
    }, (e) => { stopCamera(); showError(e); });
    if (!$('video').hidden && views.current() === 'scan') torch.attach();
    else stopCamera(); // la saisie a été ouverte pendant le démarrage
  } catch (e) {
    if (turn !== cameraTurn) return;
    // L'écran reste ouvert pour permettre la saisie à la main.
    stopCamera();
    $('manualBox').open = true;
    showError(e);
  }
}

function openScan(target = null) {
  wanted = target;
  offerJoin(null);
  unlockAudio();
  session = [];
  offerCopy(null);
  $('manualBox').open = false;
  $('manualIsbn').value = '';
  views.show('scan');
  showSession().catch(showError);
  startCamera();
}
$('btnStart').onclick = () => openScan();

// Saisie à la main : la caméra est coupée. Elle repart quand on referme la saisie.
let manualShown = false;
$('manualBox').addEventListener('toggle', () => {
  const open = $('manualBox').open;
  if (open === manualShown) return;
  manualShown = open;
  if (open) {
    reader.clear();
    pauseDetection(false);
  }
  if (views.current() !== 'scan') return;
  if (open) {
    stopCamera();
    $('camera').hidden = true;
    $('manualIsbn').focus();
  } else {
    startCamera();
  }
});
// Au retour d'une fiche, la caméra repart si l'on était en train de scanner.
$('editor').addEventListener('close', () => {
  if (views.current() === 'scan' && !$('manualBox').open) startCamera();
});
$('btnStop').onclick = () => { stopScan(); status('Scan terminé'); };
document.addEventListener('visibilitychange', () => { if (document.hidden) stopScan(); });

$('btnResumeScan').onclick = () => {
  $('manualIsbn').blur(); // referme le clavier
  $('manualBox').open = false; // la caméra repart
};

$('btnIsbnX').onclick = () => {
  const input = $('manualIsbn');
  input.value = input.value.replace(/[xX\s-]+$/, '') + 'X';
  input.focus();
};

$('manualForm').onsubmit = async (event) => {
  event.preventDefault();
  unlockAudio();
  const isbn = toIsbn13($('manualIsbn').value);
  if (!isbn) { signal('error'); status('ISBN invalide : vérifie la saisie'); return; }
  try {
    // On reste sur la saisie pour enchaîner avec le livre suivant.
    await addIsbn(isbn);
    $('manualIsbn').value = '';
    $('manualIsbn').focus();
  } catch (e) { showError(e); }
};

$('btnCopy').onclick = async () => {
  const isbn = duplicateIsbn;
  if (!isbn) return;
  offerCopy(null);
  try {
    const [first] = await findByIsbn(isbn);
    const { id, addedAt, updatedAt, signed, signedNote, customCover, customCoverNote, photo,
      ...fields } = first ?? { isbn };
    await saveBook(newBook(fields));
    status('2e exemplaire ou suivant ajouté');
    await refresh();
    await showSession();
    queueLookups();
  } catch (e) { showError(e); }
};

const inputs = () => [...form.querySelectorAll('input[name]')];
const read = (input) => (input.type === 'checkbox' ? input.checked : input.value.trim());
function write(input, value) {
  if (input.type === 'checkbox') input.checked = Boolean(value);
  else input.value = value ?? '';
}
let shown = {};     // valeurs affichées à l'ouverture, pour repérer tes modifications
let notices = [];

async function showNotices(book) {
  const cache = book.isbn ? await getLookup(book.isbn) : null;
  if (editing?.id !== book.id) return;
  notices = cache?.bnf?.notices ?? [];
  $('noticeRow').hidden = notices.length < 2;
  $('noticeSelect').replaceChildren(...notices.map((n, i) => new Option(
    [n.title, n.volume, n.publisher, n.year].filter(Boolean).join(' · '), i)));
}

function renderCover() {
  const visible = showCover($('coverLarge'), editing, true);
  $('btnZoom').hidden = !visible;
  const placeholder = $('heroPlaceholder');
  placeholder.textContent = editing.title || 'Sans titre';
  placeholder.style.background = coverColor(editing);
  const choice = editing.coverChoice;
  $('coverInfo').textContent = editing.photo ? 'Ta photo'
    : choice ? 'Ton choix. Source : ' + (choice.source === 'BnF' ? 'Bibliothèque nationale de France' : choice.source) +
      ', récupérée le ' + new Date(choice.date).toLocaleDateString('fr-FR')
    : !editing.coverUrl ? 'Pas d\'image proposée'
    : editing.coverHidden ? 'Image proposée masquée'
    : editing.coverUrl.startsWith('https://openapi.bnf.fr/')
      ? 'Image proposée. Source : Bibliothèque nationale de France' + (editing.coverDate
        ? ', récupérée le ' + new Date(editing.coverDate).toLocaleDateString('fr-FR') : '')
      : 'Image proposée par Open Library : elle peut venir d\'une autre édition';
  $('btnDropChoice').hidden = Boolean(editing.photo) || !choice;
  $('btnPhoto').textContent = editing.photo ? 'Reprendre la photo' : 'Photographier ma couverture';
  $('btnRemovePhoto').hidden = !editing.photo;
  $('btnHideCover').hidden = Boolean(editing.photo || choice) || !editing.coverUrl;
  $('btnHideCover').textContent = editing.coverHidden
    ? 'Réafficher l\'image proposée' : 'Masquer l\'image proposée';
}

// La couverture est enregistrée tout de suite. Pour un nouveau livre sans ISBN,
// elle l'est en même temps que la fiche.
async function changeCover(target, changes) {
  if (target.isDraft) {
    Object.assign(target, changes);
  } else {
    const saved = await updateBook(target.id, (current) => ({ ...current, ...changes }));
    if (!saved) return;
    if (editing.id === saved.id) editing = saved;
    await refresh();
  }
  if (editing.id === target.id) renderCover();
}

const coverError = (e) => { $('editError').textContent = 'Erreur : ' + e.message; };

$('btnPhoto').onclick = () => $('photoInput').click();
$('btnGallery').onclick = () => $('galleryInput').click();
$('photoInput').onchange = $('galleryInput').onchange = async (event) => {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file) return;
  const target = editing;
  try {
    await changeCover(target, { photo: await shrinkPhoto(file) });
    $('editError').textContent = '';
  } catch (e) { coverError(e); }
};

let search = 0;       // ignore les réponses d'une recherche abandonnée
let candidate = null;

function addCandidate(item) {
  const button = document.createElement('button');
  button.type = 'button';
  const img = document.createElement('img');
  const label = document.createElement('small');
  img.alt = 'Couverture proposée';
  label.textContent = item.source + ' · ' + item.detail;
  button.hidden = true;
  // La proposition n'apparaît que si l'image existe vraiment.
  img.onload = () => { if (img.naturalWidth > 20) button.hidden = false; else button.remove(); };
  img.onerror = () => button.remove();
  img.src = item.url;
  button.append(img, label);
  button.onclick = () => {
    candidate = item;
    $('previewImg').src = img.src;
    $('previewInfo').textContent = label.textContent;
    $('preview').showModal();
  };
  $('candidates').append(button);
}

$('btnSearchCovers').onclick = async () => {
  const current = ++search;
  // On cherche avec ce qui est affiché dans la fiche.
  const book = { ...editing };
  for (const name of ['title', 'author', 'publisher']) book[name] = form.elements[name].value.trim();
  book.isbn = toIsbn13(form.elements.isbn.value) ?? '';
  if (!book.isbn && !book.title) { $('editError').textContent = 'Saisis un titre ou un ISBN'; return; }
  const collection = collectionOf(book);
  if (collection) {
    const mates = (await getBooks()).filter((b) => b.id !== book.id && collectionOf(b)?.key === collection.key);
    book.seriesPublisher = mainPublisher(mates);
  }
  $('candidates').replaceChildren();
  $('chooserStatus').textContent = 'Recherche en cours...';
  $('chooser').showModal();
  const done = 'Recherche terminée. Vérifie que l\'image correspond à ton édition. ' +
    'Si rien ne convient, prends une photo.';
  try {
    await searchCovers(book, (list) => { if (current === search) list.forEach(addCandidate); });
    if (current === search) $('chooserStatus').textContent = done;
  } catch (e) {
    if (current === search) {
      $('chooserStatus').textContent = 'Recherche incomplète (' + e.message + '). Réessaie plus tard.';
    }
  }
};
$('chooser').onclose = () => { search++; };
$('btnChooserClose').onclick = () => $('chooser').close();
$('btnPreviewClose').onclick = () => $('preview').close();
$('btnChoose').onclick = async () => {
  if (editing.photo && !confirm('Ta photo sera retirée et remplacée par cette image. Continuer ?')) return;
  const coverChoice = { url: candidate.url, source: candidate.source, date: new Date().toISOString() };
  try {
    await changeCover(editing, { coverChoice, photo: null });
    $('preview').close();
    $('chooser').close();
  } catch (e) { $('previewInfo').textContent = 'Erreur : ' + e.message; }
};
$('btnDropChoice').onclick = () => changeCover(editing, { coverChoice: null }).catch(coverError);

$('btnRemovePhoto').onclick = () => {
  if (confirm('Retirer ta photo ? Elle sera supprimée de l\'appli.')) {
    changeCover(editing, { photo: null }).catch(coverError);
  }
};
$('btnHideCover').onclick = () =>
  changeCover(editing, { coverHidden: !editing.coverHidden }).catch(coverError);

$('btnZoom').onclick = () => {
  showCover($('viewerImg'), editing, true);
  $('viewer').showModal();
};
$('btnViewerClose').onclick = () => $('viewer').close();

// Remarques d'après les fiches enregistrées.
async function showRelations(book) {
  const found = findRelations(await getBooks()).get(book.id) ?? [];
  if (editing?.id !== book.id) return;
  $('relations').replaceChildren(...found.map((text) => {
    const li = document.createElement('li');
    li.textContent = text;
    return li;
  }));
}

function checkContains() {
  $('containsInfo').textContent = parseContains(form.elements.contains.value).unread
    ? 'Ton texte libre est gardé. Seuls les tomes choisis ou numérotés sont comparés.' : '';
}

const picker = createTomePicker({
  details: $('tomePicker'), info: $('pickInfo'), field: form.elements.contains, select: $('pickSeries'), otherRow: $('otherSeriesRow'),
  otherInput: $('otherSeries'), box: $('tomes'), moreButton: $('btnMoreTomes'),
  onChange: checkContains
});
form.elements.contains.oninput = () => { checkContains(); picker.render(); };

const classBox = createClassBox({
  summary: $('classSummary'), info: $('classInfo'), select: $('catSelect'), box: $('genreBoxes'),
  other: $('genreOther'), seriesRow: $('classSeriesRow'), seriesCheck: $('classSeries'),
  seriesText: $('classSeriesText'), resetButton: $('btnClassAuto')
});

const setMode = (edit) => $('editor').classList.toggle('editing', edit);
$('btnEdit').onclick = () => setMode(true);

async function showSheet(book) {
  const books = await ensureSuggestions(await getBooks());
  const current = books.find((b) => b.id === book.id) ?? book;
  if (editing?.id !== book.id) return;
  renderSheet({ title: $('sheetTitle'), sub: $('sheetSub'), chips: $('sheetChips'), info: $('sheetInfo') },
    current, classifyAll(books).get(current.id));
}

async function loadClass(book) {
  const books = await ensureSuggestions(await getBooks());
  const current = books.find((b) => b.id === book.id) ?? book;
  if (editing?.id === book.id) classBox.load(books, current);
}

async function loadPicker(book) {
  const books = await getBooks();
  if (editing?.id === book.id) picker.load(books, book);
}

function openEditor(book) {
  stopCamera(); // l'écran de scan reste en place derrière la fiche
  editing = book;
  for (const input of inputs()) {
    write(input, book[input.name]);
    shown[input.name] = read(input);
  }
  $('editError').textContent = '';
  $('btnDelete').hidden = book.isDraft === true;
  $('btnRetry').hidden = book.isDraft === true || !book.isbn;
  $('noticeRow').hidden = true;
  notices = [];
  checkContains();
  picker.reset();
  classBox.reset();
  $('classBox').open = false;
  loadClass(book).catch(showError);
  loadPicker(book).catch(showError);
  $('relations').replaceChildren();
  showRelations(book).catch(showError);
  renderCover();
  showSheet(book).catch(showError);
  authorButton($('btnBookAuthor'), book, () => editing?.id === book.id).catch(showError);
  // Un livre à saisir s'ouvre directement en modification.
  setMode(book.isDraft === true || (book.lookup === 'notfound' && !book.title));
  $('editor').showModal();
  $('editor').scrollTop = 0;
  showNotices(book).catch(showError);
}

// La recherche s'est terminée alors que la fiche est ouverte :
// on complète les champs que tu n'as pas touchés.
function updateOpenEditor(book) {
  if (!$('editor').open || editing?.id !== book.id) return;
  for (const input of inputs()) {
    if (read(input) === shown[input.name]) {
      write(input, book[input.name]);
      shown[input.name] = read(input);
    }
  }
  const lookupArrived = !editing.lookup && book.lookup;
  editing = book;
  // La notice vient d'arriver : on peut maintenant reconnaître le contenu.
  if (lookupArrived) {
    authorButton($('btnBookAuthor'), book, () => editing?.id === book.id).catch(showError);
    picker.reset();
    loadPicker(book).catch(showError);
    classBox.reset();
    loadClass(book).catch(showError);
  }
  renderCover();
  showSheet(book).catch(showError);
  showRelations(book).catch(showError);
  showNotices(book).catch(showError);
}

// Choisir une autre notice remplace les champs bibliographiques.
$('noticeSelect').onchange = () => {
  const notice = notices[$('noticeSelect').value];
  for (const [key, value] of Object.entries(notice)) form.elements[key].value = value;
};

$('btnRetry').onclick = async () => {
  try {
    await retryLookup(editing);
    $('editor').close();
    status('Recherche relancée');
    await refresh();
  } catch (e) { $('editError').textContent = 'Erreur : ' + e.message; }
};

$('btnNoIsbn').onclick = () => openEditor({ ...newBook(), isDraft: true });
$('btnCancel').onclick = () => $('editor').close();
form.onsubmit = (event) => { event.preventDefault(); $('btnSave').click(); };

$('btnSave').onclick = async () => {
  const fields = Object.fromEntries(inputs().map((i) => [i.name, read(i)]));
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
  const isbnChanged = fields.isbn !== book.isbn;
  // Seuls les champs modifiés sont écrits, pour ne pas effacer ce que la recherche a rempli.
  const changes = Object.fromEntries(Object.entries(fields).filter(([k, v]) => v !== shown[k]));
  // Après une reconnaissance validée, tes cases ne sont plus recochées d'office.
  if (picker.wasFilledAuto()) changes.tomesChecked = true;
  if (isbnChanged || isDraft) Object.assign(changes, { isbn: fields.isbn, lookup: '', auto: null });
  // L'image proposée allait avec l'ancien ISBN.
  if (isbnChanged && !isDraft) Object.assign(changes, { coverUrl: '', coverDate: '' });
  const classing = classBox.result();
  Object.assign(changes, classing.changes);
  try {
    const twins = fields.isbn && isbnChanged
      ? (await findByIsbn(fields.isbn)).filter((b) => b.id !== book.id) : [];
    if (twins.length) {
      if (!confirm('Cet ISBN est déjà dans la liste :\n' + twins.map(describe).join('\n') +
        '\n\nEnregistrer quand même ?')) return;
    }
    if (isDraft) await saveBook({ ...book, ...changes });
    else await updateBook(book.id, (current) => ({ ...current, ...changes }));
    if (classing.others.length) {
      const differs = classing.others.some((b) => b.classChosen &&
        (b.category !== changes.category || b.genres !== changes.genres));
      const replace = !differs ||
        confirm('Certains livres de la série ont déjà un autre classement choisi. Le remplacer ?');
      const { category, genres } = changes;
      // Si tu refuses, les livres déjà classés par toi restent tels quels.
      for (const other of classing.others.filter((b) => replace || !b.classChosen)) {
        await updateBook(other.id, (current) => ({ ...current, category, genres, classChosen: true }));
      }
    }
    $('editor').close();
    status('Livre enregistré');
    await refresh();
    queueLookups();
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

try { $('sort').value = localStorage.getItem('sort') || 'recent'; } catch {}
if (!$('sort').value) $('sort').value = 'recent';
$('searchText').oninput = () => refresh().catch(showError);
for (const id of ['filterSeries', 'filterPublisher', 'filterCategory', 'filterGenre', 'filterFlag']) {
  $(id).onchange = () => refresh().catch(showError);
}
$('sort').onchange = () => {
  try { localStorage.setItem('sort', $('sort').value); } catch {}
  refresh().catch(showError);
};
$('btnReset').onclick = () => {
  for (const id of ['searchText', 'filterSeries', 'filterPublisher', 'filterCategory', 'filterGenre', 'filterFlag']) $(id).value = '';
  refresh().catch(showError);
};

function showLastBackup() {
  let date = null;
  try { date = localStorage.getItem('lastBackup'); } catch {}
  $('lastBackup').textContent = date
    ? 'Dernière sauvegarde lancée le ' + new Date(date).toLocaleString('fr-FR')
    : 'Aucune sauvegarde pour le moment';
}
showLastBackup();
setupInstall({ button: $('btnInstall'), offline: $('offline'), state: $('offlineState') });

const backupStatus = (msg) => { $('backupStatus').textContent = msg; };

$('btnBackup').onclick = async () => {
  try {
    backupStatus('Préparation...');
    const { blob, count, photos } = await makeBackup();
    download(blob, 'inventaire-sauvegarde', 'json');
    try { localStorage.setItem('lastBackup', new Date().toISOString()); } catch {}
    showLastBackup();
    backupStatus(count + ' livre(s) et ' + photos + ' photo(s), ' +
      (blob.size / 1048576).toFixed(1) + ' Mo. Vérifie le fichier dans tes téléchargements.');
  } catch (e) { backupStatus('Erreur : ' + e.message); }
};

$('btnCsv').onclick = async () => {
  try {
    download(await makeCsv(), 'inventaire', 'csv');
    backupStatus('Export CSV lancé (sans les photos, ne sert pas à restaurer)');
  } catch (e) { backupStatus('Erreur : ' + e.message); }
};

$('btnRestore').onclick = () => $('restoreInput').click();
$('restoreInput').onchange = async () => {
  const [file] = $('restoreInput').files;
  $('restoreInput').value = '';
  if (!file) return;
  stopScan();
  try {
    backupStatus('Lecture du fichier...');
    const backup = await readBackup(file);
    const summary = 'Sauvegarde du ' + new Date(backup.exportedAt).toLocaleString('fr-FR') +
      '\n' + backup.total + ' livre(s), dont ' + backup.photos + ' avec photo' +
      '\n' + backup.missing + ' absent(s) de l\'appli à ajouter';
    if (!backup.missing) {
      await applyBackup(backup);
      backupStatus('Rien à ajouter : ces livres sont déjà là. Aucun livre modifié.');
      return;
    }
    const warning = backup.sameIsbn
      ? '\n\nAttention : ' + backup.sameIsbn + ' ont un ISBN déjà présent. Ils apparaîtront en double.'
      : '';
    if (!confirm(summary + warning + '\n\nLes livres présents ne seront pas modifiés. Restaurer ?')) {
      backupStatus('Restauration annulée');
      return;
    }
    const added = await applyBackup(backup);
    backupStatus(added + ' livre(s) restauré(s)');
    await refresh();
    queueLookups();
  } catch (e) { backupStatus('Restauration impossible : ' + e.message); }
};

// Demande à Chrome de ne pas effacer les données s'il manque de place.
navigator.storage?.persist?.();
refresh()
  .then(() => startLookups(async (book, failed) => {
    if (book) {
      updateOpenEditor(book);
      if (failed) status('Recherche incomplète : nouvel essai plus tard');
    }
    await refresh();
    await showSession();
  }))
  .catch(showError);
