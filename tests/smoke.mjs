// Loop di controllo dell'app: apre l'app in Chrome headless (desktop e mobile), visita ogni sezione
// e raccoglie errori JS, errori in console, richieste fallite e risposte >= 400.
// Uso: node tests/smoke.mjs [--dati]   (--dati precarica un profilo, un pacchetto dieta e delle pesate)
// Esce con 1 se trova anche un solo errore. Report e screenshot in out/smoke/.
import { chromium } from 'playwright-core';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { avvia, RADICE, PREFISSO } from './server.mjs';

const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const OUT = join(RADICE, 'out', 'smoke');
const SEZIONI = ['planner', 'library', 'progress', 'charts', 'recipes', 'goals', 'explore', 'profile'];
const CON_DATI = process.argv.includes('--dati');

const DISPOSITIVI = {
  desktop: { viewport: { width: 1280, height: 800 } },
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};

// Dati di prova SINTETICI (il repo è pubblico: niente dati personali veri). Pacchetto dieta da tests/fixtures/pacchetto,
// piano della settimana corrente, profilo inventato, 30 pesate inventate.
async function datiDiProva() {
  const leggi = async (f) => JSON.parse(await readFile(join(RADICE, 'tests', 'fixtures', 'pacchetto', f), 'utf8'));
  const ingredienti = (await leggi('ingredienti.json')).ingredienti;
  const pasti = (await leggi('pasti.json')).meals;
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const oggi = new Date();
  const lunedi = new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate() - ((oggi.getDay() + 6) % 7));
  const piano = {};
  const giornata = { Colazione: '15', 'Spuntino Mattutino': '21', Pranzo: '1', 'Spuntino Pomeridiano': '22', Cena: '24' };
  for (let i = 0; i < 3; i++) {
    const d = iso(new Date(lunedi.getFullYear(), lunedi.getMonth(), lunedi.getDate() + i));
    for (const [tipo, id] of Object.entries(giornata)) piano[`${d}-${tipo}`] = pasti.find((m) => m.id === id);
  }
  const pesate = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate() - i * 2);
    return { date: iso(d), weight: Math.round((80 + i * 0.15) * 10) / 10, bmi: 26, fatPercentage: 25, water: 50, muscleMass: 35 };
  });
  return {
    healtyproUserIngredients: ingredienti,
    healtyproUserMeals: pasti,
    dynamicProtocolPlan: piano,
    healtyproUserProfile: { firstName: 'Prova', lastName: 'Test', dateOfBirth: '1990-01-01', height: 175, gender: 'male' },
    healtyproBiometricData: pesate,
    healtyproUserGoals: { avg_calories: 1600, kcal_tolerance: 100, min_protein: 120, target_weight: 75 },
  };
}

async function visita(browser, nome, opzioni, base, storage) {
  const ctx = await browser.newContext({ ...opzioni, serviceWorkers: 'block' });
  if (storage) {
    await ctx.addInitScript((s) => {
      if (!sessionStorage.getItem('__smoke')) {
        localStorage.clear();
        for (const [k, v] of Object.entries(s)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
        sessionStorage.setItem('__smoke', '1');
      }
    }, storage);
  }
  const page = await ctx.newPage();
  const errori = [];
  const avvisi = [];
  let passo = 'avvio';
  page.on('pageerror', (e) => errori.push({ passo, tipo: 'eccezione', testo: e.message, stack: (e.stack || '').split('\n').slice(0, 4).join(' | ') }));
  page.on('console', (m) => { if (m.type() === 'error') errori.push({ passo, tipo: 'console', testo: m.text() }); });
  // Le immagini di terzi (es. Unsplash nei manifest dell'hub) non dipendono dall'app: avviso, non errore.
  const terzi = (r) => r.resourceType() === 'image' && !r.url().startsWith(base);
  page.on('requestfailed', (r) => (terzi(r) ? avvisi : errori).push({ passo, tipo: 'richiesta fallita', testo: `${r.url()} ${r.failure()?.errorText}` }));
  page.on('response', (r) => { if (r.status() >= 400) errori.push({ passo, tipo: `HTTP ${r.status()}`, testo: r.url() }); });

  await page.goto(base, { waitUntil: 'networkidle' });
  await page.screenshot({ path: join(OUT, `${nome}-avvio.png`), fullPage: true });
  for (const s of SEZIONI) {
    passo = s;
    const bottone = page.locator(`#nav-${s}`);
    if (await bottone.evaluate((b) => b.hidden)) continue; // voce nascosta apposta (es. Ricette senza ricette pubblicate)
    if (!(await bottone.isVisible())) {
      const hamburger = page.locator('#hamburger-btn');
      if (await hamburger.isVisible()) {
        try {
          await hamburger.click({ timeout: 3000 });
        } catch (e) {
          const coperto = (e.message.match(/<[^>]+>…<\/[a-z]+> intercepts pointer events/) || ['non cliccabile'])[0];
          errori.push({ passo, tipo: 'click bloccato', testo: `#hamburger-btn: ${coperto}` });
          await hamburger.click({ force: true, timeout: 3000 }).catch(() => {});
        }
      }
    }
    if (!(await bottone.isVisible())) {
      errori.push({ passo, tipo: 'navigazione', testo: `#nav-${s} non visibile` });
      continue;
    }
    try {
      await bottone.click({ timeout: 3000 });
    } catch (e) {
      const coperto = (e.message.match(/<[^>]+>…<\/[a-z]+> intercepts pointer events/) || ['non cliccabile'])[0];
      errori.push({ passo, tipo: 'click bloccato', testo: `#nav-${s}: ${coperto}` });
      await bottone.click({ force: true, timeout: 3000 }).catch(() => {});
    }
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(300);
    const vuoti = await page.evaluate(() => [...document.querySelectorAll('body *')]
      .filter((el) => el.childElementCount === 0 && /\bundefined\b|\bNaN\b|\[object Object\]/.test(el.textContent))
      .slice(0, 5).map((el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}: ${el.textContent.trim().slice(0, 80)}`));
    for (const v of vuoti) errori.push({ passo, tipo: 'testo rotto', testo: v });
    // Pagina più larga dello schermo: su mobile il menu finisce fuori e si scorre di lato.
    const largo = await page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth <= w + 1) return null;
      const colpevoli = [...document.querySelectorAll('body *')]
        .filter((el) => el.getBoundingClientRect().right > w + 1 && getComputedStyle(el).position !== 'fixed')
        .filter((el) => ![...el.children].some((c) => c.getBoundingClientRect().right > w + 1))
        .slice(0, 3).map((el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''} (${Math.round(el.getBoundingClientRect().right)}px)`);
      return `larghezza ${document.documentElement.scrollWidth}px su ${w}px: ${colpevoli.join(', ')}`;
    });
    if (largo) errori.push({ passo, tipo: 'sborda in orizzontale', testo: largo });
    await page.screenshot({ path: join(OUT, `${nome}-${s}.png`), fullPage: true });
  }
  await ctx.close();
  for (const a of avvisi) console.log(`  avviso [${nome}/${a.passo}] ${a.testo}`);
  return errori;
}

// Percorsi utente: sequenze di azioni che in passato hanno rotto l'app.
const attendi = (condizione, messaggio) => { if (!condizione) throw new Error(messaggio); };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const oggiISO = () => iso(new Date());
const giorniFaISO = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
// Scrive dati di prova nel localStorage dell'app (chiave: valore) e la ricarica.
async function seme(page, chiavi) {
  await page.evaluate((c) => { for (const [k, v] of Object.entries(c)) localStorage.setItem(k, JSON.stringify(v)); }, chiavi);
  await page.reload({ waitUntil: 'networkidle' });
}
const PERCORSI = {
  // Due pasti con soia oggi: il giorno mostra l'avviso della regola; Ricette è nascosta (nessuna ricetta pubblicata).
  'regola soia e ricette nascoste': async (page) => {
    const dati = await datiDiProva();
    const oggi = new Date();
    const iso = `${oggi.getFullYear()}-${String(oggi.getMonth() + 1).padStart(2, '0')}-${String(oggi.getDate()).padStart(2, '0')}`;
    const pasto = (id) => dati.healtyproUserMeals.find((m) => m.id === id);
    await page.evaluate(({ d, iso, pranzo, spuntino }) => {
      localStorage.setItem('healtyproUserIngredients', JSON.stringify(d.healtyproUserIngredients));
      localStorage.setItem('healtyproUserMeals', JSON.stringify(d.healtyproUserMeals));
      localStorage.setItem('dynamicProtocolPlan', JSON.stringify({ [`${iso}-Pranzo`]: pranzo, [`${iso}-Spuntino Pomeridiano`]: spuntino }));
    }, { d: dati, iso, pranzo: pasto('3'), spuntino: pasto('20') });
    await page.reload({ waitUntil: 'networkidle' });
    const avviso = await page.locator('#today-widget .target-regola').first().textContent().catch(() => '');
    if (!/soia ×2/.test(avviso || '')) throw new Error(`avviso della soia assente (trovato: "${avviso}")`);
    if (!(await page.locator('#nav-recipes').evaluate((b) => b.hidden))) throw new Error('la voce Ricette dovrebbe essere nascosta');
  },
  // App vuota → Grafici → due pesate → Grafici: i canvas sparivano e l'app andava in errore.
  'prima pesata': async (page) => {
    await page.click('#nav-charts'); await page.waitForTimeout(200);
    await page.click('#nav-progress'); await page.waitForTimeout(200);
    for (const [d, w] of [['2026-12-01', '97'], ['2026-12-07', '96.5']]) {
      await page.fill('#bio-date', d); await page.fill('#bio-weight', w);
      await page.click('#biometrics-form button[type=submit]'); await page.waitForTimeout(200);
    }
    await page.click('#nav-charts'); await page.waitForTimeout(400);
    if (!(await page.locator('#biometrics-chart-canvas').count())) throw new Error('canvas del peso sparito');
  },

  // Nomi con markup e virgolette, ingrediente a 0 kcal: il nome resta testo (lista, modifica, conferma di eliminazione)
  // e lo 0 si salva e si rivede come 0 (prima: "campo obbligatorio", HTML interpretato, nome troncato alla virgoletta).
  'nomi con markup e ingrediente a 0 kcal': async (page) => {
    const nome = 'Acqua "frizzante" <b>x</b> & co';
    await page.click('#nav-library');
    await page.click('#add-ingredient-btn');
    await page.fill('#ing-edit-id', 'ing_acqua');
    await page.fill('#ing-edit-nome', nome);
    await page.fill('#ing-edit-kcal_per_100g', '0');
    await page.click('#ingredient-editor-save-btn');
    await page.waitForSelector('#ingredient-list .library-item');
    attendi(await page.locator('#toast-container .toast.is-error').count() === 0, 'salvataggio con 0 kcal rifiutato');
    attendi((await page.locator('#ingredient-list .library-item-info__name').innerText()).includes(nome), 'nome non mostrato come testo');
    attendi(await page.locator('#ingredient-list b').count() === 0, 'il nome è stato interpretato come HTML');

    await page.click('#ingredient-list .btn-edit');
    attendi(await page.inputValue('#ing-edit-nome') === nome, 'nome troncato o alterato nel campo di modifica');
    attendi(await page.inputValue('#ing-edit-kcal_per_100g') === '0', 'lo 0 kcal appare come campo vuoto');
    await page.click('#ingredient-editor-save-btn');
    attendi(await page.locator('#toast-container .toast.is-error').count() === 0, 'ri-salvataggio con 0 kcal rifiutato');
    await page.waitForSelector('#ingredient-editor-modal.modal-hidden', { state: 'attached' });

    await page.click('#ingredient-list .btn-delete');
    attendi((await page.locator('#confirm-modal-message').innerText()).includes('<b>x</b>'), 'messaggio di conferma non letterale');
    attendi(await page.locator('#confirm-modal-message b').count() === 0, 'il messaggio di conferma contiene HTML');
  },

  // Un pasto tolto dalla libreria resta nel piano: l'editor del giorno lo mostra e lo si può togliere.
  'pasto pianificato assente dalla libreria': async (page) => {
    await seme(page, { dynamicProtocolPlan: { [`${oggiISO()}-Colazione`]: { id: 'fantasma', nomePasto: 'Pasto fantasma', tipoPasto: ['Colazione'], calories_min: 300, calories_max: 300, ingredienti: [] } } });
    await page.click('.day-cell.is-today');
    await page.waitForSelector('#day-editor-body .btn-remove-meal', { timeout: 2000 }).catch(() => { throw new Error('pasto pianificato non visibile né rimovibile nell\'editor del giorno'); });
    await page.click('#day-editor-body .btn-remove-meal');
    attendi(await page.locator('#day-editor-body .btn-remove-meal').count() === 0, 'il pasto fantasma non è stato tolto');
  },

  // Aprire un giorno del registro e poi cambiare settimana: il giorno resta aperto.
  'registro: il giorno aperto resta aperto': async (page) => {
    await seme(page, { dynamicProtocolPlan: { [`${oggiISO()}-Pranzo`]: { id: 'm1', nomePasto: 'Pasto di prova', tipoPasto: ['Pranzo'], calories_min: 500, calories_max: 500, ingredienti: [] } } });
    await page.click('.log-day.is-today .log-day-header');
    attendi(await page.locator('.log-day.is-today.is-expanded').count() === 1, 'il giorno non si apre');
    await page.click('#next-week-btn'); await page.click('#prev-week-btn');
    attendi(await page.locator('.log-day.is-today.is-expanded').count() === 1, 'il giorno aperto si è richiuso dopo il render');
  },

  // Import CSV con profilo e misurazioni: i due modali si susseguono (prima il secondo cancellava il primo)
  // e il profilo importato si unisce a quello esistente senza perdere nickname e preferenze.
  'import CSV: profilo e misurazioni in sequenza': async (page) => {
    await page.click('#nav-profile');
    await page.fill('#prof-nickname', 'Prova');
    await page.check('#prof-enablePreNanna');
    await page.click('#profile-form button[type=submit]');
    await page.click('#nav-progress');
    const csv = ['Nome Mario', 'Cognome Rossi', 'Sesso Maschio', 'Data di nascita 01/02/1980', 'Statura 175 cm',
      'Data;Ora;Kg;IMC;Massa grassa;Acqua;Muscoli', '07/12/2026;08:00;80,5;24,6;20,0;55,0;38,1', '01/12/2026;08:00;81;24,8;;;'].join('\n');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#import-csv-btn')]);
    await chooser.setFiles({ name: 'prova.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    const titolo = () => page.evaluate(() => (document.querySelector('#confirm-modal.modal-hidden') ? '' : document.querySelector('#confirm-modal-title').textContent));
    await page.waitForFunction(() => !document.querySelector('#confirm-modal').classList.contains('modal-hidden'));
    attendi(await titolo() === 'Profilo Utente Trovato', `primo modale: "${await titolo()}" invece del profilo`);
    await page.click('#confirm-modal .modal-footer button:first-child');
    await page.waitForFunction(() => document.querySelector('#confirm-modal-title').textContent !== 'Profilo Utente Trovato' && !document.querySelector('#confirm-modal').classList.contains('modal-hidden'));
    attendi((await titolo()).startsWith('Importa'), `secondo modale: "${await titolo()}"`);
    await page.click('#confirm-modal .modal-footer button:first-child');
    await page.waitForSelector('.biometric-card');
    attendi(await page.locator('.biometric-card').count() === 2, 'misurazioni non importate');
    await page.click('#nav-profile');
    attendi(await page.inputValue('#prof-nickname') === 'Prova', 'il nickname è andato perso');
    attendi(await page.isChecked('#prof-enablePreNanna'), 'la preferenza Pre-Nanna è andata persa');
    attendi(await page.inputValue('#prof-dateOfBirth') === '1980-02-01', 'data di nascita non importata');
  },

  // "Modifica" di una voce senza note dopo una con note: le note non restano nel form.
  'biometria: modifica non lascia i campi della voce precedente': async (page) => {
    await seme(page, { healtyproBiometricData: [{ date: '2026-12-02', weight: '79.5' }, { date: '2026-12-01', weight: '80', notes: 'nota di prova' }] });
    await page.click('#nav-progress');
    for (const [data, note] of [['2026-12-01', 'nota di prova'], ['2026-12-02', '']]) {
      await page.click(`.biometric-card[data-date="${data}"] .btn-actions-menu`);
      await page.click(`.biometric-card[data-date="${data}"] .btn-edit-biometrics`);
      attendi(await page.inputValue('#bio-notes') === note, `note nel form per ${data}: "${await page.inputValue('#bio-notes')}"`);
    }
  },

  // Finestra di 30 giorni senza pesate ma con pesate più vecchie: la freccia "indietro" resta attiva.
  'grafici: indietro con la finestra vuota': async (page) => {
    await seme(page, { healtyproBiometricData: [{ date: giorniFaISO(90), weight: '80' }, { date: giorniFaISO(100), weight: '81' }] });
    await page.click('#nav-charts'); await page.waitForTimeout(300);
    attendi(await page.locator('#charts-prev-btn').isEnabled(), 'freccia indietro disabilitata con pesate precedenti');
  },

  // Esplora con un hub scritto senza barra finale e con l'indice vuoto: l'indice si cerca nella cartella giusta
  // e la richiesta è una sola (prima: dalla radice del dominio, e in ciclo senza fine).
  'esplora: hub senza barra e indice vuoto': async (page) => {
    const richieste = [];
    await page.route('https://hub.test/**', (route) => { richieste.push(route.request().url()); route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
    await page.click('#nav-profile');
    await page.fill('#content-hub-url-input', 'https://hub.test/hub');
    await page.click('#load-content-hub-btn');
    attendi(await page.inputValue('#content-hub-url-input') === 'https://hub.test/hub/', 'URL non normalizzato');
    await page.click('#nav-explore');
    await page.waitForTimeout(1500);
    attendi(richieste.length === 1 && richieste[0] === 'https://hub.test/hub/package-index.json', `richieste all'hub: ${JSON.stringify(richieste.slice(0, 3))} (${richieste.length})`);
    attendi((await page.locator('#explore-grid').innerText()).includes('non contiene'), 'messaggio di hub vuoto assente');
  },

  // Pasto con tipo 'Tutti' e quantità a intervallo: l'editor mostra tutti i tipi accesi e l'intervallo; senza tipo non si salva.
  'editor pasto: tipo Tutti, intervallo e validazione': async (page) => {
    await seme(page, {
      healtyproUserIngredients: [{ id: 'ing_a', nome: 'Avena di prova', kcal_per_100g: 380, prot_per_100g: 13, carb_per_100g: 60, fat_per_100g: 7 }],
      healtyproUserMeals: [{ id: 'm_tutti', nomePasto: 'Pasto per tutti', tipoPasto: 'Tutti', ingredienti: [{ id: 'ing_a', quantita_g_min: 40, quantita_g_max: 60 }] }],
    });
    await page.click('#nav-library');
    await page.click('#library-tab-meals');
    await page.click('#meal-list .btn-edit');
    attendi(await page.locator('#meal-edit-tipoPasto-container .meal-type-chip.active').count() === 8, 'con tipo "Tutti" non si accendono tutti i tipi');
    attendi(await page.getAttribute('#meal-editor-ingredients-list input.quantita_g', 'placeholder') === '40-60', 'intervallo non mostrato nel campo Grammi');
    await page.click('#meal-editor-modal .modal-close-btn');

    await page.click('#add-meal-btn');
    await page.fill('#meal-edit-id', 'm_nuovo');
    await page.fill('#meal-edit-nomePasto', 'Pasto nuovo');
    await page.click('#meal-editor-save-btn');
    attendi((await page.locator('#toast-container .toast.is-error').last().innerText()).includes('tipo di pasto'), 'salvato un pasto senza tipo');
    await page.click('#meal-edit-tipoPasto-container .meal-type-chip >> nth=0');
    await page.click('#meal-add-ingredient-btn');
    await page.click('#meal-editor-save-btn');
    attendi((await page.locator('#toast-container .toast.is-error').last().innerText()).includes('quantità'), 'salvato un ingrediente senza quantità');
  },

  // Quantità 0 g: si salva e si rivede come 0 (prima campo vuoto e null). Svuotando i grammi di un ingrediente a
  // intervallo il vecchio 40-60 non resta nascosto nel pasto: il totale sparisce e il salvataggio chiede la quantità.
  'editor pasto: quantità 0 e intervallo svuotato': async (page) => {
    await seme(page, {
      healtyproUserIngredients: [{ id: 'ing_a', nome: 'Avena di prova', kcal_per_100g: 380, prot_per_100g: 13, carb_per_100g: 60, fat_per_100g: 7 }],
      healtyproUserMeals: [{ id: 'm_tutti', nomePasto: 'Pasto per tutti', tipoPasto: 'Tutti', ingredienti: [{ id: 'ing_a', quantita_g_min: 40, quantita_g_max: 60 }] }],
    });
    await page.click('#nav-library');
    await page.click('#library-tab-meals');
    await page.click('#meal-list .btn-edit');
    const grammi = '#meal-editor-ingredients-list input.quantita_g';
    attendi((await page.locator('#meal-editor-totals').innerText()).includes('Kcal'), 'totale dell\'intervallo assente');
    await page.fill(grammi, '50');
    await page.fill(grammi, '');
    attendi(await page.getAttribute(grammi, 'placeholder') === 'Grammi', 'il segnaposto mostra ancora l\'intervallo vecchio');
    attendi((await page.locator('#meal-editor-totals').innerText()).trim() === '', 'restano i vecchi grammi min/max nel totale');
    await page.click('#meal-editor-save-btn');
    attendi(await page.locator('#toast-container .toast.is-error').count() === 1, 'salvato con l\'intervallo vecchio nascosto');
    attendi((await page.locator('#toast-container .toast.is-error').last().innerText()).includes('quantità'), 'messaggio sulla quantità assente');

    await page.fill(grammi, '0');
    attendi(await page.inputValue(grammi) === '0', 'lo 0 non resta nel campo');
    await page.click('#meal-editor-save-btn');
    attendi(await page.locator('#toast-container .toast.is-error').count() === 1, 'una quantità di 0 g è stata rifiutata');
    await page.waitForSelector('#meal-editor-modal.modal-hidden', { state: 'attached' });
    await page.click('#meal-list .btn-edit');
    attendi(await page.inputValue(grammi) === '0', 'lo 0 g appare come campo vuoto alla riapertura');
  },

  // Obiettivi: una tolleranza calorica di 0 si salva come 0 e si rivede come 0 (prima diventava 100 e il campo restava vuoto).
  'obiettivi: tolleranza calorica 0': async (page) => {
    await page.click('#nav-goals');
    await page.fill('#goal-calories', '1800');
    await page.fill('#goal-tolerance', '0');
    await page.click('#goals-save-btn');
    attendi(await page.locator('#toast-container .toast.is-error').count() === 0, 'salvataggio degli obiettivi rifiutato');
    const salvata = () => page.evaluate(() => JSON.parse(localStorage.getItem('healtyproUserGoals')).kcal_tolerance);
    attendi(await salvata() === 0, `tolleranza salvata: ${await salvata()}`);
    await page.reload({ waitUntil: 'networkidle' });
    await page.click('#nav-goals');
    attendi(await page.inputValue('#goal-tolerance') === '0', `tolleranza mostrata: "${await page.inputValue('#goal-tolerance')}"`);
    await page.fill('#goal-tolerance', '');
    await page.click('#goals-save-btn');
    attendi(await salvata() === 100, 'il campo vuoto non torna alla tolleranza predefinita');
  },

  // Ripristino di un backup: un file con il piano nullo o a lista è rifiutato con un errore e il profilo resta com'era;
  // un backup valido chiede conferma e poi si applica.
  'backup: file non valido rifiutato, valido ripristinato': async (page) => {
    await seme(page, { healtyproUserProfile: { nickname: 'Prova' } });
    await page.click('#nav-profile');
    const scegli = async (contenuto) => {
      const [scelta] = await Promise.all([page.waitForEvent('filechooser'), page.click('#restore-btn')]);
      await scelta.setFiles({ name: 'backup.txt', mimeType: 'text/plain', buffer: Buffer.from(JSON.stringify(contenuto)) });
    };
    const nickname = () => page.evaluate(() => JSON.parse(localStorage.getItem('healtyproUserProfile')).nickname);
    let rifiutati = 0;
    for (const piano of [null, []]) {
      await scegli({ weeklyPlan: piano, userProfile: { nickname: 'Altro' } });
      rifiutati++;
      await page.waitForFunction((n) => document.querySelectorAll('#toast-container .toast.is-error').length >= n, rifiutati, { timeout: 2000 })
        .catch(() => { throw new Error(`backup con weeklyPlan ${JSON.stringify(piano)} accettato senza errore`); });
      attendi(await page.locator('#confirm-modal.modal-hidden').count() === 1, 'chiesta la conferma per un backup non valido');
      attendi(await nickname() === 'Prova', `profilo cambiato da un backup non valido: ${await nickname()}`);
    }
    await scegli({ weeklyPlan: {}, userProfile: { nickname: 'Ripristinato' } });
    await page.waitForFunction(() => !document.querySelector('#confirm-modal').classList.contains('modal-hidden'));
    await page.click('#confirm-modal .modal-footer button:first-child');
    await page.waitForSelector('#toast-container .toast.is-success');
    attendi(await nickname() === 'Ripristinato', 'il backup valido non è stato ripristinato');
  },

  // Senza Chart.js (offline lo <script> del CDN non arriva) le statistiche del peso si vedono e l'app non va in errore.
  'grafici senza Chart.js': async (page) => {
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
    await seme(page, { healtyproBiometricData: [{ date: giorniFaISO(10), weight: '80' }, { date: giorniFaISO(5), weight: '79.5' }, { date: giorniFaISO(1), weight: '79' }] });
    attendi(await page.evaluate(() => typeof Chart) === 'undefined', 'Chart.js è stato caricato');
    await page.click('#nav-charts');
    await page.waitForTimeout(400);
    attendi((await page.locator('#charts-summary-stats').innerText()).includes('kg'), 'statistiche del peso assenti senza Chart.js');
  },
};

async function percorsi(browser, base) {
  const errori = [];
  for (const [nome, fn] of Object.entries(PERCORSI)) {
    const ctx = await browser.newContext({ ...DISPOSITIVI.desktop, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errori.push({ passo: nome, tipo: 'eccezione', testo: e.message }));
    page.on('console', (m) => { if (m.type() === 'error') errori.push({ passo: nome, tipo: 'console', testo: m.text() }); });
    await page.goto(base, { waitUntil: 'networkidle' });
    try { await fn(page); } catch (e) { errori.push({ passo: nome, tipo: 'percorso fallito', testo: e.message.split('\n')[0] }); }
    await ctx.close();
  }
  return errori;
}

await mkdir(OUT, { recursive: true });
const server = await avvia(0);
const base = `http://127.0.0.1:${server.address().port}${PREFISSO}`;
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const storage = CON_DATI ? await datiDiProva() : null;

const report = {};
try {
  for (const [nome, opz] of Object.entries(DISPOSITIVI)) report[nome] = await visita(browser, `${CON_DATI ? 'dati-' : ''}${nome}`, opz, base, storage);
  if (!CON_DATI) report.percorsi = await percorsi(browser, base);
} finally {
  await browser.close();
  server.close();
}
await writeFile(join(OUT, `report${CON_DATI ? '-dati' : ''}.json`), JSON.stringify(report, null, 2));
let totale = 0;
for (const [nome, errori] of Object.entries(report)) {
  totale += errori.length;
  console.log(`\n== ${nome}: ${errori.length} errori`);
  for (const e of errori) console.log(`  [${e.passo}] ${e.tipo}: ${e.testo}${e.stack ? '\n      ' + e.stack : ''}`);
}
console.log(`\nTOTALE ${totale} errori — screenshot in out/smoke/`);
process.exit(totale ? 1 : 0);
