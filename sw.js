// Service worker di HealtyPro: l'app shell resta disponibile offline.
//
// Strategia:
// - file dell'app (la cartella del worker, non tutta l'origine: su github.io ci sono altri progetti): rete prima, con
//   revalidazione (`no-cache`: la HTTP cache di GitHub Pages dura 10 minuti), e copia in cache a ogni risposta
//   riuscita; la cache serve solo senza rete. Una nuova release arriva quindi alla prima apertura online, senza
//   alzare a mano nessuna versione.
// - librerie CDN (versione fissa nell'URL): cache prima.
// - tutto il resto (hub dei pacchetti, immagini di terzi) non passa di qui.
// CACHE_NAME serve solo a ripulire le copie vecchie quando cambia l'elenco dei file. L'elenco è controllato da
// tests/unit/pwa.test.mjs: ogni modulo importato da src/main.js deve esserci, e nessun file vuoto o inesistente.
const CACHE_NAME = 'healtypro-v22';
const CACHE_PREFIX = 'healtypro-';
const APP_SHELL_FILES = [
  '.',
  'index.html',
  'manifest.json',
  'favicon.ico',
  'icon.svg',
  'styles/base.css',
  'styles/planner.css',
  'styles/progress.css',
  'styles/modals.css',
  'styles/charts.css',
  'styles/recipes.css',
  'styles/trainer.css',
  'styles/debriefing.css',
  'styles/goals.css',
  'styles/library.css',
  'styles/explore.css',
  'templates/planner.html',
  'templates/progress.html',
  'templates/profile.html',
  'templates/charts.html',
  'templates/recipes.html',
  'templates/modals.html',
  'templates/trainer.html',
  'templates/debriefing.html',
  'templates/goals.html',
  'templates/library.html',
  'templates/explore.html',
  'src/main.js',
  'src/api/configService.js',
  'src/config/forms.js',
  'src/config/uiText.js',
  'src/config/trainerFlows.js',
  'src/core/state.js',
  'src/core/calculations.js',
  'src/core/calorieCalculator.js',
  'src/core/dayTotals.js',
  'src/core/validation.js',
  'src/core/importer.js',
  'src/core/weightTrend.js',
  'src/core/trainer.js',
  'src/core/trainer/state.js',
  'src/core/trainer/queueBuilder.js',
  'src/core/trainer/animation.js',
  'src/ui/interactions/globalInteractions.js',
  'src/ui/interactions/plannerInteractions.js',
  'src/ui/interactions/profileInteractions.js',
  'src/ui/interactions/progressInteractions.js',
  'src/ui/interactions/chartsInteractions.js',
  'src/ui/interactions/debriefingInteractions.js',
  'src/ui/interactions/goalsInteractions.js',
  'src/ui/interactions/libraryInteractions.js',
  'src/ui/interactions/exploreInteractions.js',
  'src/ui/notifications.js',
  'src/ui/renderer.js',
  'src/ui/modals.js',
  'src/ui/modals/confirmModal.js',
  'src/ui/modals/dayEditorModal.js',
  'src/ui/modals/exerciseEditorModal.js',
  'src/ui/modals/recipeModal.js',
  'src/ui/modals/selectionModal.js',
  'src/ui/modals/workoutEditorModal.js',
  'src/ui/modals/ingredientEditorModal.js',
  'src/ui/modals/mealEditorModal.js',
  'src/ui/modals/manualWorkoutModal.js',
  'src/ui/modals/packagePreviewModal.js',
  'src/ui/plannerRenderer.js',
  'src/ui/pageRenderers.js',
  'src/ui/charts.js',
  'src/ui/viewLoader.js',
  'src/ui/icons.js',
  'src/ui/trainerRenderer.js',
  'src/ui/components/TrainerComponent.js',
  'src/utils/constants.js',
  'src/utils/formatters.js',
  'src/utils/html.js',
  'src/utils/logger.js',
  'src/utils/audioFeedback.js',
  'src/utils/serviceWorker.js',
  'icons/icon-192x192.png',
  'icons/icon-512x512.png'
];

// Stesse URL di index.html (controllate dal test).
const CDN_LIBS = [
  'https://cdn.jsdelivr.net/npm/marked@18.4.0/lib/marked.umd.js',
  'https://cdn.jsdelivr.net/npm/dompurify@3.5.1/dist/purify.min.js',
  'https://cdn.jsdelivr.net/npm/chart.js@4.6.3/dist/chart.umd.min.js',
  'https://cdn.jsdelivr.net/npm/chartjs-adapter-date-fns@2.0.1/dist/chartjs-adapter-date-fns.bundle.min.js',
  'https://cdn.jsdelivr.net/npm/sortablejs@1.15.7/Sortable.min.js'
];

// Gli URL relativi si risolvono rispetto a sw.js, così l'app funziona sotto /dietplanner/ come alla radice.
const fromWorker = (file) => new URL(file, self.location).href;
// Cartella dell'app: il worker intercetta solo le richieste che ne fanno parte (stessa origine = anche gli altri repo).
const APP_SCOPE = fromWorker('.');

const NETWORK_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // `reload` salta la HTTP cache: la copia è quella appena pubblicata, non una di 10 minuti fa.
    await cache.addAll(APP_SHELL_FILES.map((file) => new Request(fromWorker(file), { cache: 'reload' })));
    // Le librerie a parte: un CDN irraggiungibile non deve impedire l'installazione (si ritenta alla prima richiesta).
    await Promise.allSettled(CDN_LIBS.map(async (url) => {
      const response = await fetch(url, { mode: 'cors' });
      if (response.ok) await cache.put(url, response);
    }));
    // Il nuovo worker prende il posto del vecchio senza aspettare la chiusura di tutte le schede.
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Solo le cache di questa app: sulla stessa origine (github.io) possono esserci altri progetti.
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function networkFirst(event) {
  const { request } = event;
  const cache = await caches.open(CACHE_NAME);
  let salvata = Promise.resolve();
  const rete = fetch(request, { cache: 'no-cache' }).then((response) => {
    if (response.status === 200) salvata = cache.put(request, response.clone()).catch(() => {});
    return response;
  });
  // Un'unica waitUntil(), subito: se la rete risponde dopo il timeout (già servita la copia in cache) l'evento è
  // ancora aperto e la copia nuova si salva; una waitUntil() chiamata a evento chiuso darebbe InvalidStateError.
  // Il rifiuto è gestito qui: un errore di rete dopo aver risposto con la cache non va segnalato.
  event.waitUntil(rete.then(() => salvata, () => {}));
  try {
    // Rete lenta o bloccata: dopo NETWORK_TIMEOUT_MS si risponde con la copia in cache, se c'è; altrimenti si aspetta la rete.
    const lenta = new Promise((resolve) => setTimeout(resolve, NETWORK_TIMEOUT_MS, 'timeout'));
    const primo = await Promise.race([rete, lenta]);
    if (primo !== 'timeout') return primo;
    const copia = await cache.match(request, { ignoreSearch: request.mode === 'navigate' });
    return copia || await rete;
  } catch (error) {
    // Offline: la copia in cache; per una pagina (anche con altri parametri) l'index.html dell'app.
    const isPage = request.mode === 'navigate';
    const cached = await cache.match(request, { ignoreSearch: isPage })
      || (isPage ? await cache.match(fromWorker('index.html')) : undefined);
    // respondWith() vuole sempre una Response: senza copia è un normale errore di rete.
    return cached || Response.error();
  }
}

async function cacheFirst(event) {
  const { request } = event;
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;
  // La richiesta della pagina è senza CORS (risposta opaca, non salvabile bene): si riscarica con CORS.
  try {
    const response = await fetch(request.url, { mode: 'cors' });
    if (response.ok) event.waitUntil(cache.put(request.url, response.clone()).catch(() => {}));
    return response;
  } catch (error) {
    // Offline e libreria mai scaricata: respondWith() vuole una Response, non una promise rifiutata.
    return Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.url.startsWith(APP_SCOPE)) {
    event.respondWith(networkFirst(event));
  } else if (CDN_LIBS.includes(request.url)) {
    event.respondWith(cacheFirst(event));
  }
});
