# HealtyPro (dietplanner)

PWA in JavaScript vanilla per pianificare i pasti, seguire peso e misure, allenarsi.
Nessun build: i moduli ES si servono così come sono. I dati dell'utente restano nel browser (localStorage).

Pubblicata su GitHub Pages: https://bastaldo.github.io/dietplanner/ (branch **`functionality/trainer`**,
cartella radice). Un push su quel branch è una pubblicazione.

## Avvio in locale

```bash
npm run serve            # http://127.0.0.1:8080/dietplanner/ (stesso percorso di GitHub Pages)
```

## Controlli

```bash
npm install              # una volta: installa playwright-core (usa il Chrome di sistema, /usr/bin/google-chrome)
npm test                 # test unitari (node --test): pasti, totali del giorno, peso, stato, import CSV, trainer, PWA, UI
npm run smoke            # l'app in Chrome headless, desktop e mobile, tutte le sezioni + percorsi utente
npm run smoke -- --dati  # come sopra, con un pacchetto dieta, un piano, obiettivi e 30 pesate (dati sintetici)
```

`npm run smoke` esce con errore se trova anche una sola eccezione JS, un errore in console, una richiesta
fallita dell'app, un testo con `undefined`/`NaN`, un menu non cliccabile o una sezione più larga dello schermo
su mobile. Screenshot e report in `out/smoke/`. Le immagini di terzi (Unsplash nei manifest dell'hub) sono solo avvisi.

Il repo è pubblico: nei test vanno solo dati sintetici, mai pesate o dati personali veri.

## Struttura

| Cartella | Contenuto |
|---|---|
| `src/core/` | Logica senza DOM: `calorieCalculator.js` (kcal e macro dei pasti), `dayTotals.js` (totali del giorno e obiettivi), `weightTrend.js` (media e tendenza del peso), `state.js` (stato e localStorage) |
| `src/ui/` | Rendering delle viste, modali, interazioni |
| `src/utils/` | Costanti, formattazione, `html.js` (escape per innerHTML), `serviceWorker.js` (registrazione e aggiornamento del service worker) |
| `templates/` | HTML delle viste, caricato da `viewLoader.js` |
| `tests/` | `unit/` (node --test), `smoke.mjs` (browser), `server.mjs`, `fixtures/pacchetto/` |
| `docs/` | Specifica, funzionalità, architettura, stile |

I pacchetti (piani alimentari, programmi di allenamento) arrivano dall'hub
https://itbiohacker.github.io/BiohackerHub/ (`package-index.json`, `explore.json`, `manifest.json` per pacchetto).
I valori nutrizionali verificati con le fonti stanno nel progetto `dieta` (`dati_corretti/`).

## Service worker

`sw.js` mette in cache l'app shell (`APP_SHELL_FILES`: **ogni modulo importato da `src/main.js` deve esserci**, lo
controlla `tests/unit/pwa.test.mjs`) e le librerie CDN. Le pagine e i moduli si chiedono prima alla rete: con la rete
bloccata, dopo 4 secondi si usa la copia in cache. A ogni modifica dei file dell'app va alzata la versione in
`CACHE_NAME`, altrimenti chi ha l'app installata resta sulla versione vecchia.
