// Escape del testo da inserire in innerHTML: i dati di pacchetti, pasti e ingredienti possono arrivare da un hub esterno.
const MAPPA = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(valore) {
  return String(valore ?? '').replace(/[&<>"']/g, (c) => MAPPA[c]);
}
