import { calculateBMR } from '../core/calculations.js';
import { BIOMETRIC_FIELDS, PROFILE_FIELDS, EXERCISE_FIELDS } from '../config/forms.js';
import { UI_TEXT } from '../config/uiText.js';
import { renderIcon } from './icons.js';
import { renderCharts } from './charts.js';
import { formatIngredientsSummary } from '../utils/formatters.js';
import { fetchAndMergePackage } from '../api/configService.js';
import { log } from '../utils/logger.js';
import { escapeHtml } from '../utils/html.js';
import { getState, setUiState } from '../core/state.js';
import { getExecutionMode } from '../core/trainer/queueBuilder.js';
import { openPackagePreviewModal } from './modals.js';
import { ALL_MEAL_TYPES } from '../utils/constants.js';

/**
 * URL dell'hub con la barra finale, oppure null se non è un indirizzo http(s).
 * new URL('package-index.json', 'https://host/hub') scarta 'hub' e cercherebbe l'indice alla radice del dominio.
 */
export function normalizeHubUrl(url) {
  let u;
  try {
    u = new URL(String(url ?? '').trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  // .../hub/package-index.json o .../hub/index.html → .../hub/ ; .../hub → .../hub/
  if (/\/[^/]*\.[^/]*$/.test(u.pathname)) u.pathname = u.pathname.replace(/[^/]*$/, '');
  else if (!u.pathname.endsWith('/')) u.pathname += '/';
  return u.href;
}

const asText = (v) => String(v ?? '');

/** Filtra per testo (titolo e descrizione) e tag, poi ordina. I manifest dell'hub sono di terzi: i campi possono mancare. */
export function filterAndSortPackages(packages, { searchTerm = '', activeTags = [], sortOrder = 'default' } = {}) {
  const q = asText(searchTerm).toLowerCase();
  const result = packages.filter(pkg =>
    (asText(pkg.title).toLowerCase().includes(q) || asText(pkg.description).toLowerCase().includes(q)) &&
    (activeTags.length === 0 || activeTags.every(tag => pkg.tags && pkg.tags.includes(tag)))
  );
  const by = (field, direction = 1) => (a, b) => direction * asText(a[field]).localeCompare(asText(b[field]));
  if (sortOrder === 'name_asc') result.sort(by('title'));
  else if (sortOrder === 'name_desc') result.sort(by('title', -1));
  else if (sortOrder === 'author') result.sort(by('author'));
  return result;
}

/**
 * Che cosa deve fare la pagina Esplora, dato lo stato (`status` è 'idle' | 'loading' | 'done' | 'error'; assente = 'idle'):
 * 'show' (ci sono pacchetti), 'load' (avvia il caricamento), 'loading' (è già in corso), 'empty' (l'hub non ne ha), 'error'.
 * Un indice vuoto lascia packages a [] ma status a 'done': senza questa distinzione ogni render rilancerebbe i fetch.
 */
export function exploreAction({ packages = [], status = 'idle' } = {}) {
  if (packages.length > 0) return 'show';
  if (status === 'loading') return 'loading';
  if (status === 'done') return 'empty';
  if (status === 'error') return 'error';
  return 'load';
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to fetch ${url}`);
  return response.json();
}

function toISODateString(date) {
  return date.getFullYear() + '-' + ('0' + (date.getMonth() + 1)).slice(-2) + '-' + ('0' + date.getDate()).slice(-2);
}

function formatReadableDate(isoDate) {
    const date = new Date(isoDate);
    return date.toLocaleDateString('it-IT', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric'
    });
}

function formatDuration(ms) {
    if (typeof ms !== 'number' || ms < 0) return '00:00';
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

export function renderBiometricsPage(state) {
  const form = document.getElementById('biometrics-form');
  const listContainer = document.getElementById('biometrics-list');
  document.getElementById('import-csv-btn').textContent = UI_TEXT.IMPORT_BIOMETRICS_BTN;

  form.innerHTML = `${BIOMETRIC_FIELDS.map(field => `<div class="form-group"><label for="bio-${field.id}">${field.label}</label>${field.type === 'textarea' ? `<textarea id="bio-${field.id}" name="${field.id}"></textarea>` : `<input type="${field.type}" id="bio-${field.id}" name="${field.id}" ${field.props || ''} ${field.id === 'date' ? `value="${toISODateString(new Date())}"` : ''}>`}</div>`).join('')}<div class="form-actions"><button type="submit" class="btn btn-primary">${UI_TEXT.BIOMETRICS_SAVE_BTN}</button><button type="reset" class="btn btn-secondary">${UI_TEXT.BIOMETRICS_CLEAR_BTN}</button></div>`;

  if (state.biometricData.length > 0) {
      listContainer.innerHTML = state.biometricData.map(entry => {
          const fieldsHTML = BIOMETRIC_FIELDS.filter(field => field.id !== 'date' && entry[field.id])
              .map(field => `
                  <div class="biometric-card__item ${field.id === 'notes' ? 'biometric-card__notes' : ''}">
                      <span class="biometric-card__label">${field.label}</span>
                      <span class="biometric-card__value">${escapeHtml(entry[field.id])}</span>
                  </div>
              `).join('');

          return `
              <div class="biometric-card" data-date="${escapeHtml(entry.date)}">
                  <div class="biometric-card__header">
                      <span class="biometric-card__date">${formatReadableDate(entry.date)}</span>
                      <div class="biometrics-actions">
                          <button class="btn-actions-menu" data-date="${escapeHtml(entry.date)}" title="${UI_TEXT.BIOMETRICS_ACTIONS_TITLE}">
                              ${renderIcon('KEBAB_MENU', { width: 24, height: 24 })}
                          </button>
                          <div class="actions-dropdown">
                              <button class="btn-edit-biometrics" data-date="${escapeHtml(entry.date)}">${UI_TEXT.BIOMETRICS_EDIT_BTN}</button>
                              <button class="btn-delete-biometrics delete" data-date="${escapeHtml(entry.date)}">${UI_TEXT.BIOMETRICS_DELETE_BTN}</button>
                          </div>
                      </div>
                  </div>
                  <div class="biometric-card__body">
                      ${fieldsHTML}
                  </div>
              </div>`;
      }).join('');
  } else {
      listContainer.innerHTML = `<p class="placeholder-text">${UI_TEXT.BIOMETRICS_EMPTY_LIST}</p>`;
  }

  const weightInput = form.elements.weight;
  const bmrInput = form.elements.basalMetabolism;
  const weightForCalc = weightInput.value || (state.biometricData.length > 0 ? state.biometricData[0].weight : null);

  const bmr = calculateBMR(state.userProfile, weightForCalc);
  if (bmr !== null) {
    bmrInput.value = bmr;
  } else {
    bmrInput.placeholder = UI_TEXT.BIOMETRICS_BMR_PLACEHOLDER;
  }
}

export function renderProfilePage(state) {
  const form = document.getElementById('profile-form');
  let formHTML = '';

  PROFILE_FIELDS.forEach(field => {
    let fieldHTML = '<div class="form-group">';
    const labelText = UI_TEXT[field.label] || field.label;
    switch (field.type) {
      case 'radio':
        fieldHTML += `<fieldset><legend>${labelText}</legend>${field.options.map(opt => `<label><input type="radio" name="${field.id}" value="${opt.value}" ${state.userProfile[field.id] === opt.value ? 'checked' : ''}> ${UI_TEXT[opt.label] || opt.label}</label>`).join('')}</fieldset>`;
        break;
      case 'checkbox-group':
        fieldHTML += `<fieldset><legend>${labelText}</legend>${field.options.map(opt => `<label><input type="checkbox" name="${opt.id}" id="prof-${opt.id}" ${state.userProfile[opt.id] ? 'checked' : ''}> ${UI_TEXT[opt.label] || opt.label}</label>`).join('')}</fieldset>`;
        break;
      default:
        fieldHTML += `<label for="prof-${field.id}">${labelText}</label><input type="${field.type}" id="prof-${field.id}" name="${field.id}" value="${escapeHtml(state.userProfile[field.id] || '')}" ${field.props || ''}>`;
    }
    fieldHTML += '</div>';
    formHTML += fieldHTML;
  });

  form.innerHTML = `${formHTML}<div class="form-actions"><button type="submit" class="btn btn-primary">${UI_TEXT.PROFILE_SAVE_BTN}</button></div>`;
}

// Da dove viene il valore di un ingrediente: etichetta letta dall'utente, oppure un dato dell'utente sostituito
// (con il valore vecchio e il motivo nel tooltip). I campi arrivano dai pacchetti corretti del progetto dieta.
function ingredientOriginBadge(ing) {
  const s = ing.dato_utente_sostituito;
  if (s) {
    const titolo = `Il tuo dato (${s.kcal_per_100g} kcal) è stato sostituito: ${s.motivo || ''}`;
    return `<span class="origin-badge origin-sostituito" title="${escapeHtml(titolo)}">⚠ tuo dato sostituito</span>`;
  }
  if (ing.origine === 'etichetta_utente') return `<span class="origin-badge origin-utente" title="${escapeHtml(ing.rif || 'Dalla tua etichetta')}">la tua etichetta</span>`;
  return '';
}

function formatIngredientDetails(ing) {
  const macro = ['prot', 'carb', 'fat'].every(k => typeof ing[`${k}_per_100g`] === 'number')
    ? ` | P ${ing.prot_per_100g} · C ${ing.carb_per_100g} · G ${ing.fat_per_100g}` : '';
  const pezzo = ing.g_per_pezzo ? ` | ${ing.g_per_pezzo}g per pezzo` : '';
  return `${ing.kcal_per_100g ?? '?'} kcal / 100g${macro}${pezzo}`;
}

export function renderGoalsPage(state) {
    const form = document.getElementById('goals-form');
    document.getElementById('goals-title').textContent = UI_TEXT.GOALS_TITLE;
    document.getElementById('goals-explanation-text').textContent = UI_TEXT.GOALS_EXPLANATION;
    document.getElementById('goals-activity-legend').textContent = UI_TEXT.GOALS_ACTIVITY_LEGEND;
    document.getElementById('goals-biometrics-legend').textContent = UI_TEXT.GOALS_BIOMETRICS_LEGEND;
    document.getElementById('goal-calories-label').textContent = UI_TEXT.GOAL_CALORIES_LABEL;
    document.getElementById('goal-workouts-label').textContent = UI_TEXT.GOAL_WORKOUTS_LABEL;
    document.getElementById('goal-tolerance-label').textContent = UI_TEXT.GOAL_TOLERANCE_LABEL;
    document.getElementById('goal-protein-label').textContent = UI_TEXT.GOAL_PROTEIN_LABEL;
    document.getElementById('goal-weight-label').textContent = UI_TEXT.GOAL_WEIGHT_LABEL;
    document.getElementById('goals-save-btn').textContent = UI_TEXT.GOALS_SAVE_BTN;
    form.elements.avg_calories.value = state.userGoals.avg_calories || '';
    form.elements.num_workouts.value = state.userGoals.num_workouts || '';
    form.elements.kcal_tolerance.value = state.userGoals.kcal_tolerance ?? ''; // 0 è una tolleranza valida
    form.elements.min_protein.value = state.userGoals.min_protein || '';
    form.elements.target_weight.value = state.userGoals.target_weight || '';
}

export function renderChartsPage(state) {
    const placeholder = document.getElementById('biometrics-chart-placeholder');
    const canvas = document.getElementById('biometrics-chart-canvas');
    if (state.biometricData.length < 2) {
        placeholder.textContent = UI_TEXT.BIOMETRICS_CHART_EMPTY;
        placeholder.classList.remove('hidden');
        canvas.classList.add('hidden');
    } else {
        placeholder.classList.add('hidden');
        canvas.classList.remove('hidden');
    }
    renderCharts(state);
}

function getSetDetails(setData) {
    let details = [];
    if (setData.reps) {
        details.push(`${setData.reps} reps`);
    }
    if (setData.weight) {
        details.push(`${setData.weight} kg`);
    }
    if (setData.duration) {
        details.push(`${formatDuration(setData.duration)}`);
    }
    return details.join(' / ');
}

// Scheda di un esercizio nel riepilogo. Le serie previste sono un numero normalizzato come fa la coda del trainer
// (defaultSets può mancare o essere un testo): il valore grezzo non finisce in innerHTML e senza serie scritte una
// serie fatta vale "Completato" invece di "Incompleto".
export function debriefingCardHtml(exercise) {
  const totalSets = Math.max(1, Math.floor(Number(exercise.defaultSets)) || 1);
  const isCompleted = exercise.setsCompleted === totalSets;
  const setsData = Array.isArray(exercise.setsData) ? exercise.setsData : [];
  return `
          <div class="debriefing-card ${isCompleted ? 'completed' : 'incomplete'}">
              <div class="debriefing-card-header"><h4>${escapeHtml(exercise.name)}</h4><div class="debriefing-status">${isCompleted ? UI_TEXT.DEBRIEFING_COMPLETED : UI_TEXT.DEBRIEFING_INCOMPLETE}</div></div>
              <div class="debriefing-card-body">
                <div class="exercise-stats">
                  <span class="exercise-stat-item">${UI_TEXT.DEBRIEFING_SETS_COMPLETED}: ${escapeHtml(exercise.setsCompleted)}/${totalSets}</span>
                  <span class="exercise-stat-item">${UI_TEXT.DEBRIEFING_TOTAL_TIME}: ${formatDuration(exercise.totalTime)}</span>
                </div>
                <div class="sets-details-container">${setsData.map((setData, i) => `<div class="set-detail-item"><span>${UI_TEXT.DEBRIEFING_SET_LABEL} ${i + 1}</span><span>${escapeHtml(getSetDetails(setData))}</span></div>`).join('')}</div>
              </div>
          </div>`;
}

export function renderDebriefingPage(state) {
  const summaryContainer = document.getElementById('debriefing-summary');
  const statsContainer = document.getElementById('debriefing-stats');
  const summary = state.ui.lastWorkoutSummary;

  if (!summary || !summary.exercises) {
      summaryContainer.innerHTML = `<p class="placeholder-text">${UI_TEXT.DEBRIEFING_NO_SUMMARY}</p>`;
      statsContainer.innerHTML = '';
      document.getElementById('debriefing-feedback').classList.add('hidden');
      return;
  }

  document.getElementById('debriefing-feedback').classList.remove('hidden');
  document.getElementById('debriefing-stats-title').textContent = UI_TEXT.DEBRIEFING_STATS_TITLE;
  document.getElementById('debriefing-rpe-label').textContent = UI_TEXT.DEBRIEFING_RPE_LABEL;
  document.getElementById('save-rpe-btn').textContent = UI_TEXT.DEBRIEFING_SAVE_RPE_BTN;
  document.getElementById('speak-summary-btn').innerHTML = renderIcon('SPEAKER', {width: 24, height: 24});

  const caloriesBurnedHTML = summary.totalCaloriesBurned > 0 ? `<div class="stat-item"><span class="stat-label">${UI_TEXT.DEBRIEFING_CALORIES_BURNED}</span><span class="stat-value">${summary.totalCaloriesBurned}</span></div>` : '';
  const tonnageHTML = summary.totalTonnage > 0 ? `<div class="stat-item"><span class="stat-label">${UI_TEXT.DEBRIEFING_TONNAGE}</span><span class="stat-value">${summary.totalTonnage} kg</span></div>` : '';

  statsContainer.innerHTML = `
      <div class="stat-item"><span class="stat-label">${UI_TEXT.DEBRIEFING_TOTAL_TIME}</span><span class="stat-value">${formatDuration(summary.totalTime)}</span></div>
      <div class="stat-item"><span class="stat-label">${UI_TEXT.DEBRIEFING_EXERCISE_TIME}</span><span class="stat-value">${formatDuration(summary.totalExerciseTime)}</span></div>
      <div class="stat-item"><span class="stat-label">${UI_TEXT.DEBRIEFING_REST_TIME}</span><span class="stat-value">${formatDuration(summary.totalRestTime)}</span></div>
      ${caloriesBurnedHTML}
      ${tonnageHTML}
  `;

  summaryContainer.innerHTML = summary.exercises.map(debriefingCardHtml).join('');
}

export function renderRecipesPage(state) {
  const recipesList = document.getElementById('recipes-list');
  const recipes = state.masterMealList.filter(meal => meal.recipeId);
  if (!recipes || recipes.length === 0) {
      recipesList.innerHTML = `<p class="placeholder-text">${UI_TEXT.RECIPES_EMPTY}</p>`;
      return;
  }
  recipesList.innerHTML = recipes.map(recipe => {
      const ingredientsHtml = escapeHtml(formatIngredientsSummary(recipe));
      return `<div class="recipe-list-item" data-meal-id="${escapeHtml(recipe.id)}"><h4>${escapeHtml(recipe.nomePasto)}</h4><p><strong>Calorie:</strong> ${recipe.calories_min}${recipe.calories_max && recipe.calories_max !== recipe.calories_min ? ' - ' + recipe.calories_max : ''} kcal</p>${ingredientsHtml ? `<div><strong>Ingredienti:</strong> ${ingredientsHtml}</div>` : ''}</div>`;
  }).join('');
}

function renderPackageFilters(state, activeLibraryTab) {
  const { packageFilter } = state.ui.library;
  const tagsContainer = document.getElementById('library-tag-filters');
  
  let sourceList = [];
  if (activeLibraryTab === 'ingredients') {
    sourceList = state.masterIngredientList;
  } else if (activeLibraryTab === 'meals') {
    sourceList = state.masterMealList;
  } else if (activeLibraryTab === 'exercises') {
    sourceList = state.masterWorkoutList;
  }

  const pkgTags = [...new Set(sourceList.flatMap(item => item.etichette || []).filter(tag => tag && tag.startsWith('pkg:')))];

  if (pkgTags.length === 0) {
    tagsContainer.innerHTML = '';
    return;
  }

  let tagsHtml = `<button class="tag-filter-btn ${!packageFilter ? 'active' : ''}" data-tag="all">${UI_TEXT.EXPLORE_FILTER_ALL}</button>`;
  tagsHtml += pkgTags.map(tag => {
    const tagName = tag.replace('pkg:', '');
    return `<button class="tag-filter-btn ${packageFilter === tag ? 'active' : ''}" data-tag="${escapeHtml(tag)}">${escapeHtml(tagName)}</button>`;
  }).join('');
  
  tagsContainer.innerHTML = tagsHtml;
}

export function formatExerciseDetails(exercise) {
  const sets = exercise.defaultSets || '?';
  const rest = exercise.defaultRest || 0;
  let details = `${sets} set | Riposo: ${rest}s`;

  const mode = getExecutionMode(exercise); // come coda, trainer ed editor: un vecchio type 'time' è una tenuta

  if (mode === 'logging') {
      if (exercise.defaultRepsMin && exercise.defaultRepsMax) {
          details += ` | ${exercise.defaultRepsMin}-${exercise.defaultRepsMax} reps`;
      } else if (exercise.defaultRepsMin) {
          details += ` | ${exercise.defaultRepsMin}+ reps`;
      }
  } else if (mode === 'guided_static') {
      details += ` | ${exercise.defaultDuration || '?'}s`;
  } else {
      details += ` | ${exercise.defaultReps || '?'} reps`;
  }

  return details;
}

export function renderLibraryPage(state) {
  const { activeLibraryTab = 'ingredients', library: libState } = state.ui;
  const { searchTerm = '', packageFilter, mealTypeFilter, execModeFilter } = libState;
  
  const searchInput = document.getElementById('library-search-input');
  searchInput.value = searchTerm;
  
  const tabs = {
    'ingredients': 'ingredienti (per nome o etichetta)',
    'meals': 'pasti (per nome o etichetta)',
    'exercises': 'esercizi (per nome o etichetta)',
    'templates': 'schede (per nome)'
  };
  searchInput.placeholder = `Cerca in ${tabs[activeLibraryTab] || 'ingredienti'}...`;

  document.querySelectorAll('#library-page .btn-view').forEach(btn => btn.classList.toggle('active', btn.dataset.view === activeLibraryTab));
  document.querySelectorAll('.library-content').forEach(panel => panel.classList.toggle('hidden', !panel.id.includes(activeLibraryTab)));
  
  document.getElementById('library-tab-ingredients').textContent = 'Ingredienti';
  document.getElementById('library-tab-meals').textContent = 'Pasti';
  document.getElementById('library-tab-exercises').textContent = 'Esercizi';
  document.getElementById('library-tab-templates').textContent = UI_TEXT.NAV_TEMPLATES;

  const lowerCaseSearchTerm = searchTerm.toLowerCase();

  // Render Package Filters (solo per pasti, ingredienti, esercizi)
  const tagsContainer = document.getElementById('library-tag-filters');
  if (activeLibraryTab === 'meals' || activeLibraryTab === 'ingredients' || activeLibraryTab === 'exercises') {
    renderPackageFilters(state, activeLibraryTab);
    tagsContainer.classList.remove('hidden');
  } else {
    tagsContainer.classList.add('hidden');
  }

  // Render Specific Filters (Meals, Exercises)
  const specificFiltersContainer = document.getElementById('library-specific-filters');
  let specificFiltersHtml = '';

  if (activeLibraryTab === 'meals') {
    specificFiltersHtml = `
      <div class="form-group">
        <label for="library-meal-type-filter">Tipo Pasto</label>
        <select id="library-meal-type-filter" name="mealTypeFilter">
          <option value="all">Tutti i tipi</option>
          ${ALL_MEAL_TYPES.map(type => `<option value="${type}" ${mealTypeFilter === type ? 'selected' : ''}>${type}</option>`).join('')}
        </select>
      </div>
    `;
  } else if (activeLibraryTab === 'exercises') {
    specificFiltersHtml = `
      <div class="form-group">
        <label for="library-exec-mode-filter">Modalità Esecuzione</label>
        <select id="library-exec-mode-filter" name="execModeFilter">
          <option value="all">Tutte le modalità</option>
          <option value="guided_tempo" ${execModeFilter === 'guided_tempo' ? 'selected' : ''}>${UI_TEXT.EXERCISE_FIELD_MODE_GUIDED_TEMPO}</option>
          <option value="guided_static" ${execModeFilter === 'guided_static' ? 'selected' : ''}>${UI_TEXT.EXERCISE_FIELD_MODE_GUIDED_STATIC}</option>
          <option value="logging" ${execModeFilter === 'logging' ? 'selected' : ''}>${UI_TEXT.EXERCISE_FIELD_MODE_LOGGING}</option>
        </select>
      </div>
    `;
  }

  specificFiltersContainer.innerHTML = specificFiltersHtml;
  specificFiltersContainer.classList.toggle('hidden', specificFiltersHtml === '');


  // Render Ingredients
  const ingredientList = document.getElementById('ingredient-list');
  const filteredIngredients = state.masterIngredientList.filter(ing => {
      // Filtro Pacchetto
      if (packageFilter && (!ing.etichette || !ing.etichette.includes(packageFilter))) {
        return false;
      }
      // Filtro Ricerca
      if (lowerCaseSearchTerm !== '') {
        const nameMatch = ing.nome.toLowerCase().includes(lowerCaseSearchTerm);
        const tagMatch = ing.etichette && ing.etichette.some(tag => tag.toLowerCase().includes(lowerCaseSearchTerm));
        if (!nameMatch && !tagMatch) return false;
      }
      return true;
  });

  if (filteredIngredients.length > 0) {
    ingredientList.innerHTML = filteredIngredients.map(ing => `<div class="library-item" data-id="${escapeHtml(ing.id)}"><div class="library-item-info"><span class="library-item-info__name">${escapeHtml(ing.nome)} ${ingredientOriginBadge(ing)}</span><span class="library-item-info__details">${escapeHtml(formatIngredientDetails(ing))}</span></div><div class="library-item-actions"><button class="btn-edit" title="Modifica">${renderIcon('EDIT', { width: 18, height: 18 })}</button><button class="btn-delete" title="Elimina">${renderIcon('TRASH', { width: 18, height: 18 })}</button></div></div>`).join('');
  } else {
    ingredientList.innerHTML = `<p class="placeholder-text">Nessun ingrediente trovato.</p>`;
  }

  // Render Meals
  const mealList = document.getElementById('meal-list');
  const filteredMeals = state.masterMealList.filter(meal => {
      // Filtro Pacchetto
      if (packageFilter && (!meal.etichette || !meal.etichette.includes(packageFilter))) {
        return false;
      }
      
      // Filtro Tipo Pasto
      if (mealTypeFilter !== 'all') {
        if (meal.tipoPasto === 'Tutti') {
          // 'Tutti' non matcha un filtro specifico
        } else if (Array.isArray(meal.tipoPasto)) {
          if (!meal.tipoPasto.includes(mealTypeFilter)) return false;
        } else {
          if (meal.tipoPasto !== mealTypeFilter) return false;
        }
      }
      
      // Filtro Ricerca
      if (lowerCaseSearchTerm !== '') {
        const nameMatch = meal.nomePasto.toLowerCase().includes(lowerCaseSearchTerm);
        const tagMatch = meal.etichette && meal.etichette.some(tag => tag.toLowerCase().includes(lowerCaseSearchTerm));
        if (!nameMatch && !tagMatch) return false;
      }
      
      return true;
  });

  if (filteredMeals.length > 0) {
    mealList.innerHTML = filteredMeals.map(meal => {
      const calorieText = (meal.calories_min && meal.calories_max) ? (meal.calories_min === meal.calories_max ? `${meal.calories_min} kcal` : `${meal.calories_min} - ${meal.calories_max} kcal`) : 'Calorie non calcolate';
      return `<div class="library-item" data-id="${escapeHtml(meal.id)}"><div class="library-item-info"><span class="library-item-info__name">${escapeHtml(meal.nomePasto)}</span><span class="library-item-info__details">${escapeHtml(calorieText)}</span></div><div class="library-item-actions"><button class="btn-edit" title="Modifica">${renderIcon('EDIT', { width: 18, height: 18 })}</button><button class="btn-delete" title="Elimina">${renderIcon('TRASH', { width: 18, height: 18 })}</button></div></div>`;
    }).join('');
  } else {
    mealList.innerHTML = `<p class="placeholder-text">Nessun pasto trovato. Creane uno nuovo o caricalo da una configurazione remota.</p>`;
  }

  // Render Exercises
  const exerciseList = document.getElementById('exercise-list');
  const filteredExercises = state.masterWorkoutList.filter(ex => {
      // Filtro Pacchetto
      if (packageFilter && (!ex.etichette || !ex.etichette.includes(packageFilter))) {
        return false;
      }
      
      // Filtro Modalità Esecuzione
      if (execModeFilter !== 'all') {
        const mode = getExecutionMode(ex);
        if (mode !== execModeFilter) return false;
      }
      
      // Filtro Ricerca
      if (lowerCaseSearchTerm !== '') {
        const nameMatch = ex.name.toLowerCase().includes(lowerCaseSearchTerm);
        const tagMatch = ex.etichette && ex.etichette.some(tag => tag.toLowerCase().includes(lowerCaseSearchTerm));
        if (!nameMatch && !tagMatch) return false;
      }
      
      return true;
  });

  if (filteredExercises.length > 0) {
    exerciseList.innerHTML = filteredExercises.map(ex => {
      return `<div class="library-item" data-id="${escapeHtml(ex.id)}">
                <div class="library-item-info">
                  <span class="library-item-info__name">${escapeHtml(ex.name)}</span>
                  <span class="library-item-info__details">${escapeHtml(formatExerciseDetails(ex))}</span>
                </div>
                <div class="library-item-actions">
                  <button class="btn-edit" title="Modifica">${renderIcon('EDIT', { width: 18, height: 18 })}</button>
                  <button class="btn-delete" title="Elimina">${renderIcon('TRASH', { width: 18, height: 18 })}</button>
                </div>
              </div>`;
    }).join('');
  } else {
    exerciseList.innerHTML = `<p class="placeholder-text">Nessun esercizio trovato. Creane uno nuovo o carica un pacchetto dalla sezione Esplora.</p>`;
  }

  // Render Templates
  const templateList = document.getElementById('template-list');
  const filteredTemplates = state.masterWorkoutTemplateList.filter(t => t.name.toLowerCase().includes(lowerCaseSearchTerm));
  if (filteredTemplates.length > 0) {
    templateList.innerHTML = filteredTemplates.map(template => {
      const exerciseCount = template.exercises.length;
      const plural = exerciseCount === 1 ? 'esercizio' : 'esercizi';
      return `<div class="library-item" data-id="${escapeHtml(template.id)}">
                <div class="library-item-info">
                  <span class="library-item-info__name">${escapeHtml(template.name)}</span>
                  <span class="library-item-info__details">${exerciseCount} ${plural}</span>
                </div>
                <div class="library-item-actions">
                  <button class="btn-edit-template" title="Modifica">${renderIcon('EDIT', { width: 18, height: 18 })}</button>
                  <button class="btn-delete-template" title="Elimina">${renderIcon('TRASH', { width: 18, height: 18 })}</button>
                </div>
              </div>`;
    }).join('');
  } else {
    templateList.innerHTML = `<p class="placeholder-text">${UI_TEXT.NO_TEMPLATES_AVAILABLE}</p>`;
  }
}

// Segna lo stato del caricamento in ui.explore: senza, un hub con l'indice vuoto lascia packages a [] e ogni render
// rilancerebbe i fetch all'infinito (setUiState provoca un nuovo render). Va riportato a 'idle' per forzare un nuovo tentativo.
function setExploreState(changes) {
  const { ui } = getState();
  setUiState({ ...ui, explore: { ...ui.explore, ...changes } });
}

async function cacheAllPackages() {
  log('Renderer', 'Caching all packages from Content Hub');
  const state = getState();
  const hubUrl = state.contentHubUrl;
  const base = normalizeHubUrl(hubUrl); // anche un URL salvato senza barra finale
  if (!base) {
    setExploreState({ packages: [], status: 'error' });
    return;
  }
  setExploreState({ status: 'loading' });

  try {
    const packageIndex = await fetchJson(new URL('package-index.json', base).href);

    const manifestPromises = Object.values(packageIndex).map(path =>
      fetchJson(new URL(path, base).href)
    );
    const manifests = await Promise.all(manifestPromises);

    manifests.forEach(manifest => {
      const path = packageIndex[manifest.id];
      if (path) {
        manifest.url = new URL(path, base).href;
      } else {
        log('Renderer', 'Could not find a path for manifest id:', manifest.id);
        manifest.url = null;
      }
    });

    const validManifests = manifests.filter(m => m.url);

    // Nel frattempo l'utente può aver cambiato hub: il risultato del vecchio non vale.
    if (getState().contentHubUrl !== hubUrl) return;
    setExploreState({ packages: validManifests, status: 'done' });
    log('Renderer', 'All packages successfully cached.');

  } catch (error) {
    log('Renderer', 'Error caching packages', error);
    if (getState().contentHubUrl !== hubUrl) return;
    setExploreState({ packages: [], status: 'error' });
  }
}

// Un manifest di terzi può avere un'immagine non valida: meglio una card senza immagine che una pagina che non si disegna.
function packageImageHtml(pkg) {
  try {
    if (!pkg.image) return '';
    return `<img src="${escapeHtml(new URL(pkg.image, pkg.url).href)}" alt="${escapeHtml(pkg.title)}" class="explore-card-image" loading="lazy">`;
  } catch {
    return '';
  }
}

export async function renderExplorePage() {
  log('Renderer', 'Rendering Explore Page');
  const state = getState();
  const { packages, searchTerm, activeTags, sortOrder, status } = state.ui.explore;

  document.getElementById('explore-title').textContent = UI_TEXT.EXPLORE_TITLE;
  document.getElementById('explore-search-input').placeholder = UI_TEXT.EXPLORE_SEARCH_PLACEHOLDER;
  document.getElementById('explore-sort-label').textContent = UI_TEXT.EXPLORE_SORT_LABEL;
  document.getElementById('explore-sort-default').textContent = UI_TEXT.EXPLORE_SORT_DEFAULT;
  document.getElementById('explore-sort-name-asc').textContent = UI_TEXT.EXPLORE_SORT_NAME_ASC;
  document.getElementById('explore-sort-name-desc').textContent = UI_TEXT.EXPLORE_SORT_NAME_DESC;
  document.getElementById('explore-sort-author').textContent = UI_TEXT.EXPLORE_SORT_AUTHOR;


  const gridContainer = document.getElementById('explore-grid');
  switch (exploreAction({ packages, status })) {
    case 'load':
      gridContainer.innerHTML = '<p class="placeholder-text">Caricamento contenuti...</p>';
      await cacheAllPackages();
      return;
    case 'loading':
      gridContainer.innerHTML = '<p class="placeholder-text">Caricamento contenuti...</p>';
      return;
    case 'empty':
      gridContainer.innerHTML = '<p class="placeholder-text">Questo hub non contiene pacchetti.</p>';
      return;
    case 'error':
      gridContainer.innerHTML = '<p class="placeholder-text">Impossibile caricare i contenuti dall\'hub.</p><button class="btn btn-secondary" id="explore-retry-btn">Riprova</button>';
      document.getElementById('explore-retry-btn').addEventListener('click', () => setExploreState({ status: 'idle' }));
      return;
  }

  const filteredPackages = filterAndSortPackages(packages, { searchTerm, activeTags, sortOrder });

  const allTags = [...new Set(packages.flatMap(p => p.tags || []))].sort();
  const tagsContainer = document.getElementById('explore-tags-container');
  tagsContainer.innerHTML = `<button class="tag-filter-btn ${activeTags.length === 0 ? 'active' : ''}" data-tag="all">${UI_TEXT.EXPLORE_FILTER_ALL}</button>${allTags.map(tag => `<button class="tag-filter-btn ${activeTags.includes(tag) ? 'active' : ''}" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`).join('')}`;

  if (filteredPackages.length === 0) {
    gridContainer.innerHTML = '<p class="placeholder-text">Nessun pacchetto corrisponde ai criteri di ricerca.</p>';
  } else {
    gridContainer.innerHTML = filteredPackages.map(pkg => `
      <div class="explore-card">
        ${packageImageHtml(pkg)}
        <div class="explore-card-body">
          <h3>${escapeHtml(pkg.title)}</h3>
          <p>${escapeHtml(pkg.description)}</p>
          <div class="explore-card-actions">
            <button class="btn btn-secondary btn-preview-package" data-url="${escapeHtml(pkg.url)}">Anteprima</button>
            <button class="btn btn-primary btn-add-package" data-url="${escapeHtml(pkg.url)}">${UI_TEXT.EXPLORE_ADD_TO_LIBRARY}</button>
          </div>
        </div>
      </div>
    `).join('');

    gridContainer.querySelectorAll('.btn-add-package, .btn-preview-package').forEach(button => {
      button.addEventListener('click', (e) => {
        const packageUrl = e.currentTarget.dataset.url;
        const pkg = packages.find(p => p.url === packageUrl);
        if (!pkg) return;

        if (e.currentTarget.classList.contains('btn-add-package')) {
          fetchAndMergePackage(packageUrl);
        } else {
          openPackagePreviewModal(pkg);
        }
      });
    });
  }
}
