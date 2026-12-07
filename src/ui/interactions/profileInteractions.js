import { saveUserProfile, setContentHubUrl, setAppState, getState, setUiState } from '../../core/state.js';
import { showNotification } from '../notifications.js';
import { UI_TEXT } from '../../config/uiText.js';
import { log } from '../../utils/logger.js';
import { PROFILE_FIELDS } from '../../config/forms.js';
import { showConfirmModal } from '../modals.js';
import { normalizeHubUrl } from '../pageRenderers.js';

// Versione del formato del file di backup. setAppState (core/state.js) legge gli stessi campi; nei backup vecchi mancano
// esercizi e schemi e in quel caso conserva quelli presenti.
export const BACKUP_SCHEMA_VERSION = 1;

export function buildBackup(state) {
  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    contentHubUrl: state.contentHubUrl,
    weeklyPlan: state.weeklyPlan,
    weeklyWorkouts: state.weeklyWorkouts,
    workoutHistory: state.workoutHistory,
    biometricData: state.biometricData,
    userProfile: state.userProfile,
    userGoals: state.userGoals,
    masterIngredientList: state.masterIngredientList,
    masterMealList: state.masterMealList,
    masterWorkoutList: state.masterWorkoutList,
    masterWorkoutTemplateList: state.masterWorkoutTemplateList
  };
}

const isOggetto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Campi di un backup per tipo. weeklyPlan è obbligatorio (distingue un backup da un JSON qualunque); gli altri
// possono mancare (backup vecchi), ma se ci sono devono avere il tipo giusto, come richiede setAppState.
const BACKUP_OBJECTS = ['weeklyPlan', 'weeklyWorkouts', 'workoutHistory', 'userProfile', 'userGoals'];
const BACKUP_LISTS = ['biometricData', 'masterIngredientList', 'masterMealList', 'masterWorkoutList', 'masterWorkoutTemplateList'];

/** Primo problema del contenuto di un file di backup, come messaggio in italiano; null se è ripristinabile. */
export function validateBackupData(data) {
  if (!isOggetto(data)) return 'il file non contiene un backup (manca l\'oggetto principale).';
  if (!isOggetto(data.weeklyPlan)) return 'manca il piano settimanale (weeklyPlan) o non è un oggetto.';
  const manca = (v) => v === undefined || v === null;
  for (const campo of BACKUP_OBJECTS) {
    if (!manca(data[campo]) && !isOggetto(data[campo])) return `${campo} non è un oggetto.`;
  }
  for (const campo of BACKUP_LISTS) {
    if (!manca(data[campo]) && !Array.isArray(data[campo])) return `${campo} non è una lista.`;
  }
  if (!manca(data.contentHubUrl) && typeof data.contentHubUrl !== 'string') return 'contentHubUrl non è un testo.';
  return null;
}

function handleProfileForm(e) {
  e.preventDefault();
  log('Interactions', 'Profile form submitted');
  const formData = new FormData(e.target);
  const profile = {};

  for (let [key, value] of formData.entries()) {
    if (!key.startsWith('planner-pref-')) {
      profile[key] = value;
    }
  }

  const plannerPrefsField = PROFILE_FIELDS.find(f => f.id === 'plannerPrefs');
  if (plannerPrefsField) {
    plannerPrefsField.options.forEach(opt => {
      profile[opt.id] = formData.has(opt.id);
    });
  }

  saveUserProfile(profile);
  showNotification(UI_TEXT.PROFILE_SAVE_SUCCESS, 'success');
}

async function handleLoadContentHub() {
  log('Interactions', 'Handling Content Hub load button click');
  const input = document.getElementById('content-hub-url-input').value.trim();
  if (!input) { showNotification('Per favore, inserisci un URL per l\'hub di contenuti.', 'error'); return; }
  // Con la barra finale: senza, 'https://host/hub' cercherebbe l'indice in 'https://host/package-index.json'.
  const url = normalizeHubUrl(input);
  if (!url) { showNotification('L\'indirizzo dell\'hub deve cominciare con http:// o https://.', 'error'); return; }

  const currentState = getState();
  setContentHubUrl(url);

  // Clear the cached packages to force a refetch from the new URL
  setUiState({
    ...currentState.ui,
    explore: {
      ...currentState.ui.explore,
      packages: [],
      status: 'idle' // anche con lo stesso URL: è un nuovo tentativo voluto dall'utente
    }
  });

  showNotification('Fonte contenuti aggiornata. La sezione Esplora si ricaricherà.', 'success');
}

function triggerDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showNotification(UI_TEXT.BACKUP_SUCCESS, 'success');
}

async function handleSaveBackup() {
  log('Interactions', 'Save backup button clicked');
  const backupData = buildBackup(getState());
  const fileName = 'healtypro_backup.txt';
  const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'text/plain' });
  const file = new File([blob], fileName, { type: 'text/plain' });

  if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ title: UI_TEXT.BACKUP_SHARE_TITLE, files: [file] });
    } catch (error) {
      if (error.name !== 'AbortError') {
        console.warn('Web Share API failed, falling back to download:', error);
        triggerDownload(blob, fileName);
      }
    }
  } else {
    triggerDownload(blob, fileName);
  }
}

function handleRestoreBackup() {
    log('Interactions', 'Restore backup button clicked');
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.json,.txt,application/json,text/plain';
    fileInput.onchange = e => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = readerEvent => {
            try {
                const content = readerEvent.target.result;
                const backupData = JSON.parse(content);
                const problem = validateBackupData(backupData);
                if (problem) { showNotification(`${UI_TEXT.RESTORE_INVALID_FILE} ${problem}`, 'error'); return; }
                showConfirmModal({
                    title: UI_TEXT.RESTORE_CONFIRM_TITLE,
                    message: UI_TEXT.RESTORE_CONFIRM_MSG,
                    // setAppState controlla di nuovo tutto e, se rifiuta il backup, lascia lo stato com'era.
                    onConfirm: () => {
                        try {
                            setAppState(backupData);
                            showNotification(UI_TEXT.RESTORE_SUCCESS, 'success');
                        } catch (err) {
                            showNotification(`${UI_TEXT.RESTORE_INVALID_FILE} ${err.message}`, 'error');
                        }
                    },
                    type: 'danger'
                });
            } catch (err) { showNotification(UI_TEXT.RESTORE_INVALID_FILE, 'error'); }
        };
        reader.readAsText(file);
    };
    fileInput.click();
}

export function initializeProfileListeners() {
  const profilePage = document.getElementById('profile-page');
  profilePage.addEventListener('submit', e => {
    if (e.target.id === 'profile-form') {
      handleProfileForm(e);
    }
  });

  profilePage.addEventListener('click', e => {
    if (e.target.id === 'load-content-hub-btn') handleLoadContentHub();
    if (e.target.id === 'backup-btn') handleSaveBackup();
    if (e.target.id === 'restore-btn') handleRestoreBackup();
  });
}
