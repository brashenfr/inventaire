// La page d'un auteur : ce que tu as, tes envies et ce qui reste à découvrir.
import { identify, fullName, savedAuthor, loadAuthor, ownedBy, withoutSaga, discoveries, wikiOf } from './author.js';
import { discoveryCover, discoverySummary } from './discovery.js';
import { groupLibrary, knownWorks, ownedVolumes } from './collections.js';
import { getChoices, setChoice, choiceOf } from './wishes.js';
import { norm } from './list.js';
import { titleOf } from './design.js';

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, onclick, className) {
  const node = element('button', text, className);
  node.type = 'button';
  node.onclick = onclick;
  return node;
}

export function createAuthorPage(parts) {
  const { title, alias, ownedList, wishSection, wishList, status, foundList,
    hiddenBox, hiddenSummary, hiddenList, refreshButton, openBook, openCollection } = parts;
  let turn = 0;       // ignore les réponses pour une page quittée
  let bookId = '';
  let current = null; // un de tes livres de cet auteur
  let author = null;  // identifié par la BnF, ou null
  let books = [];
  let ids = new Map();
  let result = null;  // réponse BnF
  let choices = new Map();
  const openSummaries = new Set(); // résumés dépliés

  // Tes livres de cet auteur, sous tous ses noms connus.
  function mine() {
    const names = [
      ...(result?.names.map((n) => ({ id: n.id, name: fullName(n) })) ?? []),
      { id: author?.id, name: author ? fullName(author) : current.author },
      { name: current.author }
    ];
    return [current, ...ownedBy(books, current, names, ids)];
  }

  function drawOwned() {
    ownedList.replaceChildren(...groupLibrary(mine()).map(({ book, collection }) => {
      let row;
      if (book) {
        row = button(titleOf(book), () => openBook(book), 'owned-row');
      } else {
        const tomes = ownedVolumes(collection.key, books).size;
        row = button(collection.name, () => openCollection(collection.key), 'owned-row');
        row.append(element('small', 'Saga · ' +
          (tomes ? tomes + ' tome(s) chez toi' : collection.books.length + ' livre(s)') +
          ' · voir les manquants ›'));
      }
      const li = element('li');
      li.append(row);
      return li;
    }));
  }

  async function choose(item, kind) {
    try {
      await setChoice(author.id, item, kind);
      choices = await getChoices(author.id);
      drawFound();
    } catch (e) { status.textContent = 'Choix non enregistré : ' + e.message; }
  }

  function card(item, kind) {
    const li = element('li', undefined, 'found');
    const aliases = item.under.filter((n) => norm(n) !== norm(fullName(author)));
    const heading = element('div', undefined, 'found-head');
    const text = element('div');
    text.append(element('strong', item.title), element('small', [
      item.type === 'saga' ? 'Saga' : 'Livre',
      aliases.length && 'sous le nom de ' + aliases.join(', ')
    ].filter(Boolean).join(' · ')));
    if (item.aliases.length) text.append(element('small', 'Aussi publié sous : ' + item.aliases.join(', ')));
    heading.append(discoveryCover(item), text);
    li.append(heading, discoverySummary(item, wikiOf(result, item), openSummaries));
    if (item.volumes.length) {
      const box = element('details', undefined, 'titles');
      const list = element('ul');
      list.append(...item.volumes.map(([n, name]) => element('li', 'Tome ' + n + ' : ' + name)));
      box.append(element('summary', 'Voir les titres'), list);
      li.append(box);
    }
    const actions = element('div', undefined, 'choices');
    if (kind === 'hidden') {
      actions.append(button('Rétablir', () => choose(item, '')));
    } else {
      const wish = button(kind === 'wish' ? 'Dans tes envies ✓' : 'J\'ai envie',
        () => choose(item, kind === 'wish' ? '' : 'wish'));
      wish.setAttribute('aria-pressed', String(kind === 'wish'));
      actions.append(wish);
      if (!kind) actions.append(button('Ça ne m\'intéresse pas', () => choose(item, 'hidden')));
    }
    li.append(actions);
    return li;
  }

  function drawFound() {
    // Les titres ouverts le restent après un choix.
    const open = new Set([...foundList.querySelectorAll('details.titles[open]')]
      .map((d) => d.parentElement.querySelector('strong').textContent));
    let items = [];
    if (result) {
      const { keys, titles } = knownWorks(mine());
      items = discoveries(withoutSaga(result.names, keys, titles));
    }
  
    const kindOf = (item) => choiceOf(choices, author.id, item);
    const wished = items.filter((i) => kindOf(i) === 'wish');
    const hidden = items.filter((i) => kindOf(i) === 'hidden');
    const rest = items.filter((i) => !kindOf(i));
    wishSection.hidden = !wished.length;
    wishList.replaceChildren(...wished.map((i) => card(i, 'wish')));
    foundList.replaceChildren(...rest.map((i) => card(i, '')));
    hiddenBox.hidden = !hidden.length;
    hiddenSummary.textContent = 'Masqués (' + hidden.length + ')';
    hiddenList.replaceChildren(...hidden.map((i) => card(i, 'hidden')));
    for (const li of foundList.children) {
      if (open.has(li.querySelector('strong').textContent)) li.querySelector('details.titles').open = true;
    }
    if (result && !rest.length) {
      foundList.replaceChildren(element('li', 'Rien d\'autre à proposer pour le moment.'));
    }
  }

  function showResult(found) {
    result = found;
    const aliases = found.names.map(fullName).filter((n) => norm(n) !== norm(fullName(author)));
    alias.textContent = aliases.length ? 'Autres noms : ' + aliases.join(', ') : '';
    status.textContent = 'Source : BnF, le ' + new Date(found.date).toLocaleDateString('fr-FR') +
      '. Liste peut-être incomplète, avec des doublons' +
      (found.names.some((n) => n.partial) ? ' (600 notices lues au plus par nom).' : '.');
    if (found.summariesDone === false) status.textContent += ' Certains résumés Wikipédia manquent : nouvel essai à la prochaine visite.';
    refreshButton.hidden = false;
    drawOwned();
    drawFound();
  }

  async function fromBnf(refresh) {
    const wanted = turn;
    refreshButton.hidden = true;
    status.textContent = 'Recherche des livres et des résumés, quelques secondes...';
    try {
      const found = await loadAuthor(author, refresh);
      if (wanted === turn) showResult(found);
    } catch {
      if (wanted !== turn) return;
      status.textContent = navigator.onLine
        ? 'La BnF ne répond pas pour le moment.' : 'Hors connexion : réessaie avec le réseau.';
      refreshButton.hidden = false;
    }
  }

  refreshButton.onclick = () => fromBnf(true);

  return {
    // « id » : un de tes livres de cet auteur. Renvoie false s'il n'existe plus.
    async open(id, all) {
      const wanted = ++turn;
      bookId = id;
      current = null;
      result = null;
      title.textContent = '';
      alias.textContent = '';
      status.textContent = '';
      for (const list of [ownedList, wishList, foundList, hiddenList]) list.replaceChildren();
      wishSection.hidden = hiddenBox.hidden = refreshButton.hidden = true;
      hiddenBox.open = false;
      const book = all.find((b) => b.id === id);
      if (!book) return false;
      const identified = await identify(book, all);
      if (wanted !== turn) return true;
      current = book;
      books = all;
      ({ ids, author } = identified);
      title.textContent = author ? fullName(author) : book.author;
      drawOwned();
      if (!author) {
        status.textContent = 'Pas d\'identifiant BnF : ajoute l\'ISBN d\'un livre de cet auteur pour avoir des découvertes.';
        return true;
      }
      choices = await getChoices(author.id);
      const saved = await savedAuthor(author.id);
      if (wanted !== turn) return true;
      if (saved) showResult(saved);
      // Liste absente, ou résumés encore à compléter.
      if (!saved || (!saved.summariesDone && navigator.onLine)) fromBnf(false);
      return true;
    },
    // Après une modification de tes livres.
    update(all) {
      books = all;
      if (!current) return true;
      current = all.find((b) => b.id === bookId) ?? null;
      if (!current) return false;
      drawOwned();
      if (author) drawFound();
      return true;
    }
  };
}
