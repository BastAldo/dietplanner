// Test del calcolo di kcal e macro dei pasti. I valori attesi vengono dal progetto dieta
// (strumenti/nutrienti.py sugli stessi dati in tests/fixtures/pacchetto/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { processMealsWithMacros } from '../../src/core/calorieCalculator.js';

const leggi = (f) => JSON.parse(readFileSync(new URL(`../fixtures/pacchetto/${f}`, import.meta.url)));
const ING = leggi('ingredienti.json').ingredienti;
const PASTI = leggi('pasti.json').meals;
const pasto = (id) => processMealsWithMacros([PASTI.find((m) => m.id === id)], ING)[0];
const vicino = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} invece di ${b}`);

test('quantità fissa: Riso+Tonno all\'Olio come nel progetto dieta', () => {
  const m = pasto('1');
  vicino(m.calories_min, 482); vicino(m.calories_max, 482);
  vicino(m.prot_min, 34); vicino(m.carb_min, 64); vicino(m.fat_min, 12);
  assert.equal(m.incompleto, false);
});

test('intervallo min-max e uova a pezzi: Frittata+Pane', () => {
  const m = pasto('8');
  vicino(m.calories_min, 408); vicino(m.calories_max, 542);
  assert.ok(m.prot_min < m.prot_max);
});

test('olio a 0 g conta zero, non rende NaN il pasto: Piadina+Ricotta', () => {
  const m = pasto('7');
  for (const k of ['calories_min', 'calories_max', 'prot_min', 'prot_max', 'carb_min', 'carb_max', 'fat_min', 'fat_max']) {
    assert.ok(Number.isFinite(m[k]), `${k} = ${m[k]}`);
  }
  vicino((m.calories_min + m.calories_max) / 2, 562);
  assert.equal(m.incompleto, false);
});

test('pezzo con g_per_pezzo: Pollo Vegetale+Pane', () => {
  vicino(pasto('25').calories_min, 561);
});

test('quantità non calcolabile: nessun NaN e pasto segnato incompleto', () => {
  const [m] = processMealsWithMacros(
    [{ id: 'x', nomePasto: 'prova', ingredienti: [{ id: 'riso', quantita_g: 80 }, { id: 'olio_evo', quantita_g: null }] }], ING);
  assert.ok(Number.isFinite(m.prot_min) && Number.isFinite(m.fat_max));
  vicino(m.calories_min, 267);
  assert.equal(m.incompleto, true);
  assert.deepEqual(m.mancanti, ['olio_evo']);
});

test('ingrediente inesistente: pasto segnato incompleto', () => {
  const [m] = processMealsWithMacros(
    [{ id: 'x', nomePasto: 'prova', ingredienti: [{ id: 'non_esiste', quantita_g: 100 }, { id: 'pane', quantita_g: 50 }] }], ING);
  assert.equal(m.incompleto, true);
  assert.deepEqual(m.mancanti, ['non_esiste']);
  vicino(m.calories_min, 134);
});

test('tutti i pasti del pacchetto corretto sono completi e senza NaN', () => {
  for (const m of processMealsWithMacros(PASTI, ING)) {
    assert.equal(m.incompleto, false, `${m.id} ${m.nomePasto}: mancano ${m.mancanti}`);
    assert.ok(Number.isFinite(m.prot_max), `${m.id} prot NaN`);
  }
});
