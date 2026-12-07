import { LOCAL_STORAGE_KEY_PLAN, LOCAL_STORAGE_KEY_URL, ALL_MEAL_TYPES, LOCAL_STORAGE_KEY_BIOMETRICS, LOCAL_STORAGE_KEY_PROFILE, LOCAL_STORAGE_KEY_WORKOUTS, WORKOUT_SLOT_ID, LOCAL_STORAGE_KEY_WORKOUT_HISTORY, LOCAL_STORAGE_KEY_GOALS, LOCAL_STORAGE_KEY_INGREDIENTS, LOCAL_STORAGE_KEY_MEALS, LOCAL_STORAGE_KEY_WORKOUT_TEMPLATES, LOCAL_STORAGE_KEY_EXERCISES } from '../utils/constants.js';
import { processMealsWithMacros } from './calorieCalculator.js';
import { calculateWorkoutCalories } from './calculations.js';
import { resetWorkoutState } from './trainer.js';
import { log } from '../utils/logger.js';

export const DEFAULT_HUB_URL = 'https://itbiohacker.github.io/BiohackerHub/';
const LEGACY_HUB_URL = 'https://itbiohacker.github.io/BiohackerHub/BiohackerHub/';
// L'hub è pubblicato alla radice di GitHub Pages: il vecchio indirizzo con /BiohackerHub/ ripetuto dà 404.
const migrateHubUrl = (url) => (url === LEGACY_HUB_URL ? DEFAULT_HUB_URL : url);

let state = {
  rules: [],
  masterMealList: [],
  masterIngredientList: [],
  masterWorkoutList: [],
  masterWorkoutTemplateList: [],
  weeklyPlan: {},
  weeklyWorkouts: {},
  workoutHistory: {},
  biometricData: [],
  userProfile: {},
  userGoals: {},
  contentHubUrl: DEFAULT_HUB_URL,
  recipeBaseUrl: '',
  focusedDate: new Date(),
  debugMode: false,
  ui: {
    currentView: 'planner', // 'planner', 'log', 'library', 'progress', 'charts', 'recipes', 'profile', 'trainer', 'debriefing', 'goals', 'explore'
    activeLibraryTab: 'ingredients',
    library: {
      searchTerm: '',
      packageFilter: null,
      mealTypeFilter: 'all',
      execModeFilter: 'all'
    },
    lastWorkoutSummary: null,
    charts: {
      currentRangeFilter: 30,
      dateOffset: 0,
      selectedBiometric: 'weight'
    },
    explore: {
      packages: [],
      searchTerm: '',
      activeTags: [],
      sortOrder: 'default'
    }
  }
};

const notify = () => document.dispatchEvent(new CustomEvent('stateChange'));
const toISODateString = (date) => date.getFullYear() + '-' + ('0' + (date.getMonth() + 1)).slice(-2) + '-' + ('0' + date.getDate()).slice(-2);

const getWeekStartDate = (date) => {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  return new Date(d.setDate(diff));
};

export const getState = () => ({ ...state });
export const setState = (newState) => {
  state = { ...state, ...newState };
  notify();
}
export const setUiState = (uiChanges) => {
  state.ui = { ...state.ui, ...uiChanges };
  notify();
}

export function getMealsForType(mealType) {
  return state.masterMealList.filter(meal => {
    if (meal.tipoPasto === 'Tutti') return true;
    if (Array.isArray(meal.tipoPasto)) {
      return meal.tipoPasto.includes(mealType);
    }
    return meal.tipoPasto === mealType;
  });
}

export function getExerciseForPlanner(slotId, instanceId) {
  const workoutList = state.weeklyWorkouts[slotId] || [];
  return workoutList.find(ex => ex.instanceId === parseFloat(instanceId));
}

export function getExerciseFromHistory(date, startTime, instanceId) {
  const workout = state.workoutHistory[date]?.find(w => w.startTime === startTime);
  if (!workout) return null;
  return workout.exercises.find(ex => ex.instanceId === parseFloat(instanceId));
}

export function getTemplateById(templateId) {
  return state.masterWorkoutTemplateList.find(t => t.id === templateId);
}

export function toggleDebugMode() {
  state.debugMode = !state.debugMode;
  console.log(`%cDebug mode is now ${state.debugMode ? 'ON' : 'OFF'}`, 'color: white; background-color: #ef5350; padding: 4px; border-radius: 4px;');
}

// Inserisce l'elemento o sostituisce quello con lo stesso id (vincono i dati in arrivo). Le etichette si sommano
// senza doppioni: restano i tag `pkg:` degli altri pacchetti e quelle dell'utente, e si aggiunge il tag del pacchetto.
function upsertWithTags(list, item, packageTag) {
  const index = list.findIndex(existing => existing.id === item.id);
  const tags = [
    ...(index > -1 ? list[index].etichette || [] : []),
    ...(item.etichette || []),
    ...(packageTag ? [packageTag] : [])
  ];
  if (tags.length) item.etichette = [...new Set(tags)];
  if (index > -1) {
    list[index] = item;
  } else {
    list.push(item);
  }
}

export function setPlannerConfig(config, sourceId) {
  log('State', 'Merging new planner config', { sourceId });
  state.rules = config.rules || [];
  const ingredients = config.ingredienti || [];
  const meals = config.meals || [];
  const exercises = config.esercizi || [];
  
  const packageTag = sourceId ? `pkg:${sourceId}` : null; // Create tag

  ingredients.forEach(ing => upsertWithTags(state.masterIngredientList, ing, packageTag));
  meals.forEach(meal => upsertWithTags(state.masterMealList, meal, packageTag));
  exercises.forEach(ex => upsertWithTags(state.masterWorkoutList, ex, packageTag));

  refreshMealMacros(); // anche le copie dei pasti già messe nel piano
  saveStateToLocalStorage();
  notify();
}

export function setContentHubUrl(url) {
  log('State', 'Setting new Content Hub URL', { url });
  state.contentHubUrl = url;
  storageSet(LOCAL_STORAGE_KEY_URL, url);
  notify();
}

// localStorage può lanciare (navigazione privata, cookie bloccati, quota piena): l'app deve restare in piedi.
function storageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch (e) {
    console.error(`Lettura di ${key} non riuscita`, e);
    return null;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (e) {
    console.error(`Salvataggio di ${key} non riuscito`, e);
    return false;
  }
}

// Salva ogni chiave per conto suo, così una che non entra (quota) non impedisce di salvare le altre.
// Restituisce true se è stato salvato tutto; altrimenti avvisa con l'evento 'storageError' ({ detail: { keys } }).
export function saveStateToLocalStorage() {
  log('State', 'Saving all application state to localStorage');
  const failed = [
    [LOCAL_STORAGE_KEY_PLAN, state.weeklyPlan],
    [LOCAL_STORAGE_KEY_WORKOUTS, state.weeklyWorkouts],
    [LOCAL_STORAGE_KEY_WORKOUT_HISTORY, state.workoutHistory],
    [LOCAL_STORAGE_KEY_WORKOUT_TEMPLATES, state.masterWorkoutTemplateList],
    [LOCAL_STORAGE_KEY_BIOMETRICS, state.biometricData],
    [LOCAL_STORAGE_KEY_PROFILE, state.userProfile],
    [LOCAL_STORAGE_KEY_GOALS, state.userGoals],
    [LOCAL_STORAGE_KEY_INGREDIENTS, state.masterIngredientList],
    [LOCAL_STORAGE_KEY_MEALS, state.masterMealList],
    [LOCAL_STORAGE_KEY_EXERCISES, state.masterWorkoutList]
  ].filter(([key, value]) => !storageSet(key, JSON.stringify(value))).map(([key]) => key);
  if (failed.length > 0) {
    document.dispatchEvent(new CustomEvent('storageError', { detail: { keys: failed } }));
  }
  return failed.length === 0;
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const AS_OBJECT = { isValid: isPlainObject, empty: () => ({}) };
const AS_LIST = { isValid: Array.isArray, empty: () => [] };

// Legge e interpreta una chiave. Se manca restituisce undefined (si tiene il valore iniziale); se è illeggibile
// o di tipo sbagliato (JSON valido ma non oggetto/lista, come la stringa 'null') restituisce un valore vuoto.
function readStored(key, name, type) {
  const raw = storageGet(key);
  if (!raw) return undefined;
  try {
    const value = JSON.parse(raw);
    if (type.isValid(value)) return value;
    console.error(`Wrong type for ${name}`, value);
  } catch (e) {
    console.error(`Error parsing ${name}`, e);
  }
  return type.empty();
}

export function loadStateFromLocalStorage() {
  log('State', 'Loading all application state from localStorage');
  let url = storageGet(LOCAL_STORAGE_KEY_URL);

  if (url) {
      if (url === LEGACY_HUB_URL) {
          log('State', 'Migrating legacy hub URL.');
          url = migrateHubUrl(url);
          storageSet(LOCAL_STORAGE_KEY_URL, url);
      }
      state.contentHubUrl = url;
  }

  [
    ['weeklyPlan', LOCAL_STORAGE_KEY_PLAN, AS_OBJECT],
    ['weeklyWorkouts', LOCAL_STORAGE_KEY_WORKOUTS, AS_OBJECT],
    ['workoutHistory', LOCAL_STORAGE_KEY_WORKOUT_HISTORY, AS_OBJECT],
    ['masterWorkoutTemplateList', LOCAL_STORAGE_KEY_WORKOUT_TEMPLATES, AS_LIST],
    ['biometricData', LOCAL_STORAGE_KEY_BIOMETRICS, AS_LIST],
    ['userProfile', LOCAL_STORAGE_KEY_PROFILE, AS_OBJECT],
    ['userGoals', LOCAL_STORAGE_KEY_GOALS, AS_OBJECT],
    ['masterIngredientList', LOCAL_STORAGE_KEY_INGREDIENTS, AS_LIST],
    ['masterMealList', LOCAL_STORAGE_KEY_MEALS, AS_LIST],
    ['masterWorkoutList', LOCAL_STORAGE_KEY_EXERCISES, AS_LIST]
  ].forEach(([field, key, type]) => {
    const value = readStored(key, field, type);
    if (value !== undefined) state[field] = value;
  });
  refreshMealMacros();
}

// Ricalcola kcal e macro di tutti i pasti dagli ingredienti attuali e aggiorna i pasti già messi nel piano:
// il piano ne conserva una copia, che altrimenti resterebbe con i valori di quando è stata inserita.
export function refreshMealMacros() {
  state.masterMealList = processMealsWithMacros(state.masterMealList, state.masterIngredientList);
  const perId = new Map(state.masterMealList.map((m) => [m.id, m]));
  for (const [slot, meal] of Object.entries(state.weeklyPlan)) {
    if (!meal || typeof meal !== 'object') continue;
    state.weeklyPlan[slot] = perId.has(meal.id)
      ? { ...perId.get(meal.id) }
      : processMealsWithMacros([meal], state.masterIngredientList)[0];
  }
}

// Campi di un backup: [nome, tipo, tenerePresente]. Assente o null: valore vuoto, oppure quello attuale se
// tenerePresente (i backup vecchi non hanno esercizi e schemi e non devono cancellarli). Presente ma di tipo
// sbagliato: il backup non è valido.
const BACKUP_FIELDS = [
  ['weeklyPlan', AS_OBJECT, false],
  ['weeklyWorkouts', AS_OBJECT, false],
  ['workoutHistory', AS_OBJECT, false],
  ['masterWorkoutTemplateList', AS_LIST, true],
  ['biometricData', AS_LIST, false],
  ['userProfile', AS_OBJECT, false],
  ['userGoals', AS_OBJECT, false],
  ['masterIngredientList', AS_LIST, false],
  ['masterMealList', AS_LIST, false],
  ['masterWorkoutList', AS_LIST, true]
];

// Controlla tutto il backup senza toccare lo stato e restituisce i valori da applicare; lancia se qualcosa non va.
function readBackup(backupData) {
  if (!isPlainObject(backupData)) throw new Error('Backup non valido: non è un oggetto');
  const next = {};
  for (const [field, type, keepCurrent] of BACKUP_FIELDS) {
    const value = backupData[field];
    if (value === undefined || value === null) {
      next[field] = keepCurrent ? state[field] : type.empty();
    } else if (type.isValid(value)) {
      next[field] = value;
    } else {
      throw new Error(`Backup non valido: ${field} ha un tipo sbagliato`);
    }
  }
  const url = backupData.contentHubUrl;
  if (url !== undefined && url !== null && typeof url !== 'string') throw new Error('Backup non valido: contentHubUrl non è un testo');
  next.contentHubUrl = migrateHubUrl(url || DEFAULT_HUB_URL);
  return next;
}

export function setAppState(backupData) {
  log('State', 'Restoring application state from backup');
  const next = readBackup(backupData);
  const before = { ...state }; // se il ricalcolo lancia comunque (elementi malformati) si torna com'era, senza salvare
  try {
    Object.assign(state, next);
    refreshMealMacros();
  } catch (e) {
    Object.assign(state, before);
    throw e;
  }
  // I pacchetti di Esplora vengono dall'hub di prima: con quello del backup vanno ricaricati.
  state.ui.explore = { ...state.ui.explore, packages: [], status: 'idle' };
  saveStateToLocalStorage();
  storageSet(LOCAL_STORAGE_KEY_URL, state.contentHubUrl);
  notify();
}

export function saveUserProfile(profile) {
  log('State', 'Saving user profile', { profile });
  state.userProfile = profile;
  saveStateToLocalStorage();
  notify();
}

export function saveUserGoals(goals) {
    log('State', 'Saving user goals', { goals });
    state.userGoals = goals;
    saveStateToLocalStorage();
    notify();
}

export function addOrUpdateBiometricEntry(entry) {
  log('State', 'Adding or updating biometric entry', { entry });
  const index = state.biometricData.findIndex(e => e.date === entry.date);
  if (index > -1) {
    state.biometricData[index] = entry;
  } else {
    state.biometricData.push(entry);
  }
  state.biometricData.sort((a, b) => new Date(b.date) - new Date(a.date));
  saveStateToLocalStorage();
  notify();
}

export function addMultipleBiometricEntries(newEntries) {
  log('State', 'Adding multiple biometric entries', { count: newEntries.length });
  state.biometricData = [...state.biometricData, ...newEntries];
  state.biometricData.sort((a, b) => new Date(b.date) - new Date(a.date));
  saveStateToLocalStorage();
  notify();
}

export function deleteBiometricEntry(date) {
  log('State', 'Deleting biometric entry', { date });
  state.biometricData = state.biometricData.filter(e => e.date !== date);
  saveStateToLocalStorage();
  notify();
}

export function addIngredient(ingredientData) {
  log('State', 'Adding new ingredient', { ingredientData });
  state.masterIngredientList.push(ingredientData);
  state.masterIngredientList.sort((a, b) => a.nome.localeCompare(b.nome));
  refreshMealMacros(); // i pasti e il piano usano i valori degli ingredienti
  saveStateToLocalStorage();
  notify();
}

export function updateIngredient(ingredientId, updatedData) {
  log('State', 'Updating ingredient', { ingredientId, updatedData });
  const index = state.masterIngredientList.findIndex(ing => ing.id === ingredientId);
  if (index > -1) {
    state.masterIngredientList[index] = { ...state.masterIngredientList[index], ...updatedData };
    state.masterIngredientList.sort((a, b) => a.nome.localeCompare(b.nome));
    refreshMealMacros(); // i pasti e il piano usano i valori degli ingredienti
    saveStateToLocalStorage();
    notify();
  }
}

export function deleteIngredient(ingredientId) {
  log('State', 'Deleting ingredient', { ingredientId });
  state.masterIngredientList = state.masterIngredientList.filter(ing => ing.id !== ingredientId);
  refreshMealMacros(); // i pasti e il piano usano i valori degli ingredienti
  saveStateToLocalStorage();
  notify();
}

export function addMeal(mealData) {
  log('State', 'Adding new meal', { mealData });
  state.masterMealList.push(mealData);
  refreshMealMacros(); // anche le copie dei pasti già messe nel piano
  state.masterMealList.sort((a,b) => a.nomePasto.localeCompare(b.nomePasto));
  saveStateToLocalStorage();
  notify();
}

export function updateMeal(mealId, updatedData) {
  log('State', 'Updating meal', { mealId, updatedData });
  const index = state.masterMealList.findIndex(m => m.id === mealId);
  if (index > -1) {
    state.masterMealList[index] = { ...state.masterMealList[index], ...updatedData };
    refreshMealMacros(); // anche le copie dei pasti già messe nel piano
    state.masterMealList.sort((a,b) => a.nomePasto.localeCompare(b.nomePasto));
    saveStateToLocalStorage();
    notify();
  }
}

export function deleteMeal(mealId) {
  log('State', 'Deleting meal', { mealId });
  state.masterMealList = state.masterMealList.filter(m => m.id !== mealId);
  saveStateToLocalStorage();
  notify();
}

export function addWorkoutTemplate(templateName, exercises) {
  log('State', 'Adding new workout template', { templateName });
  const newTemplate = {
    id: Date.now() + Math.random(),
    name: templateName,
    exercises: JSON.parse(JSON.stringify(exercises)) // Deep copy
  };
  state.masterWorkoutTemplateList.push(newTemplate);
  state.masterWorkoutTemplateList.sort((a, b) => a.name.localeCompare(b.name));
  saveStateToLocalStorage();
  notify();
}

export function updateWorkoutTemplate(templateId, newExercises) {
  log('State', 'Updating workout template', { templateId });
  const index = state.masterWorkoutTemplateList.findIndex(t => t.id === templateId);
  if (index > -1) {
    state.masterWorkoutTemplateList[index].exercises = JSON.parse(JSON.stringify(newExercises)); // Deep copy
    saveStateToLocalStorage();
    notify();
  }
}

export function deleteWorkoutTemplate(templateId) {
  log('State', 'Deleting workout template', { templateId });
  state.masterWorkoutTemplateList = state.masterWorkoutTemplateList.filter(t => t.id !== templateId);
  saveStateToLocalStorage();
  notify();
}

export function addExercise(exerciseData) {
  log('State', 'Adding new exercise', { exerciseData });
  state.masterWorkoutList.push(exerciseData);
  state.masterWorkoutList.sort((a, b) => a.name.localeCompare(b.name));
  saveStateToLocalStorage();
  notify();
}

export function updateExercise(exerciseId, updatedData) {
  log('State', 'Updating exercise', { exerciseId, updatedData });
  const index = state.masterWorkoutList.findIndex(ex => ex.id === exerciseId);
  if (index > -1) {
    state.masterWorkoutList[index] = { ...state.masterWorkoutList[index], ...updatedData };
    state.masterWorkoutList.sort((a, b) => a.name.localeCompare(b.name));
    saveStateToLocalStorage();
    notify();
  }
}

export function deleteExercise(exerciseId) {
  log('State', 'Deleting exercise', { exerciseId });
  state.masterWorkoutList = state.masterWorkoutList.filter(ex => ex.id !== exerciseId);
  saveStateToLocalStorage();
  notify();
}

export function addWorkoutTemplateToDay(slotId, templateId) {
  log('State', 'Adding workout template to day', { slotId, templateId });
  const template = state.masterWorkoutTemplateList.find(t => t.id === templateId);
  if (!template) return;

  // Deep copy exercises from template to ensure unique instanceIds
  const exercisesToAdd = JSON.parse(JSON.stringify(template.exercises));
  
  // Ensure new instanceIds for all exercises being added
  exercisesToAdd.forEach(ex => {
    ex.instanceId = Date.now() + Math.random();
  });

  if (!state.weeklyWorkouts[slotId]) {
      state.weeklyWorkouts[slotId] = [];
  }
  
  state.weeklyWorkouts[slotId] = [...state.weeklyWorkouts[slotId], ...exercisesToAdd];
  saveStateToLocalStorage();
  notify();
}

export function updateWeeklyPlan(slotId, mealId) {
  log('State', 'Updating weekly plan', { slotId, mealId });
  if (mealId) {
    const meal = state.masterMealList.find(m => m.id === mealId);
    if (meal) {
      state.weeklyPlan[slotId] = { ...meal };
    }
  } else {
    delete state.weeklyPlan[slotId];
  }
  saveStateToLocalStorage();
  notify();
}

export function updateWeeklyWorkout(slotId, exerciseId, instanceId = null) {
  log('State', 'Updating weekly workout', { slotId, exerciseId, instanceId });
    if (!state.weeklyWorkouts[slotId]) {
        state.weeklyWorkouts[slotId] = [];
    }

    if (exerciseId) {
        const exercise = state.masterWorkoutList.find(ex => ex.id === exerciseId);
        if (exercise) {
            const newExerciseInstance = { ...exercise, instanceId: Date.now() + Math.random() };
            state.weeklyWorkouts[slotId].push(newExerciseInstance);
        }
    } else if (instanceId) {
        state.weeklyWorkouts[slotId] = state.weeklyWorkouts[slotId].filter(ex => ex.instanceId !== instanceId);
        if (state.weeklyWorkouts[slotId].length === 0) {
            delete state.weeklyWorkouts[slotId];
        }
    }
    saveStateToLocalStorage();
    notify();
}

export function setWeeklyWorkout(slotId, newExercises) {
  log('State', 'Setting new weekly workout for slot', { slotId });
  state.weeklyWorkouts[slotId] = JSON.parse(JSON.stringify(newExercises)); // Deep copy
  saveStateToLocalStorage();
  notify();
}

export function clearWeeklyWorkout(slotId) {
  log('State', 'Clearing weekly workout', { slotId });
  if (state.weeklyWorkouts[slotId]) {
    delete state.weeklyWorkouts[slotId];
    saveStateToLocalStorage();
    notify();
  }
}

export function updateExerciseInstanceInWorkout(slotId, instanceId, newValues) {
  log('State', 'Updating exercise instance in planner', { slotId, instanceId, newValues });
    if (!state.weeklyWorkouts[slotId]) return;

    const workoutList = state.weeklyWorkouts[slotId];
    const exerciseIndex = workoutList.findIndex(ex => ex.instanceId === instanceId);

    if (exerciseIndex > -1) {
        const updatedExercise = { ...workoutList[exerciseIndex], ...newValues };
        if (newValues.defaultTempo) {
            updatedExercise.defaultTempo = { ...workoutList[exerciseIndex].defaultTempo, ...newValues.defaultTempo };
        }
        workoutList[exerciseIndex] = updatedExercise;
        saveStateToLocalStorage();
        notify();
    }
}

export function reorderWorkoutExercises(slotId, oldIndex, newIndex) {
  log('State', 'Reordering workout exercises', { slotId, oldIndex, newIndex });
    if (!state.weeklyWorkouts[slotId] || oldIndex === newIndex) return;
    const workoutList = state.weeklyWorkouts[slotId];
    const [movedItem] = workoutList.splice(oldIndex, 1);
    workoutList.splice(newIndex, 0, movedItem);
    saveStateToLocalStorage();
    notify();
}

export function resetCurrentWeek() {
  log('State', 'Resetting current week');
  const weekStart = getWeekStartDate(state.focusedDate);
  for (let i = 0; i < 7; i++) {
      const date = new Date(weekStart);
      date.setDate(date.getDate() + i);
      const isoDate = toISODateString(date);

      ALL_MEAL_TYPES.forEach(mealType => {
          const slotId = `${isoDate}-${mealType}`;
          if (state.weeklyPlan[slotId]) {
              delete state.weeklyPlan[slotId];
          }
      });

      const workoutSlotId = `${isoDate}-${WORKOUT_SLOT_ID}`;
      if (state.weeklyWorkouts[workoutSlotId]) {
          delete state.weeklyWorkouts[workoutSlotId];
      }

      if (state.workoutHistory[isoDate]) {
          delete state.workoutHistory[isoDate];
      }
  }
  saveStateToLocalStorage();
  notify();
}

export function navigateWeek(direction) {
  log('State', 'Navigating week', { direction });
  const newDate = new Date(state.focusedDate);
  newDate.setDate(newDate.getDate() + (direction * 7));
  state.focusedDate = newDate;
  notify();
}

export function setView(view) {
  log('State', 'Setting new view', { newView: view, oldView: state.ui.currentView });
  if (['planner', 'log', 'library', 'progress', 'profile', 'charts', 'recipes', 'trainer', 'debriefing', 'goals', 'explore'].includes(view)) {
    state.ui.currentView = view;
    notify();
  }
}

export function setLastWorkoutSummary(summary) {
  log('State', 'Setting last workout summary');
  state.ui.lastWorkoutSummary = summary;
  notify();
}

export function addWorkoutToHistory(summary) {
  log('State', 'Adding structured workout to history', { date: summary.date });
  if (summary && summary.date) {
      if (!state.workoutHistory[summary.date]) {
          state.workoutHistory[summary.date] = [];
      }
      state.workoutHistory[summary.date].push({ ...summary, type: 'structured' });
      saveStateToLocalStorage();
      notify();
  }
}

export function addManualWorkoutToHistory(date, activityData) {
    log('State', 'Adding manual workout to history', { date, activityData });
    if (!state.workoutHistory[date]) {
        state.workoutHistory[date] = [];
    }
    const manualWorkout = {
        type: 'manual',
        date: date,
        startTime: Date.now(),
        ...activityData
    };
    state.workoutHistory[date].push(manualWorkout);
    saveStateToLocalStorage();
    notify();
}

export function deleteWorkoutFromHistory(date, startTime) {
    log('State', 'Deleting workout from history', { date, startTime });
    if (state.workoutHistory[date]) {
        state.workoutHistory[date] = state.workoutHistory[date].filter(workout => workout.startTime !== startTime);
        if (state.workoutHistory[date].length === 0) {
            delete state.workoutHistory[date];
        }
        saveStateToLocalStorage();
        notify();
    }
}

export function updateWorkoutInHistory(date, startTime, updates) {
    log('State', 'Updating workout in history', { date, startTime, updates });
    if (state.workoutHistory[date]) {
        const workoutIndex = state.workoutHistory[date].findIndex(w => w.startTime === startTime);
        if (workoutIndex > -1) {
            state.workoutHistory[date][workoutIndex] = {
                ...state.workoutHistory[date][workoutIndex],
                ...updates
            };
            saveStateToLocalStorage();
            notify();
        }
    }
}

export function updateExerciseSetsInHistory(date, startTime, exerciseInstanceId, newSetsData) {
  log('State', 'Updating exercise sets in history', { date, startTime, exerciseInstanceId });
  if (!state.workoutHistory[date]) return;

  const workoutIndex = state.workoutHistory[date].findIndex(w => w.startTime === startTime);
  if (workoutIndex === -1) return;

  const workout = state.workoutHistory[date][workoutIndex];
  const exerciseIndex = workout.exercises.findIndex(ex => ex.instanceId === exerciseInstanceId);
  if (exerciseIndex === -1) return;

  workout.exercises[exerciseIndex].setsData = newSetsData;
  const exerciseTonnage = newSetsData.reduce((acc, set) => acc + ((set.reps || 0) * (set.weight || 0)), 0);
  workout.exercises[exerciseIndex].tonnage = exerciseTonnage;
  workout.totalTonnage = workout.exercises.reduce((acc, ex) => acc + (ex.tonnage || 0), 0);
  // Per gli esercizi senza cronometro le kcal sono stimate dalle ripetizioni: si ricalcolano come alla fine
  // dell'allenamento (peso più recente; biometricData è ordinato dal più recente).
  const latestWeight = state.biometricData[0]?.weight;
  if (latestWeight) {
    workout.totalCaloriesBurned = calculateWorkoutCalories(workout, state.userProfile, latestWeight);
  }
  saveStateToLocalStorage();
  notify();
}

export function copyPreviousWeek() {
  log('State', 'Copying previous week');
  const currentWeekStart = getWeekStartDate(state.focusedDate);
  const prevWeekStart = new Date(currentWeekStart);
  prevWeekStart.setDate(prevWeekStart.getDate() - 7);

  for (let i = 0; i < 7; i++) {
    const sourceDate = new Date(prevWeekStart);
    sourceDate.setDate(sourceDate.getDate() + i);
    const sourceISO = toISODateString(sourceDate);

    const destDate = new Date(currentWeekStart);
    destDate.setDate(destDate.getDate() + i);
    const destISO = toISODateString(destDate);

    ALL_MEAL_TYPES.forEach(mealType => {
      const sourceSlotId = `${sourceISO}-${mealType}`;
      const destSlotId = `${destISO}-${mealType}`;
      const mealObject = state.weeklyPlan[sourceSlotId];
      if (mealObject) {
        state.weeklyPlan[destSlotId] = { ...mealObject };
      } else {
        delete state.weeklyPlan[destSlotId];
      }
    });

    const sourceWorkoutSlot = `${sourceISO}-${WORKOUT_SLOT_ID}`;
    const destWorkoutSlot = `${destISO}-${WORKOUT_SLOT_ID}`;
    const workoutList = state.weeklyWorkouts[sourceWorkoutSlot];
    if (workoutList && Array.isArray(workoutList)) {
        state.weeklyWorkouts[destWorkoutSlot] = JSON.parse(JSON.stringify(workoutList));
    } else {
        delete state.weeklyWorkouts[destWorkoutSlot];
    }
  }
  saveStateToLocalStorage();
  notify();
}
