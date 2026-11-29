// Couvertures manquantes : l'appli les cherche seule, une image à la fois.
// BnF d'abord (par ISBN puis par notice), Open Library en secours. Seuls les livres
// sans aucune image sont complétés : tes photos et tes choix ne changent pas.
import { updateBook, getLookup, saveLookup } from './db.js';
import { directCovers } from './coversearch.js';

const GAP_MS = 1500;                  // pause entre deux demandes, pour ménager les serveurs
const RETRY_MS = 14 * 86400000;       // rien trouvé : nouvel essai deux semaines plus tard
const TIMEOUT_MS = 20000;
const cacheKey = (isbn) => 'couv:' + isbn;

export const needsCover = (b) => Boolean(b.isbn && b.lookup && !b.photo && !b.coverChoice && !b.coverUrl);

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// 'oui' : l'image existe ; 'non' : pas d'image ; 'lent' : pas de réponse à temps.
function probe(url) {
  return new Promise((resolve) => {
    const img = new Image();
    const done = (answer) => { clearTimeout(timer); img.onload = img.onerror = null; resolve(answer); };
    const timer = setTimeout(() => { done('lent'); img.src = ''; }, TIMEOUT_MS);
    img.onload = () => done(img.naturalWidth > 20 ? 'oui' : 'non');
    img.onerror = () => done('non');
    img.src = url;
  });
}

const canWork = () => navigator.onLine && !document.hidden;

export function createAutoCover({ getBooks, onFound, onEnd }) {
  let running = false;
  const seen = new Set();   // déjà essayés depuis l'ouverture de l'appli

  async function search(book) {
    for (const { url } of await directCovers(book)) {
      if (!canWork()) return 'arret';
      await pause(GAP_MS);
      const answer = await probe(url);
      // Réseau coupé ou trop lent : on ne conclut pas qu'il n'y a pas d'image.
      if (answer === 'lent' || !navigator.onLine) return 'arret';
      if (answer === 'oui') return url;
    }
    return '';
  }

  async function run() {
    if (running) return;
    running = true;
    let found = 0;
    try {
      while (canWork()) {
        let next = null;
        for (const b of await getBooks()) {
          if (!needsCover(b) || seen.has(b.isbn)) continue;
          const tried = await getLookup(cacheKey(b.isbn));
          if (tried && Date.now() - tried.date < RETRY_MS) { seen.add(b.isbn); continue; }
          next = b;
          break;
        }
        if (!next) break;
        const url = await search(next);
        if (url === 'arret') break;
        seen.add(next.isbn);
        if (!url) { await saveLookup({ isbn: cacheKey(next.isbn), date: Date.now() }); continue; }
        // Les autres exemplaires du même ISBN reçoivent la même image.
        for (const twin of (await getBooks()).filter((b) => b.isbn === next.isbn && needsCover(b))) {
          const saved = await updateBook(twin.id, (current) => (needsCover(current) && current.isbn === next.isbn
            ? { ...current, coverUrl: url, coverDate: new Date().toISOString(), coverHidden: false }
            : current));
          if (saved) { found++; await onFound(saved, found); }
        }
      }
    } finally {
      running = false;
      if (found) await onEnd();
    }
  }

  window.addEventListener('online', () => run().catch(() => {}));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) run().catch(() => {}); });
  return { run: () => { run().catch(() => {}); } };
}
