import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allRules, dayRuleViolations, DEFAULT_RULES } from '../../src/core/validation.js';

const tofu = { id: '3', etichette: ['contiene-soia'], ingredienti: [{ id: 'tofu', quantita_g: 150 }] };
const risoTofu = { id: '36', etichette: ['soia', 'riso'], ingredienti: [{ id: 'riso', quantita_g: 80 }, { id: 'tofu', quantita_g: 150 }] };
const soiaSenzaEtichetta = { id: 'x', ingredienti: [{ id: 'b_soia_secca', quantita_g: 70 }] };
const tonno = { id: '1', etichette: ['pesce'], ingredienti: [{ id: 'riso', quantita_g: 80 }, { id: 'tonno_olio_sgocc', quantita_g: 112 }] };

test('soia una volta: nessun avviso; due volte: avviso, anche con etichette diverse o mancanti', () => {
  assert.deepEqual(dayRuleViolations([tofu, tonno]), []);
  const v = dayRuleViolations([tofu, risoTofu, tonno]);
  assert.equal(v.length, 1);
  assert.equal(v[0].count, 2);
  assert.match(v[0].message, /Soia/);
  assert.equal(dayRuleViolations([tonno, soiaSenzaEtichetta, tofu])[0].count, 2);
});

test('pasti malformati o in formato vecchio non rompono il controllo', () => {
  assert.deepEqual(dayRuleViolations([null, { id: 'v', ingredienti: 'riso e tofu' }, tofu]), []);
});

test('regole dei pacchetti: valide aggiunte, malformate scartate', () => {
  const r = allRules([{ type: 'daily-block', tag: 'uova', limit: 1, message: 'Uova una volta' }, { type: 'altro' }, null, { type: 'daily-block', limit: 1 }]);
  assert.equal(r.length, DEFAULT_RULES.length + 1);
  const uova = { id: 'u', etichette: ['uova'] };
  assert.equal(dayRuleViolations([uova, { ...uova, id: 'u2' }], r)[0].message, 'Uova una volta');
});
