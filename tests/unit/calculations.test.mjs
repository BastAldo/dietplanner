// Kcal dell'allenamento (calculateWorkoutCalories), senza DOM. Dati sintetici.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateWorkoutCalories } from '../../src/core/calculations.js';

const serie = (n, reps) => Array.from({ length: n }, (_, i) => ({ exerciseId: 1, set: i + 1, reps, weight: 40, duration: 0 }));
const riepilogo = (esercizio) => ({ exercises: [{ met_value: 5, defaultRest: 60, ...esercizio }] });
const PESO = 80;

test('lo stesso allenamento dà le stesse kcal in modalità guidata (cronometrata) e a ripetizioni libere (stimata)', () => {
  // 3 serie da 12 ripetizioni = 90 s di lavoro stimati (2,5 s a ripetizione); 2 recuperi da 60 s
  const guidato = riepilogo({ totalTime: 90000, setsData: serie(3, 12) });
  const logging = riepilogo({ totalTime: 0, setsData: serie(3, 12) });

  const atteso = Math.round(5 * PESO * ((90 + 120) / 3600)); // 23 kcal
  assert.equal(calculateWorkoutCalories(logging, {}, PESO), atteso);
  assert.equal(calculateWorkoutCalories(guidato, {}, PESO), atteso, 'in guidata il recupero conta come in logging');
});

test('un recupero mancante o non numerico vale 0: niente NaN, niente 0 kcal silenzioso', () => {
  for (const defaultRest of [null, undefined, NaN, '']) {
    const kcal = calculateWorkoutCalories(riepilogo({ totalTime: 0, defaultRest, setsData: serie(3, 12) }), {}, PESO);
    assert.equal(kcal, Math.round(5 * PESO * (90 / 3600)), `defaultRest ${defaultRest}`);
  }
  const guidato = calculateWorkoutCalories(riepilogo({ totalTime: 90000, defaultRest: null, setsData: serie(3, 12) }), {}, PESO);
  assert.equal(guidato, Math.round(5 * PESO * (90 / 3600)));
});

test('ripetizioni mancanti in una serie non rendono NaN tutto il calcolo', () => {
  const dati = [...serie(2, 10), { exerciseId: 1, set: 3, weight: 40 }];
  const kcal = calculateWorkoutCalories(riepilogo({ totalTime: 0, defaultRest: 30, setsData: dati }), {}, PESO);
  assert.equal(kcal, Math.round(5 * PESO * ((50 + 60) / 3600)));
});

test('esercizi senza serie e riepiloghi vuoti non danno kcal', () => {
  assert.equal(calculateWorkoutCalories(riepilogo({ totalTime: 0, setsData: [] }), {}, PESO), 0);
  assert.equal(calculateWorkoutCalories({ exercises: [] }, {}, PESO), 0);
  assert.equal(calculateWorkoutCalories(riepilogo({ setsData: serie(2, 10) }), {}, 0), 0);
});
