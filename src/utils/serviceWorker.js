/**
 * Registra il service worker (sw.js).
 *
 * Va chiamata subito, al caricamento del modulo, non dopo aver caricato i template: quando `init()` arriva in fondo
 * l'evento `load` è già passato e un listener aggiunto allora non scatterebbe mai. Se la pagina è già completa
 * (modulo caricato in ritardo) si registra subito.
 *
 * Il percorso è relativo alla pagina: funziona sia sotto /dietplanner/ (GitHub Pages) sia alla radice di un server locale.
 * Gli oggetti del browser si possono passare dall'esterno per provarla senza DOM.
 */
export function registerServiceWorker({ nav = globalThis.navigator, doc = globalThis.document, win = globalThis.window } = {}) {
  if (!nav || !('serviceWorker' in nav)) return;

  const register = () => nav.serviceWorker.register('sw.js')
    .then(() => console.log('ServiceWorker registration successful'))
    .catch((err) => console.log('ServiceWorker registration failed: ', err));

  if (doc.readyState === 'complete') register();
  else win.addEventListener('load', register, { once: true });
}
