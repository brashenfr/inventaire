function checkDigit(first12) {
  const sum = [...first12].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0);
  return String((10 - (sum % 10)) % 10);
}

// Renvoie l'ISBN-13 si la saisie est un ISBN valide, sinon null.
export function toIsbn13(raw) {
  let s = raw.replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{9}[\dX]$/.test(s)) {
    const sum = [...s].reduce((a, c, i) => a + (c === 'X' ? 10 : Number(c)) * (10 - i), 0);
    if (sum % 11 !== 0) return null;
    s = '978' + s.slice(0, 9);
    return s + checkDigit(s);
  }
  if (!/^97[89]\d{10}$/.test(s) || s.startsWith('9790')) return null; // 9790 : partitions
  return checkDigit(s.slice(0, 12)) === s[12] ? s : null;
}
