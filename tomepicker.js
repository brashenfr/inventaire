// Choix des tomes contenus dans un volume regroupé. La sélection est écrite dans
// le champ « Contient » ; le reste du texte de ce champ est conservé tel quel.
import { parseContains } from './duplicates.js';
import { norm, choices } from './list.js';

const OTHER = '__autre__';
const FIRST_COUNT = 20;
const MORE = 10;

export function createTomePicker({ field, select, otherRow, otherInput, box, moreButton, onChange }) {
  let books = [];
  let currentId = '';
  let count = FIRST_COUNT;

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
    moreButton.hidden = !key;
    if (!key) { box.replaceChildren(); return; }
    const checked = selected(key);
    const titles = new Map();
    for (const book of books) {
      if (book.id !== currentId && norm(book.series) === key && /^\s*\d+\s*$/.test(book.volume)) {
        titles.set(Number(book.volume), book.title);
      }
    }
    const last = Math.max(count, ...checked, ...titles.keys());
    const rows = [];
    for (let n = 1; n <= Math.min(last, 300); n++) {
      const label = document.createElement('label');
      const input = document.createElement('input'); // sans nom : ce n'est pas un champ de la fiche
      input.type = 'checkbox';
      input.checked = checked.has(n);
      input.onchange = () => {
        const numbers = selected(key);
        if (input.checked) numbers.add(n); else numbers.delete(n);
        write(name, numbers);
      };
      label.append(input, ' Tome ' + n + (titles.get(n) ? ' : ' + titles.get(n) : ''));
      rows.push(label);
    }
    box.replaceChildren(...rows);
  }

  select.onchange = () => { count = FIRST_COUNT; render(); };
  otherInput.oninput = render;
  moreButton.onclick = () => { count = box.children.length + MORE; render(); };

  return {
    render,
    // Prépare le menu avec les séries de l'inventaire.
    load(allBooks, book) {
      books = allBooks;
      currentId = book.id;
      count = FIRST_COUNT;
      otherInput.value = '';
      const list = choices(books, 'series');
      const known = new Set(list.map(([key]) => key));
      const options = list.map(([key, label]) => {
        const option = new Option(label, key);
        option.dataset.name = label;
        return option;
      });
      select.replaceChildren(new Option('Choisir une série', ''), ...options,
        new Option('Autre série...', OTHER));
      // Si une sélection existe déjà, on l'affiche.
      const existing = parseContains(field.value).parts.find((p) => known.has(p.series));
      select.value = existing?.series ?? '';
      render();
    }
  };
}
