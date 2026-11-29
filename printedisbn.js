// Retrouve les ISBN dans le texte lu sur un vieux livre (sans code-barres).
import { toIsbn13 } from './isbn.js';

// Le bon numéro est celui du volume, jamais celui de la série entière.
const ORDER = { volume: 0, isbn: 1, other: 2, series: 3 };

function kindOf(line) {
  if (/VOL|TOME/.test(line)) return 'volume';
  if (/S[EÉÈ]RIE|COLLECTION|COMPL[EÈ]/.test(line)) return 'series';
  return /[I1L]S[B8]N/.test(line) ? 'isbn' : 'other';
}

// Un ISBN dans un groupe de chiffres : les 13 ou les 10 caractères qui forment un numéro valide.
function numberIn(group) {
  // Les positions paires sont les chiffres, les impaires les séparateurs tels qu'imprimés.
  const parts = group.trim().split(/([\s.\-–—]+)/);
  for (let start = 0; start < parts.length; start += 2) {
    let joined = '';
    for (let end = start; end < parts.length; end += 2) {
      joined += parts[end];
      const isbn = (joined.length === 10 || joined.length === 13) && toIsbn13(joined);
      if (isbn) return { isbn, printed: parts.slice(start, end + 1).join('') };
    }
  }
  return null;
}

// Renvoie les ISBN trouvés, le plus probable en premier : { isbn, printed, kind }.
export function findPrintedIsbns(text) {
  const found = new Map();
  for (const raw of text.toUpperCase().split('\n')) {
    if (/ISSN/.test(raw) && !/[I1L]S[B8]N/.test(raw)) continue;
    const kind = kindOf(raw);
    // « ISBN-13 : » : le 13 du libellé ne fait pas partie du numéro.
    const line = raw.replace(/[I1L]S[B8]N(\s*-?\s*1[03](?!\d))?/g, ' ');
    for (const [group] of line.matchAll(/\d[\d\s.\-–—]{8,}[\dX]/g)) {
      const number = numberIn(group);
      if (!number) continue;
      const known = found.get(number.isbn);
      if (!known || ORDER[kind] < ORDER[known.kind]) found.set(number.isbn, { ...number, kind });
    }
  }
  return [...found.values()].sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
}
