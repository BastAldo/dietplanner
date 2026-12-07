import { getState, setView, updateWorkoutInHistory } from '../../core/state.js';
import { log } from '../../utils/logger.js';
import { showNotification } from '../notifications.js';
import { speak } from '../../utils/audioFeedback.js';
import { UI_TEXT } from '../../config/uiText.js';

export function formatDurationForSpeech(ms) {
    if (typeof ms !== 'number' || ms < 0) return '0 secondi';
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const parts = [];
    if (minutes > 0) parts.push(`${minutes} minut${minutes > 1 ? 'i' : 'o'}`);
    if (seconds > 0) parts.push(`${seconds} second${seconds > 1 ? 'i' : 'o'}`);
    return parts.length > 0 ? parts.join(' e ') : '0 secondi';
}

// Testo letto dal pulsante dell'altoparlante: ogni frase è autonoma (non inizia con "e").
export function buildSummarySpeech({ totalTime, totalCaloriesBurned }) {
    const parts = ['Riepilogo allenamento.', `Tempo totale: ${formatDurationForSpeech(totalTime)}.`];
    if (totalCaloriesBurned > 0) parts.push(`Hai bruciato ${totalCaloriesBurned} calorie.`);
    parts.push('Ottimo lavoro!');
    return parts.join(' ');
}

// Il template del riepilogo si carica una sola volta: a ogni nuovo riepilogo il campo RPE (disabilitato dopo il
// salvataggio) deve ripartire vuoto e riabilitato, altrimenti dal secondo allenamento non si può più inserire.
let riepilogoMostrato = null;

export function resetRpeFormForNewSummary() {
  const { ui } = getState();
  if (ui.lastWorkoutSummary === riepilogoMostrato) return;
  riepilogoMostrato = ui.lastWorkoutSummary;
  const rpeInput = document.getElementById('rpe-input');
  const saveBtn = document.getElementById('save-rpe-btn');
  if (rpeInput) {
    rpeInput.value = '';
    rpeInput.disabled = false;
  }
  if (saveBtn) saveBtn.disabled = false;
}

function handleBackToPlanner() {
  log('Interactions', 'Back to planner button clicked from debriefing');
  setView('planner');
}

function handleSaveRPE() {
  const rpeInput = document.getElementById('rpe-input');
  const rpeValue = parseInt(rpeInput.value, 10);
  if (rpeValue >= 1 && rpeValue <= 10) {
    const { ui } = getState();
    const { lastWorkoutSummary } = ui;
    if (lastWorkoutSummary) {
      updateWorkoutInHistory(lastWorkoutSummary.date, lastWorkoutSummary.startTime, { rpe: rpeValue });
      showNotification('RPE salvato!', 'success');
      rpeInput.disabled = true;
      document.getElementById('save-rpe-btn').disabled = true;
    }
  } else {
    showNotification('Inserisci un valore RPE valido (1-10)', 'error');
  }
}

function handlePlaySummaryAudio() {
  const { ui } = getState();
  const { lastWorkoutSummary } = ui;
  if (!lastWorkoutSummary) return;

  log('Interactions', 'Play debriefing summary audio');

  speak(buildSummarySpeech(lastWorkoutSummary));
}

export function initializeDebriefingListeners() {
  document.addEventListener('stateChange', resetRpeFormForNewSummary);
  const debriefingPage = document.getElementById('debriefing-page');
  debriefingPage.addEventListener('click', (e) => {
    if (e.target.id === 'back-to-planner-btn') {
      handleBackToPlanner();
    } else if (e.target.id === 'save-rpe-btn') {
      handleSaveRPE();
    } else if (e.target.closest('#speak-summary-btn')) {
      handlePlaySummaryAudio();
    }
  });
}
