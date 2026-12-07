import { getState, updateWeeklyPlan, updateWeeklyWorkout, addWorkoutTemplateToDay } from '../../core/state.js';
import { UI_TEXT } from '../../config/uiText.js';
import { log } from '../../utils/logger.js';
import { escapeHtml } from '../../utils/html.js';
import { formatIngredients } from '../../utils/formatters.js';
import { openDayEditorModal } from './dayEditorModal.js';
import { openWorkoutEditorModal } from './workoutEditorModal.js';
import { showNotification } from '../notifications.js';
import { allRules, dayRuleViolations } from '../../core/validation.js';
import { dayMeals } from '../../core/dayTotals.js';
import { ALL_MEAL_TYPES } from '../../utils/constants.js';

export function openSelectionModal(slotId, returnIsoDate, relevantMeals) {
  log('Modals', 'Opening meal selection modal', { slotId });
  const mealType = slotId.substring(11);
  const selectionModal = document.getElementById('selection-modal');
  selectionModal.querySelector('#selection-modal-title').textContent = `${UI_TEXT.SELECT_MEAL_TITLE} ${mealType}`;
  
  const list = selectionModal.querySelector('#selection-modal-list');
  const searchInput = selectionModal.querySelector('#selection-modal-search');
  const tagsContainer = selectionModal.querySelector('#selection-modal-tag-filters');
  
  let activeTagFilter = null;
  let searchTerm = '';

  function renderPackageTags() {
      const pkgTags = [...new Set(relevantMeals.flatMap(meal => meal.etichette || []).filter(tag => tag && tag.startsWith('pkg:')))];
      if (pkgTags.length === 0) {
        tagsContainer.innerHTML = '';
        return;
      }
      tagsContainer.innerHTML = `
        <button class="tag-filter-btn active" data-tag="all">${UI_TEXT.EXPLORE_FILTER_ALL}</button>
        ${pkgTags.map(tag => {
          const tagName = tag.replace('pkg:', '');
          return `<button class="tag-filter-btn" data-tag="${escapeHtml(tag)}">${escapeHtml(tagName)}</button>`;
        }).join('')}
      `;
  }

  function renderList() {
      const lowerCaseSearch = searchTerm.toLowerCase().trim();
      
      const filteredMeals = relevantMeals.filter(meal => {
          // Filtro Pacchetto
          if (activeTagFilter && (!meal.etichette || !meal.etichette.includes(activeTagFilter))) {
              return false;
          }
          
          // Filtro Ricerca
          if (lowerCaseSearch !== '') {
            const nameMatch = meal.nomePasto.toLowerCase().includes(lowerCaseSearch);
            const tagMatch = meal.etichette && meal.etichette.some(tag => tag.toLowerCase().includes(lowerCaseSearch));
            if (!nameMatch && !tagMatch) return false;
          }

          return true;
      });
      
      const noMealsText = searchTerm ? `Nessun pasto trovato per "${escapeHtml(searchTerm)}".` : UI_TEXT.NO_MEALS_AVAILABLE;
      list.innerHTML = filteredMeals.length > 0 
          ? filteredMeals.map(meal => `<div class="selection-item" data-meal-id="${escapeHtml(meal.id)}"><h4>${escapeHtml(meal.nomePasto)}</h4>${formatIngredients(meal)}</div>`).join('') 
          : `<p class="placeholder-text">${noMealsText}</p>`;
  }

  searchInput.value = '';
  searchInput.oninput = (e) => {
      searchTerm = e.target.value;
      renderList();
  };

  tagsContainer.onclick = (e) => {
    const target = e.target.closest('.tag-filter-btn');
    if (!target) return;
    
    tagsContainer.querySelectorAll('.tag-filter-btn').forEach(btn => btn.classList.remove('active'));
    target.classList.add('active');
    
    const tag = target.dataset.tag;
    activeTagFilter = tag === 'all' ? null : tag;
    renderList();
  };
  
  renderPackageTags();
  renderList();
  
  const closeAndReturn = () => {
    selectionModal.classList.add('modal-hidden');
    if (returnIsoDate) openDayEditorModal(returnIsoDate);
  };

  list.onclick = e => {
    const item = e.target.closest('.selection-item');
    if(item) { 
      updateWeeklyPlan(slotId, item.dataset.mealId); 
      // Le regole non bloccano: avvisano subito se la giornata le supera (es. soia due volte).
      const st = getState();
      for (const v of dayRuleViolations(dayMeals(slotId.slice(0, 10), st.weeklyPlan, ALL_MEAL_TYPES), allRules(st.rules))) showNotification(v.message, 'warning', 6000);
      closeAndReturn(); 
    }
  };
  selectionModal.classList.remove('modal-hidden');
}

export function openWorkoutSelectionModal(onSelectCallback) {
  log('Modals', 'Opening workout selection modal (callback mode)');
  const state = getState();
  const workoutSelectionModal = document.getElementById('workout-selection-modal');
  workoutSelectionModal.querySelector('#workout-selection-modal-title').textContent = UI_TEXT.SELECT_EXERCISE_TITLE;
  const list = workoutSelectionModal.querySelector('#workout-selection-modal-list');
  const relevantWorkouts = state.masterWorkoutList;
  list.innerHTML = relevantWorkouts.length > 0 ? relevantWorkouts.map(ex => `<div class="selection-item" data-exercise-id="${escapeHtml(ex.id)}"><h4>${escapeHtml(ex.name)}</h4><p>${escapeHtml(ex.description)}</p></div>`).join('') : `<p>${UI_TEXT.NO_WORKOUTS_AVAILABLE}</p>`;

  const closeAndSelect = (exercise) => {
    workoutSelectionModal.classList.add('modal-hidden');
    if (onSelectCallback) {
      onSelectCallback(exercise);
    }
  };

  list.onclick = e => {
    const item = e.target.closest('.selection-item');
    if (item) {
      const exercise = state.masterWorkoutList.find(ex => ex.id === item.dataset.exerciseId);
      if (exercise) {
        closeAndSelect(exercise);
      }
    }
  };
  workoutSelectionModal.classList.remove('modal-hidden');
}

export function openWorkoutTemplateSelectionModal(onSelectCallback) {
  log('Modals', 'Opening workout template selection modal (callback mode)');
  const state = getState();
  const templateSelectionModal = document.getElementById('workout-template-selection-modal');
  templateSelectionModal.querySelector('#workout-template-selection-modal-title').textContent = UI_TEXT.SELECT_TEMPLATE_TITLE;
  const list = templateSelectionModal.querySelector('#workout-template-selection-modal-list');
  const relevantTemplates = state.masterWorkoutTemplateList;
  
  list.innerHTML = relevantTemplates.length > 0 
      ? relevantTemplates.map(template => 
          `<div class="selection-item" data-template-id="${escapeHtml(template.id)}">
              <h4>${escapeHtml(template.name)}</h4>
              <p>${template.exercises.length} ${template.exercises.length === 1 ? 'esercizio' : 'esercizi'}</p>
          </div>`
        ).join('') 
      : `<p class="placeholder-text">${UI_TEXT.NO_TEMPLATES_AVAILABLE}</p>`;
  
  const closeAndSelect = (template) => {
    templateSelectionModal.classList.add('modal-hidden');
    if (onSelectCallback) {
      onSelectCallback(template);
    }
  };

  list.onclick = e => {
    const item = e.target.closest('.selection-item');
    if (item) {
      const template = state.masterWorkoutTemplateList.find(t => t.id === parseFloat(item.dataset.templateId));
      if (template) {
        closeAndSelect(template);
      }
    }
  };
  templateSelectionModal.classList.remove('modal-hidden');
}
