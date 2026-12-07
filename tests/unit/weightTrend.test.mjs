import { test } from 'node:test';
import assert from 'node:assert/strict';
import { averageInWindow, daysSinceLastWeighIn, movingAverage, recentTrend, weeksToGoal, weighInReminder, weightSeries } from '../../src/core/weightTrend.js';

const giorno = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
const vicino = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} invece di ${b}`);

test('serie ordinata, pesate non valide scartate, stesso giorno mediato', () => {
  const s = weightSeries([
    { date: '2026-12-07', weight: '97' }, { date: '2026-12-01', weight: 98 }, { date: '2026-12-07', weight: 96 },
    { date: '2026-12-03', weight: '' }, { date: null, weight: 90 }, { date: '2026-12-04', weight: -1 },
  ]);
  assert.deepEqual(s.map((p) => p.kg), [98, 96.5]);
});

test('media nella finestra di 7 giorni', () => {
  const s = weightSeries([{ date: '2026-11-30', weight: 100 }, { date: '2026-12-01', weight: 98 }, { date: '2026-12-07', weight: 96 }]);
  assert.deepEqual(averageInWindow(s, giorno('2026-12-07')), { media: 97, n: 2 });
  vicino(movingAverage(s)[2].media, 97);
});

test('tendenza recente: -0.5 kg a settimana, ignorando lo storico vecchio in salita', () => {
  const entries = [];
  for (let i = 0; i < 60; i++) entries.push({ date: new Date(2026, 8, 1 + i).toISOString().slice(0, 10), weight: 80 + i * 0.2 });
  for (let i = 0; i <= 28; i++) {
    const d = new Date(2026, 10, 9 + i);
    entries.push({ date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, weight: 97 - (i * 0.5) / 7 });
  }
  const tr = recentTrend(weightSeries(entries), new Date(2026, 11, 7, 12).getTime());
  vicino(tr.kgPerWeek, -0.5);
});

test('tendenza: la pesata di oggi conta anche subito dopo mezzanotte', () => {
  const s = weightSeries([{ date: '2026-11-30', weight: 98 }, { date: '2026-12-03', weight: 97.5 }, { date: '2026-12-07', weight: 97 }]);
  const tr = recentTrend(s, new Date(2026, 11, 7, 0, 30).getTime());
  assert.equal(tr.n, 3);
});

test('tendenza: troppi pochi dati → null', () => {
  const s = weightSeries([{ date: '2026-12-05', weight: 97 }, { date: '2026-12-06', weight: 96.8 }, { date: '2026-12-07', weight: 96.9 }]);
  assert.equal(recentTrend(s, new Date(2026, 11, 7, 12).getTime()), null);
});

test('settimane all\'obiettivo', () => {
  assert.equal(weeksToGoal(97, 77, -0.5), 40);
  assert.equal(weeksToGoal(97, 77, 0.3), null);
  assert.equal(weeksToGoal(97, 77, 0.01), null);
  assert.equal(weeksToGoal(97, null, -0.5), null);
});

test('promemoria della pesata: oltre 3 giorni, o nessuna pesata', () => {
  const s = weightSeries([{ date: '2025-10-08', weight: 81.8 }]);
  assert.equal(daysSinceLastWeighIn(s, new Date(2026, 11, 7, 9).getTime()), 425);
  assert.match(weighInReminder(s, new Date(2026, 11, 7, 9).getTime()), /425 giorni fa/);
  assert.equal(weighInReminder(weightSeries([{ date: '2026-12-05', weight: 97 }]), new Date(2026, 11, 7, 9).getTime()), null);
  assert.match(weighInReminder([], Date.now()), /Nessuna pesata/);
});
