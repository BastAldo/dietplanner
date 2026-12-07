// Totali di una giornata del planner e confronto con gli obiettivi (stessa logica di strumenti/giornata.py
// nel progetto dieta: per gli intervalli min-max il confronto usa il valore medio).

const CAMPI = ['calories', 'prot', 'carb', 'fat'];
const numero = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** Data locale YYYY-MM-DD (toISOString userebbe l'UTC e sposterebbe il giorno vicino alla mezzanotte). */
export function localISODate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Pasti pianificati in una data, nell'ordine degli slot. */
export function dayMeals(isoDate, weeklyPlan, slots) {
  return slots.map((tipo) => weeklyPlan[`${isoDate}-${tipo}`]).filter((m) => m && typeof m === 'object');
}

/** Somma [min, max] di kcal e macro. Un massimo mancante vale quanto il minimo del pasto, mai il totale accumulato. */
export function sumMeals(meals) {
  const tot = { pasti: 0, incompleto: false };
  for (const c of CAMPI) tot[c] = [0, 0];
  for (const m of meals) {
    if (!m) continue;
    tot.pasti += 1;
    if (m.incompleto) tot.incompleto = true;
    for (const c of CAMPI) {
      const min = numero(m[`${c}_min`]) ?? 0;
      const max = numero(m[`${c}_max`]) ?? min;
      tot[c][0] += min;
      tot[c][1] += Math.max(min, max);
    }
  }
  return tot;
}

/**
 * Confronto con gli obiettivi { avg_calories, kcal_tolerance (predefinita 100), min_protein }.
 * Restituisce { kcal: 'ok'|'sotto'|'sopra'|null, kcalDelta, prot: 'ok'|'sotto'|null, protDelta }.
 */
export function evaluateDay(tot, goals = {}) {
  const out = { kcal: null, kcalDelta: null, prot: null, protDelta: null };
  if (!tot || tot.pasti === 0) return out;
  const media = (c) => (tot[c][0] + tot[c][1]) / 2;
  const obiettivo = numero(goals.avg_calories);
  if (obiettivo > 0) {
    const tolleranza = numero(goals.kcal_tolerance) ?? 100;
    out.kcalDelta = Math.round(media('calories') - obiettivo);
    out.kcal = out.kcalDelta < -tolleranza ? 'sotto' : out.kcalDelta > tolleranza ? 'sopra' : 'ok';
  }
  const proteine = numero(goals.min_protein);
  if (proteine > 0) {
    out.protDelta = Math.round(media('prot') - proteine);
    out.prot = out.protDelta >= 0 ? 'ok' : 'sotto';
  }
  return out;
}
