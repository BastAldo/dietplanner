// Ambiente minimo per provare trainer e interfaccia dell'allenamento senza browser. Va importato PRIMA dei moduli
// dell'app (gli import statici si valutano nell'ordine): installa document come EventTarget con elementi finti,
// localStorage in memoria e i frame di animazione. Non c'è la Web Speech API, come in certi WebView: l'app deve
// partire lo stesso (state.js importa trainer.js, che importa audioFeedback.js). Dati sintetici.

const classiDi = (el) => {
  const insieme = new Set();
  return {
    add: (...c) => c.forEach((x) => insieme.add(x)),
    remove: (...c) => c.forEach((x) => insieme.delete(x)),
    toggle: (c, forza) => {
      const acceso = forza === undefined ? !insieme.has(c) : !!forza;
      if (acceso) insieme.add(c); else insieme.delete(c);
      return acceso;
    },
    contains: (c) => insieme.has(c),
  };
};

// Elemento finto: tiene valori e figli, e `querySelector` restituisce sempre lo stesso elemento per lo stesso selettore.
export function creaElemento(id = '') {
  const el = new EventTarget();
  const figli = new Map();
  let html = '';
  Object.assign(el, { id, value: '', checked: false, disabled: false, textContent: '', className: '', style: {}, dataset: {}, figli: [] });
  el.classList = classiDi(el);
  Object.defineProperty(el, 'innerHTML', {
    get: () => html,
    set: (v) => { html = v; el.figli.length = 0; },
  });
  el.querySelector = (selettore) => {
    if (!figli.has(selettore)) figli.set(selettore, creaElemento(selettore));
    return figli.get(selettore);
  };
  el.appendChild = (f) => { el.figli.push(f); return f; };
  el.prepend = el.appendChild;
  el.setAttribute = () => {};
  el.closest = () => null;
  return el;
}

const elementi = new Map();
const documento = new EventTarget();
documento.getElementById = (id) => {
  if (!elementi.has(id)) elementi.set(id, creaElemento(id));
  return elementi.get(id);
};
documento.createElement = () => creaElemento();
documento.createElementNS = () => creaElemento();
documento.querySelectorAll = () => [];

const memoria = new Map();
globalThis.document = documento;
globalThis.window = {}; // c'è window, manca window.speechSynthesis
globalThis.localStorage = {
  getItem: (k) => (memoria.has(k) ? memoria.get(k) : null),
  setItem: (k, v) => { memoria.set(k, String(v)); },
};
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

export const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Aspetta che una condizione diventi vera (controllo ogni 10 ms), con un limite di tempo.
export function attendi(condizione, massimoMs = 10000) {
  return new Promise((ok, ko) => {
    const inizio = Date.now();
    const t = setInterval(() => {
      if (condizione()) { clearInterval(t); ok(); }
      else if (Date.now() - inizio > massimoMs) { clearInterval(t); ko(new Error(`Condizione non raggiunta in ${massimoMs} ms: ${condizione}`)); }
    }, 10);
  });
}
