// Andamento del peso al cambio d'ora. Il fuso si imposta prima di qualunque data: ogni file di test gira in un
// processo suo, quindi non influisce sugli altri. Dati sintetici.
process.env.TZ = 'Europe/Rome'; // ultima domenica di marzo: 29/3/2026 (giorno di 23 h); di ottobre: 25/10/2026 (25 h)

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { averageInWindow, daysSinceLastWeighIn, movingAverage, recentTrend, weightSeries } = await import('../../src/core/weightTrend.js');

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const giorni = (anno, mese, dal, al, peso = (i) => 90 - i * 0.1) => {
  const out = [];
  for (let g = dal, i = 0; g <= al; g++, i++) out.push({ date: iso(new Date(anno, mese - 1, g)), weight: peso(i) });
  return out;
};
const locale = (anno, mese, giorno, ora = 12) => new Date(anno, mese - 1, giorno, ora).getTime();

test('il fuso del test è davvero quello italiano, con il cambio d\'ora', () => {
  assert.equal(new Date(2026, 2, 30).getTime() - new Date(2026, 2, 29).getTime(), 23 * 3600 * 1000);
  assert.equal(new Date(2026, 9, 26).getTime() - new Date(2026, 9, 25).getTime(), 25 * 3600 * 1000);
});

test('media dei 7 giorni dopo il cambio d\'ora di ottobre: contano tutti e 7 i giorni, non 6', () => {
  const s = weightSeries(giorni(2026, 10, 22, 28)); // dal 22 al 28 ottobre, una pesata al giorno
  const r = averageInWindow(s, s[s.length - 1].t);
  assert.equal(r.n, 7);
  assert.ok(Math.abs(r.media - 89.7) < 1e-9, `media ${r.media}`); // 90, 89.9 ... 89.4
});

test('media dei 7 giorni a cavallo del cambio d\'ora di marzo: né un giorno in più né uno in meno', () => {
  const s = weightSeries(giorni(2026, 3, 23, 31)); // 9 giorni: 23..31 marzo
  assert.equal(averageInWindow(s, s[s.length - 1].t).n, 7); // 25..31
  assert.equal(averageInWindow(s, s[6].t).n, 7); // il giorno del cambio d'ora, 29/3: 23..29
});

test('media mobile: ogni pesata ha la sua finestra intera anche attraversando ottobre', () => {
  const s = weightSeries(giorni(2026, 10, 20, 31));
  const mm = movingAverage(s);
  // il 31 ottobre la finestra va dal 25 (il giorno di 25 h) al 31: pesate numero 5..11, media 90 - 0.8
  assert.ok(Math.abs(mm[mm.length - 1].media - 89.2) < 1e-9, `media ${mm[mm.length - 1].media}`);
  assert.equal(mm[0].media, 90);
});

test('tendenza con due pesate a 7 giorni di calendario di distanza a cavallo di marzo: non è null', () => {
  // 25/3 -> 1/4: sette giorni di calendario, ma 167 ore perché il 29/3 dura 23
  const s = weightSeries([{ date: '2026-03-25', weight: 98 }, { date: '2026-03-28', weight: 97.6 }, { date: '2026-04-01', weight: 97 }]);
  const tr = recentTrend(s, locale(2026, 4, 1));
  assert.ok(tr, 'recentTrend ha dato null');
  assert.equal(tr.n, 3);
  assert.ok(tr.kgPerWeek < 0);
});

test('tendenza sulle ultime 4 settimane dopo il cambio d\'ora di ottobre: la pesata del primo giorno della finestra conta', () => {
  // il 1/11 le ultime 4 settimane vanno dal 5/10 al 1/11
  const s = weightSeries([{ date: '2026-10-05', weight: 95 }, { date: '2026-10-20', weight: 94 }, { date: '2026-11-01', weight: 93 }]);
  const tr = recentTrend(s, locale(2026, 11, 1));
  assert.ok(tr, 'recentTrend ha dato null');
  assert.equal(tr.n, 3);
});

test('il ritmo non risente del cambio d\'ora: -0.5 kg a settimana in discesa costante da ottobre a novembre', () => {
  const s = weightSeries(giorni(2026, 10, 10, 31, (i) => 95 - (i * 0.5) / 7).concat(giorni(2026, 11, 1, 7, (i) => 95 - ((i + 22) * 0.5) / 7)));
  const tr = recentTrend(s, locale(2026, 11, 7));
  assert.ok(Math.abs(tr.kgPerWeek - -0.5) < 1e-9, `${tr.kgPerWeek}`);
});

test('giorni dall\'ultima pesata: giorni di calendario anche attraversando il cambio d\'ora', () => {
  const s = weightSeries([{ date: '2026-03-28', weight: 97 }]);
  assert.equal(daysSinceLastWeighIn(s, locale(2026, 3, 30, 0)), 2);
  assert.equal(daysSinceLastWeighIn(s, locale(2026, 3, 28, 23)), 0);
  const o = weightSeries([{ date: '2026-10-24', weight: 97 }]);
  assert.equal(daysSinceLastWeighIn(o, locale(2026, 10, 26, 0)), 2);
  assert.equal(daysSinceLastWeighIn(o, locale(2026, 10, 25, 23)), 1);
});
