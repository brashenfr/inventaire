// Choix des tomes contenus dans un volume regroupé. La sélection est écrite dans
// le champ « Contient » ; le reste du texte de ce champ est conservé tel quel.
import { parseContains } from './duplicates.js';
import { norm, choices } from './list.js';
import { getCatalogue, detectContents, containedNote, authorKey, ownCollection } from './series.js';

const OTHER = '__autre__';
const FIRST_COUNT = 20;
const MORE = 10;

export function createTomePicker({ details, info, field, select, otherRow, otherInput, box, moreButton, onChange }) {
  let books = [];
  let book = null;
  let extra = 0;
  let session = 0;            // change à chaque fiche ouverte
  let filledAuto = false;
  const catalogues = new Map(); // série -> tomes connus, pour la fiche ouverte

  const seriesName = () => {
    if (select.value === OTHER) return otherInput.value.trim().replace(/;/g, ' ');
    return select.value ? select.selectedOptions[0].dataset.name : '';
  };
  const segments = () => field.value.split(/[;\n]/).map((s) => s.trim()).filter(Boolean);
  // Un morceau de texte appartient à la série s'il ne contient qu'elle, avec des numéros.
  const belongs = (segment, key) => parseContains(segment).parts[0]?.series === key;
  const selected = (key) => new Set(parseContains(field.value).parts
    .filter((p) => p.series === key).flatMap((p) => [...p.volumes].map(Number)));

  function write(name, numbers) {
    const key = norm(name);
    const kept = segments().filter((s) => !belongs(s, key));
    if (numbers.size) kept.push(name + ' ' + [...numbers].sort((a, b) => a - b).join(', '));
    field.value = kept.join(' ; ');
    onChange();
  }

  function render() {
    const name = seriesName();
    const key = norm(name);
    otherRow.hidden = select.value !== OTHER;
    if (!key) { box.replaceChildren(); moreButton.hidden = true; return; }
    const checked = selected(key);
    const known = catalogues.get(key) ?? {};
    const owned = new Map();
    for (const other of books) {
      if (other.id !== book.id && norm(other.series) === key && /^\s*\d+\s*$/.test(other.volume)) {
        owned.set(Number(other.volume), other.title);
      }
    }
    const numbers = [...Object.keys(known).map(Number), ...checked, ...owned.keys()];
    const base = Object.keys(known).length ? Math.max(...numbers) : Math.max(FIRST_COUNT, ...numbers);
    const rows = [];
    for (let n = 1; n <= Math.min(base + extra, 300); n++) {
      const label = document.createElement('label');
      const input = document.createElement('input'); // sans nom : ce n'est pas un champ de la fiche
      input.type = 'checkbox';
      input.checked = checked.has(n);
      input.onchange = () => {
        const now = selected(key);
        if (input.checked) now.add(n); else now.delete(n);
        write(name, now);
      };
      const title = owned.get(n) || known[n]?.title;
      label.append(input, ' Tome ' + n + (title ? ' : ' + title : '') +
        (owned.has(n) ? ' (dans ta liste)' : ''));
      rows.push(label);
    }
    box.replaceChildren(...rows);
    moreButton.hidden = false;
  }

  // Va chercher les titres de la série affichée, seulement si la liste est dépliée.
  async function loadTitles() {
    const name = seriesName();
    const key = norm(name);
    if (!details.open || !key || catalogues.has(key)) return;
    const turn = session;
    info.textContent = 'Recherche des titres à la BnF...';
    try {
      const volumes = await getCatalogue(name, book.author);
      if (turn !== session) return;
      catalogues.set(key, volumes);
      if (!filledAuto) info.textContent = Object.keys(volumes).length
        ? 'Titres d\'après le catalogue de la BnF.'
        : 'La BnF ne donne pas la liste des tomes de cette série : coche les numéros.';
      render();
    } catch {
      if (turn === session) info.textContent = 'Titres indisponibles pour le moment : tu peux cocher les numéros.';
    }
  }

  // Remplit le menu : uniquement les séries qui ont un rapport avec ce livre.
  function fillMenu(detected) {
    const inventory = new Map(choices(books, 'series'));
    const related = new Map();
    if (detected) related.set(norm(detected), detected);
    else {
      for (const part of parseContains(field.value).parts) {
        related.set(part.series, inventory.get(part.series) ?? part.name);
      }
    }
    if (!related.size) {
      // Rien de connu : on propose seulement les séries du même auteur.
      const author = authorKey(book.author);
      const sameAuthor = books.filter((b) => !author || authorKey(b.author) === author);
      for (const [key, label] of choices(sameAuthor, 'series')) {
        if (key !== ownCollection(book)) related.set(key, label);
      }
    }
    const options = [...related].map(([key, label]) => {
      const option = new Option(label, key);
      option.dataset.name = label;
      return option;
    });
    select.replaceChildren(new Option('Choisir une série', ''), ...options,
      new Option('Autre série...', OTHER));
    select.value = related.size === 1 ? [...related.keys()][0] : '';
  }

  async function detect() {
    const turn = session;
    const mayFill = !book.tomesChecked && !parseContains(field.value).parts.length;
    if (!mayFill) return;
    const note = await containedNote(book.isbn);
    if (turn !== session) return;
    if (note) {
      details.open = true;
      info.textContent = 'Ce volume en réunit plusieurs : recherche de la série...';
    }
    try {
      const found = await detectContents({ ...book, contains: field.value }, books);
      if (turn !== session) return;
      // Tu as coché quelque chose pendant la recherche : on n'y touche pas.
      if (!found || parseContains(field.value).parts.length) {
        if (note) info.textContent = 'Série non reconnue automatiquement : choisis-la ci-dessus.';
        return;
      }
      catalogues.set(norm(found.name), await getCatalogue(found.name, book.author));
      if (turn !== session) return;
      fillMenu(found.name);
      write(found.name, found.numbers);
      filledAuto = true;
      details.open = true;
      info.textContent = 'Coché automatiquement d\'après ' +
        (found.fromNote ? 'la notice BnF' : 'ton texte et les titres connus') +
        '. Vérifie, puis touche Enregistrer.';
      render();
    } catch {
      if (turn === session && note) {
        info.textContent = 'Reconnaissance impossible pour le moment : rouvre la fiche plus tard.';
      }
    }
  }

  select.onchange = () => { extra = 0; info.textContent = ''; render(); loadTitles(); };
  otherInput.oninput = render;
  otherInput.onchange = loadTitles;
  details.ontoggle = loadTitles;
  moreButton.onclick = () => { extra += MORE; render(); };

  return {
    render,
    wasFilledAuto: () => filledAuto,
    reset() {
      session++;
      book = null;
      filledAuto = false;
      catalogues.clear();
      details.open = false;
      info.textContent = '';
      select.replaceChildren();
      box.replaceChildren();
      otherInput.value = '';
      otherRow.hidden = moreButton.hidden = true;
    },
    async load(allBooks, current) {
      books = allBooks;
      book = current;
      extra = 0;
      fillMenu();
      render();
      await detect();
      loadTitles();
    }
  };
}
