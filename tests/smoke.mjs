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
const PERCORSI = {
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
