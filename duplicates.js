// Repère doublons et éditions. Signale seulement : rien n'est supprimé ni fusionné.
import { norm } from './list.js';

const NUMBERS = /^(.*?)[\s,:]*(?:\b(?:tomes?|vol(?:umes?)?|t)\b\.?\s*)?((?:\d+(?:\s*(?:-|–|à)\s*\d+)?)(?:\s*(?:,|et|&)\s*\d+(?:\s*(?:-|–|à)\s*\d+)?)*)\s*\.?$/i;

const volumeKey = (v = '') => (/^\s*\d+\s*$/.test(v) ? String(Number(v)) : norm(v));

// Lit « Contient » : « Série 1, 2, 3 » ou « Série 1 à 3 » ; « ; » entre deux séries.
export function parseContains(text = '') {
  const parts = [];
  let unread = false;
  for (const segment of text.split(/[;\n]/).map((s) => s.trim()).filter(Boolean)) {
    const match = segment.match(NUMBERS);
    const series = norm(match?.[1]);
    const volumes = new Set();
    let valid = Boolean(series);
    for (const item of valid ? match[2].split(/,|et|&/) : []) {
      const [from, to = from] = item.split(/-|–|à/).map(Number);
      if (to < from || to - from > 200) { valid = false; break; }
      for (let n = from; n <= to; n++) volumes.add(String(n));
    }
    if (valid) parts.push({ series, name: match[1].trim(), volumes });
    else unread = true;
  }
  return { parts, unread };
}

export const describe = (b) => [
  b.title || b.isbn || 'livre sans titre',
  [b.series && norm(b.series) !== norm(b.title) ? b.series : '', b.volume && 'tome ' + b.volume].filter(Boolean).join(' '),
  b.publisher, b.year
].filter(Boolean).join(', ');

function group(books, keyOf) {
  const groups = new Map();
  for (const book of books) {
    const key = keyOf(book);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(book);
  }
  return groups;
}

// Renvoie une table : identifiant du livre -> liste de remarques.
export function findRelations(books) {
  const notes = new Map();
  const add = (book, text) => {
    if (!notes.has(book.id)) notes.set(book.id, new Set());
    notes.get(book.id).add(text);
  };
  const sameIsbn = (a, b) => Boolean(a.isbn) && a.isbn === b.isbn;

  for (const copies of group(books, (b) => b.isbn).values()) {
    for (const a of copies) {
      for (const b of copies) if (a !== b) add(a, 'Doublon, même ISBN que : ' + describe(b));
    }
  }

  const volumes = group(books, (b) =>
    b.series && b.volume && norm(b.series) + '|' + volumeKey(b.volume));
  const titles = group(books, (b) => b.title && norm(b.title) + '|');
  for (const [groups, reason] of [[volumes, 'même série et tome'], [titles, 'même titre']]) {
    for (const list of groups.values()) {
      for (const a of list) {
        for (const b of list) {
          if (a === b || sameIsbn(a, b)) continue;
          if (reason === 'même titre') {
            // Même titre mais tomes ou auteurs différents : ce sont d'autres livres.
            if (a.volume && b.volume && volumeKey(a.volume) !== volumeKey(b.volume)) continue;
            if (a.author && b.author && norm(a.author) !== norm(b.author)) continue;
          }
          const label = a.isbn && b.isbn ? 'Autre édition possible' : 'Doublon ou autre édition possible';
          add(a, label + ' : ' + describe(b));
        }
      }
    }
  }

  for (const whole of books) {
    for (const { series, volumes: inside } of parseContains(whole.contains).parts) {
      for (const single of books) {
        if (single === whole || sameIsbn(single, whole)) continue;
        const volume = volumeKey(single.volume);
        if (norm(single.series) !== series || !inside.has(volume)) continue;
        add(single, 'Aussi dans : ' + describe(whole));
        add(whole, 'Aussi en volume séparé : tome ' + volume + ' (' + describe(single) + ')');
      }
    }
  }
  return new Map([...notes].map(([id, set]) => [id, [...set]]));
}
