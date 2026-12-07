// Ripristino di un backup (setAppState) e pasti nel formato vecchio, senza DOM. Dati sintetici.
// Come in state.test.mjs: document è un EventTarget e localStorage sta in memoria; lo stato è unico per processo.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
const synth = { getVoices: () => [] };
globalThis.window = { speechSynthesis: synth };
globalThis.speechSynthesis = synth;
globalThis.document = new EventTarget();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
};

const K = await import('../../src/utils/constants.js');
const S = await import('../../src/core/state.js');
const { processMealsWithMacros } = await import('../../src/core/calorieCalculator.js');

const LEGACY_HUB_URL = 'https://itbiohacker.github.io/BiohackerHub/BiohackerHub/';
const ing = (id, kcal) => ({ id, nome: id, kcal_per_100g: kcal, prot_per_100g: 10, carb_per_100g: 10, fat_per_100g: 1 });
const pasto = (id, g) => ({ id, nomePasto: id, tipoPasto: 'Pranzo', ingredienti: [{ id: 'ing_a', quantita_g: g }] });
const backup = (parti = {}) => ({
  weeklyPlan: {}, weeklyWorkouts: {}, workoutHistory: {}, masterWorkoutTemplateList: [], masterWorkoutList: [],
  biometricData: [], userProfile: {}, userGoals: {},
  masterIngredientList: [ing('ing_a', 100)], masterMealList: [pasto('meal_1', 200)],
  ...parti,
});

function reset(parti = {}) {
  store.clear();
  S.setAppState(backup(parti));
}

// Tutto ciò che un backup rifiutato non deve aver toccato: i campi dello stato (per riferimento) e il salvataggio.
const CAMPI = ['weeklyPlan', 'weeklyWorkouts', 'workoutHistory', 'masterWorkoutTemplateList', 'biometricData', 'userProfile',
  'userGoals', 'masterIngredientList', 'masterMealList', 'masterWorkoutList', 'contentHubUrl'];

function assertRifiutato(dati, messaggio) {
  const prima = S.getState();
  const salvato = new Map(store);
  assert.throws(() => S.setAppState(dati), messaggio);
  const dopo = S.getState();
  for (const c of CAMPI) assert.equal(dopo[c], prima[c], `${c} è cambiato`);
  assert.deepEqual(store, salvato, 'il salvataggio è cambiato');
}

// ---- Backup non valido: lo stato resta com'era --------------------------------------------------------------

test('backup con una lista che non è una lista: errore e stato intatto', () => {
  reset({ userProfile: { nome: 'Prova' }, weeklyPlan: { '2026-12-07-Pranzo': pasto('meal_1', 200) }, contentHubUrl: 'https://hub.example/a/' });
  assertRifiutato(backup({ userProfile: { nome: 'Altro' }, masterMealList: {} }), /masterMealList/);
  assertRifiutato(backup({ biometricData: 'no' }), /biometricData/);
  assertRifiutato(backup({ masterIngredientList: { a: 1 } }), /masterIngredientList/);
  assertRifiutato(backup({ masterWorkoutList: {} }), /masterWorkoutList/);
  assert.equal(S.getState().userProfile.nome, 'Prova');
});

test('backup con un oggetto che è una lista, un testo o un numero: errore e stato intatto', () => {
  reset({ weeklyPlan: { '2026-12-07-Pranzo': pasto('meal_1', 200) } });
  assertRifiutato(backup({ weeklyPlan: [] }), /weeklyPlan/);
  assertRifiutato(backup({ userGoals: 'x' }), /userGoals/);
  assertRifiutato(backup({ workoutHistory: 5 }), /workoutHistory/);
  assertRifiutato(backup({ contentHubUrl: 42 }), /contentHubUrl/);
  assertRifiutato(null, /oggetto/);
  assertRifiutato([], /oggetto/);
});

test('backup con elementi malformati: il ricalcolo lancia ma lo stato torna com\'era e niente viene salvato', () => {
  reset({ userProfile: { nome: 'Prova' } });
  assertRifiutato(backup({ userProfile: { nome: 'Altro' }, masterMealList: [null] }), TypeError);
  assert.equal(S.getState().userProfile.nome, 'Prova');
  assert.equal(S.getState().masterMealList[0].calories_min, 200);
});

test('backup vecchio: campi assenti o null prendono il valore vuoto, esercizi e schemi restano quelli presenti', () => {
  reset({ masterWorkoutList: [{ id: 'es_1', name: 'Squat' }], masterWorkoutTemplateList: [{ id: 't1', name: 'Schema' }],
    biometricData: [{ date: '2026-12-01', weight: 97 }], userProfile: { nome: 'Prova' } });
  const esercizi = S.getState().masterWorkoutList;
  const schemi = S.getState().masterWorkoutTemplateList;

  S.setAppState({ weeklyPlan: null, masterMealList: [pasto('meal_9', 100)], masterIngredientList: [ing('ing_a', 100)], masterWorkoutList: null });

  const s = S.getState();
  assert.deepEqual(s.weeklyPlan, {});
  assert.deepEqual(s.biometricData, []);
  assert.deepEqual(s.userProfile, {});
  assert.equal(s.masterWorkoutList, esercizi);
  assert.equal(s.masterWorkoutTemplateList, schemi);
  assert.equal(s.masterMealList[0].id, 'meal_9');
  assert.equal(s.contentHubUrl, S.DEFAULT_HUB_URL);
});

// ---- Indirizzo dell'hub e pacchetti di Esplora --------------------------------------------------------------

test('ripristinare un backup con il vecchio indirizzo dell\'hub applica la stessa migrazione del caricamento', () => {
  reset();
  S.setAppState(backup({ contentHubUrl: LEGACY_HUB_URL }));
  assert.equal(S.getState().contentHubUrl, S.DEFAULT_HUB_URL);
  assert.equal(store.get(K.LOCAL_STORAGE_KEY_URL), S.DEFAULT_HUB_URL, 'salvato già migrato');
});

test('un indirizzo dell\'hub diverso dal vecchio resta com\'è', () => {
  reset();
  S.setAppState(backup({ contentHubUrl: 'https://hub.example/mio/' }));
  assert.equal(S.getState().contentHubUrl, 'https://hub.example/mio/');
});

test('ripristinare un backup azzera i pacchetti di Esplora, che vengono dall\'hub di prima, e ne forza il ricaricamento', () => {
  reset();
  S.setUiState({ explore: { ...S.getState().ui.explore, packages: [{ id: 'pkg_vecchio' }], status: 'done', searchTerm: 'riso' } });
  assert.equal(S.getState().ui.explore.packages.length, 1);

  S.setAppState(backup({ contentHubUrl: LEGACY_HUB_URL }));

  const { explore } = S.getState().ui;
  assert.deepEqual(explore.packages, []);
  assert.equal(explore.status, 'idle', 'con status "done" e nessun pacchetto la pagina direbbe "hub vuoto" invece di ricaricare');
  assert.equal(explore.searchTerm, 'riso', 'il resto di Esplora non si tocca');
});

// ---- Pasti nel formato vecchio ----------------------------------------------------------------------------

test('un pasto senza lista di ingredienti conserva kcal e macro scritte a mano e non è incompleto', () => {
  const vecchio = { id: 'v1', nomePasto: 'Vecchio', tipoPasto: 'Pranzo', calories_min: 450, calories_max: 520, prot_min: 30, prot_max: 35 };
  const [m] = processMealsWithMacros([vecchio], [ing('ing_a', 100)]);
  assert.equal(m.calories_min, 450);
  assert.equal(m.calories_max, 520);
  assert.equal(m.prot_min, 30);
  assert.equal(m.incompleto, false);
  assert.deepEqual(m.mancanti, []);
  const [t] = processMealsWithMacros([{ ...vecchio, ingredienti: 'riso, tonno' }], [ing('ing_a', 100)]);
  assert.equal(t.calories_min, 450, 'anche con gli ingredienti scritti come testo');
  assert.equal(t.ingredienti, 'riso, tonno');
});

test('ripristino e ricalcolo non azzerano i pasti del formato vecchio, nel catalogo e nel piano', () => {
  const vecchio = { id: 'v1', nomePasto: 'Vecchio', tipoPasto: 'Pranzo', calories_min: 450, calories_max: 520 };
  reset({ masterMealList: [vecchio, pasto('meal_1', 200)], weeklyPlan: { '2026-12-07-Pranzo': { ...vecchio } } });

  assert.equal(S.getState().masterMealList.find((m) => m.id === 'v1').calories_min, 450);
  assert.equal(S.getState().weeklyPlan['2026-12-07-Pranzo'].calories_min, 450);

  S.updateIngredient('ing_a', { kcal_per_100g: 150 }); // ricalcola tutti i pasti
  assert.equal(S.getState().masterMealList.find((m) => m.id === 'v1').calories_min, 450);
  assert.equal(S.getState().masterMealList.find((m) => m.id === 'meal_1').calories_min, 300, 'i pasti con ingredienti si ricalcolano');
  assert.ok(JSON.parse(store.get(K.LOCAL_STORAGE_KEY_MEALS)).some((m) => m.id === 'v1' && m.calories_min === 450), 'salvato com\'è');
});
