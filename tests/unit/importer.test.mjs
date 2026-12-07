// Importazione CSV delle misurazioni (formato dell'esportazione della bilancia) con dati sintetici.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBiometricsCSV } from '../../src/core/importer.js';
import { calculateAge, calculateBMR } from '../../src/core/calculations.js';

const profilo = ['Nome Mario', 'Cognome Rossi', 'Sesso Maschio', 'Data di nascita 01/02/1980', 'Statura 175 cm'];
const dati = ['Data;Ora;Kg;IMC;Massa grassa;Acqua;Muscoli', '07/12/2026;08:00;80,5;24,6;20,0;55,0;38,1', '1/12/2026;08:00;81;24,8;;;'];
const csv = (righe, fine = '\n') => righe.join(fine) + fine;

test('CSV con fine riga Windows (CRLF): profilo identico a quello con LF, età e BMR calcolabili', () => {
  const lf = parseBiometricsCSV(csv([...profilo, ...dati], '\n'));
  const crlf = parseBiometricsCSV(csv([...profilo, ...dati], '\r\n'));

  assert.deepEqual(crlf, lf);
  assert.equal(crlf.userProfile.dateOfBirth, '1980-02-01');
  assert.equal(crlf.userProfile.firstName, 'Mario');
  assert.equal(crlf.userProfile.height, 175);
  assert.ok(Number.isInteger(calculateAge(crlf.userProfile.dateOfBirth)));
  assert.ok(calculateBMR(crlf.userProfile, 80) > 1000);
  assert.deepEqual(crlf.entries.map((e) => e.date), ['2026-12-07', '2026-12-01']);
  assert.equal(crlf.entries[0].weight, 80.5);
  assert.equal(crlf.entries[0].fatMass, 16.1);
});

test('il sesso si riconosce da maschio/uomo/m e femmina/donna/f, senza distinzione di maiuscole', () => {
  const sesso = (testo) => parseBiometricsCSV(csv([testo, ...dati])).userProfile.gender;
  for (const t of ['Sesso Maschio', 'sesso M', 'Sesso Uomo', 'Sesso: maschio', 'Sesso Biologico Maschio']) assert.equal(sesso(t), 'male', t);
  for (const t of ['Sesso Femmina', 'SESSO F', 'Sesso Donna', 'Sesso: femmina']) assert.equal(sesso(t), 'female', t);
});

test('un sesso non riconosciuto o vuoto non diventa "female": resta non impostato e il BMR non si calcola', () => {
  for (const t of ['Sesso', 'Sesso n.d.', 'Sesso Altro', 'Sesso Maschio Femmina']) {
    const p = parseBiometricsCSV(csv([t, 'Data di nascita 01/02/1980', 'Statura 175', ...dati])).userProfile;
    assert.equal('gender' in p, false, t);
    assert.equal(calculateBMR(p, 80), null, t);
  }
});

test('statura: centimetri, metri con la virgola, testo senza cifre non fa fallire l\'importazione', () => {
  const statura = (testo) => parseBiometricsCSV(csv([testo, ...dati])).userProfile;
  assert.equal(statura('Statura 175 cm').height, 175);
  assert.equal(statura('Statura 1,75 m').height, 175);
  assert.equal(statura('Statura 1.8 m').height, 180);
  assert.equal(statura('Statura 175,5').height, 176);
  assert.equal('height' in statura('Statura n.d.'), false);
  assert.equal('height' in statura('Statura'), false);
  assert.equal('height' in statura('Statura 0'), false);
});

test('una data di nascita non valida dà null, non una stringa sbagliata', () => {
  const nascita = (testo) => parseBiometricsCSV(csv([testo, ...dati])).userProfile.dateOfBirth;
  assert.equal(nascita('Data di nascita 1/2/1980'), '1980-02-01');
  assert.equal(nascita('Data di nascita 01/02/80'), null);
  assert.equal(nascita('Data di nascita n.d.'), null);
  assert.equal(nascita('Data di nascita'), null);
  assert.equal(nascita('Data di nascita xx/yy/zzzz'), null);
});

test('un file senza l\'intestazione delle misurazioni viene rifiutato', () => {
  assert.throws(() => parseBiometricsCSV(csv(profilo)));
});
