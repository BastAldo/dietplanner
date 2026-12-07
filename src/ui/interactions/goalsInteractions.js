import { saveUserGoals } from '../../core/state.js';
import { showNotification } from '../notifications.js';
import { UI_TEXT } from '../../config/uiText.js';
import { log } from '../../utils/logger.js';

// Tolleranza calorica predefinita (kcal), la stessa di evaluateDay in core/dayTotals.js: vale solo a campo vuoto.
const DEFAULT_KCAL_TOLERANCE = 100;

/** Obiettivi dal modulo (FormData). Per la tolleranza lo 0 è un valore: solo il campo vuoto (o negativo) torna a 100. */
export function goalsFromForm(formData) {
  const tolerance = parseInt(formData.get('kcal_tolerance'), 10);
  return {
    avg_calories: parseInt(formData.get('avg_calories'), 10) || 0,
    kcal_tolerance: Number.isFinite(tolerance) && tolerance >= 0 ? tolerance : DEFAULT_KCAL_TOLERANCE,
    min_protein: parseInt(formData.get('min_protein'), 10) || 0,
    num_workouts: parseInt(formData.get('num_workouts'), 10) || 0,
    target_weight: parseFloat(formData.get('target_weight')) || 0,
  };
}

function handleGoalsForm(e) {
  e.preventDefault();
  log('Interactions', 'Goals form submitted');
  const goals = goalsFromForm(new FormData(e.target));
  saveUserGoals(goals);
  showNotification(UI_TEXT.GOALS_SAVE_SUCCESS, 'success');
}

export function initializeGoalsListeners() {
  document.getElementById('goals-form').addEventListener('submit', handleGoalsForm);
}
