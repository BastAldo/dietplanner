async function fetchTemplate(url) {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`Failed to load template: ${url} (${response.status})`);
    }
    return response.text();
}

const VIEW_TEMPLATES = [
    'templates/planner.html',
    'templates/library.html',
    'templates/progress.html',
    'templates/charts.html',
    'templates/recipes.html',
    'templates/goals.html',
    'templates/explore.html',
    'templates/profile.html',
    'templates/trainer.html',
    'templates/debriefing.html'
];
const MODAL_TEMPLATES = ['templates/modals.html'];

/**
 * Carica i template delle viste e dei modali, in parallelo, e li inserisce nell'ordine dell'elenco.
 * Se anche uno solo non si carica la funzione fallisce (chi la chiama mostra l'errore): un template mancante
 * lascerebbe l'app senza pulsanti e senza messaggio.
 */
export async function loadViews() {
    const appContainer = document.getElementById('app-container');
    const modalContainer = document.getElementById('modal-container');

    const [appHtml, modalHtml] = await Promise.all([
        Promise.all(VIEW_TEMPLATES.map(fetchTemplate)),
        Promise.all(MODAL_TEMPLATES.map(fetchTemplate))
    ]);

    // Svuota i container per evitare duplicati in caso di ricaricamento a caldo (hot-reloading)
    appContainer.innerHTML = '';
    modalContainer.innerHTML = '';

    appHtml.forEach((html) => { appContainer.innerHTML += html; });
    modalHtml.forEach((html) => { modalContainer.innerHTML += html; });
}
