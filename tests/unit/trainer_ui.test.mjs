// Interfaccia dell'allenamento senza browser: TrainerComponent, editor dell'esercizio, riepilogo vocale e RPE.
// Gli elementi sono finti (trainer_ambiente.mjs): si prova la logica, non il rendering. Dati sintetici.
import { creaElemento, pausa } from './trainer_ambiente.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { TrainerComponent } from '../../src/ui/components/TrainerComponent.js';
import { renderExerciseForm, parsePlannerValues } from '../../src/ui/modals/exerciseEditorModal.js';
import { buildSummarySpeech, formatDurationForSpeech, initializeDebriefingListeners } from '../../src/ui/interactions/debriefingInteractions.js';
import { resetWorkoutState } from '../../src/core/trainer.js';
import { updateState } from '../../src/core/trainer/state.js';
import { getState, setView, setLastWorkoutSummary } from '../../src/core/state.js';
import { UI_TEXT } from '../../src/config/uiText.js';

function nuovoComponente() {
  const c = new TrainerComponent(creaElemento('trainer-page'));
  c.ringText = creaElemento();
  c.ringProgress = creaElemento();
  c.elements.ringSvg = creaElemento();
  return c;
}

const panca = { instanceId: 1, name: 'Panca sintetica', defaultSets: 2, execution_mode: 'logging', defaultRepsMin: 8, defaultRepsMax: 10, defaultWeight: 20 };
const ostile = { instanceId: 2, name: '<img src=x onerror=alert(1)>', defaultSets: 1, execution_mode: 'logging' };
const contesto = (esercizio) => ({ exercise: esercizio, set: 1, weight: esercizio.defaultWeight, repsMin: 8, repsMax: 10 });
const coda = [
  { type: 'logging', context: contesto(panca) },
  { type: 'rest', duration_ms: 1000, context: contesto(panca) },
  { type: 'logging', context: contesto(ostile) },
];
const stato = (indice, status = 'running') => ({ exerciseQueue: [panca, ostile], fullExecutionQueue: coda, currentQueueIndex: indice, status, phaseTimeElapsed: 0 });

test('logging: i valori digitati restano se cambia solo l\'audio, si ripartono dal piano a ogni nuova serie', () => {
  const c = nuovoComponente();
  c.render(stato(0));
  assert.equal(c.elements.loggingWeightInput.value, 20);
  assert.equal(c.elements.loggingRepsInput.value, 8);

  c.elements.loggingWeightInput.value = '25';
  c.elements.loggingRepsInput.value = '9';
  c.elements.loggingFailureInput.checked = true;
  c.render(stato(0)); // workoutStateChange per un tocco sul pulsante audio: stessa fase
  assert.equal(c.elements.loggingWeightInput.value, '25');
  assert.equal(c.elements.loggingRepsInput.value, '9');
  assert.equal(c.elements.loggingFailureInput.checked, true);

  c.render(stato(1)); // recupero
  c.render(stato(0)); // si torna alla stessa serie con ◀: ripartono i valori del piano
  assert.equal(c.elements.loggingWeightInput.value, 20);
  assert.equal(c.elements.loggingRepsInput.value, 8);
  assert.equal(c.elements.loggingFailureInput.checked, false);
});

test('"A seguire" mostra il nome dell\'esercizio come testo, non come HTML', () => {
  const c = nuovoComponente();
  c.render(stato(0));
  const html = c.elements.upcomingDisplay.innerHTML;
  assert.ok(!html.includes('<img'), html);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'), html);
});

test('dalla barra di navigazione non si esce a metà allenamento senza passare dal modale Termina', () => {
  const c = nuovoComponente();
  let modaliAperti = 0;
  c._handleEndWorkoutFlow = () => { modaliAperti++; };
  const tocco = (dentroNav) => ({
    target: { closest: (selettore) => (dentroNav && selettore.includes('#main-nav') ? {} : null) },
    fermato: false,
    annullato: false,
    stopPropagation() { this.fermato = true; },
    preventDefault() { this.annullato = true; },
  });

  updateState({ status: 'idle' });
  const prima = tocco(true);
  c.guardNavigation(prima);
  assert.deepEqual([modaliAperti, prima.fermato], [0, false], 'prima di avviare non c\'è nulla da perdere');

  for (const status of ['running', 'paused']) {
    updateState({ status });
    const altrove = tocco(false);
    c.guardNavigation(altrove);
    assert.deepEqual([modaliAperti, altrove.fermato], [modaliAperti, false], 'i tocchi fuori dalla navigazione passano');
    const navigazione = tocco(true);
    const aperti = modaliAperti;
    c.guardNavigation(navigazione);
    assert.deepEqual([modaliAperti, navigazione.fermato, navigazione.annullato], [aperti + 1, true, true], status);
  }
  resetWorkoutState();
});

test('Scarta Allenamento chiede conferma, e la conferma resta aperta dopo la chiusura del primo modale', async () => {
  const c = nuovoComponente();
  const modale = document.getElementById('confirm-modal');
  const piede = modale.querySelector('.modal-footer');
  const titolo = modale.querySelector('#confirm-modal-title');
  modale.querySelector('.modal-body').querySelector = () => null; // nessun campo di testo nel modale
  const clic = (bottone) => bottone.dispatchEvent(new Event('click'));
  const bottoni = () => piede.figli.map((b) => b.textContent);

  setView('trainer');
  c._handleEndWorkoutFlow();
  assert.deepEqual(bottoni(), [UI_TEXT.SAVE_AND_END_BTN, UI_TEXT.DISCARD_WORKOUT_BTN, UI_TEXT.CONFIRM_MODAL_CANCEL_BTN]);
  clic(piede.figli[1]);
  await pausa(20);

  assert.equal(getState().ui.currentView, 'trainer', 'un solo tocco non scarta più l\'allenamento');
  assert.equal(titolo.textContent, UI_TEXT.DISCARD_WORKOUT_CONFIRM_TITLE);
  assert.deepEqual(bottoni(), [UI_TEXT.DISCARD_WORKOUT_BTN, UI_TEXT.CONFIRM_MODAL_CANCEL_BTN]);
  assert.equal(modale.classList.contains('modal-hidden'), false, 'la conferma non deve sparire con il primo modale');

  clic(piede.figli[0]);
  assert.equal(getState().ui.currentView, 'planner');
});

test('RPE: a ogni nuovo riepilogo il campo riparte vuoto e riabilitato', () => {
  initializeDebriefingListeners();
  const campo = document.getElementById('rpe-input');
  const bottone = document.getElementById('save-rpe-btn');
  const riepilogo = { date: '2026-12-07', startTime: 1, exercises: [] };

  setLastWorkoutSummary(riepilogo);
  campo.value = '7'; campo.disabled = true; bottone.disabled = true; // come dopo "Salva RPE"
  document.dispatchEvent(new Event('stateChange')); // altri cambi di stato (es. lo storico aggiornato) non lo toccano
  assert.deepEqual([campo.value, campo.disabled, bottone.disabled], ['7', true, true]);

  setLastWorkoutSummary({ ...riepilogo, startTime: 2 }); // secondo allenamento senza ricaricare l'app
  assert.deepEqual([campo.value, campo.disabled, bottone.disabled], ['', false, false]);
});

test('riepilogo vocale: nessun "e" iniziale sotto il minuto, niente frase vuota a 0 secondi', () => {
  assert.equal(formatDurationForSpeech(45000), '45 secondi');
  assert.equal(formatDurationForSpeech(1000), '1 secondo');
  assert.equal(formatDurationForSpeech(60000), '1 minuto');
  assert.equal(formatDurationForSpeech(125000), '2 minuti e 5 secondi');
  assert.equal(formatDurationForSpeech(0), '0 secondi');
  assert.equal(formatDurationForSpeech(-5), '0 secondi');

  assert.equal(buildSummarySpeech({ totalTime: 45000, totalCaloriesBurned: 120 }),
    'Riepilogo allenamento. Tempo totale: 45 secondi. Hai bruciato 120 calorie. Ottimo lavoro!');
  assert.equal(buildSummarySpeech({ totalTime: 0, totalCaloriesBurned: 0 }),
    'Riepilogo allenamento. Tempo totale: 0 secondi. Ottimo lavoro!');
});

// ---------- editor dell'esercizio ----------

const esercizioLegacy = {
  id: 'curl_21', name: 'Curl 21" bar', description: 'Prova </textarea><b>x', met_value: 0, type: 'time',
  defaultSets: 3, defaultDuration: 30, defaultRest: 0, defaultWeight: 0, defaultTempo: { up: 2, hold: 0, down: 2 },
};

test('editor esercizio: valori escapati, zeri visibili, modalità legacy "time" selezionata', () => {
  const corpo = creaElemento('exercise-editor-body');
  renderExerciseForm(corpo, esercizioLegacy, 'library');
  const html = corpo.innerHTML;

  assert.ok(html.includes('value="Curl 21&quot; bar"'), 'il nome con le virgolette non deve troncare il valore');
  assert.ok(html.includes('Prova &lt;/textarea&gt;&lt;b&gt;x</textarea>'), 'la descrizione non deve chiudere la textarea');
  assert.match(html, /name="defaultTempo\.hold" value="0"/);
  assert.match(html, /name="defaultWeight" value="0"/);
  assert.match(html, /name="defaultRest" value="0"/);
  assert.match(html, /<option value="guided_static" selected>/, 'senza execution_mode, type "time" è una tenuta');
  assert.doesNotMatch(html, /<option value="guided_tempo" selected>/);
});

test('editor esercizio (planner): serie, ripetizioni e durata vuote o nulle sono rifiutate', () => {
  const campi = (extra = {}) => ({
    execution_mode: 'guided_tempo', defaultSets: '3', defaultRest: '60', defaultWeight: '20', defaultReps: '10', defaultDuration: '',
    defaultRepsMin: '', defaultRepsMax: '', tempoUp: '2', tempoHold: '0', tempoDown: '2', ...extra,
  });
  const esercizio = { instanceId: 5, name: 'Squat sintetico', defaultTempo: { up: 3, hold: 1, down: 3 } };

  for (const serie of ['', '0', '-2', 'abc']) {
    assert.match(parsePlannerValues(campi({ defaultSets: serie }), esercizio).error, /serie/, `serie "${serie}"`);
  }
  for (const rip of ['', '0']) {
    assert.match(parsePlannerValues(campi({ defaultReps: rip }), esercizio).error, /ripetizioni/, `ripetizioni "${rip}"`);
  }
  assert.match(parsePlannerValues(campi({ execution_mode: 'guided_static', defaultDuration: '' }), esercizio).error, /durata/);
  assert.match(parsePlannerValues(campi({ execution_mode: 'guided_static', defaultDuration: '0' }), esercizio).error, /durata/);

  const { values } = parsePlannerValues(campi(), esercizio);
  assert.deepEqual(values, {
    execution_mode: 'guided_tempo', defaultSets: 3, defaultRest: 60, defaultWeight: 20, defaultReps: 10,
    defaultDuration: null, defaultRepsMin: null, defaultRepsMax: null, defaultTempo: { up: 2, hold: 0, down: 2 },
  });
});

test('editor esercizio (planner): i tempi mantengono i decimali, i campi vuoti non diventano NaN', () => {
  const esercizio = { instanceId: 5, name: 'Squat sintetico', defaultTempo: { up: 3, hold: 1, down: 3 } };
  const campi = {
    execution_mode: 'guided_tempo', defaultSets: '2', defaultRest: '', defaultWeight: '', defaultReps: '8', defaultDuration: '',
    defaultRepsMin: '', defaultRepsMax: '', tempoUp: '1.5', tempoHold: '', tempoDown: '0.5',
  };
  const { values } = parsePlannerValues(campi, esercizio);
  assert.deepEqual(values.defaultTempo, { up: 1.5, hold: 0, down: 0.5 });
  assert.equal(values.defaultRest, 0);
  assert.equal(values.defaultWeight, 0);
  assert.ok(Object.values(values).every((v) => typeof v !== 'number' || Number.isFinite(v)));
  assert.ok(!JSON.stringify(values.defaultTempo).includes('null'));

  // Modalità a ripetizioni libere: min e max sono facoltativi
  const logging = parsePlannerValues({ ...campi, execution_mode: 'logging', defaultRepsMin: '8', defaultRepsMax: '' }, esercizio).values;
  assert.deepEqual([logging.defaultRepsMin, logging.defaultRepsMax], [8, null]);
  // Il tempo dell'esercizio si preserva se la modalità non è a tempo guidato
  const statico = parsePlannerValues({ ...campi, execution_mode: 'guided_static', defaultDuration: '30' }, esercizio).values;
  assert.deepEqual([statico.defaultDuration, statico.defaultTempo], [30, esercizio.defaultTempo]);
});

after(() => resetWorkoutState());
