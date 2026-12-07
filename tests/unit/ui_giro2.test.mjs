// Correzioni del secondo giro sull'interfaccia (src/ui), provate con un DOM finto minimo. Dati sintetici.
// Ogni test fallisce sul codice precedente: debriefing con defaultSets non numerico, grafici senza Chart.js, quantità 0
// nell'editor dei pasti, tolleranza calorica 0, modalità degli esercizi vecchi, validazione del file di backup.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.TZ = 'Europe/Rome';

// DOM finto: ogni id restituisce sempre lo stesso elemento, che accetta le scritture usate dai renderer.
const elementi = new Map();
const el = (extra = {}) => ({
  innerHTML: '', textContent: '', value: '', placeholder: '', disabled: false, dataset: {},
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  addEventListener() {}, removeEventListener() {},
  querySelector: () => null, querySelectorAll: () => [],
  ...extra,
});
const perId = (id) => {
  if (!elementi.has(id)) elementi.set(id, el());
  return elementi.get(id);
};

// state.js importa trainer.js, che importa audioFeedback.js: all'importazione chiede le voci di sintesi vocale.
const synth = { getVoices: () => [] };
globalThis.window = { speechSynthesis: synth };
globalThis.speechSynthesis = synth;
globalThis.document = Object.assign(new EventTarget(), { getElementById: perId, querySelectorAll: () => [] });
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
};
// Chart.js è un <script> esterno: in questo processo non c'è, come offline.
assert.equal(typeof globalThis.Chart, 'undefined');

const S = await import('../../src/core/state.js');
const { debriefingCardHtml, formatExerciseDetails, renderGoalsPage } = await import('../../src/ui/pageRenderers.js');
const { renderCharts } = await import('../../src/ui/charts.js');
const { applyQuantityInput, openMealEditorModal, mealDataForSave } = await import('../../src/ui/modals/mealEditorModal.js');
const { goalsFromForm } = await import('../../src/ui/interactions/goalsInteractions.js');
const { buildBackup, validateBackupData } = await import('../../src/ui/interactions/profileInteractions.js');

const vuoto = {
  weeklyPlan: {}, weeklyWorkouts: {}, workoutHistory: {}, biometricData: [], userProfile: {}, userGoals: {},
  masterIngredientList: [], masterMealList: [], masterWorkoutList: [], masterWorkoutTemplateList: [],
};

// ---- Debriefing ---------------------------------------------------------------------------------------------

test('debriefing: defaultSets non numerico non finisce in innerHTML', () => {
  const html = debriefingCardHtml({ name: 'Squat di prova', defaultSets: '<img src=x onerror=alert(1)>', setsCompleted: 1, setsData: [] });
  assert.ok(!html.includes('<img'), 'il valore grezzo è finito nell\'HTML');
  assert.match(html, /1\/1/);
});

test('debriefing: senza defaultSets una serie fatta è "Completato"; con 3 serie previste e 2 fatte è "Incompleto"', () => {
  const senza = debriefingCardHtml({ name: 'A', setsCompleted: 1, setsData: [{ reps: 8 }] });
  assert.match(senza, /debriefing-card completed/);
  assert.match(senza, /1\/1/);
  assert.ok(!senza.includes('undefined'));

  const meta = debriefingCardHtml({ name: 'B', defaultSets: '3', setsCompleted: 2, setsData: [] });
  assert.match(meta, /debriefing-card incomplete/);
  assert.match(meta, /2\/3/);
  assert.match(debriefingCardHtml({ name: 'C', defaultSets: 3, setsCompleted: 3, setsData: [] }), /debriefing-card completed/);
});

test('debriefing: anche il numero di serie fatte è escapato', () => {
  const html = debriefingCardHtml({ name: 'D', defaultSets: 2, setsCompleted: '<b>x</b>', setsData: [] });
  assert.ok(!html.includes('<b>x</b>'));
});

// ---- Grafici senza Chart.js ---------------------------------------------------------------------------------

test('grafici offline (Chart.js assente): nessun errore e le statistiche del peso si vedono', () => {
  S.setAppState({
    ...vuoto,
    biometricData: [
      { date: '2026-11-20', weight: '82' }, { date: '2026-11-27', weight: '81.4' }, { date: '2026-12-04', weight: '80.9' },
    ],
  });
  assert.doesNotThrow(() => renderCharts());
  assert.match(perId('charts-summary-stats').innerHTML, /kg/);
  assert.match(perId('charts-summary-stats').innerHTML, /80\.9/);
});

// ---- Editor dei pasti: quantità 0 e intervalli --------------------------------------------------------------

test('quantità: lo 0 resta 0, il campo vuoto è null, e l\'intervallo vecchio sparisce', () => {
  assert.deepEqual(applyQuantityInput({ id: 'a', quantita_g: 50 }, 'quantita_g', '0'), { id: 'a', quantita_g: 0 });
  assert.deepEqual(applyQuantityInput({ id: 'a', quantita_g: 50 }, 'quantita_g', ''), { id: 'a', quantita_g: null });
  assert.deepEqual(applyQuantityInput({ id: 'a', quantita_g: 50 }, 'quantita_g', 'abc'), { id: 'a', quantita_g: null });
  assert.deepEqual(applyQuantityInput({ id: 'a', quantita_g: 50 }, 'quantita_g', '12.5'), { id: 'a', quantita_g: 12.5 });

  const conIntervallo = { id: 'a', quantita_g: null, quantita_g_min: 40, quantita_g_max: 60 };
  assert.deepEqual(applyQuantityInput({ ...conIntervallo }, 'quantita_g', '70'), { id: 'a', quantita_g: 70 });
  assert.deepEqual(applyQuantityInput({ ...conIntervallo }, 'quantita_pezzi', '2'), { id: 'a', quantita_g: null, quantita_pezzi: 2 });
});

function apriEditor(meal) {
  const ascoltatori = {};
  const modalBody = el({ addEventListener: (tipo, fn) => { ascoltatori[tipo] = fn; } });
  const form = el({ elements: { id: { value: '' }, nomePasto: { value: '' } } });
  const campi = { '#meal-editor-form': form, '#meal-editor-title': el(), '#meal-editor-save-btn': el(), '.modal-body': modalBody };
  elementi.set('meal-editor-modal', el({ querySelector: (sel) => campi[sel] }));
  openMealEditorModal(meal);
  return ascoltatori;
}

test('editor pasti: una quantità di 0 g si vede nel campo (non vuoto)', () => {
  S.setAppState({ ...vuoto, masterIngredientList: [{ id: 'ing_a', nome: 'Avena', kcal_per_100g: 100 }] });
  apriEditor({ id: 'm1', nomePasto: 'Prova', tipoPasto: ['Pranzo'], ingredienti: [{ id: 'ing_a', quantita_g: 0 }] });
  assert.match(perId('meal-editor-ingredients-list').innerHTML, /name="quantita_g_0"[^>]*value="0"/);
});

test('editor pasti: svuotando i grammi di un ingrediente a intervallo il vecchio intervallo non conta più', () => {
  S.setAppState({ ...vuoto, masterIngredientList: [{ id: 'ing_a', nome: 'Avena', kcal_per_100g: 100 }] });
  const ascoltatori = apriEditor({ id: 'm1', nomePasto: 'Prova', tipoPasto: ['Pranzo'], ingredienti: [{ id: 'ing_a', quantita_g_min: 40, quantita_g_max: 60 }] });
  assert.match(perId('meal-editor-totals').innerHTML, /40 - 60 Kcal/);

  const grammi = el({ name: 'quantita_g_0', value: '', placeholder: '40-60' });
  grammi.matches = (sel) => sel === 'input[name^="quantita_g"]';
  grammi.closest = () => ({ dataset: { index: '0' }, querySelector: () => grammi });
  ascoltatori.input({ target: grammi });

  assert.ok(!/Kcal/.test(perId('meal-editor-totals').innerHTML), 'restano i vecchi grammi min/max');
  assert.equal(grammi.placeholder, 'Grammi');
});

// ---- Obiettivi: tolleranza 0 -----------------------------------------------------------------------------------

const modulo = (campi) => new Map(Object.entries(campi));

test('obiettivi: la tolleranza 0 resta 0; vuota o negativa torna a 100', () => {
  const base = { avg_calories: '2000', min_protein: '120', num_workouts: '3', target_weight: '75.5' };
  assert.equal(goalsFromForm(modulo({ ...base, kcal_tolerance: '0' })).kcal_tolerance, 0);
  assert.equal(goalsFromForm(modulo({ ...base, kcal_tolerance: '50' })).kcal_tolerance, 50);
  assert.equal(goalsFromForm(modulo({ ...base, kcal_tolerance: '' })).kcal_tolerance, 100);
  assert.equal(goalsFromForm(modulo({ ...base, kcal_tolerance: '-5' })).kcal_tolerance, 100);
  assert.equal(goalsFromForm(modulo(base)).kcal_tolerance, 100);
  assert.deepEqual(goalsFromForm(modulo({ ...base, kcal_tolerance: '0' })), {
    avg_calories: 2000, kcal_tolerance: 0, min_protein: 120, num_workouts: 3, target_weight: 75.5,
  });
});

test('obiettivi: la pagina mostra la tolleranza 0 e lascia vuoto il campo solo se manca', () => {
  const campo = () => ({ value: null });
  const form = el({ elements: { avg_calories: campo(), num_workouts: campo(), kcal_tolerance: campo(), min_protein: campo(), target_weight: campo() } });
  elementi.set('goals-form', form);
  renderGoalsPage({ userGoals: { avg_calories: 2000, kcal_tolerance: 0 } });
  assert.equal(form.elements.kcal_tolerance.value, 0);
  renderGoalsPage({ userGoals: { avg_calories: 2000 } });
  assert.equal(form.elements.kcal_tolerance.value, '');
});

// ---- Libreria esercizi: modalità dei formati vecchi ---------------------------------------------------------------

test('libreria: un vecchio esercizio type "time" è una tenuta (durata), non un tempo guidato (ripetizioni)', () => {
  const vecchio = { id: 'e1', name: 'Plank di prova', type: 'time', defaultSets: 3, defaultRest: 30, defaultDuration: 45 };
  assert.equal(formatExerciseDetails(vecchio), '3 set | Riposo: 30s | 45s');
  assert.equal(formatExerciseDetails({ ...vecchio, execution_mode: 'guided_tempo', defaultReps: 10 }), '3 set | Riposo: 30s | 10 reps');
  assert.equal(formatExerciseDetails({ id: 'e2', name: 'Senza modalità', defaultSets: 4, defaultRest: 60, defaultReps: 8 }), '4 set | Riposo: 60s | 8 reps');
  assert.equal(formatExerciseDetails({ id: 'e3', name: 'Con peso', execution_mode: 'logging', defaultSets: 3, defaultRepsMin: 6, defaultRepsMax: 8 }), '3 set | Riposo: 0s | 6-8 reps');
});

// ---- Ripristino del backup: validazione del file --------------------------------------------------------------

test('backup: il file deve avere oggetti e liste veri', () => {
  const buono = { weeklyPlan: {}, weeklyWorkouts: {}, workoutHistory: {}, biometricData: [], userProfile: {}, userGoals: {}, masterIngredientList: [], masterMealList: [] };
  assert.equal(validateBackupData(buono), null);
  assert.equal(validateBackupData({ weeklyPlan: {} }), null); // backup vecchio: gli altri campi mancano

  for (const cattivo of [null, [], 'testo', 42, {}, { weeklyPlan: null }, { weeklyPlan: [] }, { weeklyPlan: 'x' }]) {
    assert.match(validateBackupData(cattivo) ?? '', /./, `accettato: ${JSON.stringify(cattivo)}`);
  }
  assert.match(validateBackupData({ ...buono, masterMealList: {} }), /masterMealList/);
  assert.match(validateBackupData({ ...buono, biometricData: 'no' }), /biometricData/);
  assert.match(validateBackupData({ ...buono, userProfile: [] }), /userProfile/);
  assert.match(validateBackupData({ ...buono, workoutHistory: [] }), /workoutHistory/);
});

test('backup: un backup scritto da buildBackup è valido', () => {
  S.setAppState(vuoto);
  assert.equal(validateBackupData(JSON.parse(JSON.stringify(buildBackup(S.getState())))), null);
});

// ---------- giro 3 (revisione finale) ----------

test('giro 3: un pasto in formato vecchio salvato senza ingredienti nuovi tiene ingredienti testuali e kcal', () => {
  const bozza = { id: 'v', nomePasto: 'Vecchio rinominato', tipoPasto: ['Cena'], ingredienti: [] };
  assert.equal('ingredienti' in mealDataForSave(bozza, true), false);
  assert.deepEqual(mealDataForSave(bozza, false).ingredienti, []); // pasto normale: la lista vuota resta
  const conNuovi = { ...bozza, ingredienti: [{ id: 'riso', quantita_g: 80 }] };
  assert.equal(mealDataForSave(conNuovi, true).ingredienti.length, 1); // se l'utente aggiunge ingredienti, valgono quelli
});

test('giro 3: backup con contentHubUrl non testuale rifiutato prima della conferma', () => {
  assert.match(validateBackupData({ weeklyPlan: {}, contentHubUrl: 42 }) ?? '', /contentHubUrl/);
  assert.equal(validateBackupData({ weeklyPlan: {}, contentHubUrl: 'https://esempio.it/hub/' }), null);
});

test('giro 3: serie previste come nel trainer anche con Infinity', () => {
  assert.match(debriefingCardHtml({ name: 'E', defaultSets: Infinity, setsCompleted: 1, setsData: [] }), /debriefing-card completed/);
  assert.match(debriefingCardHtml({ name: 'F', defaultSets: 'Infinity', setsCompleted: 1, setsData: [] }), /debriefing-card completed/);
});
