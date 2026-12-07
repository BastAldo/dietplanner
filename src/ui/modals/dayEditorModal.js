import { getState, updateWeeklyPlan, getMealsForType, addWorkoutTemplateToDay } from '../../core/state.js';
import { WORKOUT_SLOT_ID } from '../../utils/constants.js';
import { escapeHtml } from '../../utils/html.js';
import { getActiveMealSlots } from '../plannerRenderer.js';
import { UI_TEXT } from '../../config/uiText.js';
import { renderIcon } from '../icons.js';
import { log } from '../../utils/logger.js';
import { showRecipeModal } from './recipeModal.js';
import { openSelectionModal, openWorkoutTemplateSelectionModal } from './selectionModal.js';
import { openWorkoutEditorModal } from './workoutEditorModal.js';
import { openManualWorkoutModal } from './manualWorkoutModal.js';
import { formatIngredients } from '../../utils/formatters.js';

let currentEditingDayISO = null;

function formatFullDate(isoDate) {
  const date = new Date(isoDate);
  return date.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
}

function getRecipeButtonHTML(meal, state) {
  if (state.recipeBaseUrl && meal && meal.recipeId) {
    return `<button class="btn-view-recipe" data-meal-id="${escapeHtml(meal.id)}" title="${UI_TEXT.RECIPE_BUTTON_TITLE}">
              ${renderIcon('RECIPE', { width: 20, height: 20 })}
            </button>`;
  }
  return '';
}

export function openDayEditorModal(isoDate) {
  log('Modals', 'Opening day editor modal', { isoDate });
  currentEditingDayISO = isoDate;
  const state = getState();
  const { userProfile } = state;
  const dayEditorModal = document.getElementById('day-editor-modal');
  dayEditorModal.querySelector('#day-editor-title').textContent = `${UI_TEXT.EDITOR_MODAL_TITLE_PREFIX} ${formatFullDate(isoDate)}`;
  const body = dayEditorModal.querySelector('#day-editor-body');

  // Build dynamic list of meal slots to show
  const activeMealSlots = getActiveMealSlots(userProfile);

  const mealSlotsHTML = activeMealSlots.map(mealType => {
    const slotId = `${isoDate}-${mealType}`;
    const plannedMeal = state.weeklyPlan[slotId];
    const libraryMeal = plannedMeal ? state.masterMealList.find(m => m.id === plannedMeal.id) : null;
    // Un pasto tolto dalla libreria resta nel piano (e nei totali): si mostra la copia del piano, così si può togliere.
    const meal = libraryMeal || plannedMeal;

    let mealContentHTML = `<button class="btn-add-meal" data-slot-id="${slotId}" data-meal-type="${mealType}">${UI_TEXT.ADD_MEAL_BTN}</button>`;
    if (meal) {
      mealContentHTML = `
          <div class="meal-details">
            <div class="meal-info">
              <span class="meal-details__name">${escapeHtml(meal.nomePasto)}</span>
              ${formatIngredients(meal)}
            </div>
            <div class="meal-actions">
              ${getRecipeButtonHTML(libraryMeal, state)}
              <button class="btn-remove-meal" data-slot-id="${slotId}">${renderIcon('TRASH', { width: 16, height: 16 })}</button>
            </div>
          </div>`;
    }
    return `<div class="editor-section">
              <div class="editor-section-header">${mealType}</div>
              <div class="editor-section-body">${mealContentHTML}</div>
            </div>`;
  }).join('');

  const workoutSlotId = `${isoDate}-${WORKOUT_SLOT_ID}`;
  const plannedWorkoutList = state.weeklyWorkouts[workoutSlotId] || [];

  let workoutDetailsHTML;
  if (plannedWorkoutList.length > 0) {
      const plural = plannedWorkoutList.length > 1 ? 'Esercizi' : 'Esercizio';
      workoutDetailsHTML = `<div class="workout-summary">
                              <span>${plannedWorkoutList.length} ${plural}</span>
                              <div class="workout-summary-actions">
                                <button class="btn-log-activity btn-icon" title="${UI_TEXT.LOG_ACTIVITY_BTN}">${renderIcon('PLANNER')}</button>
                                <button class="btn-add-from-template btn-icon" title="${UI_TEXT.ADD_FROM_TEMPLATE_BTN}">${renderIcon('BOOK')}</button>
                                <button class="btn-manage-workout btn-icon" title="${UI_TEXT.MANAGE_WORKOUT_BTN}">${renderIcon('DUMBBELL')}</button>
                              </div>
                            </div>`;
  } else {
      workoutDetailsHTML = `<div class="workout-summary-actions">
                              <button class="btn-log-activity btn-icon" title="${UI_TEXT.LOG_ACTIVITY_BTN}">${renderIcon('PLANNER')}</button>
                              <button class="btn-add-from-template btn-icon" title="${UI_TEXT.ADD_FROM_TEMPLATE_BTN}">${renderIcon('BOOK')}</button>
                              <button class="btn-add-exercise btn-icon" data-slot-id="${workoutSlotId}" title="${UI_TEXT.ADD_EXERCISE_BTN}">${renderIcon('DUMBBELL')}</button>
                            </div>`;
  }

  const workoutSlotHTML = `<div class="editor-section">
                            <div class="editor-section-header">${WORKOUT_SLOT_ID}</div>
                            <div class="editor-section-body">${workoutDetailsHTML}</div>
                          </div>`;

  body.innerHTML = mealSlotsHTML + workoutSlotHTML;

  body.onclick = e => {
    const btnAddMeal = e.target.closest('.btn-add-meal');
    const btnRemoveMeal = e.target.closest('.btn-remove-meal');
    const btnRecipe = e.target.closest('.btn-view-recipe');
    const btnAddExercise = e.target.closest('.btn-add-exercise');
    const btnAddFromTemplate = e.target.closest('.btn-add-from-template');
    const btnManageWorkout = e.target.closest('.btn-manage-workout');
    const btnLogActivity = e.target.closest('.btn-log-activity');

    if (btnAddMeal) {
      const mealType = btnAddMeal.dataset.mealType;
      const relevantMeals = getMealsForType(mealType);
      dayEditorModal.classList.add('modal-hidden');
      openSelectionModal(btnAddMeal.dataset.slotId, isoDate, relevantMeals);
    }
    else if (btnRemoveMeal) { updateWeeklyPlan(btnRemoveMeal.dataset.slotId, null); openDayEditorModal(isoDate); }
    else if (btnRecipe) {
      const meal = state.masterMealList.find(m => m.id === btnRecipe.dataset.mealId);
      if (meal) showRecipeModal(meal);
    }
    else if (btnAddExercise) {
      dayEditorModal.classList.add('modal-hidden');
      openWorkoutEditorModal({ type: 'day', isoDate: isoDate });
    }
    else if (btnAddFromTemplate) {
      dayEditorModal.classList.add('modal-hidden');
      openWorkoutTemplateSelectionModal((template) => {
        if (template) {
          addWorkoutTemplateToDay(workoutSlotId, template.id);
        }
        openDayEditorModal(isoDate);
      });
    }
    else if (btnManageWorkout) {
      dayEditorModal.classList.add('modal-hidden');
      openWorkoutEditorModal({ type: 'day', isoDate: isoDate });
    }
    else if (btnLogActivity) {
      dayEditorModal.classList.add('modal-hidden');
      openManualWorkoutModal(isoDate);
    }
  };
  dayEditorModal.classList.remove('modal-hidden');
}
