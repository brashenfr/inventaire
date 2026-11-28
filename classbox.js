// Partie « Classement » de la fiche d'un livre.
import { CATEGORIES, GENRES, splitGenres, classifyOne, relatives } from './classify.js';
import { norm } from './list.js';

export function createClassBox({ summary, info, select, box, other, seriesRow, seriesCheck, seriesText, resetButton }) {
  let book = null;
  let books = [];
  let others = [];
  let changed = false;
  let backToAuto = false;

  const checkedGenres = () => {
    const found = new Map();
    for (const input of box.querySelectorAll('input:checked')) found.set(norm(input.value), input.value);
    for (const genre of splitGenres(other.value)) if (!found.has(norm(genre))) found.set(norm(genre), genre);
    return [...found.values()];
  };

  function showSummary() {
    const text = [select.value, ...checkedGenres()].filter(Boolean).join(' · ');
    summary.textContent = 'Classement : ' + (text || 'à choisir');
  }

  function display(value) {
    // Les catégories et genres que tu as ajoutés restent proposés.
    const categories = new Set([...CATEGORIES, ...books.map((b) => b.classChosen && b.category), value.category]);
    select.replaceChildren(new Option('Non classé', ''),
      ...[...categories].filter(Boolean).map((c) => new Option(c, c)));
    select.value = value.category;
    const genres = new Map();
    for (const genre of [...GENRES,
      ...books.flatMap((b) => (b.classChosen ? splitGenres(b.genres) : [])), ...value.genres]) {
      if (!genres.has(norm(genre))) genres.set(norm(genre), genre);
    }
    const checked = new Set(value.genres.map(norm));
    box.replaceChildren(...[...genres].map(([key, genre]) => {
      const label = document.createElement('label');
      const input = document.createElement('input'); // sans nom : lu à part
      input.type = 'checkbox';
      input.value = genre;
      input.checked = checked.has(key);
      input.onchange = touched;
      label.append(input, ' ' + genre);
      return label;
    }));
    other.value = '';
    info.textContent = value.source === 'ton choix' ? 'Ton choix.'
      : value.source ? 'Proposé d\'après ' + value.source + '. Tu peux le modifier.'
      : 'Les bases ne donnent pas de classement : à toi de choisir.';
    resetButton.hidden = !book.classChosen;
    showSummary();
  }

  function touched() {
    changed = true;
    backToAuto = false;
    info.textContent = 'Ton choix sera gardé après « Enregistrer ».';
    showSummary();
  }

  select.onchange = touched;
  other.oninput = touched;
  resetButton.onclick = () => {
    display(classifyOne({ ...book, classChosen: false }, books));
    backToAuto = true;
    changed = false;
    seriesCheck.checked = false;
    resetButton.hidden = true;
  };

  return {
    reset() {
      book = null;
      books = others = [];
      changed = backToAuto = false;
      seriesCheck.checked = false;
      seriesRow.hidden = resetButton.hidden = true;
      select.replaceChildren();
      box.replaceChildren();
      other.value = info.textContent = '';
      summary.textContent = 'Classement';
    },
    load(allBooks, current) {
      books = allBooks;
      book = current;
      others = relatives(current, allBooks);
      seriesRow.hidden = !others.length;
      seriesText.textContent = ' Appliquer aussi aux ' + others.length + ' autre(s) livre(s) de la série';
      display(classifyOne(current, allBooks));
    },
    // Ce qu'il faut enregistrer pour ce livre, et pour quels autres livres.
    result() {
      if (!book) return { changes: {}, others: [] };
      if (backToAuto && !seriesCheck.checked) {
        return { changes: { classChosen: false, category: '', genres: '' }, others: [] };
      }
      if (!changed && !seriesCheck.checked) return { changes: {}, others: [] };
      return {
        changes: { classChosen: true, category: select.value, genres: checkedGenres().join(', ') },
        others: seriesCheck.checked ? others : []
      };
    }
  };
}
