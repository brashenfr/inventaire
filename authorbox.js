// La rubrique « Du même auteur » de la fiche.
import { authorOfIsbn, fullName, savedAuthor, loadAuthor, ownedBy } from './author.js';
import { authorKey } from './series.js';
import { getBooks } from './db.js';
import { norm } from './list.js';
import { titleOf } from './design.js';

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function list(items) {
  const ul = element('ul');
  ul.append(...items);
  return ul;
}

function bnfName(name, owned) {
  const sagaNames = new Set(owned.map((b) => norm(b.series)).filter(Boolean));
  const titles = new Set(owned.map((b) => norm(b.title)).filter(Boolean));
  const mine = (title) => titles.has(norm(title));
  const section = element('section');
  section.append(element('h4', 'Sous le nom de ' + fullName(name)));
  if (!name.sagas.length && !name.others.length) {
    section.append(element('p', 'Aucun livre en français trouvé à la BnF.'));
  }
  for (const saga of name.sagas) {
    const started = sagaNames.has(norm(saga.name)) || saga.volumes.some(([, title]) => mine(title));
    const box = element('details', undefined, 'saga');
    const summary = element('summary', saga.name);
    if (started) summary.append(element('span', 'Tu en as', 'owned'));
    box.append(summary, saga.volumes.length
      ? list(saga.volumes.map(([n, title]) =>
        element('li', 'Tome ' + n + ' : ' + title + (mine(title) ? ' (dans ta liste)' : ''))))
      : element('p', 'La BnF ne détaille pas les tomes ici.'));
    section.append(box);
  }
  if (name.others.length) {
    const box = element('details', undefined, 'saga');
    box.append(element('summary', 'Autres titres (' + name.others.length + ')'),
      list(name.others.map((title) => element('li', title + (mine(title) ? ' (dans ta liste)' : '')))));
    section.append(box);
  }
  if (name.partial) section.append(element('p', 'Liste partielle : seules les 600 premières notices sont lues.'));
  return section;
}

export function createAuthorBox({ details, ownedList, status, results, refreshButton, openBook }) {
  let turn = 0;     // ignore les réponses d'une fiche déjà refermée
  let current = null;
  let author = null;
  let books = [];
  let ids = new Map();

  function showOwned(names) {
    const owned = ownedBy(books, current, names, ids);
    ownedList.replaceChildren(...owned.map((book) => {
      const button = element('button', titleOf(book) +
        (book.series && book.volume ? ' (' + book.series + ', tome ' + book.volume + ')' : ''));
      button.type = 'button';
      button.onclick = () => openBook(book);
      const li = element('li');
      li.append(button);
      return li;
    }));
    if (!owned.length) ownedList.replaceChildren(element('li', 'Aucun autre livre pour le moment.'));
  }

  const baseNames = () => [{ id: author?.id, name: author ? fullName(author) : current.author },
    { name: current.author }];

  function showResult(result) {
    const names = result.names.map((n) => ({ id: n.id, name: fullName(n) }));
    showOwned([...names, { name: current.author }]);
    // « Tu en as » compte aussi le livre ouvert.
    const mine = [current, ...ownedBy(books, current, names, ids)];
    results.replaceChildren(...result.names.map((name) => bnfName(name, mine)));
    status.textContent = 'Source : BnF, le ' + new Date(result.date).toLocaleDateString('fr-FR') +
      '. La liste peut être incomplète ou contenir des doublons.';
    refreshButton.hidden = false;
  }

  async function fromBnf(refresh) {
    const mine = turn;
    refreshButton.hidden = true;
    status.textContent = 'Recherche à la BnF, quelques secondes...';
    try {
      const result = await loadAuthor(author, refresh);
      if (mine === turn) showResult(result);
    } catch (e) {
      if (mine !== turn) return;
      status.textContent = navigator.onLine
        ? 'La BnF ne répond pas pour le moment. Touche « Actualiser » pour réessayer.'
        : 'Hors connexion : réessaie avec le réseau.';
      refreshButton.hidden = false;
    }
  }

  async function open() {
    const mine = turn;
    if (!author) {
      status.textContent = 'Pas d\'identifiant BnF pour ce livre : seuls tes livres au même nom d\'auteur sont affichés.';
      return;
    }
    if (results.childElementCount) return;
    const saved = await savedAuthor(author.id);
    if (mine !== turn) return;
    if (saved) showResult(saved);
    else await fromBnf(false);
  }

  details.ontoggle = () => { if (details.open && current) open(); };
  refreshButton.onclick = () => fromBnf(true);

  return {
    async load(book) {
      const mine = ++turn;
      current = null;
      details.open = false;
      details.hidden = true;
      ownedList.replaceChildren();
      results.replaceChildren();
      status.textContent = '';
      refreshButton.hidden = true;
      if (book.isDraft) return;
      const all = await getBooks();
      const found = new Map();
      for (const other of all) {
        const identified = await authorOfIsbn(other.isbn);
        if (identified) found.set(other.id, identified);
      }
      if (mine !== turn) return;
      // Sans ISBN : on reprend le numéro d'un de tes livres au même nom, s'il n'y en a qu'un.
      let identified = found.get(book.id);
      if (!identified && authorKey(book.author)) {
        const same = new Map(all.filter((b) => found.has(b.id) && authorKey(b.author) === authorKey(book.author))
          .map((b) => [found.get(b.id).id, found.get(b.id)]));
        if (same.size === 1) [identified] = same.values();
      }
      if (!identified && !authorKey(book.author)) return;
      books = all;
      ids = new Map([...found].map(([id, a]) => [id, a.id]));
      author = identified ?? null;
      current = book;
      showOwned(baseNames());
      details.hidden = false;
    }
  };
}
