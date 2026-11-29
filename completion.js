// Indique sur l'accueil les collections dont tu as tous les tomes connus de la BnF.
import { getCatalogue } from './series.js';
import { volumeStates } from './collections.js';

// Complète : au moins deux tomes connus, et aucun ne manque.
export function isComplete(key, books, catalogue) {
  return Object.keys(catalogue).length >= 2 &&
    volumeStates(key, books, catalogue).every((v) => v.state !== 'missing');
}

const catalogues = new Map(); // une seule demande par collection tant que l'appli est ouverte
let queue = Promise.resolve(); // une collection à la fois : le scan reste prioritaire

function catalogueOf(collection) {
  const author = collection.books[0].author;
  const id = collection.key + '|' + author;
  if (!catalogues.has(id)) {
    const request = queue.then(() => getCatalogue(collection.name, author));
    queue = request.catch(() => {});
    catalogues.set(id, request);
    // Hors connexion ou BnF muette : on réessaiera au prochain affichage.
    request.catch(() => catalogues.delete(id));
  }
  return catalogues.get(id);
}

export async function showCompletion(card, collection, books) {
  try {
    const catalogue = await catalogueOf(collection);
    if (isComplete(collection.key, books, catalogue)) markComplete(card);
  } catch {}
}

function markComplete(card) {
  const badge = card.querySelector('.badge');
  badge.textContent = 'Complet · ' + badge.textContent.split(' ')[0];
  badge.classList.add('complete');
  card.querySelector('.sr small').textContent += ', complète';
}
