import { loadStateFromLocalStorage, getState, setPlannerConfig, setContentHubUrl, toggleDebugMode } from './core/state.js';
import { renderApp, populateInitialText } from './ui/renderer.js';
import { initializeGlobalListeners } from './ui/interactions/globalInteractions.js';
import { initializePlannerListeners } from './ui/interactions/plannerInteractions.js';
import { initializeProgressListeners } from './ui/interactions/progressInteractions.js';
import { initializeProfileListeners } from './ui/interactions/profileInteractions.js';
import { initializeDebriefingListeners } from './ui/interactions/debriefingInteractions.js';
import { initializeGoalsListeners } from './ui/interactions/goalsInteractions.js';
import { initializeChartsListeners } from './ui/interactions/chartsInteractions.js';
import { initializeLibraryListeners } from './ui/interactions/libraryInteractions.js';
import { initializeExploreListeners } from './ui/interactions/exploreInteractions.js';
import { loadViews } from './ui/viewLoader.js';
import { showNotification } from './ui/notifications.js';
import { registerServiceWorker } from './utils/serviceWorker.js';

// Se i template non si caricano (rete instabile al primo avvio) l'app resterebbe vuota: messaggio e pulsante per riprovare.
function showStartupError() {
  const container = document.getElementById('app-container');
  container.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'startup-error';
  const message = document.createElement('p');
  message.textContent = 'Impossibile caricare l\'app. Controlla la connessione e riprova.';
  const retry = document.createElement('button');
  retry.className = 'btn btn-primary';
  retry.textContent = 'Riprova';
  retry.addEventListener('click', init);
  box.append(message, retry);
  container.append(box);
}

async function init() {
  try {
    await loadViews();
  } catch (error) {
    console.error(error);
    showStartupError();
    return;
  }
  document.addEventListener('stateChange', renderApp);
  // state.js segnala le chiavi che non è riuscito a salvare (spazio del browser pieno o archivio bloccato)
  document.addEventListener('storageError', (e) => showNotification(
    `Salvataggio non riuscito (${(e.detail?.keys || []).join(', ')}): fai un backup dal Profilo.`, 'error', 8000));

  loadStateFromLocalStorage();
  const initialState = getState();
  document.getElementById('content-hub-url-input').value = initialState.contentHubUrl;

  populateInitialText();

  initializeGlobalListeners();
  initializePlannerListeners();
  initializeProgressListeners();
  initializeProfileListeners();
  initializeDebriefingListeners();
  initializeGoalsListeners();
  initializeChartsListeners();
  initializeLibraryListeners();
  initializeExploreListeners();

  renderApp();

  window.toggleDebugMode = toggleDebugMode;
}

// Fuori da init(): la registrazione non dipende dai template né da un'eccezione in renderApp().
registerServiceWorker();

document.addEventListener('DOMContentLoaded', init);
