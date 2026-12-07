// Editor delle schede e trainer senza browser: i valori di esercizi e storico (anche da pacchetti esterni) non diventano
// HTML, e il numero di serie è lo stesso in coda e in schermata. Gli elementi sono finti (trainer_ambiente.mjs). Dati sintetici.
import { creaElemento } from './trainer_ambiente.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderExerciseRow } from '../../src/ui/modals/workoutEditorModal.js';
import { renderLogForm } from '../../src/ui/modals/exerciseEditorModal.js';
import { TrainerComponent } from '../../src/ui/components/TrainerComponent.js';
import { buildFullWorkoutQueue, getTotalSets } from '../../src/core/trainer/queueBuilder.js';
import { UI_TEXT } from '../../src/config/uiText.js';

const MALIGNO = '"><img src=x onerror=alert(1)>';

// Nomi degli attributi di ogni tag `<nome ...>` (i valori tra virgolette si tolgono prima: un valore con
// una virgoletta non escapata lascerebbe attributi in più, ed è proprio quello che si vuole scoprire).
function attributiDei(html, tag) {
  return [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'g'))].map((m) => {
    const senzaValori = m[0].replace(/"[^"]*"/g, '""');
    return [...senzaValori.matchAll(/\s([a-z][\w-]*)(?==|\s|>)/g)].map((a) => a[1]);
  });
}

test('riga della scheda: dettagli e id dell\'esercizio da pacchetti esterni restano testo', () => {
  const ostile = {
    instanceId: MALIGNO, name: '<b>Nome</b>', execution_mode: 'logging',
    defaultSets: '<script>alert(1)</script>', defaultRest: '<u>60</u>', defaultRepsMin: '<i>8', defaultRepsMax: '10</i>',
  };
  const html = renderExerciseRow(ostile, 0);
  assert.ok(!/<(img|b|script|u|i)\b/.test(html), html);
  assert.ok(html.includes('data-instance-id="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"'), html);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt; x &lt;i&gt;8-10&lt;/i&gt;'), html);
  // il tag dell'elemento ha solo i suoi attributi
  assert.deepEqual(attributiDei(html, 'div')[0], ['class', 'data-index', 'data-instance-id']);
});

test('riga della scheda: un esercizio normale mostra serie, ripetizioni, recupero e tempo', () => {
  const tempo = { instanceId: 7.5, name: 'Squat sintetico', execution_mode: 'guided_tempo', defaultSets: 3, defaultReps: 12, defaultRest: 60, defaultTempo: { up: 2, hold: 0, down: 2 } };
  const html = renderExerciseRow(tempo, 4);
  assert.ok(html.includes('3 x 12 reps | Riposo: 60s | Tempo: 2-0-2'), html);
  assert.ok(html.includes('data-instance-id="7.5"') && html.includes('data-index="4"'), html);
  assert.ok(html.includes('Squat sintetico'));
});

test('correzione delle serie registrate: peso e ripetizioni dello storico non escono dall\'attributo value', () => {
  const body = { innerHTML: '' };
  renderLogForm(body, {
    name: 'Panca sintetica', defaultWeight: 20,
    setsData: [{ reps: MALIGNO, weight: '" autofocus onfocus="alert(1)' }, { reps: 0, weight: 0 }, { reps: 8, weight: 22.5 }, { reps: null }],
  });
  const html = body.innerHTML;
  assert.ok(!html.includes('<img'), html);
  const attributi = attributiDei(html, 'input');
  assert.equal(attributi.length, 8, 'due campi (ripetizioni e peso) per ciascuna delle 4 serie');
  for (const a of attributi) assert.ok(a.every((nome) => ['type', 'id', 'name', 'value', 'min', 'step'].includes(nome)), a.join(','));

  const valori = [...html.matchAll(/name="(reps|weight)_(\d)" value="([^"]*)"/g)].map((m) => `${m[1]}_${m[2]}=${m[3]}`);
  assert.deepEqual(valori.slice(2), ['reps_1=0', 'weight_1=0', 'reps_2=8', 'weight_2=22.5', 'reps_3=0', 'weight_3=0'],
    'zero, decimali e valori mancanti restano visibili come numeri');
});

test('serie: una sola regola per coda e schermata, e "undefined" non compare mai', () => {
  const casi = [[undefined, 1], [null, 1], [NaN, 1], ['', 1], [0, 1], [-2, 1], ['abc', 1], ['Infinity', 1], [1, 1], [3, 3], ['4', 4], [2.7, 2]];
  const componente = new TrainerComponent(creaElemento('trainer-page'));
  for (const [serie, attese] of casi) {
    const esercizio = { instanceId: 1, name: 'Plank sintetico', execution_mode: 'guided_static', defaultSets: serie, defaultDuration: 5, defaultRest: 0 };
    assert.equal(getTotalSets(esercizio), attese, `defaultSets ${String(serie)}`);

    const inCoda = buildFullWorkoutQueue([esercizio]).filter((f) => f.type === 'set_completed').length;
    assert.equal(inCoda, attese, `serie in coda con defaultSets ${String(serie)}`);

    const testo = componente.formatExerciseDetails({ exercise: esercizio, set: 1 });
    assert.ok(testo.startsWith(`${UI_TEXT.TRAINER_SET_LABEL} 1 ${UI_TEXT.TRAINER_OF_SETS_LABEL} ${attese}`), testo);
    assert.ok(!testo.includes('undefined'), testo);
  }
  assert.equal(getTotalSets(null), 1);
  assert.equal(getTotalSets(undefined), 1);
});
