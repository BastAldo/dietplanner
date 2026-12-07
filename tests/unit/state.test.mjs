// Stato dell'app senza DOM: si finge solo l'indispensabile (document come EventTarget, localStorage in memoria).
// Dati sintetici. Lo stato è unico per processo, quindi ogni test riparte da setAppState.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
const failKeys = new Set(); // chiavi per cui setItem lancia (quota piena)
let storageBroken = false; // getItem lancia (cookie bloccati)
// state.js importa trainer.js, che importa audioFeedback.js: all'importazione chiede le voci di sintesi vocale.
const synth = { getVoices: () => [] };
globalThis.window = { speechSynthesis: synth };
globalThis.speechSynthesis = synth;
globalThis.document = new EventTarget();
globalThis.localStorage = {
  getItem: (k) => {
    if (storageBroken) throw new Error('SecurityError');
    return store.has(k) ? store.get(k) : null;
  },
  setItem: (k, v) => {
    if (failKeys.has(k)) throw new Error('QuotaExceededError');
    store.set(k, String(v));
  },
};

const K = await import('../../src/utils/constants.js');
const S = await import('../../src/core/state.js');

const ing = (id, kcal, extra = {}) => ({ id, nome: id, kcal_per_100g: kcal, prot_per_100g: 10, carb_per_100g: 10, fat_per_100g: 1, ...extra });
const pasto = (id, g, extra = {}) => ({ id, nomePasto: id, tipoPasto: 'Pranzo', ingredienti: [{ id: 'ing_a', quantita_g: g }], ...extra });

function reset(parti = {}) {
  store.clear();
  failKeys.clear();
  storageBroken = false;
  S.setAppState({
    weeklyPlan: {},
    weeklyWorkouts: {},
    workoutHistory: {},
    masterWorkoutTemplateList: [],
    masterWorkoutList: [],
    biometricData: [],
    userProfile: {},
    userGoals: {},
    masterIngredientList: [ing('ing_a', 100)],
    masterMealList: [pasto('meal_1', 200)],
    ...parti,
  });
}

// ---- Copia e pulizia della settimana ----------------------------------------------------------------------

test('Copia Settimana copia i pasti, anche negli slot opzionali, e svuota le destinazioni senza origine', () => {
  reset();
  S.setState({ focusedDate: new Date(2026, 11, 9) }); // mercoledì: la settimana va dal 7 al 13 dicembre
  S.updateWeeklyPlan('2026-11-30-Pranzo', 'meal_1');
  S.updateWeeklyPlan('2026-12-01-Post-Workout', 'meal_1');
  S.updateWeeklyPlan('2026-12-08-Post-Workout', 'meal_1'); // destinazione piena: sarà sostituita
  S.updateWeeklyPlan('2026-12-07-Colazione', 'meal_1'); // destinazione senza origine: sparisce
  S.updateWeeklyPlan('2026-12-09-Pre-Nanna', 'meal_1'); // idem, slot opzionale
  S.getState().weeklyWorkouts['2026-11-30-Allenamento'] = [{ instanceId: 1, name: 'Esercizio' }];

  S.copyPreviousWeek();

  const piano = S.getState().weeklyPlan;
  assert.equal(piano['2026-12-07-Pranzo'].id, 'meal_1');
  assert.equal(piano['2026-12-08-Post-Workout'].id, 'meal_1');
  assert.notEqual(piano['2026-12-07-Pranzo'], piano['2026-11-30-Pranzo'], 'la copia non condivide l\'oggetto');
  assert.equal(piano['2026-12-07-Colazione'], undefined);
  assert.equal(piano['2026-12-09-Pre-Nanna'], undefined);
  assert.equal(S.getState().weeklyWorkouts['2026-12-07-Allenamento'][0].name, 'Esercizio');
  assert.ok(store.get(K.LOCAL_STORAGE_KEY_PLAN).includes('2026-12-07-Pranzo'), 'salvato');
});

test('Pulisci Settimana toglie anche gli slot opzionali, solo di quella settimana', () => {
  reset();
  S.setState({ focusedDate: new Date(2026, 11, 9) });
  for (const slot of ['2026-12-07-Pre-Workout', '2026-12-08-Cena', '2026-12-13-Pre-Nanna', '2026-12-10-Post-Workout']) {
    S.updateWeeklyPlan(slot, 'meal_1');
  }
  S.updateWeeklyPlan('2026-11-30-Pre-Nanna', 'meal_1'); // settimana prima
  S.updateWeeklyPlan('2026-12-14-Pre-Workout', 'meal_1'); // settimana dopo

  S.resetCurrentWeek();

  assert.deepEqual(Object.keys(S.getState().weeklyPlan).sort(), ['2026-11-30-Pre-Nanna', '2026-12-14-Pre-Workout']);
});

// ---- Ricalcolo di pasti e piano ---------------------------------------------------------------------------

test('reimportare un pacchetto con un ingrediente corretto aggiorna anche il pasto già nel piano', () => {
  reset();
  S.updateWeeklyPlan('2026-12-07-Pranzo', 'meal_1');
  assert.equal(S.getState().weeklyPlan['2026-12-07-Pranzo'].calories_min, 200);

  S.setPlannerConfig({ ingredienti: [ing('ing_a', 150)] }, 'pacchetto-b');

  assert.equal(S.getState().masterMealList[0].calories_min, 300);
  assert.equal(S.getState().weeklyPlan['2026-12-07-Pranzo'].calories_min, 300);
});

test('modificare un pasto aggiorna anche la sua copia nel piano', () => {
  reset();
  S.updateWeeklyPlan('2026-12-07-Pranzo', 'meal_1');

  S.updateMeal('meal_1', { ingredienti: [{ id: 'ing_a', quantita_g: 100 }] });

  assert.equal(S.getState().weeklyPlan['2026-12-07-Pranzo'].calories_min, 100);
});

test('aggiungere un pasto con lo stesso id di una copia rimasta nel piano la riallinea', () => {
  reset();
  S.updateWeeklyPlan('2026-12-07-Pranzo', 'meal_1');
  S.deleteMeal('meal_1');
  assert.equal(S.getState().weeklyPlan['2026-12-07-Pranzo'].calories_min, 200);

  S.addMeal(pasto('meal_1', 50));

  assert.equal(S.getState().weeklyPlan['2026-12-07-Pranzo'].calories_min, 50);
});

// ---- Etichette dei pacchetti ------------------------------------------------------------------------------

test('lo stesso elemento in due pacchetti tiene entrambi i tag, senza doppioni e senza perdere le etichette dell\'utente', () => {
  reset({ masterIngredientList: [ing('ing_a', 100, { etichette: ['mia'] })] });

  S.setPlannerConfig({ ingredienti: [ing('ing_a', 100)] }, 'A');
  S.setPlannerConfig({ ingredienti: [ing('ing_a', 100, { etichette: ['pkg:B', 'verdura'] })] }, 'B');
  S.setPlannerConfig({ ingredienti: [ing('ing_a', 100)] }, 'B'); // reimport

  const tags = S.getState().masterIngredientList.find((i) => i.id === 'ing_a').etichette;
  assert.deepEqual([...tags].sort(), ['mia', 'pkg:A', 'pkg:B', 'verdura']);
});

test('pasti ed esercizi si comportano come gli ingredienti; senza tag del pacchetto non si inventano etichette', () => {
  reset();
  S.setPlannerConfig({ meals: [pasto('meal_2', 10)], esercizi: [{ id: 'ex_1', name: 'Esercizio' }] }, 'A');
  S.setPlannerConfig({ meals: [pasto('meal_2', 10)], esercizi: [{ id: 'ex_1', name: 'Esercizio' }] }, 'B');
  S.setPlannerConfig({ esercizi: [{ id: 'ex_2', name: 'Altro' }] }, null);

  const st = S.getState();
  assert.deepEqual(st.masterMealList.find((m) => m.id === 'meal_2').etichette, ['pkg:A', 'pkg:B']);
  assert.deepEqual(st.masterWorkoutList.find((e) => e.id === 'ex_1').etichette, ['pkg:A', 'pkg:B']);
  assert.equal('etichette' in st.masterWorkoutList.find((e) => e.id === 'ex_2'), false);
});

// ---- localStorage -----------------------------------------------------------------------------------------

test('valori JSON validi ma del tipo sbagliato non fanno cadere l\'avvio', (t) => {
  t.mock.method(console, 'error', () => {});
  reset();
  store.set(K.LOCAL_STORAGE_KEY_PLAN, 'null');
  store.set(K.LOCAL_STORAGE_KEY_WORKOUTS, '[1,2]');
  store.set(K.LOCAL_STORAGE_KEY_MEALS, '"testo"');
  store.set(K.LOCAL_STORAGE_KEY_BIOMETRICS, '{"a":1}');
  store.set(K.LOCAL_STORAGE_KEY_PROFILE, 'non json');

  S.loadStateFromLocalStorage();

  const st = S.getState();
  assert.deepEqual(st.weeklyPlan, {});
  assert.deepEqual(st.weeklyWorkouts, {});
  assert.deepEqual(st.masterMealList, []);
  assert.deepEqual(st.biometricData, []);
  assert.deepEqual(st.userProfile, {});
});

test('i dati salvati bene si ricaricano; le chiavi assenti lasciano i valori correnti', () => {
  reset();
  S.updateWeeklyPlan('2026-12-07-Pranzo', 'meal_1');
  store.delete(K.LOCAL_STORAGE_KEY_INGREDIENTS);

  S.loadStateFromLocalStorage();

  assert.equal(S.getState().weeklyPlan['2026-12-07-Pranzo'].id, 'meal_1');
  assert.equal(S.getState().masterIngredientList.length, 1);
});

test('localStorage non leggibile (SecurityError): l\'avvio non lancia', (t) => {
  t.mock.method(console, 'error', () => {});
  reset();
  storageBroken = true;
  assert.doesNotThrow(() => S.loadStateFromLocalStorage());
  assert.doesNotThrow(() => S.setContentHubUrl('https://esempio.test/'));
  assert.equal(S.getState().contentHubUrl, 'https://esempio.test/');
});

test('quota piena su una chiave: la UI viene avvisata, le altre chiavi si salvano e il cambiamento arriva alla UI', (t) => {
  t.mock.method(console, 'error', () => {});
  reset();
  failKeys.add(K.LOCAL_STORAGE_KEY_WORKOUT_HISTORY);
  const errori = [];
  let cambi = 0;
  const onErrore = (e) => errori.push(e.detail.keys);
  const onCambio = () => { cambi += 1; };
  document.addEventListener('storageError', onErrore);
  document.addEventListener('stateChange', onCambio);
  try {
    S.saveUserGoals({ avg_calories: 1800 });
  } finally {
    document.removeEventListener('storageError', onErrore);
    document.removeEventListener('stateChange', onCambio);
  }

  assert.equal(cambi, 1, 'notify() parte comunque');
  assert.deepEqual(errori, [[K.LOCAL_STORAGE_KEY_WORKOUT_HISTORY]]);
  assert.equal(JSON.parse(store.get(K.LOCAL_STORAGE_KEY_GOALS)).avg_calories, 1800);
  assert.equal(S.saveStateToLocalStorage(), false);
  failKeys.clear();
  assert.equal(S.saveStateToLocalStorage(), true);
});

// ---- Storico allenamenti ----------------------------------------------------------------------------------

test('correggere le ripetizioni nello storico ricalcola le kcal bruciate', () => {
  const serie = (reps) => [{ reps, weight: 20 }, { reps, weight: 20 }, { reps, weight: 20 }];
  reset({
    biometricData: [{ date: '2026-12-07', weight: 80 }],
    workoutHistory: {
      '2026-12-07': [{
        type: 'structured', date: '2026-12-07', startTime: 1000, totalTonnage: 600, totalCaloriesBurned: 22,
        // esercizio senza cronometro: durata stimata da 2,5 s a ripetizione più 60 s di riposo tra le serie
        exercises: [{ instanceId: 1, name: 'Esercizio', met_value: 5, defaultRest: 60, totalTime: 0, setsData: serie(10), tonnage: 600 }],
      }],
    },
  });

  S.updateExerciseSetsInHistory('2026-12-07', 1000, 1, serie(20));

  const w = S.getState().workoutHistory['2026-12-07'][0];
  assert.equal(w.totalTonnage, 1200);
  assert.equal(w.totalCaloriesBurned, 30); // 5 MET * 80 kg * (150 s + 120 s) / 3600
});

test('senza peso registrato le kcal dello storico restano quelle già salvate', () => {
  reset({
    workoutHistory: {
      '2026-12-07': [{
        type: 'structured', date: '2026-12-07', startTime: 1000, totalTonnage: 0, totalCaloriesBurned: 0,
        exercises: [{ instanceId: 1, name: 'Esercizio', met_value: 5, defaultRest: 60, totalTime: 0, setsData: [{ reps: 10, weight: 0 }], tonnage: 0 }],
      }],
    },
  });
  S.updateExerciseSetsInHistory('2026-12-07', 1000, 1, [{ reps: 20, weight: 0 }]);
  assert.equal(S.getState().workoutHistory['2026-12-07'][0].totalCaloriesBurned, 0);
});
