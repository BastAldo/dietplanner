import { getState, addMeal, updateMeal } from '../../core/state.js';
import { UI_TEXT } from '../../config/uiText.js';
import { showNotification } from '../notifications.js';
import { log } from '../../utils/logger.js';
import { ALL_MEAL_TYPES } from '../../utils/constants.js';
import { renderIcon } from '../icons.js';
import { processMealsWithMacros, gramsRange } from '../../core/calorieCalculator.js';
import { escapeHtml } from '../../utils/html.js';

let tempIngredients = [];
let isEditingMode = false;
let legacyIngredients = false; // il pasto aperto ha gli ingredienti in formato vecchio (testo o assenti)

const isNumero = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Primo problema che impedisce di salvare un pasto, come messaggio in italiano; null se è salvabile.
 * Un pasto senza tipo non compare in nessuno slot del planner; un ingrediente senza quantità conta 0 kcal.
 */
/**
 * Dati da salvare. Un pasto in formato vecchio (ingredienti come testo, kcal scritte a mano) salvato senza aggiungere
 * ingredienti strutturati tiene il suo campo ingredienti: salvare [] lo farebbe ricalcolare a 0 kcal.
 */
export function mealDataForSave(draft, wasLegacy) {
  if (wasLegacy && Array.isArray(draft.ingredienti) && draft.ingredienti.length === 0) {
    const { ingredienti, ...resto } = draft;
    return resto;
  }
  return draft;
}

export function validateMealDraft(meal, ingredientList = []) {
  if (!meal.id || !meal.nomePasto) return 'ID e Nome Pasto sono obbligatori.';
  if (!meal.tipoPasto || meal.tipoPasto.length === 0) {
    return 'Scegli almeno un tipo di pasto: senza, il pasto non compare in nessuno slot del planner.';
  }
  for (const item of meal.ingredienti || []) {
    const data = ingredientList.find(ing => ing.id === item.id);
    const nome = data?.nome || item.id;
    if (gramsRange(item, data)) continue;
    if (isNumero(item.quantita_pezzi)) return `"${nome}" è indicato a pezzi ma l'ingrediente non ha i grammi per pezzo: scrivi i grammi.`;
    return `Indica la quantità di "${nome}" (grammi o pezzi).`;
  }
  return null;
}

/** Segnaposto del campo Grammi: se la quantità è un intervallo (quantita_g_min/max) lo mostra invece di un campo vuoto. */
export function gramsPlaceholder(item) {
  if (isNumero(item.quantita_g)) return 'Grammi';
  const { quantita_g_min: min, quantita_g_max: max } = item;
  if (isNumero(min) && isNumero(max)) return min === max ? `${min}` : `${min}-${max}`;
  if (isNumero(min)) return `${min}`;
  if (isNumero(max)) return `${max}`;
  return 'Grammi';
}

/**
 * Quantità scritta dall'utente in un campo (grammi o pezzi) sull'ingrediente `item`. Lo 0 è un valore, il campo vuoto
 * (o non numerico) è nessun valore. Un intervallo di grammi vecchio (quantita_g_min/max) non vale più: se restasse,
 * svuotando il campo il pasto terrebbe i vecchi grammi senza che l'utente li veda.
 */
export function applyQuantityInput(item, field, raw) {
  const value = parseFloat(raw);
  item[field] = Number.isFinite(value) ? value : null;
  delete item.quantita_g_min;
  delete item.quantita_g_max;
  return item;
}

function renderIngredientRows() {
  const listContainer = document.getElementById('meal-editor-ingredients-list');
  const { masterIngredientList } = getState();
  const optionsHtml = masterIngredientList.map(ing => `<option value="${escapeHtml(ing.id)}">${escapeHtml(ing.nome)}</option>`).join('');

  if (tempIngredients.length === 0) {
    listContainer.innerHTML = `<p class="placeholder-text">Aggiungi il primo ingrediente al tuo pasto.</p>`;
  } else {
    listContainer.innerHTML = tempIngredients.map((item, index) => `
      <div class="meal-editor-ingredient-row" data-index="${index}">
        <select name="ingredient_${index}" required>${optionsHtml}</select>
        <input type="number" name="quantita_g_${index}" placeholder="${escapeHtml(gramsPlaceholder(item))}" min="0" value="${escapeHtml(item.quantita_g ?? '')}" class="quantita_g">
        <input type="number" name="quantita_pezzi_${index}" placeholder="Pezzi" min="0" value="${escapeHtml(item.quantita_pezzi ?? '')}" class="quantita_pezzi">
        <button type="button" class="btn-remove-ingredient">${renderIcon('TRASH', { width: 18, height: 18 })}</button>
      </div>
    `).join('');

    // Set selected options
    tempIngredients.forEach((item, index) => {
      const select = listContainer.querySelector(`select[name="ingredient_${index}"]`);
      if (select) {
        select.value = item.id;
      }
    });
  }
  updateTotals();
}

function formatMacroRange(min, max, label) {
  if (min === 0 && max === 0) return '';
  const value = (min === max) ? `${min}g` : `${min}-${max}g`;
  let className = '';
  if (label === 'P') className = 'macro-p';
  if (label === 'C') className = 'macro-c';
  if (label === 'F') className = 'macro-f';
  return `<span class="${className}">${label}: ${value}</span>`;
}

function updateTotals() {
  const totalsEl = document.getElementById('meal-editor-totals');
  const mealForCalc = {
    id: 'temp',
    ingredienti: tempIngredients,
  };

  const [processedMeal] = processMealsWithMacros([mealForCalc], getState().masterIngredientList);

  let totalsHTML = '';
  if (processedMeal.calories_min > 0) {
    if (processedMeal.calories_min === processedMeal.calories_max) {
      totalsHTML += `Totale: ${processedMeal.calories_min} Kcal`;
    } else {
      totalsHTML += `Totale: ${processedMeal.calories_min} - ${processedMeal.calories_max} Kcal`;
    }
  }

  const protHTML = formatMacroRange(processedMeal.prot_min, processedMeal.prot_max, 'P');
  const carbHTML = formatMacroRange(processedMeal.carb_min, processedMeal.carb_max, 'C');
  const fatHTML = formatMacroRange(processedMeal.fat_min, processedMeal.fat_max, 'F');

  if (protHTML || carbHTML || fatHTML) {
    totalsHTML += ` | ${protHTML} ${carbHTML} ${fatHTML}`;
  }

  totalsEl.innerHTML = totalsHTML;
}

function handleModalBodyClick(e) {
  // Add new ingredient
  if (e.target.closest('#meal-add-ingredient-btn')) {
    tempIngredients.push({ id: getState().masterIngredientList[0]?.id || '', quantita_g: null, quantita_pezzi: null });
    renderIngredientRows();
    return;
  }

  // Remove an ingredient
  const removeBtn = e.target.closest('.btn-remove-ingredient');
  if (removeBtn) {
    const row = e.target.closest('.meal-editor-ingredient-row');
    if (row) {
      tempIngredients.splice(parseInt(row.dataset.index, 10), 1);
      renderIngredientRows();
    }
    return;
  }

  // Toggle meal type chip
  const chip = e.target.closest('.meal-type-chip');
  if (chip) {
    chip.classList.toggle('active');
    return;
  }
}

function handleIngredientInputChange(e) {
  const target = e.target;
  const row = target.closest('.meal-editor-ingredient-row');
  if (!row) return;
  const index = parseInt(row.dataset.index, 10);

  if (target.matches('select')) {
    tempIngredients[index].id = target.value;
  } else if (target.matches('input[name^="quantita_g"]')) {
    applyQuantityInput(tempIngredients[index], 'quantita_g', target.value);
    target.placeholder = gramsPlaceholder(tempIngredients[index]); // senza più l'intervallo torna "Grammi"
  } else if (target.matches('input[name^="quantita_pezzi"]')) {
    applyQuantityInput(tempIngredients[index], 'quantita_pezzi', target.value);
    const gramsInput = row.querySelector('input[name^="quantita_g"]');
    if (gramsInput) gramsInput.placeholder = gramsPlaceholder(tempIngredients[index]);
  }
  updateTotals();
}

function handleFormSubmit(e) {
  e.preventDefault();
  const form = e.target;
  const mealData = {
    id: form.elements['id'].value,
    nomePasto: form.elements['nomePasto'].value,
    tipoPasto: [],
    ingredienti: tempIngredients.filter(ing => ing.id), // Filter out empty ones
  };

  document.querySelectorAll('#meal-edit-tipoPasto-container .meal-type-chip.active').forEach(chip => {
    mealData.tipoPasto.push(chip.dataset.value);
  });

  const problem = validateMealDraft(mealData, getState().masterIngredientList);
  if (problem) {
    showNotification(problem, 'error');
    return;
  }

  if (isEditingMode) {
    updateMeal(form.elements['id'].value, mealDataForSave(mealData, legacyIngredients));
    showNotification(UI_TEXT.MEAL_UPDATE_SUCCESS, 'success');
  } else {
    if (getState().masterMealList.some(m => m.id === mealData.id)) {
      showNotification(UI_TEXT.MEAL_ID_CONFLICT, 'error');
      return;
    }
    addMeal(mealData);
    showNotification(UI_TEXT.MEAL_CREATE_SUCCESS, 'success');
  }

  document.getElementById('meal-editor-modal').classList.add('modal-hidden');
}


export function openMealEditorModal(meal = null) {
  isEditingMode = meal !== null;
  log('Modals', isEditingMode ? 'Opening meal editor (edit)' : 'Opening meal editor (new)', { meal });

  // Pasti in formato vecchio hanno gli ingredienti come testo: l'editor parte vuoto invece di andare in errore su .map.
  legacyIngredients = isEditingMode && !Array.isArray(meal.ingredienti);
  tempIngredients = isEditingMode && Array.isArray(meal.ingredienti) ? JSON.parse(JSON.stringify(meal.ingredienti)) : [];

  const modal = document.getElementById('meal-editor-modal');
  const form = modal.querySelector('#meal-editor-form');
  const title = modal.querySelector('#meal-editor-title');
  const saveBtn = modal.querySelector('#meal-editor-save-btn');
  const modalBody = modal.querySelector('.modal-body');

  title.textContent = isEditingMode ? UI_TEXT.MEAL_EDIT_TITLE : UI_TEXT.MEAL_NEW_TITLE;
  saveBtn.textContent = UI_TEXT.MEAL_SAVE_BTN;

  // Populate main form fields
  form.elements.id.value = meal?.id || '';
  form.elements.nomePasto.value = meal?.nomePasto || '';
  form.elements.id.readOnly = isEditingMode;

  // Populate meal type chips
  const tipoPastoContainer = document.getElementById('meal-edit-tipoPasto-container');
  // 'Tutti' (stringa) vale per ogni slot: si accendono tutti i chip, altrimenti salvando il tipo andrebbe perso.
  const isActiveType = (type) => meal?.tipoPasto === 'Tutti' || (Array.isArray(meal?.tipoPasto) ? meal.tipoPasto.includes(type) : meal?.tipoPasto === type);
  tipoPastoContainer.innerHTML = ALL_MEAL_TYPES.map(type => `
    <div class="meal-type-chip ${isActiveType(type) ? 'active' : ''}" data-value="${type}">
      ${type}
    </div>
  `).join('');

  renderIngredientRows();

  // --- Event Listener Management ---
  // Remove old listeners to prevent duplication
  modalBody.removeEventListener('click', handleModalBodyClick);
  modalBody.removeEventListener('input', handleIngredientInputChange);
  form.removeEventListener('submit', handleFormSubmit);

  // Add fresh listeners
  modalBody.addEventListener('click', handleModalBodyClick);
  modalBody.addEventListener('input', handleIngredientInputChange);
  form.addEventListener('submit', handleFormSubmit);

  modal.classList.remove('modal-hidden');
}
