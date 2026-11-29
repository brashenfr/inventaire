// Mode hors connexion : garde une copie des fichiers de l'appli sur le téléphone.
// Avec du réseau, la version en ligne passe toujours en premier (mises à jour) ;
// sans réseau, ou s'il est trop lent, la copie est utilisée.
// Tes livres ne sont pas ici : ils restent dans la base locale (db.js).
const CACHE = 'inventaire-appli';
const TIMEOUT_MS = 4000;
// Le lecteur d'ISBN imprimé (gros fichiers qui ne changent pas) : copié à la première
// utilisation seulement. Changer le nom si le contenu du dossier ocr/ change.
const READER = 'inventaire-lecteur-1';
const READER_PATH = new URL('ocr/', self.location).pathname;

// À compléter quand un fichier est ajouté à l'appli.
const FILES = [
  './', 'index.html', 'style.css', 'manifest.json',
  'app.js', 'backup.js', 'classbox.js', 'classify.js', 'cover.js', 'coversearch.js', 'db.js',
  'duplicates.js', 'feedback.js', 'install.js', 'isbn.js', 'list.js', 'lookup.js', 'scanner.js', 'series.js',
  'tomepicker.js', 'views.js', 'design.js', 'author.js', 'authorpage.js', 'wishes.js', 'merge.js', 'summaries.js', 'discovery.js', 'collections.js', 'completion.js', 'reader.js', 'printedisbn.js', 'join.js', 'autocover.js', 'seriespage.js', 'torch.js',
  'fonts/inter-latin-400-normal.woff2', 'fonts/inter-latin-500-normal.woff2',
  'fonts/inter-latin-600-normal.woff2', 'fonts/space-grotesk-latin-700-normal.woff2',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png'
];
const SHELL = new Set(FILES.map((file) => new URL(file, self.location).pathname));

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

async function answer(request, path) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(path);
  const abort = new AbortController();
  const timer = saved && setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    // « no-cache » : on vérifie auprès du serveur que le fichier n'a pas changé.
    const response = await fetch(request.url, { cache: 'no-cache', signal: abort.signal });
    if (response.ok) {
      await cache.put(path, response.clone()).catch(() => {});
      return response;
    }
    return saved ?? response;
  } catch (error) {
    if (saved) return saved;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function answerReader(request, path) {
  const cache = await caches.open(READER);
  const saved = await cache.match(path);
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok) await cache.put(path, response.clone()).catch(() => {});
  return response;
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Les recherches (BnF, Open Library) et les autres pages ne passent pas par ici.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith(READER_PATH)) event.respondWith(answerReader(event.request, url.pathname));
  else if (SHELL.has(url.pathname)) event.respondWith(answer(event.request, url.pathname));
});
