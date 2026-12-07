// PWA: service worker, registrazione, manifest, caricamento dei template. Nessun browser: il service worker gira in
// un contesto vm con cache e rete finte, il resto con file e stub. Dati sintetici.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { registerServiceWorker } from '../../src/utils/serviceWorker.js';
import { loadViews } from '../../src/ui/viewLoader.js';

const RADICE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const leggi = (rel) => readFileSync(join(RADICE, rel), 'utf8');

// ---------- grafo degli import statici da src/main.js ----------

// Percorsi relativi di import/export (anche su più righe: `import {\n a,\n b\n} from '...'`). Il `;` ferma la ricerca
// a fine istruzione: un `export const x = 1;` non si unisce all'import della riga dopo.
function specificatoriRelativi(sorgente) {
  // Via i commenti (un apostrofo in "// l'elemento" fermava la ricerca), tenendo le stringhe.
  // I template literal possono andare a capo; un commento diventa uno spazio (o un a capo) per non fondere i token.
  const pulito = sorgente.replace(/(['"])(?:\\.|(?!\1)[^\\\n])*\1|`(?:\\.|[^\\`])*`|\/\*[\s\S]*?\*\/|\/\/.*$/gm,
    (m, q) => (q || m[0] === '`' ? m : (m.includes('\n') ? '\n' : ' ')));
  // "import '...'" senza from, oppure import/export ... from '...': un export const x = './a.js' non è un import.
  const re = /(?:^|\n)\s*(?:import\s+['"](\.{1,2}\/[^'"]+)['"]|(?:import|export)\b[^'";]*?\bfrom\s*['"](\.{1,2}\/[^'"]+)['"])/g;
  return [...pulito.matchAll(re)].map((m) => m[1] || m[2]);
}

// Test del rilevatore stesso (giro 3): commenti con apostrofi e export che non sono import.
test('specificatoriRelativi: import su più righe con commenti, import senza from, niente falsi import', () => {
  const sorgente = "import {\n  a, // l'elemento\n  b\n} from './uno.js';\nimport './due.js';\nexport const x = './non-modulo.js';\nexport { c } from './tre.js';\n";
  assert.deepEqual(specificatoriRelativi(sorgente), ['./uno.js', './due.js', './tre.js']);
  // commenti a blocco fra i token e template literal su più righe con /* dentro
  const difficile = "const t = `riga /* non è un commento\naltra`;\nimport a/* c */from './quattro.js';\n/* uno\ndue */ import { b } from './cinque.js';\n";
  assert.deepEqual(specificatoriRelativi(difficile), ['./quattro.js', './cinque.js']);
});

function moduliImportati(entrata) {
  const visti = new Set();
  const visita = (rel) => {
    if (visti.has(rel)) return;
    visti.add(rel);
    const dir = dirname(rel);
    for (const spec of specificatoriRelativi(leggi(rel))) visita(join(dir, spec));
  };
  visita(entrata);
  return [...visti].sort();
}

// ---------- service worker in un contesto vm ----------

const BASE = 'https://esempio.test/dietplanner/';

function fakeCaches(scarica) {
  const negozi = new Map();
  const chiave = (r) => (typeof r === 'string' ? r : r.url);
  return {
    negozi,
    keys: async () => [...negozi.keys()],
    delete: async (nome) => negozi.delete(nome),
    open: async (nome) => {
      if (!negozi.has(nome)) negozi.set(nome, new Map());
      const voci = negozi.get(nome);
      return {
        put: async (r, risposta) => { voci.set(chiave(r), risposta); },
        match: async (r, opzioni = {}) => voci.get(opzioni.ignoreSearch ? chiave(r).split('?')[0] : chiave(r))?.clone(),
        addAll: async (richieste) => {
          for (const r of richieste) {
            const risposta = await scarica(r);
            if (!risposta.ok) throw new TypeError(`addAll: ${chiave(r)} -> ${risposta.status}`);
            voci.set(chiave(r), risposta);
          }
        },
      };
    },
  };
}

/** Carica sw.js come lo vedrebbe il browser e restituisce i gestori degli eventi. */
// timer: setTimeout da usare nel service worker (nei test del timeout di rete uno che scatta subito).
function caricaSw({ timer = setTimeout } = {}) {
  const gestori = {};
  const stato = { skipWaiting: 0, claim: 0 };
  const rete = { chiamate: [], fetch: async () => new Response('dalla rete') };
  // Ogni richiesta, anche quella di addAll(), passa di qui e viene registrata.
  const scarica = async (richiesta, init) => {
    rete.chiamate.push({ url: typeof richiesta === 'string' ? richiesta : richiesta.url, init, cacheHttp: richiesta.cache });
    return rete.fetch(richiesta, init);
  };
  const caches = fakeCaches(scarica);
  const self = {
    location: new URL(`${BASE}sw.js`),
    addEventListener: (tipo, fn) => { gestori[tipo] = fn; },
    skipWaiting: async () => { stato.skipWaiting += 1; },
    clients: { claim: async () => { stato.claim += 1; } },
  };
  const ctx = vm.createContext({
    self, caches, Request, Response, URL, Promise, console,
    setTimeout: timer, clearTimeout,
    fetch: scarica,
  });
  const costanti = vm.runInContext(`${leggi('sw.js')}\n;({ APP_SHELL_FILES, CDN_LIBS, CACHE_NAME })`, ctx);
  // Come in un browser: l'evento resta aperto finché respondWith() e le waitUntil() registrate non sono concluse; dopo,
  // waitUntil() lancia InvalidStateError (qui registrato anche in `errori`, perché il codice potrebbe ignorarlo).
  const evento = (extra = {}) => {
    const attese = [];
    const errori = [];
    let pendenti = 0;
    let aperto = true;
    const tieni = (p) => {
      pendenti += 1;
      const concluso = () => { pendenti -= 1; if (pendenti === 0) aperto = false; };
      Promise.resolve(p).then(concluso, concluso);
    };
    return {
      ...extra, attese, errori, risposta: undefined,
      respondWith(p) { this.risposta = p; tieni(p); },
      waitUntil(p) {
        if (!aperto) {
          const errore = new Error('InvalidStateError: waitUntil() su un evento già chiuso');
          errori.push(errore);
          throw errore;
        }
        attese.push(p);
        tieni(p);
      },
    };
  };
  const esegui = async (tipo, extra) => {
    const ev = evento(extra);
    gestori[tipo](ev);
    const risposta = ev.risposta === undefined ? undefined : await ev.risposta;
    await Promise.all(ev.attese);
    return { ev, risposta };
  };
  // Gli array nati nel contesto vm hanno un altro prototipo: si copiano perché deepEqual li confronti.
  return { ...costanti, APP_SHELL_FILES: [...costanti.APP_SHELL_FILES], CDN_LIBS: [...costanti.CDN_LIBS], gestori, stato, rete, caches, evento, esegui, cacheApp: () => caches.open(costanti.CACHE_NAME) };
}

const richiesta = (percorso, extra = {}) => ({ url: BASE + percorso, method: 'GET', mode: 'cors', ...extra });
const testo = (risposta) => risposta.text();

// ---------- elenco dell'app shell ----------

test('il grafo degli import vede anche quelli su più righe, senza unire istruzioni diverse', () => {
  const sorgente = [
    "import {",
    "  uno, due,",
    "  tre",
    "} from '../core/a.js';",
    "import { quattro } from './b.js';",
    "export * from './c.js';",
    "export {",
    "  cinque",
    "} from '../d.js';",
    "import './effetto.js';",
    "export const costante = 1;",
    "const testo = \"import x from './nel-testo.js'\";",
    "import definitivo from \"./doppi-apici.js\";",
    "import { libreria } from 'https://cdn.esempio.test/lib.js';",
  ].join('\n');
  assert.deepEqual(specificatoriRelativi(sorgente),
    ['../core/a.js', './b.js', './c.js', '../d.js', './effetto.js', './doppi-apici.js']);
});

test('ogni modulo importato da src/main.js è nell\'app shell (altrimenti offline l\'intero grafo ES non parte)', () => {
  const { APP_SHELL_FILES } = caricaSw();
  const mancanti = moduliImportati('src/main.js').filter((f) => !APP_SHELL_FILES.includes(f));
  assert.deepEqual(mancanti, []);
});

test('l\'app shell contiene template, stili, pagina, manifest e icone realmente usati', () => {
  const { APP_SHELL_FILES } = caricaSw();
  const html = leggi('index.html');
  const usati = [
    'index.html', 'manifest.json', 'favicon.ico', 'src/main.js',
    ...leggi('src/ui/viewLoader.js').match(/templates\/[\w-]+\.html/g),
    ...[...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]),
    ...JSON.parse(leggi('manifest.json')).icons.map((i) => i.src),
  ];
  assert.deepEqual([...new Set(usati)].filter((f) => !APP_SHELL_FILES.includes(f)), []);
});

test('ogni file dell\'app shell esiste ed è pieno: un 404 o un file vuoto farebbe fallire addAll() per tutti', () => {
  const { APP_SHELL_FILES } = caricaSw();
  for (const file of APP_SHELL_FILES.filter((f) => f !== '.')) {
    const percorso = join(RADICE, file);
    assert.ok(existsSync(percorso), `manca ${file}`);
    assert.ok(statSync(percorso).size > 0, `${file} è vuoto`);
  }
  assert.equal(new Set(APP_SHELL_FILES).size, APP_SHELL_FILES.length, 'voci duplicate');
});

test('gli screenshot del manifest non si scaricano a ogni installazione: non sono nell\'app shell', () => {
  assert.deepEqual(caricaSw().APP_SHELL_FILES.filter((f) => f.startsWith('screenshots/')), []);
});

test('le librerie CDN del service worker sono le stesse di index.html', () => {
  const { CDN_LIBS } = caricaSw();
  const inPagina = [...leggi('index.html').matchAll(/<script src="(https:\/\/[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...CDN_LIBS].sort(), inPagina.sort());
});

// ---------- installazione e attivazione ----------

test('install: precarica saltando la HTTP cache, risolve i percorsi rispetto a sw.js e prende subito il controllo', async () => {
  const sw = caricaSw();
  await sw.esegui('install');
  const precarico = sw.rete.chiamate.filter((c) => !c.url.startsWith('https://cdn.'));
  assert.equal(precarico.length, sw.APP_SHELL_FILES.length);
  assert.ok(precarico.every((c) => c.url.startsWith(BASE)), 'percorsi non relativi a sw.js');
  const cache = await sw.cacheApp();
  assert.ok(await cache.match(`${BASE}`), 'manca la pagina (voce ".")');
  assert.ok(await cache.match(`${BASE}src/main.js`));
  assert.equal(sw.stato.skipWaiting, 1, 'senza skipWaiting il nuovo worker aspetta la chiusura di tutte le schede');
});

test('install: la richiesta di precarico ha cache "reload" (niente copie vecchie dalla HTTP cache di Pages)', async () => {
  const sw = caricaSw();
  await sw.esegui('install');
  const precarico = sw.rete.chiamate.filter((c) => c.url.startsWith(BASE));
  assert.equal(precarico.length, sw.APP_SHELL_FILES.length);
  assert.ok(precarico.every((c) => c.cacheHttp === 'reload'));
});

test('install: un CDN irraggiungibile non impedisce l\'installazione; le librerie raggiungibili vanno in cache', async () => {
  const sw = caricaSw();
  sw.rete.fetch = async (r) => {
    const url = typeof r === 'string' ? r : r.url;
    if (url.includes('chart.js@')) throw new TypeError('rete assente');
    return new Response('x');
  };
  await sw.esegui('install');
  const cache = await sw.cacheApp();
  assert.ok(await cache.match(sw.CDN_LIBS.find((u) => u.includes('marked@'))));
  assert.equal(await cache.match(sw.CDN_LIBS.find((u) => u.includes('chart.js@'))), undefined);
  assert.equal(sw.stato.skipWaiting, 1);
});

test('activate: toglie solo le vecchie cache di HealtyPro e prende il controllo delle schede aperte', async () => {
  const sw = caricaSw();
  await sw.caches.open('healtypro-v20');
  await sw.caches.open('un-altro-progetto-v3');
  await sw.caches.open(sw.CACHE_NAME);
  await sw.esegui('activate');
  assert.deepEqual((await sw.caches.keys()).sort(), ['un-altro-progetto-v3', sw.CACHE_NAME].sort());
  assert.equal(sw.stato.claim, 1, 'senza clients.claim la pagina aperta non è controllata dal nuovo worker');
});

test('la cache cambia nome rispetto alla v20 che i browser degli utenti hanno già', () => {
  assert.notEqual(caricaSw().CACHE_NAME, 'healtypro-v20');
});

// ---------- fetch: rete prima, cache come ripiego ----------

test('fetch online: vince la rete (con revalidazione) e la copia in cache si aggiorna', async () => {
  const sw = caricaSw();
  const cache = await sw.cacheApp();
  await cache.put(`${BASE}src/main.js`, new Response('codice vecchio'));
  sw.rete.fetch = async () => new Response('codice nuovo');
  const { risposta } = await sw.esegui('fetch', { request: richiesta('src/main.js') });
  assert.equal(await testo(risposta), 'codice nuovo');
  assert.equal(await testo(await cache.match(`${BASE}src/main.js`)), 'codice nuovo');
  assert.equal(sw.rete.chiamate.at(-1).init.cache, 'no-cache');
});

test('fetch offline: si serve la copia in cache', async () => {
  const sw = caricaSw();
  const cache = await sw.cacheApp();
  await cache.put(`${BASE}src/main.js`, new Response('copia'));
  sw.rete.fetch = async () => { throw new TypeError('offline'); };
  const { risposta } = await sw.esegui('fetch', { request: richiesta('src/main.js') });
  assert.equal(await testo(risposta), 'copia');
});

test('fetch offline senza copia: una Response di errore, mai undefined (respondWith(undefined) è un errore)', async () => {
  const sw = caricaSw();
  sw.rete.fetch = async () => { throw new TypeError('offline'); };
  const { risposta } = await sw.esegui('fetch', { request: richiesta('src/mai-visto.js') });
  assert.ok(risposta instanceof Response);
  assert.equal(risposta.type, 'error');
});

test('fetch offline di una pagina: anche con parametri, o a un indirizzo mai visto, si apre l\'app', async () => {
  const sw = caricaSw();
  const cache = await sw.cacheApp();
  await cache.put(`${BASE}`, new Response('pagina'));
  await cache.put(`${BASE}index.html`, new Response('indice'));
  sw.rete.fetch = async () => { throw new TypeError('offline'); };
  const conParametri = await sw.esegui('fetch', { request: richiesta('?da=icona', { mode: 'navigate' }) });
  assert.equal(await testo(conParametri.risposta), 'pagina');
  const sconosciuta = await sw.esegui('fetch', { request: richiesta('altra/', { mode: 'navigate' }) });
  assert.equal(await testo(sconosciuta.risposta), 'indice');
});

test('fetch: una risposta di errore del server non finisce in cache', async () => {
  const sw = caricaSw();
  sw.rete.fetch = async () => new Response('non trovato', { status: 404 });
  const { risposta } = await sw.esegui('fetch', { request: richiesta('src/assente.js') });
  assert.equal(risposta.status, 404);
  assert.equal(await (await sw.cacheApp()).match(`${BASE}src/assente.js`), undefined);
});

test('fetch: rete bloccata (né risposta né errore) → dopo il timeout la copia in cache', async () => {
  const sw = caricaSw({ timer: (fn, _ms, ...a) => setTimeout(fn, 0, ...a) });
  const cache = await sw.cacheApp();
  await cache.put(`${BASE}src/main.js`, new Response('copia in cache'));
  sw.rete.fetch = () => new Promise(() => {}); // rete "agganciata ma ferma"
  // Senza esegui(): la waitUntil() della rete non si conclude mai (il browser la interrompe da sé), qui non si aspetta.
  const ev = sw.evento({ request: richiesta('src/main.js') });
  sw.gestori.fetch(ev);
  assert.equal(await testo(await ev.risposta), 'copia in cache');
  assert.deepEqual(ev.errori, []);
});

test('fetch: rete lenta e nessuna copia → si aspetta la rete invece di fallire', async () => {
  const sw = caricaSw({ timer: (fn, _ms, ...a) => setTimeout(fn, 0, ...a) });
  sw.rete.fetch = () => new Promise((ok) => setTimeout(() => ok(new Response('arrivata tardi')), 20));
  const { risposta } = await sw.esegui('fetch', { request: richiesta('src/main.js') });
  assert.equal(await testo(risposta), 'arrivata tardi');
});

test('fetch: la rete risponde DOPO il timeout (copia già servita) → la copia nuova si salva senza waitUntil a evento chiuso', async () => {
  const sw = caricaSw({ timer: (fn, _ms, ...a) => setTimeout(fn, 0, ...a) });
  const cache = await sw.cacheApp();
  await cache.put(`${BASE}src/main.js`, new Response('copia vecchia'));
  let arriva;
  sw.rete.fetch = () => new Promise((ok) => { arriva = () => ok(new Response('versione nuova')); });
  const ev = sw.evento({ request: richiesta('src/main.js') });
  sw.gestori.fetch(ev);
  assert.equal(await testo(await ev.risposta), 'copia vecchia', 'allo scadere del timeout si serve la copia');
  arriva();
  await Promise.all(ev.attese);
  await new Promise((ok) => setImmediate(ok));
  assert.deepEqual(ev.errori.map((e) => e.message), []);
  assert.equal(await testo(await cache.match(`${BASE}src/main.js`)), 'versione nuova');
});

test('fetch: rete che fallisce dopo il timeout (copia già servita) → nessun errore e copia in cache intatta', async () => {
  const sw = caricaSw({ timer: (fn, _ms, ...a) => setTimeout(fn, 0, ...a) });
  const cache = await sw.cacheApp();
  await cache.put(`${BASE}src/main.js`, new Response('copia'));
  let cade;
  sw.rete.fetch = () => new Promise((_ok, no) => { cade = () => no(new TypeError('rete caduta')); });
  const ev = sw.evento({ request: richiesta('src/main.js') });
  sw.gestori.fetch(ev);
  assert.equal(await testo(await ev.risposta), 'copia');
  cade();
  await Promise.all(ev.attese); // la waitUntil() non deve rifiutare
  assert.deepEqual(ev.errori, []);
  assert.equal(await testo(await cache.match(`${BASE}src/main.js`)), 'copia');
});

test('fetch: libreria CDN dalla cache senza passare dalla rete; se manca si scarica con CORS e si salva', async () => {
  const sw = caricaSw();
  const [prima, seconda] = sw.CDN_LIBS;
  const cache = await sw.cacheApp();
  await cache.put(prima, new Response('libreria in cache'));
  sw.rete.fetch = async () => { throw new Error('la rete non va toccata'); };
  const dallaCache = await sw.esegui('fetch', { request: { url: prima, method: 'GET', mode: 'no-cors' } });
  assert.equal(await testo(dallaCache.risposta), 'libreria in cache');

  sw.rete.fetch = async () => new Response('libreria scaricata');
  const scaricata = await sw.esegui('fetch', { request: { url: seconda, method: 'GET', mode: 'no-cors' } });
  assert.equal(await testo(scaricata.risposta), 'libreria scaricata');
  assert.equal(sw.rete.chiamate.at(-1).init.mode, 'cors');
  assert.equal(await testo(await cache.match(seconda)), 'libreria scaricata');
});

test('fetch: libreria CDN non in cache e rete assente → una Response di errore, non una promise rifiutata', async () => {
  const sw = caricaSw();
  sw.rete.fetch = async () => { throw new TypeError('offline'); };
  const { risposta } = await sw.esegui('fetch', { request: { url: sw.CDN_LIBS[0], method: 'GET', mode: 'no-cors' } });
  assert.ok(risposta instanceof Response);
  assert.equal(risposta.type, 'error');
});

test('fetch: stessa origine ma fuori dalla cartella dell\'app (altri repo di github.io) non viene intercettato', async () => {
  const sw = caricaSw();
  for (const url of ['https://esempio.test/altro-repo/src/main.js', 'https://esempio.test/dietplanner-altro/index.html', 'https://esempio.test/']) {
    const { risposta } = await sw.esegui('fetch', { request: { url, method: 'GET', mode: 'navigate' } });
    assert.equal(risposta, undefined, url);
  }
  assert.equal(sw.rete.chiamate.length, 0, 'la rete non va toccata');
  const dentro = await sw.esegui('fetch', { request: richiesta('styles/base.css') });
  assert.ok(dentro.risposta instanceof Response, 'i file dell\'app restano intercettati');
});

test('fetch: POST e richieste di terzi (hub dei pacchetti, immagini) non vengono intercettati', async () => {
  const sw = caricaSw();
  const post = await sw.esegui('fetch', { request: richiesta('src/main.js', { method: 'POST' }) });
  assert.equal(post.risposta, undefined);
  const terzi = await sw.esegui('fetch', { request: { url: 'https://hub.esempio.test/package-index.json', method: 'GET', mode: 'cors' } });
  assert.equal(terzi.risposta, undefined);
});

// ---------- registrazione ----------

function ambiente(readyState, conSw = true) {
  const registrazioni = [];
  const ascoltatori = [];
  return {
    registrazioni,
    ascoltatori,
    nav: conSw ? { serviceWorker: { register: async (percorso) => { registrazioni.push(percorso); } } } : {},
    doc: { readyState },
    win: { addEventListener: (tipo, fn, opzioni) => ascoltatori.push({ tipo, fn, opzioni }) },
  };
}

test('registrazione con la pagina già completa (come dopo gli 11 fetch di loadViews): registra subito, percorso relativo', () => {
  const env = ambiente('complete');
  registerServiceWorker(env);
  assert.deepEqual(env.registrazioni, ['sw.js']);
  assert.equal(env.ascoltatori.length, 0, 'un listener "load" aggiunto a pagina completa non scatterebbe mai');
});

test('registrazione con la pagina ancora in caricamento: aspetta "load", poi registra una volta sola', () => {
  const env = ambiente('interactive');
  registerServiceWorker(env);
  assert.deepEqual(env.registrazioni, []);
  assert.equal(env.ascoltatori.length, 1);
  assert.equal(env.ascoltatori[0].tipo, 'load');
  env.ascoltatori[0].fn();
  assert.deepEqual(env.registrazioni, ['sw.js']);
});

test('registrazione: senza supporto ai service worker non fa nulla; un rifiuto non lascia errori non gestiti', async () => {
  const senza = ambiente('complete', false);
  registerServiceWorker(senza);
  assert.deepEqual(senza.registrazioni, []);
  assert.equal(senza.ascoltatori.length, 0);

  const rifiuta = ambiente('complete');
  rifiuta.nav.serviceWorker.register = async () => { throw new Error('404'); };
  const log = console.log;
  console.log = () => {};
  try {
    registerServiceWorker(rifiuta);
    await new Promise((ok) => setImmediate(ok));
  } finally {
    console.log = log;
  }
});

test('main.js registra il service worker fuori da init() e senza percorsi assoluti', () => {
  const main = leggi('src/main.js');
  assert.match(main, /^registerServiceWorker\(\);$/m, 'registrazione al livello alto del modulo');
  assert.doesNotMatch(main, /\/dietplanner\//);
  assert.doesNotMatch(leggi('src/utils/serviceWorker.js').replace(/\/\*[\s\S]*?\*\//, ''), /\/dietplanner\//);
});

// ---------- caricamento dei template ----------

function conPaginaFinta(rete, prova) {
  const contenitori = { 'app-container': { innerHTML: 'vecchio' }, 'modal-container': { innerHTML: 'vecchio' } };
  const documento = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const fetchVero = globalThis.fetch;
  globalThis.document = { getElementById: (id) => contenitori[id] };
  globalThis.fetch = rete;
  return Promise.resolve(prova(contenitori)).finally(() => {
    globalThis.fetch = fetchVero;
    if (documento) Object.defineProperty(globalThis, 'document', documento); else delete globalThis.document;
  });
}

const rispondi = (corpo, status = 200) => ({ ok: status < 400, status, text: async () => corpo });

test('loadViews inserisce i template nell\'ordine dell\'elenco anche se le risposte arrivano in disordine', () =>
  conPaginaFinta(async (url) => {
    await new Promise((ok) => setTimeout(ok, url.includes('planner') ? 20 : 1));
    return rispondi(`[${url}]`);
  }, async (c) => {
    await loadViews();
    assert.ok(c['app-container'].innerHTML.startsWith('[templates/planner.html][templates/library.html]'));
    assert.ok(c['app-container'].innerHTML.endsWith('[templates/debriefing.html]'));
    assert.equal(c['modal-container'].innerHTML, '[templates/modals.html]');
  }));

test('loadViews fallisce se un template non si carica (invece di lasciare l\'app senza pulsanti e senza messaggio)', () =>
  conPaginaFinta(async (url) => rispondi('x', url.includes('profile') ? 503 : 200), async (c) => {
    await assert.rejects(loadViews(), /templates\/profile\.html/);
  }));

test('loadViews fallisce anche per un errore di rete, senza svuotare l\'app già mostrata', () =>
  conPaginaFinta(async (url) => { if (url.includes('modals')) throw new TypeError('rete assente'); return rispondi('x'); }, async (c) => {
    await assert.rejects(loadViews(), /rete assente/);
    assert.equal(c['app-container'].innerHTML, 'vecchio');
  }));

// ---------- manifest, icone, colori, stili ----------

function dimensioniPng(rel) {
  const dati = readFileSync(join(RADICE, rel));
  assert.equal(dati.subarray(1, 4).toString(), 'PNG', `${rel} non è un PNG`);
  return `${dati.readUInt32BE(16)}x${dati.readUInt32BE(20)}`;
}

test('manifest: start_url e scope relativi (funziona sotto /dietplanner/ e alla radice)', () => {
  const manifest = JSON.parse(leggi('manifest.json'));
  assert.ok(!manifest.start_url.startsWith('/'), `start_url assoluto: ${manifest.start_url}`);
  assert.ok(!manifest.scope.startsWith('/'), `scope assoluto: ${manifest.scope}`);
});

test('manifest: le dimensioni dichiarate di icone e screenshot sono quelle dei file', () => {
  const manifest = JSON.parse(leggi('manifest.json'));
  for (const voce of [...manifest.icons, ...manifest.screenshots]) {
    assert.equal(voce.sizes, dimensioniPng(voce.src), voce.src);
  }
});

test('manifest: theme_color e background_color coincidono con il colore dell\'app (--bg-color e meta theme-color)', () => {
  const manifest = JSON.parse(leggi('manifest.json'));
  const sfondo = leggi('styles/base.css').match(/--bg-color:\s*(#[0-9a-fA-F]{3,8})/)[1].toLowerCase();
  const meta = leggi('index.html').match(/<meta name="theme-color" content="(#[0-9a-fA-F]{3,8})"/)[1].toLowerCase();
  assert.equal(meta, sfondo);
  assert.equal(manifest.theme_color.toLowerCase(), sfondo);
  assert.equal(manifest.background_color.toLowerCase(), sfondo);
});

test('apple-touch-icon è un PNG che esiste (iOS ignora gli SVG)', () => {
  const href = leggi('index.html').match(/<link rel="apple-touch-icon"[^>]*href="([^"]+)"/)[1];
  assert.match(href, /\.png$/);
  assert.ok(existsSync(join(RADICE, href)));
});

test('menu mobile: scorrevole e alto quanto lo schermo visibile (dvh), non 100vh che include le barre del browser', () => {
  const regola = leggi('styles/base.css').match(/\.main-nav\.is-mobile\s*\{([^}]*)\}/)[1];
  assert.match(regola, /overflow-y:\s*auto/);
  assert.match(regola, /height:\s*calc\(100dvh - 60px\)/);
});

test('run_docker.sh: riavviabile (--rm, nome corretto), versione di nginx fissa, non monta .git e node_modules', () => {
  const script = leggi('run_docker.sh').replace(/^#.*$/gm, ''); // senza i commenti
  assert.match(leggi('run_docker.sh'), /^#!\/usr\/bin\/env bash/);
  assert.match(script, /--rm/);
  assert.doesNotMatch(script, /dietplannet/);
  assert.doesNotMatch(script, /nginx:latest/);
  assert.doesNotMatch(script, /"\$\(?(pwd|PWD)\)?":|\$PWD:\/usr/, 'non monta l\'intera cartella');
  assert.doesNotMatch(script, /node_modules|\.git[/":]/);
});
