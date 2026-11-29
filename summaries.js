// Résumés des découvertes d'après Wikipédia en français (textes sous licence CC BY-SA).
// Deux requêtes par nom de plume : trouver les pages, puis lire leurs introductions.
import { get } from './lookup.js';
import { norm } from './list.js';
import { canon } from './merge.js';

const API = 'https://fr.wikipedia.org/w/api.php?format=json&origin=*&action=query';
const MAX_LENGTH = 900;
const BATCH = 20;
const MAX_TARGETED = 4;

const bare = (title) => canon(title.replace(/\s*\([^)]*\)\s*$/, ''));

function shorten(text) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= MAX_LENGTH) return clean;
  const cut = clean.slice(0, MAX_LENGTH);
  const end = cut.lastIndexOf('. ');
  return end > 200 ? cut.slice(0, end + 1) : cut + '…';
}

async function pageTitles(query, limit) {
  const data = JSON.parse(await get(API + '&list=search&srlimit=' + limit + '&srsearch=' + encodeURIComponent(query)));
  return (data.query?.search ?? []).map((p) => p.title);
}

// Pages dont le titre est exactement celui de la saga, du livre ou, à défaut, du tome 1.
export function candidates(item, titles) {
  const wanted = [
    ...[item.title, ...item.aliases].map((t) => ({ t, ofFirst: false })),
    ...(item.volumes[0]?.[0] === 1 ? [{ t: item.volumes[0][1], ofFirst: true }] : [])
  ];
  return wanted.flatMap(({ t, ofFirst }) => titles.filter((page) => bare(page) === canon(t))
    // Pour une saga on préfère la page générale, pour un livre la page « (roman) ».
    .sort((a, b) => (/\(roman\)/.test(a) - /\(roman\)/.test(b)) * (item.type === 'saga' ? 1 : -1))
    .map((page) => ({ page, ofFirst })));
}

async function readIntros(pages, texts) {
  const missing = pages.filter((page) => !texts.has(page));
  for (let i = 0; i < missing.length; i += BATCH) {
    const data = JSON.parse(await get(API + '&prop=extracts&exintro=1&explaintext=1&exlimit=' + BATCH +
      '&titles=' + encodeURIComponent(missing.slice(i, i + BATCH).join('|'))));
    for (const page of Object.values(data.query?.pages ?? {})) texts.set(page.title, page.extract ?? '');
  }
}

async function attach(items, authors, titles, texts) {
  const found = items.map((item) => ({ item, pages: candidates(item, [...titles]).slice(0, 3) }));
  await readIntros([...new Set(found.flatMap((f) => f.pages.map((p) => p.page)))], texts);
  const lastNames = authors.map((a) => norm(a).split(' ').pop());
  for (const { item, pages } of found) {
    // La page doit citer l'auteur : « Gypsy » peut aussi être un téléfilm.
    const match = pages.find(({ page }) => lastNames.some((n) => norm(texts.get(page) ?? '').includes(n)));
    if (!match) continue;
    item.wiki = {
      text: shorten(texts.get(match.page)), ofFirst: match.ofFirst,
      url: 'https://fr.wikipedia.org/wiki/' + encodeURIComponent(match.page.replace(/ /g, '_'))
    };
  }
}

// Ajoute à chaque découverte un résumé, quand une page correspond vraiment à cet auteur.
// « authors » : les noms de plume. En cas d'erreur, les résumés déjà trouvés restent en place
// et l'erreur est signalée pour réessayer plus tard.
export async function addSummaries(items, authors) {
  const titles = new Set();
  const texts = new Map();
  for (const author of authors) (await pageTitles('"' + author + '"', 50)).forEach((t) => titles.add(t));
  await attach(items, authors, titles, texts);
  // La recherche par auteur ne remonte pas tout : quelques sagas sont recherchées par leur nom.
  const missed = items.filter((item) => item.type === 'saga' && (!item.wiki || item.wiki.ofFirst));
  for (const item of missed.slice(0, MAX_TARGETED)) {
    (await pageTitles(item.title + ' ' + item.under[0], 5)).forEach((t) => titles.add(t));
    await attach([item], authors, titles, texts);
  }
}
