// Loop dell'allenamento, timer, tempi registrati, coda e voce, senza browser (ambiente finto in trainer_ambiente.mjs).
// Gli allenamenti girano in tempo reale con fasi di pochi decimi di secondo. Dati sintetici.
import { pausa, attendi } from './trainer_ambiente.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  initializeWorkout, startWorkout, pauseWorkout, resumeWorkout, endWorkout, skipPhase, collectSetData, resetWorkoutState,
} from '../../src/core/trainer.js';
import { getWorkoutState, updateState } from '../../src/core/trainer/state.js';
import { runTimerAnimation, mantieniSchermoAcceso, rilasciaSchermo } from '../../src/core/trainer/animation.js';
import { buildFullWorkoutQueue, getExecutionMode } from '../../src/core/trainer/queueBuilder.js';
import { getState } from '../../src/core/state.js';
import { speak } from '../../src/utils/audioFeedback.js';

const statico = (extra = {}) => ({
  instanceId: 1, name: 'Plank sintetico', execution_mode: 'guided_static', defaultSets: 1, defaultDuration: 0.3, defaultRest: 0, defaultWeight: 0, ...extra,
});
const tempo = (extra = {}) => ({
  instanceId: 2, name: 'Squat sintetico', execution_mode: 'guided_tempo', defaultSets: 2, defaultReps: 1, defaultRest: 0.4, defaultWeight: 20,
  defaultTempo: { up: 0.1, hold: 0, down: 0.1 }, ...extra,
});

// Prepara un allenamento senza voce (le fasi 'speech' e 'audio' diventano no-op) e restituisce la coda.
function prepara(esercizi) {
  initializeWorkout(esercizi, '2026-12-07');
  updateState({ isAudioEnabled: false });
  return getWorkoutState().fullExecutionQueue;
}

// Istante in cui compare per la prima volta ciascun indice della coda.
function registraFasi() {
  const visti = new Map();
  const ascolta = () => {
    const { currentQueueIndex } = getWorkoutState();
    if (!visti.has(currentQueueIndex)) visti.set(currentQueueIndex, performance.now());
  };
  document.addEventListener('workoutStateChange', ascolta);
  return { visti, ferma: () => document.removeEventListener('workoutStateChange', ascolta) };
}

const finito = () => getWorkoutState().status === 'finished';

test('Pausa e Riprendi durante un timer non lanciano un secondo loop: il recupero dura quanto pianificato', async () => {
  const coda = prepara([statico({ defaultSets: 2, defaultDuration: 0.3, defaultRest: 0.5 })]);
  const iTenuta = coda.findIndex((f) => f.type === 'static_hold');
  const iRecupero = coda.findIndex((f) => f.type === 'rest');
  const fasi = registraFasi();

  await startWorkout();
  await attendi(() => getWorkoutState().currentQueueIndex === iTenuta);
  await pausa(100);
  pauseWorkout();
  assert.equal(getWorkoutState().status, 'paused');
  await pausa(150);
  resumeWorkout();
  await attendi(finito);
  fasi.ferma();

  const durataRecupero = fasi.visti.get(iRecupero + 1) - fasi.visti.get(iRecupero);
  assert.ok(durataRecupero >= 450, `il recupero pianificato di 500 ms è durato ${Math.round(durataRecupero)} ms`);
  const stato = getWorkoutState();
  assert.deepEqual(stato.setsData.map((d) => d.set), [1, 2]);
  assert.ok(stato.restMs >= 450 && stato.restMs < 700, `restMs ${stato.restMs}`);
  // La tenuta in pausa non conta: 300 ms di tenuta effettiva per serie, non di più
  for (const d of stato.setsData) assert.ok(d.duration >= 250 && d.duration < 450, `durata serie ${d.duration}`);
});

test('con l\'allenamento in pausa ◀ e ▶ cambiano fase e Riprendi riparte da quella nuova', async () => {
  const coda = prepara([statico({ defaultDuration: 0.6 })]);
  const iTenuta = coda.findIndex((f) => f.type === 'static_hold');

  await startWorkout();
  await attendi(() => getWorkoutState().currentQueueIndex === iTenuta);
  await pausa(100);
  pauseWorkout();
  skipPhase(1);
  assert.equal(getWorkoutState().currentQueueIndex, iTenuta + 1, 'in pausa il salto avanti cambia fase');
  await pausa(30); // il loop interrotto deve fare in tempo a uscire (nell'uso reale passa un tocco)
  const riparte = performance.now();
  resumeWorkout();
  await attendi(finito);

  assert.ok(performance.now() - riparte < 300, 'la tenuta saltata non deve ripartire da zero');
  const { setsData } = getWorkoutState();
  assert.equal(setsData.length, 1);
  // Il tempo già trascorso prima della pausa è quello registrato per la serie
  assert.ok(setsData[0].duration > 0 && setsData[0].duration < 300, `durata serie ${setsData[0].duration}`);
});

test('il timer avanza anche se i frame non arrivano mai (schermo spento, app in background)', async () => {
  const frameOriginale = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 1; // pagina nascosta: il browser non chiama più i frame
  try {
    updateState({ status: 'running' });
    const inizio = performance.now();
    const esito = await Promise.race([runTimerAnimation(300).then(() => 'finito'), pausa(1500).then(() => 'bloccato')]);
    assert.equal(esito, 'finito');
    const trascorso = performance.now() - inizio;
    assert.ok(trascorso >= 290 && trascorso < 900, `il timer da 300 ms è durato ${Math.round(trascorso)} ms`);
    assert.equal(getWorkoutState().lastTimerDuration, 300);
  } finally {
    globalThis.requestAnimationFrame = frameOriginale;
    resetWorkoutState();
  }
});

test('un timer con durata assente o non numerica non resta appeso', async () => {
  for (const durata of [NaN, undefined, null, 0, -5]) {
    const esito = await Promise.race([runTimerAnimation(durata).then(() => 'finito'), pausa(200).then(() => 'bloccato')]);
    assert.equal(esito, 'finito', `durata ${durata}`);
  }
});

test('lo schermo resta acceso mentre l\'allenamento corre e si rilascia in pausa, a fine e allo scarto', async () => {
  const richieste = [];
  let rilasci = 0;
  const originale = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { wakeLock: { request: async (tipo) => { richieste.push(tipo); return { release: async () => { rilasci++; }, addEventListener() {} }; } } },
  });
  try {
    prepara([statico({ defaultDuration: 5 })]);
    await startWorkout();
    await pausa(10);
    assert.deepEqual(richieste, ['screen']);
    pauseWorkout();
    await pausa(10);
    assert.equal(rilasci, 1, 'in pausa lo schermo può spegnersi');
    resumeWorkout();
    await pausa(10);
    assert.equal(richieste.length, 2, 'alla ripresa si richiede di nuovo');
    endWorkout();
    await pausa(10);
    assert.equal(getWorkoutState().status, 'finished');
    assert.equal(rilasci, 2, 'a fine allenamento lo schermo viene rilasciato');

    // Nuovo allenamento: lo schermo si richiede e a reset/scarto si rilascia
    prepara([statico({ defaultDuration: 5 })]);
    await startWorkout();
    await pausa(10);
    assert.equal(richieste.length, 3, 'un nuovo allenamento richiede lo schermo');
    resetWorkoutState();
    await pausa(10);
    assert.equal(rilasci, 3, 'a reset/scarto lo schermo viene rilasciato');

    // Senza Wake Lock (browser vecchio) o con richiesta rifiutata non succede nulla
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { wakeLock: { request: async () => { throw new Error('NotAllowedError'); } } } });
    await mantieniSchermoAcceso();
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
    await mantieniSchermoAcceso();
    rilasciaSchermo();
  } finally {
    resetWorkoutState();
    if (originale) Object.defineProperty(globalThis, 'navigator', originale);
  }
});

test('tornare indietro con ◀ e rifare una serie non la registra due volte', () => {
  const coda = prepara([tempo()]);
  const iCompletata = coda.findIndex((f) => f.type === 'set_completed');
  updateState({ status: 'running', currentQueueIndex: iCompletata, startTime: Date.now() });

  collectSetData();
  skipPhase(-1);
  skipPhase(-1);
  skipPhase(1);
  skipPhase(1);
  assert.equal(getWorkoutState().currentQueueIndex, iCompletata);
  collectSetData();

  const { setsData } = getWorkoutState();
  assert.equal(setsData.length, 1);
  assert.deepEqual(setsData.map((d) => [d.exerciseId, d.set]), [[2, 1]]);
  resetWorkoutState();
});

test('riattraversare una serie senza rifarla conserva il tempo già registrato', () => {
  const coda = prepara([tempo()]);
  const iCompletata = coda.findIndex((f) => f.type === 'set_completed');
  updateState({ status: 'running', currentQueueIndex: iCompletata, startTime: Date.now(), workMs: 1650 });

  collectSetData();
  assert.equal(getWorkoutState().setsData[0].duration, 1650);
  assert.equal(getWorkoutState().workMs, 0);
  collectSetData(); // stessa serie, nessun movimento nuovo
  assert.equal(getWorkoutState().setsData.length, 1);
  assert.equal(getWorkoutState().setsData[0].duration, 1650);
  updateState({ workMs: 1400 }); // serie rifatta: vale il tempo nuovo
  collectSetData();
  assert.equal(getWorkoutState().setsData[0].duration, 1400);
  resetWorkoutState();
});

test('tempo guidato: durata delle serie e recupero nel riepilogo sono quelli reali', { timeout: 15000 }, async () => {
  prepara([tempo()]); // 2 serie da 1 ripetizione (pre-fasi comprese ~1,6 s) con recupero pianificato di 0,4 s
  await startWorkout();
  await attendi(finito, 12000);

  const { setsData, restMs } = getWorkoutState();
  assert.equal(setsData.length, 2);
  for (const d of setsData) assert.ok(d.duration >= 1500 && d.duration < 2000, `durata serie ${d.duration} (era sempre 0)`);
  assert.ok(restMs >= 350 && restMs < 600, `recupero effettivo ${restMs}: una sola pausa tra le due serie, non quella di ogni serie`);

  const riepilogo = getState().ui.lastWorkoutSummary;
  assert.equal(riepilogo.totalSets, 2);
  assert.ok(riepilogo.totalExerciseTime >= 3000, `tempo di lavoro ${riepilogo.totalExerciseTime}`);
  assert.equal(riepilogo.totalRestTime, restMs);
  assert.equal(riepilogo.exercises[0].totalTime, riepilogo.totalExerciseTime);
});

test('un recupero saltato conta per quanto è durato, non per quanto era pianificato', async () => {
  const coda = prepara([statico({ defaultSets: 2, defaultDuration: 0.1, defaultRest: 5 })]);
  const iRecupero = coda.findIndex((f) => f.type === 'rest');
  await startWorkout();
  await attendi(() => getWorkoutState().currentQueueIndex === iRecupero);
  await pausa(120);
  skipPhase(1);
  await attendi(finito);

  const { restMs } = getWorkoutState();
  assert.ok(restMs >= 100 && restMs < 400, `recupero registrato ${restMs} ms su 5000 pianificati`);
});

test('coda: serie mancanti o non numeriche non cancellano l\'esercizio', () => {
  for (const serie of [NaN, undefined, null, 0, '']) {
    const coda = buildFullWorkoutQueue([statico({ instanceId: 1, defaultSets: serie }), statico({ instanceId: 2, name: 'B' })]);
    const insiemi = coda.filter((f) => f.type === 'set_completed' && f.context.exercise.instanceId === 1);
    assert.equal(insiemi.length, 1, `defaultSets ${serie}`);
  }
});

test('coda: tenuta senza durata non dà NaN', () => {
  const { defaultDuration, ...senzaDurata } = statico();
  const coda = buildFullWorkoutQueue([senzaDurata]);
  const tenuta = coda.find((f) => f.type === 'static_hold');
  assert.equal(tenuta.duration_ms, 0);
});

test('modalità di esecuzione: senza execution_mode un esercizio type "time" è una tenuta, in coda e altrove', () => {
  const legacy = { instanceId: 9, name: 'Plank legacy', type: 'time', defaultSets: 3, defaultDuration: 30, defaultRest: 0 };
  assert.equal(getExecutionMode(legacy), 'guided_static');
  assert.equal(getExecutionMode({ ...legacy, type: 'reps' }), 'guided_tempo');
  assert.equal(getExecutionMode({ ...legacy, execution_mode: 'logging' }), 'logging');
  assert.equal(getExecutionMode(null), 'guided_tempo');

  const coda = buildFullWorkoutQueue([legacy]);
  assert.equal(coda.filter((f) => f.type === 'static_hold').length, 3);
  assert.ok(coda.filter((f) => f.type === 'static_hold').every((f) => f.duration_ms === 30000));
});

test('senza Web Speech API il modulo si importa e la voce non blocca la coda', async () => {
  // Se l'import fosse fallito non saremmo arrivati qui: l'ambiente non ha window.speechSynthesis
  assert.equal(globalThis.window.speechSynthesis, undefined);
  const esito = await Promise.race([speak('Prova').then(() => 'risolto'), pausa(200).then(() => 'bloccato')]);
  assert.equal(esito, 'risolto');
});

after(() => resetWorkoutState());
