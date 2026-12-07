import { MEAL_TYPES, WEEK_STARTS_ON_MONDAY, DAYS, WORKOUT_SLOT_ID, OPTIONAL_MEAL_TYPES } from '../utils/constants.js';
import { UI_TEXT } from '../config/uiText.js';
import { renderIcon } from './icons.js';
import { formatIngredientsSummary } from '../utils/formatters.js';
import { dayMeals as getDayMeals, sumMeals, evaluateDay } from '../core/dayTotals.js';
import { escapeHtml } from '../utils/html.js';
import { weighInReminder, weightSeries } from '../core/weightTrend.js';
import { allRules, dayRuleViolations } from '../core/validation.js';

let plannerWeekChart = null;

// Giorni del registro aperti dall'utente: renderLogView riscrive tutto a ogni stateChange e senza questo li richiuderebbe.
const expandedLogDays = new Set();
export function setLogDayExpanded(isoDate, expanded) {
  if (expanded) expandedLogDays.add(isoDate);
  else expandedLogDays.delete(isoDate);
}

function toISODateString(date) {
  return date.getFullYear() + '-' + ('0' + (date.getMonth() + 1)).slice(-2) + '-' + ('0' + date.getDate()).slice(-2);
}

function getWeekStartDate(date) {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : WEEK_STARTS_ON_MONDAY);
  return new Date(d.setDate(diff));
}

/** Slot dei pasti attivi: i cinque fissi più quelli opzionali (Pre-Workout, Post-Workout, Pre-Nanna) scelti nel profilo. */
export function getActiveMealSlots(userProfile = {}) {
  const activeMealSlots = [...MEAL_TYPES];
  Object.keys(OPTIONAL_MEAL_TYPES).forEach(key => {
    if (userProfile[key]) {
      activeMealSlots.push(OPTIONAL_MEAL_TYPES[key]);
    }
  });
  return activeMealSlots;
}

function formatShortDate(date) {
  return date.toLocaleDateString('it-IT', { day: 'numeric', month: 'long' });
}

function formatFullDate(isoDate) {
  const date = new Date(isoDate);
  return date.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
}

function formatMacroRange(min, max, label) {
  if (min === undefined || min === null) min = 0;
  if (max === undefined || max === null) max = min;
  
  // Arrotonda ai decimali solo se necessario
  min = Math.round(min * 10) / 10;
  max = Math.round(max * 10) / 10;

  if (min === 0 && max === 0) return '';
  const value = (min === max) ? `${min}g` : `${min}-${max}g`;
  let className = '';
  if (label === 'P') className = 'macro-prot';
  if (label === 'C') className = 'macro-carb';
  if (label === 'F') className = 'macro-fat';
  return `<span class="${className}">${label}: ${value}</span>`;
}

function formatMealStats(meal) {
  if (!meal) return '';
  let calString = '';
  if (typeof meal.calories_min === 'number') {
    const minCals = Number(meal.calories_min) || 0;
    const maxCals = Number(meal.calories_max) || minCals;
    if (minCals > 0 || maxCals > 0) {
       calString = minCals === maxCals ? `${minCals} Kcal` : `${minCals} - ${maxCals} Kcal`;
    }
  }
  const macroString = [
    formatMacroRange(meal.prot_min, meal.prot_max, 'P'),
    formatMacroRange(meal.carb_min, meal.carb_max, 'C'),
    formatMacroRange(meal.fat_min, meal.fat_max, 'F')
  ].filter(Boolean).join(' | ');

  return [calString, macroString].filter(Boolean).join(' | ');
}

// Totali del giorno (core/dayTotals.js) e confronto con gli obiettivi dell'utente.
function calculateDailyMacros(isoDate, weeklyPlan, userProfile, userGoals = {}, rules = []) {
  const meals = getDayMeals(isoDate, weeklyPlan, getActiveMealSlots(userProfile));
  const tot = sumMeals(meals);
  const [minK, maxK] = tot.calories;
  let calString = '';
  if (minK > 0 || maxK > 0) {
    calString = minK === maxK ? `${UI_TEXT.KCAL_LABEL}: ${minK}` : `${UI_TEXT.KCAL_LABEL}: ${minK} - ${maxK}`;
  }
  const macroString = [
    formatMacroRange(tot.prot[0], tot.prot[1], 'P'),
    formatMacroRange(tot.carb[0], tot.carb[1], 'C'),
    formatMacroRange(tot.fat[0], tot.fat[1], 'F')
  ].filter(Boolean).join(' | ');
  return { calString, macroString, targetHTML: formatTargetStatus(tot, userGoals, dayRuleViolations(meals, allRules(rules))) };
}

// Riga "obiettivo": scarto in kcal e proteine rispetto a Obiettivi; avviso se un pasto ha dati mancanti.
function formatTargetStatus(tot, goals, violations = []) {
  if (!tot.pasti) return '';
  const e = evaluateDay(tot, goals);
  const parti = [];
  if (e.kcal) {
    const segno = e.kcalDelta > 0 ? '+' : '';
    parti.push(`<span class="target-${e.kcal}" title="Obiettivo ${goals.avg_calories} kcal">${e.kcal === 'ok' ? '✓' : '✗'} ${segno}${e.kcalDelta} kcal</span>`);
  }
  if (e.prot) {
    const segno = e.protDelta > 0 ? '+' : '';
    parti.push(`<span class="target-${e.prot}" title="Minimo ${goals.min_protein} g di proteine">${e.prot === 'ok' ? '✓' : '✗'} P ${segno}${e.protDelta} g</span>`);
  }
  if (tot.incompleto) parti.push(`<span class="target-incompleto" title="Un pasto ha ingredienti senza dati: il totale è sottostimato">⚠ dati mancanti</span>`);
  for (const v of violations) parti.push(`<span class="target-regola" title="${escapeHtml(v.message)}">⚠ ${escapeHtml(v.rule.label || v.rule.tag || 'regola')} ×${v.count}</span>`);
  return parti.length ? `<div class="daily-target">${parti.join(' ')}</div>` : '';
}

function getRecipeButtonHTML(meal, state) {
  const fullMeal = state.masterMealList.find(m => m.id === meal.id);
  if (state.recipeBaseUrl && fullMeal && fullMeal.recipeId) {
    return `<button class="btn-view-recipe" data-meal-id="${escapeHtml(fullMeal.id)}" title="${UI_TEXT.RECIPE_BUTTON_TITLE}">
              ${renderIcon('RECIPE', { width: 20, height: 20 })}
            </button>`;
  }
  return '';
}

function getSetDetails(setData) {
    let details = [];
    if (setData.reps) details.push(`${setData.reps} reps`);
    if (setData.weight) details.push(`${setData.weight} kg`);
    if (setData.duration) details.push(`${formatDuration(setData.duration)}`);
    return details.join(' / ');
}

function formatDuration(ms) {
    if (typeof ms !== 'number' || ms < 0) return '00:00';
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

function renderPlannerWeekChart(state, weekStart) {
  if (typeof Chart === 'undefined') return; // libreria non caricata (offline): il resto del planner funziona
  if (plannerWeekChart) {
    plannerWeekChart.destroy();
  }

  const plannerLabels = [];
  const plannerDataMin = [];
  const plannerDataMax = [];
  const activeMealSlots = getActiveMealSlots(state.userProfile);

  for (let i=0; i<7; i++) {
    const date = new Date(weekStart);
    date.setDate(date.getDate() + i);
    plannerLabels.push(date.toLocaleDateString('it-IT', { weekday: 'short' }));
    const isoDate = toISODateString(date);
    const [min, max] = sumMeals(getDayMeals(isoDate, state.weeklyPlan, activeMealSlots)).calories;
    plannerDataMin.push(min);
    plannerDataMax.push(max);
  }

  const plannerDatasets = [
    {
      label: UI_TEXT.CHART_KCAL_MAX_LABEL || 'Calorie Max',
      data: plannerDataMax,
      borderColor: 'rgba(149, 117, 205, 1)', // primary-color
      backgroundColor: 'rgba(149, 117, 205, 0.2)',
      fill: 'origin',
      tension: 0.1
    },
    {
      label: UI_TEXT.CHART_KCAL_MIN_LABEL || 'Calorie Min',
      data: plannerDataMin,
      borderColor: 'rgba(255, 255, 255, 0.5)',
      borderDash: [5, 5],
      fill: false,
      tension: 0.1
    }
  ];
  if (state.userGoals && state.userGoals.avg_calories > 0) {
    plannerDatasets.push({
      label: `Obiettivo (${state.userGoals.avg_calories} kcal)`,
      data: plannerLabels.map(() => state.userGoals.avg_calories),
      borderColor: 'rgba(102, 187, 106, 0.9)',
      borderWidth: 2,
      pointRadius: 0,
      fill: false
    });
  }

  const ctx = document.getElementById('planner-week-chart-canvas').getContext('2d');
  plannerWeekChart = new Chart(ctx, {
    type: 'line', // Modificato da 'bar' a 'line'
    data: { labels: plannerLabels, datasets: plannerDatasets },
    options: { 
      responsive: true, 
      maintainAspectRatio: false,
      plugins: {
        legend: {
          display: true,
          position: 'top',
          labels: {
            color: '#aaa'
          }
        }
      },
      scales: {
        y: {
          beginAtZero: true,
          suggestedMax: 500,
          ticks: { color: '#aaa' },
          grid: { color: 'rgba(255, 255, 255, 0.1)' }
        },
        x: {
          ticks: { color: '#aaa' },
          grid: { display: false }
        }
      }
    }
  });
}

function renderTodayWidget(state, todayISO) {
  const widget = document.getElementById('today-widget');
  const { userProfile, weeklyPlan, weeklyWorkouts } = state;
  const dailyMacros = calculateDailyMacros(todayISO, weeklyPlan, userProfile, state.userGoals, state.rules);
  
  const activeMealSlots = getActiveMealSlots(userProfile);
  const dayMeals = activeMealSlots.map(type => ({ type, meal: weeklyPlan[`${todayISO}-${type}`] })).filter(item => item.meal);
  const workoutList = weeklyWorkouts[`${todayISO}-${WORKOUT_SLOT_ID}`];

  let mealsHtml = dayMeals.map(item => `
    <div class="today-meal-item">
      <span><strong>${item.type}:</strong> ${escapeHtml(item.meal.nomePasto)}</span>
      <span class="today-meal-stats">${formatMealStats(item.meal)}</span>
    </div>
  `).join('');

  let workoutHtml = '';
  if (workoutList && workoutList.length > 0) {
    workoutHtml = `<button class="btn btn-primary btn-start-workout-day" data-date="${escapeHtml(todayISO)}">${UI_TEXT.START_WORKOUT_BTN}</button>`;
  } else {
    workoutHtml = `<p class="placeholder-text">Nessun allenamento pianificato per oggi.</p>`;
  }

  widget.innerHTML = `
    <div class="today-widget-header">
      <h3>Oggi, ${formatFullDate(todayISO)}</h3>
      <div class="today-widget-totals">
        <span>${dailyMacros.calString}</span>
        <span class="daily-macros">${dailyMacros.macroString}</span>
        ${dailyMacros.targetHTML}
      </div>
    </div>
    ${(() => { const r = weighInReminder(weightSeries(state.biometricData || [])); return r ? `<div class="weigh-in-reminder">⚖ ${escapeHtml(r)}</div>` : ''; })()}
    <div class="today-widget-body">
      ${mealsHtml.length > 0 ? mealsHtml : '<p class="placeholder-text">Nessun pasto pianificato per oggi.</p>'}
      ${workoutHtml}
    </div>
  `;
}

function renderCalendarView(state, weekStart) {
  const calendarGrid = document.getElementById('calendar-grid');
  const todayISO = toISODateString(new Date());
  const { userProfile, weeklyPlan, weeklyWorkouts } = state;
  
  calendarGrid.innerHTML = '';
  for (let i = 0; i < 7; i++) {
    const dayDate = new Date(weekStart);
    dayDate.setDate(dayDate.getDate() + i);
    const dayName = DAYS[i];
    const isoDate = toISODateString(dayDate);
    const dailyMacros = calculateDailyMacros(isoDate, weeklyPlan, userProfile, state.userGoals, state.rules);
    const workoutList = weeklyWorkouts[`${isoDate}-${WORKOUT_SLOT_ID}`];

    let summaryHTML = `<div class="daily-calories">${dailyMacros.calString}</div><div class="daily-macros">${dailyMacros.macroString}</div>${dailyMacros.targetHTML}`;
    let workoutButtonHTML = '';

    if (workoutList && workoutList.length > 0) {
        const exerciseCount = workoutList.length;
        const plural = exerciseCount > 1 ? UI_TEXT.PLANNER_EXERCISES_MULTI_LABEL : UI_TEXT.PLANNER_EXERCISES_SINGLE_LABEL;
        summaryHTML += `<div class="daily-summary-item">${renderIcon('DUMBBELL', {width: 16, height: 16})} ${exerciseCount} ${plural}</div>`;
        workoutButtonHTML = `<button class="btn btn-primary btn-start-workout-day" data-date="${isoDate}">${UI_TEXT.START_WORKOUT_BTN}</button>`;
    }

    const dayCell = document.createElement('div');
    dayCell.className = 'day-cell';
    if (isoDate === todayISO) {
      dayCell.classList.add('is-today');
    }
    dayCell.dataset.date = isoDate;
    dayCell.innerHTML = `
      <div class="day-cell__header"><span>${dayName}</span><span>${dayDate.getDate()}</span></div>
      <div class="day-cell__body">${summaryHTML}${workoutButtonHTML}</div>`;
    calendarGrid.appendChild(dayCell);
  }
}

function renderLogView(state, weekStart) {
  const logView = document.getElementById('log-view');
  const todayISO = toISODateString(new Date());
  const { userProfile, weeklyPlan, workoutHistory, masterMealList, recipeBaseUrl } = state;
  
  let logViewHTML = '';
  let hasContent = false;

  for (let i = 0; i < 7; i++) {
    const dayDate = new Date(weekStart);
    dayDate.setDate(dayDate.getDate() + i);
    const isoDate = toISODateString(dayDate);
    
    const activeMealSlots = getActiveMealSlots(userProfile);
    const dayMeals = activeMealSlots.map(type => ({ type, meal: weeklyPlan[`${isoDate}-${type}`] })).filter(item => item.meal);
    const completedWorkouts = workoutHistory[isoDate] || [];
    const dailyMacros = calculateDailyMacros(isoDate, weeklyPlan, userProfile, state.userGoals, state.rules);

    if (dayMeals.length > 0 || completedWorkouts.length > 0) {
      hasContent = true;
      let dayLogHTML = `<div class="log-day ${isoDate === todayISO ? 'is-today' : ''} ${expandedLogDays.has(isoDate) ? 'is-expanded' : ''}" data-date="${isoDate}">`;
      dayLogHTML += `
        <div class="log-day-header">
          <h3>${formatFullDate(isoDate)}</h3>
          <span class="log-day__total-calories">${dailyMacros.calString} | ${dailyMacros.macroString}${dailyMacros.targetHTML}</span>
        </div>
        <div class="log-day-body">
      `;

      if (dayMeals.length > 0) {
        dayLogHTML += dayMeals.map(item => `
          <div class="log-item">
            <div class="log-item__name">
              <div>
                <strong>${item.type}:</strong>
                <span>${escapeHtml(item.meal.nomePasto)}</span>
                <div class="log-item-details">${escapeHtml(formatIngredientsSummary(item.meal))}</div>
              </div>
              ${getRecipeButtonHTML(item.meal, state)}
            </div>
            <span class="log-item__calories">${formatMealStats(item.meal)}</span>
          </div>`).join('');
      }

      if (completedWorkouts.length > 0) {
          completedWorkouts.forEach(workout => {
              if (workout.type === 'structured') {
                  dayLogHTML += `<div class="log-workout-summary">
                      <div class="log-workout-header">
                          <h4>${UI_TEXT.LOG_VIEW_WORKOUT_TITLE}</h4>
                          <div class="log-workout-header-actions">
                              <button class="btn-delete-workout" data-date="${escapeHtml(workout.date)}" data-starttime="${escapeHtml(workout.startTime)}" title="Elimina Allenamento">${renderIcon('TRASH')}</button>
                          </div>
                      </div>
                      <div class="log-workout-stats">
                          <span>Durata: ${formatDuration(workout.totalTime)}</span>
                          ${workout.totalCaloriesBurned > 0 ? `<span>/</span><span>Kcal: ${escapeHtml(workout.totalCaloriesBurned)}</span>` : ''}
                          ${workout.totalTonnage > 0 ? `<span>/</span><span>Volume: ${escapeHtml(workout.totalTonnage)} kg</span>` : ''}
                          ${workout.rpe ? `<span>/</span><span>RPE: ${escapeHtml(workout.rpe)}</span>` : ''}
                      </div>
                      ${workout.exercises.map(ex => `
                      <div class="log-workout-exercise">
                          <div class="log-item">
                            <strong>${escapeHtml(ex.name)}</strong>
                            <div class="log-workout-header-actions">
                              <button class="btn-edit-logged-exercise" data-date="${escapeHtml(workout.date)}" data-starttime="${escapeHtml(workout.startTime)}" data-instanceid="${escapeHtml(ex.instanceId)}" title="Modifica Esercizio">${renderIcon('EDIT')}</button>
                            </div>
                          </div>
                          <div class="log-sets-details">
                          ${ex.setsData.map((setData, i) => `
                              <div class="log-set-item">
                              <span>Serie ${i + 1}</span>
                              <span>${escapeHtml(getSetDetails(setData))}</span>
                              </div>
                          `).join('')}
                          </div>
                      </div>
                      `).join('')}
                  </div>`;
              } else if (workout.type === 'manual') {
                  let detailsHTML = '';
                  if (workout.distance) detailsHTML += `<div><strong>Distanza:</strong> ${escapeHtml(workout.distance)} km</div>`;
                  if (workout.fc_avg) detailsHTML += `<div><strong>FC Media:</strong> ${escapeHtml(workout.fc_avg)} bpm</div>`;
                  if (workout.fc_max) detailsHTML += `<div><strong>FC Max:</strong> ${escapeHtml(workout.fc_max)} bpm</div>`;
                  if (workout.notes) detailsHTML += `<div class="log-item-details">${escapeHtml(workout.notes).replace(/\n/g, '<br>')}</div>`;

                  dayLogHTML += `<div class="log-workout-summary">
                      <div class="log-workout-header">
                          <h4>${UI_TEXT.LOG_VIEW_MANUAL_ACTIVITY_TITLE}</h4>
                          <div class="log-workout-header-actions">
                            <button class="btn-delete-workout" data-date="${escapeHtml(workout.date)}" data-starttime="${escapeHtml(workout.startTime)}" title="Elimina Allenamento">${renderIcon('TRASH')}</button>
                          </div>
                      </div>
                      <div class="log-item">
                          <strong>${escapeHtml(workout.name)}</strong>
                          <span>${escapeHtml(workout.duration)}</span>
                      </div>
                      ${detailsHTML ? `<div class="log-manual-details">${detailsHTML}</div>` : ''}
                  </div>`;
              }
          });
      }

      dayLogHTML += `</div></div>`;
      logViewHTML += dayLogHTML;
    }
  }

  if (!hasContent) {
    logView.innerHTML = `<p class="placeholder-text">${UI_TEXT.LOG_VIEW_EMPTY}</p>`;
  } else {
    logView.innerHTML = logViewHTML;
  }
}

export function renderPlannerPage(state) {
  const weekStart = getWeekStartDate(state.focusedDate);
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 6);
  document.getElementById('week-title').textContent = `${formatShortDate(weekStart)} - ${formatShortDate(weekEnd)}`;

  const todayISO = toISODateString(new Date());
  renderTodayWidget(state, todayISO);
  renderPlannerWeekChart(state, weekStart);
  renderCalendarView(state, weekStart);
  renderLogView(state, weekStart);
}
