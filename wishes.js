// Tes choix sur les découvertes : « J'ai envie » ou « Ça ne m'intéresse pas ».
// Rangés à part de tes livres ; la sauvegarde complète les contient.
import { getAllLookups, saveLookup, deleteLookup } from './db.js';
import { norm } from './list.js';

export const choiceKey = (authorId, type, title) => 'choix:' + authorId + '|' + type + '|' + norm(title);

export async function getChoices(authorId) {
  const prefix = 'choix:' + authorId + '|';
  return new Map((await getAllLookups()).filter((e) => e.isbn.startsWith(prefix)).map((e) => [e.isbn, e]));
}

// Après une fusion, un choix fait sous un autre nom de la même découverte reste valable.
const keysOf = (authorId, item) => [item.title, ...item.aliases].map((t) => choiceKey(authorId, item.type, t));

export const choiceOf = (choices, authorId, item) =>
  keysOf(authorId, item).map((key) => choices.get(key)?.kind).find(Boolean) ?? '';

// kind : 'wish', 'hidden' ou '' pour annuler.
export async function setChoice(authorId, item, kind) {
  for (const key of keysOf(authorId, item)) await deleteLookup(key);
  if (!kind) return;
  await saveLookup({
    isbn: choiceKey(authorId, item.type, item.title),
    kind, type: item.type, title: item.title, date: new Date().toISOString()
  });
}
