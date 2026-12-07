// Logica dell'interfaccia che si prova senza browser: le funzioni pure esportate dai moduli di src/ui (con un DOM finto per gli import).
// Dati sintetici. Il fuso orario è fissato su Europa/Roma: i difetti di data compaiono solo con il cambio dell'ora.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.TZ = 'Europe/Rome';

// state.js importa trainer.js, che importa audioFeedback.js: all'importazione chiede le voci di sintesi vocale.
const synth = { getVoices: () => [] };
globalThis.window = { speechSynthesis: synth };
globalThis.speechSynthesis = synth;
globalThis.document = Object.assign(new EventTarget(), { getElementById: () => null });
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
};

const S = await import('../../src/core/state.js');
const { buildBackup, BACKUP_SCHEMA_VERSION } = await import('../../src/ui/interactions/profileInteractions.js');
const { correlationPoints, hasOlderData } = await import('../../src/ui/charts.js');
const { normalizeHubUrl, filterAndSortPackages, exploreAction } = await import('../../src/ui/pageRenderers.js');
const { validateMealDraft, gramsPlaceholder } = await import('../../src/ui/modals/mealEditorModal.js');
const { getActiveMealSlots } = await import('../../src/ui/plannerRenderer.js');
const { renderPreviewList } = await import('../../src/ui/modals/packagePreviewModal.js');

const vuoto = {
  weeklyPlan: {}, weeklyWorkouts: {}, workoutHistory: {}, biometricData: [], userProfile: {}, userGoals: {},
  masterIngredientList: [], masterMealList: [], masterWorkoutList: [], masterWorkoutTemplateList: [],
};

// ---- Backup -----------------------------------------------------------------------------------------------

test('backup: esercizi e schemi sono nel file e il ripristino li ritrova (andata e ritorno)', () => {
  const esercizi = [{ id: 'ex_1', name: 'Squat di prova', execution_mode: 'logging' }];
  const schemi = [{ id: 7, name: 'Scheda di prova', exercises: [{ id: 'ex_1', instanceId: 1 }] }];
  S.setAppState({
    ...vuoto,
    masterWorkoutList: esercizi,
    masterWorkoutTemplateList: schemi,
    masterIngredientList: [{ id: 'ing_a', nome: 'A', kcal_per_100g: 100 }],
    masterMealList: [{ id: 'meal_1', nomePasto: 'Pasto', tipoPasto: ['Pranzo'], ingredienti: [{ id: 'ing_a', quantita_g: 100 }] }],
    userProfile: { nickname: 'Prova', enablePreNanna: true },
    biometricData: [{ date: '2026-12-01', weight: '80' }],
  });

  const file = JSON.stringify(buildBackup(S.getState())); // come il file scaricato
  const backup = JSON.parse(file);
  assert.equal(backup.schemaVersion, BACKUP_SCHEMA_VERSION);
  assert.deepEqual(backup.masterWorkoutList, esercizi);
  assert.deepEqual(backup.masterWorkoutTemplateList, schemi);

  S.setAppState(vuoto); // l'utente cancella tutto...
  assert.equal(S.getState().masterWorkoutTemplateList.length, 0);
  S.setAppState(backup); // ...e ripristina
  const st = S.getState();
  assert.deepEqual(st.masterWorkoutList, esercizi);
  assert.deepEqual(st.masterWorkoutTemplateList, schemi);
  assert.deepEqual(st.masterMealList.map((m) => m.id), ['meal_1']);
  assert.deepEqual(st.userProfile, { nickname: 'Prova', enablePreNanna: true });
  assert.deepEqual(st.biometricData, [{ date: '2026-12-01', weight: '80' }]);
});

// ---- Grafico di correlazione ---------------------------------------------------------------------------------

test('il fuso di prova ha davvero il cambio dell\'ora (altrimenti i test di data non provano nulla)', () => {
  assert.equal(new Date(2026, 2, 28, 12).getTimezoneOffset(), -60);
  assert.equal(new Date(2026, 2, 30, 12).getTimezoneOffset(), -120);
});

test('correlazione: attraversando il cambio all\'ora legale ogni giorno conta una volta sola', () => {
  // Colazione con kcal diverse ogni giorno dal 26 al 31 marzo (il 29 marzo 2026 scatta l'ora legale).
  const piano = {};
  [100, 200, 300, 400, 500, 600].forEach((k, i) => { piano[`2026-03-${26 + i}-Colazione`] = { calories_min: k, calories_max: k }; });
  const bio = [{ date: '2026-03-26', weight: '80' }, { date: '2026-04-01', weight: '79.4' }];

  const [p] = correlationPoints(bio, piano, getActiveMealSlots({}));
  assert.equal(p.x, 350); // (100+200+300+400+500+600)/6; con il vecchio ciclo in UTC il 29 contava due volte: 357,1
  assert.ok(Math.abs(p.y - (-0.1)) < 1e-9);
});

test('correlazione: contano anche gli slot opzionali attivi nel profilo', () => {
  const piano = {
    '2026-12-01-Colazione': { calories_min: 300, calories_max: 300 },
    '2026-12-01-Pre-Nanna': { calories_min: 100, calories_max: 100 },
  };
  const bio = [{ date: '2026-12-01', weight: '80' }, { date: '2026-12-02', weight: '79.9' }];

  assert.equal(correlationPoints(bio, piano, getActiveMealSlots({}))[0].x, 300);
  assert.equal(correlationPoints(bio, piano, getActiveMealSlots({ enablePreNanna: true }))[0].x, 400);
});

test('correlazione: senza pasti pianificati o con date uguali non produce punti', () => {
  assert.deepEqual(correlationPoints([{ date: '2026-12-01', weight: '80' }, { date: '2026-12-05', weight: '79' }], {}, getActiveMealSlots({})), []);
  assert.deepEqual(correlationPoints([{ date: '2026-12-01', weight: '80' }, { date: '2026-12-01', weight: '79' }], {}, getActiveMealSlots({})), []);
});

test('freccia indietro: abilitata se prima della finestra c\'è una misurazione, anche con la finestra vuota', () => {
  const bio = [{ date: '2026-10-01', weight: '80' }];
  assert.equal(hasOlderData(bio, new Date(2026, 11, 1)), true); // finestra di dicembre senza pesate
  assert.equal(hasOlderData(bio, new Date(2026, 9, 1)), false); // la finestra comincia il giorno della pesata più vecchia
  assert.equal(hasOlderData([], new Date(2026, 11, 1)), false);
});

// ---- Esplora ----------------------------------------------------------------------------------------------

test('URL dell\'hub: la barra finale c\'è sempre e l\'indice si trova nella cartella giusta', () => {
  const base = normalizeHubUrl('https://itbiohacker.github.io/BiohackerHub');
  assert.equal(base, 'https://itbiohacker.github.io/BiohackerHub/');
  assert.equal(new URL('package-index.json', base).href, 'https://itbiohacker.github.io/BiohackerHub/package-index.json');
  assert.equal(normalizeHubUrl('  https://host.example/hub/  '), 'https://host.example/hub/');
  assert.equal(normalizeHubUrl('https://host.example'), 'https://host.example/');
  // un URL che finisce con un file punta alla sua cartella (prima diventava .../index.html/)
  assert.equal(normalizeHubUrl('https://host.example/hub/index.html'), 'https://host.example/hub/');
  assert.equal(normalizeHubUrl('https://host.example/hub/package-index.json'), 'https://host.example/hub/');
  for (const male of ['', 'hub', 'ftp://host/hub', 'javascript:alert(1)', null, undefined]) assert.equal(normalizeHubUrl(male), null, String(male));
});

test('Esplora: un manifest senza descrizione o autore non fa lanciare il filtro né l\'ordine', () => {
  const pacchetti = [{ title: 'Zeta', url: 'u1' }, { title: 'Alfa', description: 'dieta', author: 'Mario', url: 'u2' }, { description: 'senza titolo', url: 'u3' }];
  assert.deepEqual(filterAndSortPackages(pacchetti, { searchTerm: 'zeta' }).map((p) => p.url), ['u1']);
  assert.deepEqual(filterAndSortPackages(pacchetti, { searchTerm: 'dieta' }).map((p) => p.url), ['u2']);
  assert.deepEqual(filterAndSortPackages(pacchetti, { sortOrder: 'name_asc' }).map((p) => p.url), ['u3', 'u2', 'u1']);
  assert.deepEqual(filterAndSortPackages(pacchetti, { sortOrder: 'name_desc' }).map((p) => p.url), ['u1', 'u2', 'u3']);
  assert.deepEqual(filterAndSortPackages(pacchetti, { sortOrder: 'author' }).map((p) => p.url), ['u1', 'u3', 'u2']);
  assert.deepEqual(filterAndSortPackages(pacchetti, { activeTags: ['x'] }), []);
});

test('Esplora: un hub con indice vuoto non rilancia il caricamento a ogni render', () => {
  assert.equal(exploreAction({ packages: [] }), 'load'); // primo render
  assert.equal(exploreAction({ packages: [], status: 'idle' }), 'load');
  assert.equal(exploreAction({ packages: [], status: 'loading' }), 'loading'); // render durante il caricamento (es. si digita nella ricerca)
  assert.equal(exploreAction({ packages: [], status: 'done' }), 'empty'); // caricato, ma nessun pacchetto valido: il vecchio codice qui ripartiva
  assert.equal(exploreAction({ packages: [], status: 'error' }), 'error');
  assert.equal(exploreAction({ packages: [{ title: 'p' }], status: 'done' }), 'show');
});

// ---- Editor dei pasti ---------------------------------------------------------------------------------------

test('pasto: serve almeno un tipo e ogni ingrediente deve avere una quantità', () => {
  const ingredienti = [{ id: 'ing_a', nome: 'Avena', kcal_per_100g: 380 }, { id: 'ing_u', nome: 'Uovo', kcal_per_100g: 140, g_per_pezzo: 60 }];
  const pasto = (extra) => ({ id: 'm', nomePasto: 'Pasto', tipoPasto: ['Colazione'], ingredienti: [{ id: 'ing_a', quantita_g: 50 }], ...extra });

  assert.equal(validateMealDraft(pasto(), ingredienti), null);
  assert.match(validateMealDraft(pasto({ nomePasto: '' }), ingredienti), /obbligatori/);
  assert.match(validateMealDraft(pasto({ tipoPasto: [] }), ingredienti), /tipo di pasto/); // sarebbe invisibile nel planner
  assert.match(validateMealDraft(pasto({ ingredienti: [{ id: 'ing_a', quantita_g: null, quantita_pezzi: null }] }), ingredienti), /Avena/);
  // pezzi con g_per_pezzo noto: vale; senza: la quantità non si può calcolare
  assert.equal(validateMealDraft(pasto({ ingredienti: [{ id: 'ing_u', quantita_pezzi: 2 }] }), ingredienti), null);
  assert.match(validateMealDraft(pasto({ ingredienti: [{ id: 'ing_a', quantita_pezzi: 2 }] }), ingredienti), /grammi per pezzo/);
  // un intervallo (quantita_g_min/max) è una quantità valida
  assert.equal(validateMealDraft(pasto({ ingredienti: [{ id: 'ing_a', quantita_g_min: 40, quantita_g_max: 60 }] }), ingredienti), null);
});

test('pasto: il campo Grammi mostra l\'intervallo come segnaposto invece di apparire vuoto', () => {
  assert.equal(gramsPlaceholder({ quantita_g_min: 100, quantita_g_max: 150 }), '100-150');
  assert.equal(gramsPlaceholder({ quantita_g_min: 100, quantita_g_max: 100 }), '100');
  assert.equal(gramsPlaceholder({ quantita_g: 80 }), 'Grammi');
  assert.equal(gramsPlaceholder({ quantita_g: null, quantita_pezzi: null }), 'Grammi');
});

test('slot attivi: i cinque fissi più gli opzionali scelti nel profilo', () => {
  assert.deepEqual(getActiveMealSlots({}), ['Colazione', 'Spuntino Mattutino', 'Pranzo', 'Spuntino Pomeridiano', 'Cena']);
  assert.deepEqual(getActiveMealSlots({ enablePreWorkout: true, enablePreNanna: true }).slice(5), ['Pre-Workout', 'Pre-Nanna']);
});

// ---- Anteprima del pacchetto ------------------------------------------------------------------------------

test('anteprima pacchetto: i nomi del pacchetto sono testo, mai HTML', () => {
  const html = renderPreviewList('Pasti', [{ nomePasto: '<img src=x onerror=alert(1)>' }, { nomePasto: 'Pane "integrale" & burro' }, {}], 'nomePasto');
  assert.equal(html.includes('<img'), false);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('Pane &quot;integrale&quot; &amp; burro'));
  assert.equal(html.includes('undefined'), false); // un elemento senza il campo non scrive "undefined"
  assert.equal(renderPreviewList('Pasti', [], 'nomePasto'), '');
  assert.equal(renderPreviewList('Pasti', null, 'nomePasto'), '');
});
