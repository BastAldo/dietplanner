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

async function datiDiProva() {
  const f = join(RADICE, 'tests', 'fixtures', 'localStorage.json');
  try { return JSON.parse(await readFile(f, 'utf8')); } catch { return null; }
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
  let passo = 'avvio';
  page.on('pageerror', (e) => errori.push({ passo, tipo: 'eccezione', testo: e.message, stack: (e.stack || '').split('\n').slice(0, 4).join(' | ') }));
  page.on('console', (m) => { if (m.type() === 'error') errori.push({ passo, tipo: 'console', testo: m.text() }); });
  page.on('requestfailed', (r) => errori.push({ passo, tipo: 'richiesta fallita', testo: `${r.url()} ${r.failure()?.errorText}` }));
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
    await page.screenshot({ path: join(OUT, `${nome}-${s}.png`), fullPage: true });
  }
  await ctx.close();
  return errori;
}

await mkdir(OUT, { recursive: true });
const server = await avvia(0);
const base = `http://127.0.0.1:${server.address().port}${PREFISSO}`;
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const storage = CON_DATI ? await datiDiProva() : null;
if (CON_DATI && !storage) console.log('ATTENZIONE: tests/fixtures/localStorage.json mancante, giro senza dati');
const report = {};
try {
  for (const [nome, opz] of Object.entries(DISPOSITIVI)) report[nome] = await visita(browser, `${CON_DATI ? 'dati-' : ''}${nome}`, opz, base, storage);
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
