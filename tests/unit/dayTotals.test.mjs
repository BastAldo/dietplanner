import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayMeals, evaluateDay, localISODate, sumMeals } from '../../src/core/dayTotals.js';

const pasto = (k, p, f, kmax = k) => ({ calories_min: k, calories_max: kmax, prot_min: p, prot_max: p, carb_min: 10, carb_max: 10, fat_min: f, fat_max: f });

test('un massimo a 0 (yogurt 0% grassi) non aggiunge il totale accumulato', () => {
  const tot = sumMeals([pasto(297, 20, 20), pasto(126, 4, 11), pasto(87, 15, 0)]);
  assert.deepEqual(tot.fat, [31, 31]);
  assert.deepEqual(tot.calories, [510, 510]);
});

test('massimo mancante = minimo del pasto; intervalli sommati', () => {
  const tot = sumMeals([{ calories_min: 100, prot_min: 5 }, pasto(400, 30, 10, 500)]);
  assert.deepEqual(tot.calories, [500, 600]);
  assert.deepEqual(tot.prot, [35, 35]);
  assert.equal(tot.pasti, 2);
});

test('un pasto incompleto rende incompleta la giornata', () => {
  assert.equal(sumMeals([pasto(100, 1, 1), { ...pasto(100, 1, 1), incompleto: true }]).incompleto, true);
});

test('dayMeals prende solo gli slot di quella data', () => {
  const piano = { '2026-12-07-Pranzo': pasto(1, 1, 1), '2026-12-07-Cena': pasto(2, 2, 2), '2026-12-08-Pranzo': pasto(3, 3, 3) };
  assert.equal(dayMeals('2026-12-07', piano, ['Colazione', 'Pranzo', 'Cena']).length, 2);
});

test('confronto con gli obiettivi sul valore medio', () => {
  const goals = { avg_calories: 1670, min_protein: 139 };
  assert.deepEqual(evaluateDay(sumMeals([pasto(1561, 133, 60)]), goals), { kcal: 'sotto', kcalDelta: -109, prot: 'sotto', protDelta: -6 });
  assert.equal(evaluateDay(sumMeals([pasto(1600, 140, 60, 1800)]), goals).kcal, 'ok');
  assert.equal(evaluateDay(sumMeals([pasto(1900, 140, 60)]), goals).kcal, 'sopra');
  assert.equal(evaluateDay(sumMeals([pasto(1900, 140, 60)]), goals).prot, 'ok');
  assert.equal(evaluateDay(sumMeals([pasto(1700, 140, 60)]), { ...goals, kcal_tolerance: 20 }).kcal, 'sopra');
});

test('senza obiettivi o senza pasti nessun giudizio', () => {
  assert.deepEqual(evaluateDay(sumMeals([pasto(1000, 50, 30)]), {}), { kcal: null, kcalDelta: null, prot: null, protDelta: null });
  assert.equal(evaluateDay(sumMeals([]), { avg_calories: 1670 }).kcal, null);
});

test('data locale, non UTC', () => {
  assert.equal(localISODate(new Date(2026, 11, 7, 0, 30)), '2026-12-07');
});
