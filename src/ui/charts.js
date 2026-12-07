import { getState } from '../core/state.js';
import { formatDateWithYear } from '../utils/formatters.js';
import { BIOMETRIC_FIELDS } from '../config/forms.js';
import { escapeHtml } from '../utils/html.js';
import { averageInWindow, daysSinceLastWeighIn, movingAverage, recentTrend, weeksToGoal, weightSeries } from '../core/weightTrend.js';
import { dayMeals, sumMeals, localISODate } from '../core/dayTotals.js';
import { getActiveMealSlots } from './plannerRenderer.js';

let biometricChart = null;
let trendChart = null;
let correlationChart = null;

const CHART_COLORS = [
  'rgba(149, 117, 205, 1)', // primary
  'rgba(77, 182, 172, 1)',  // secondary
  'rgba(255, 99, 132, 1)',
  'rgba(54, 162, 235, 1)',
  'rgba(255, 206, 86, 1)',
  'rgba(153, 102, 255, 1)',
  'rgba(255, 159, 64, 1)'
];

// Chart.js di suo scrive legende e tick in grigio scuro (#666), poco leggibile sullo sfondo scuro dell'app (il grafico del planner usa #aaa).
function applyChartDefaults() {
    Chart.defaults.color = '#aaa';
    Chart.defaults.borderColor = 'rgba(255, 255, 255, 0.1)';
}

function setupChart(canvasId, config) {
    const ctx = document.getElementById(canvasId).getContext('2d');
    return new Chart(ctx, config);
}

// 'YYYY-MM-DD' come data LOCALE a mezzanotte (new Date('YYYY-MM-DD') è mezzanotte UTC e al cambio dell'ora sfalsa i giorni).
const localDate = (isoDate) => {
    const [y, m, d] = String(isoDate).split('-').map(Number);
    return new Date(y, m - 1, d);
};

/**
 * Punti { x: kcal medie al giorno pianificate, y: variazione del peso in kg al giorno } tra pesate consecutive.
 * `biometrics` è ordinato dalla più vecchia; `slots` sono gli slot dei pasti da contare (quelli attivi nel profilo).
 */
export function correlationPoints(biometrics, weeklyPlan, slots) {
    const points = [];
    for (let i = 1; i < biometrics.length; i++) {
        const from = localDate(biometrics[i - 1].date);
        const to = localDate(biometrics[i].date);
        const days = Math.round((to - from) / 86400000);
        if (!(days > 0)) continue;

        let totalCalories = 0, dayCount = 0;
        for (let d = new Date(from); d < to; d.setDate(d.getDate() + 1)) {
            const [min, max] = sumMeals(dayMeals(localISODate(d), weeklyPlan, slots)).calories;
            const daily = (min + max) / 2;
            if (daily > 0) { totalCalories += daily; dayCount++; }
        }
        if (dayCount > 0) {
            points.push({ x: totalCalories / dayCount, y: (parseFloat(biometrics[i].weight) - parseFloat(biometrics[i - 1].weight)) / days });
        }
    }
    return points;
}

/** C'è almeno una misurazione prima dell'inizio della finestra? La freccia "indietro" serve solo in quel caso, anche se la finestra è vuota. */
export function hasOlderData(biometrics, windowStart) {
    const start = localISODate(windowStart);
    return biometrics.some(entry => entry.date < start);
}

function linearRegression(data) {
    const n = data.length;
    if (n < 2) return { m: 0, b: 0, r2: 0 };
    let sx = 0, sy = 0, sxy = 0, sxx = 0, syy = 0;
    data.forEach(p => {
        sx += p.x;
        sy += p.y;
        sxy += p.x * p.y;
        sxx += p.x * p.x;
        syy += p.y * p.y;
    });
    const m = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    const b = (sy / n) - (m * sx / n);
    const r2 = Math.pow((n * sxy - sx * sy) / Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy)), 2);
    return { m, b, r2 };
}

function getBiometricsData(appData, currentRangeFilter, dateOffset) {
    const allBiometrics = [...appData.biometricData].sort((a, b) => new Date(a.date) - new Date(b.date));
    if (allBiometrics.length === 0) return { filteredData: [], fullData: [], startDate: null };

    const endDate = new Date();
    endDate.setHours(23, 59, 59, 999);
    endDate.setDate(endDate.getDate() + dateOffset);

    let startDate;
    if (currentRangeFilter === 9999) {
        startDate = new Date(allBiometrics[0].date);
    } else {
        startDate = new Date(endDate);
        startDate.setDate(startDate.getDate() - (currentRangeFilter - 1));
    }
    startDate.setHours(0, 0, 0, 0);

    const filteredData = allBiometrics.filter(item => {
        const itemDate = new Date(item.date);
        return itemDate >= startDate && itemDate <= endDate;
    });

    return { filteredData, fullData: allBiometrics, startDate };
}

function updateChartNavigation(appData, currentRangeFilter, dateOffset, filteredData, startDate) {
    document.querySelectorAll('.range-filter-btn').forEach(btn => {
        const range = btn.dataset.range === 'all' ? 9999 : parseInt(btn.dataset.range, 10);
        btn.classList.toggle('active', range === currentRangeFilter);
    });
    const prevBtn = document.getElementById('charts-prev-btn');
    // Si può tornare indietro se esiste una misurazione prima dell'inizio della finestra, anche quando la finestra è vuota.
    prevBtn.disabled = !startDate || !hasOlderData(appData.biometricData, startDate);
    document.getElementById('charts-next-btn').disabled = dateOffset >= 0;
    const dateRangeLabel = document.getElementById('date-range');
    if (filteredData.length > 0) {
        const start = formatDateWithYear(new Date(filteredData[0].date));
        const end = formatDateWithYear(new Date(filteredData[filteredData.length - 1].date));
        dateRangeLabel.textContent = `${start} - ${end}`;
    } else {
        dateRangeLabel.textContent = 'Nessun dato';
    }
}

function renderBiometricSelector(selectedKey) {
    const container = document.getElementById('biometric-selector');
    const options = BIOMETRIC_FIELDS
        .filter(f => f.type === 'number' && f.id !== 'basalMetabolism')
        .map(f => `<button class="btn-chart-type ${f.id === selectedKey ? 'active' : ''}" data-key="${f.id}">${f.label}</button>`)
        .join('');
    container.innerHTML = `<button class="btn-chart-type ${selectedKey === 'all' ? 'active' : ''}" data-key="all">Tutti</button>` + options;
}

// Statistiche sul peso: media degli ultimi 7 giorni e ritmo delle ultime 4 settimane (core/weightTrend.js).
function renderSummaryStats(fullData, goalWeight) {
    const container = document.getElementById('charts-summary-stats');
    const series = weightSeries(fullData);
    if (series.length < 2) {
        container.innerHTML = '<p>Dati insufficienti per le statistiche.</p>';
        return;
    }
    const ultimo = series[series.length - 1];
    const giorniDaUltima = daysSinceLastWeighIn(series);
    const media7 = averageInWindow(series, ultimo.t).media;
    const trend = recentTrend(series);
    const settimane = trend ? weeksToGoal(media7, goalWeight, trend.kgPerWeek) : null;
    const ritmo = trend ? `${trend.kgPerWeek > 0 ? '+' : ''}${trend.kgPerWeek.toFixed(2)} kg` : 'N/D';
    const nota = trend ? `ultime 4 settimane, ${trend.n} pesate` : 'servono 3 pesate in 4 settimane';
    container.innerHTML = `
        <div class="stat-item">
            <span class="stat-value">${ultimo.kg.toFixed(1)} kg</span>
            <span class="stat-label">Ultima pesata, ${giorniDaUltima === 0 ? 'oggi' : giorniDaUltima === 1 ? 'ieri' : `${giorniDaUltima} giorni fa`}</span>
        </div>
        <div class="stat-item">
            <span class="stat-value">${media7.toFixed(1)} kg</span>
            <span class="stat-label">Media dei 7 giorni fino all'ultima pesata</span>
        </div>
        <div class="stat-item">
            <span class="stat-value ${trend && trend.kgPerWeek >= 0 ? 'positive' : 'negative'}">${ritmo}</span>
            <span class="stat-label">Variazione/sett. (${nota})</span>
        </div>
        <div class="stat-item">
            <span class="stat-value">${goalWeight ? escapeHtml(goalWeight) + ' kg' : 'N/D'}</span>
            <span class="stat-label">Obiettivo</span>
        </div>
        <div class="stat-item">
            <span class="stat-value">${settimane ?? 'N/D'}</span>
            <span class="stat-label">Settimane all'obiettivo</span>
        </div>
    `;
}

export function renderCharts() {
    const appData = getState();
    const { currentRangeFilter, dateOffset, selectedBiometric } = appData.ui.charts;
    const { filteredData, fullData, startDate } = getBiometricsData(appData, currentRangeFilter, dateOffset);

    updateChartNavigation(appData, currentRangeFilter, dateOffset, filteredData, startDate);
    renderBiometricSelector(selectedBiometric);

    // Senza dati si nasconde il contenitore (prima veniva sostituito e i canvas sparivano:
    // alla prima pesata i grafici andavano in errore).
    const vuoto = fullData.length === 0;
    document.getElementById('charts-container').classList.toggle('hidden', vuoto);
    document.getElementById('charts-empty').classList.toggle('hidden', !vuoto);
    if (vuoto) {
        document.getElementById('charts-summary-stats').innerHTML = '';
        return;
    }

    renderSummaryStats(fullData, appData.userGoals.target_weight);

    // Chart.js arriva da uno <script> esterno: offline manca. Le statistiche e la navigazione restano visibili e basta,
    // senza lanciare ReferenceError (prima applyChartDefaults partiva prima di tutto e la pagina restava vuota).
    if (typeof Chart === 'undefined') return;
    applyChartDefaults();

    // Render Biometric Chart
    if (biometricChart) biometricChart.destroy();
    let datasets = [];
    if (selectedBiometric === 'all') {
      datasets = BIOMETRIC_FIELDS
        .filter(f => f.type === 'number' && f.id !== 'basalMetabolism')
        .map((field, index) => ({
          label: field.label,
          data: filteredData.filter(d => d[field.id]).map(d => ({ x: new Date(d.date), y: parseFloat(d[field.id]) })),
          borderColor: CHART_COLORS[index % CHART_COLORS.length],
          backgroundColor: CHART_COLORS[index % CHART_COLORS.length].replace('1)', '0.2)'),
          fill: false,
          yAxisID: field.id.includes('Percentage') ? 'yPercentage' : 'yPrimary',
        }));
    } else {
      const selectedField = BIOMETRIC_FIELDS.find(f => f.id === selectedBiometric) || BIOMETRIC_FIELDS.find(f => f.id === 'weight');
      datasets.push({
        label: selectedField.label,
        data: filteredData.filter(d => d[selectedField.id]).map(d => ({ x: new Date(d.date), y: parseFloat(d[selectedField.id]) })),
        borderColor: 'rgba(149, 117, 205, 1)',
        backgroundColor: 'rgba(149, 117, 205, 0.2)',
        fill: true,
        yAxisID: selectedField.id.includes('Percentage') ? 'yPercentage' : 'yPrimary',
      });
    }
    biometricChart = setupChart('biometrics-chart-canvas', {
        type: 'line',
        data: { datasets },
        options: { responsive: true, maintainAspectRatio: false, scales: {
          x: { type: 'time', time: { unit: 'day' } },
          // Mostra solo gli assi usati: prima comparivano anche assi vuoti da 0 a 1.
          yPrimary: { position: 'left', display: datasets.some(d => d.yAxisID === 'yPrimary') },
          yPercentage: { position: 'right', display: datasets.some(d => d.yAxisID === 'yPercentage'), grid: { drawOnChartArea: false }, ticks: { callback: (v) => v + '%' } } } }
    });

    // Render Trend Chart
    if (trendChart) trendChart.destroy();
    // Media mobile a 7 giorni al posto della retta su tutto lo storico, che mescolava fasi diverse.
    const visibili = weightSeries(filteredData);
    const daT = visibili.length ? visibili[0].t : Infinity;
    const aT = visibili.length ? visibili[visibili.length - 1].t : -Infinity;
    const media7 = movingAverage(weightSeries(fullData)).filter(p => p.t >= daT && p.t <= aT);
    trendChart = setupChart('velocity-chart-canvas', {
      type: 'line',
      data: {
          datasets: [{
              label: 'Media 7 giorni (kg)',
              data: media7.map(p => ({ x: new Date(p.t), y: Math.round(p.media * 10) / 10 })),
              borderColor: 'rgba(255, 99, 132, 1)',
              fill: false,
              pointRadius: 0,
          }, {
              label: 'Peso (kg)',
              data: filteredData.map(d => ({ x: new Date(d.date), y: parseFloat(d.weight) })),
              type: 'scatter',
              backgroundColor: 'rgba(77, 182, 172, 0.9)',
              borderColor: 'rgba(77, 182, 172, 1)',
          }]
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { x: { type: 'time', time: { unit: 'day' } } } }
    });
    
    // Render Correlation Chart
    if (correlationChart) correlationChart.destroy();
    // Tutti gli slot attivi nel profilo (anche Pre-Workout, Post-Workout, Pre-Nanna), come nei totali del planner.
    const correlationDataPoints = correlationPoints(fullData, appData.weeklyPlan, getActiveMealSlots(appData.userProfile));
    const corrTrend = linearRegression(correlationDataPoints);
    correlationChart = setupChart('correlation-chart-canvas', {
      type: 'scatter',
      data: {
        datasets: [{
          label: 'Correlazione Calorie/Variazione Peso',
          data: correlationDataPoints,
          backgroundColor: 'rgba(255, 99, 132, 0.5)'
        },{
          label: 'Linea di Tendenza',
          data: [{x: Math.min(...correlationDataPoints.map(d=>d.x)), y: corrTrend.m * Math.min(...correlationDataPoints.map(d=>d.x)) + corrTrend.b}, {x: Math.max(...correlationDataPoints.map(d=>d.x)), y: corrTrend.m * Math.max(...correlationDataPoints.map(d=>d.x)) + corrTrend.b}],
          type: 'line',
          borderColor: 'rgba(54, 162, 235, 1)',
          fill: false
        }]
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { x: { title: { display: true, text: 'Media Calorie Giornaliere' }}, y: { title: { display: true, text: 'Variazione Media Peso Giornaliera (kg)' }} }}
    });
}
