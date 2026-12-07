// Calcolo di kcal e macronutrienti (min-max) dei pasti a partire dagli ingredienti per 100 g.
// Un pasto con un ingrediente inesistente o con una quantità non calcolabile resta calcolato con il resto,
// ma è segnato `incompleto: true` con gli id in `mancanti`, così l'interfaccia può avvisare invece di mostrare 0.

const NUTRIENTI = { calories: 'kcal_per_100g', prot: 'prot_per_100g', carb: 'carb_per_100g', fat: 'fat_per_100g' };
const isNumero = (v) => typeof v === 'number' && Number.isFinite(v);

/** Grammi [min, max] di un ingrediente nel pasto, o null se non si possono determinare. */
export function gramsRange(item, ingredientData) {
  if (isNumero(item.quantita_g)) return [item.quantita_g, item.quantita_g];
  const min = item.quantita_g_min, max = item.quantita_g_max;
  if (isNumero(min) && isNumero(max)) return [min, max];
  if (isNumero(min)) return [min, min];
  if (isNumero(max)) return [max, max];
  if (isNumero(item.quantita_pezzi) && ingredientData && isNumero(ingredientData.g_per_pezzo)) {
    const g = item.quantita_pezzi * ingredientData.g_per_pezzo;
    return [g, g];
  }
  return null;
}

export function processMealsWithMacros(meals, ingredients) {
  if (!meals || !ingredients) return [];
  const perId = new Map(ingredients.map((ing) => [ing.id, ing]));

  return meals.map((meal) => {
    // Formato vecchio: niente lista di ingredienti (o solo testo) e kcal/macro scritte a mano. Non c'è nulla da
    // calcolare e ricalcolare darebbe 0: il pasto resta com'è.
    if (!Array.isArray(meal.ingredienti)) return { ...meal, incompleto: false, mancanti: [] };

    const tot = {};
    for (const k of Object.keys(NUTRIENTI)) tot[k] = [0, 0];
    const mancanti = [];

    for (const item of meal.ingredienti) {
      const data = perId.get(item.id);
      const grammi = data ? gramsRange(item, data) : null;
      if (!grammi) {
        mancanti.push(item.id);
        continue;
      }
      for (const [k, campo] of Object.entries(NUTRIENTI)) {
        const per100 = isNumero(data[campo]) ? data[campo] : 0;
        tot[k][0] += (per100 * grammi[0]) / 100;
        tot[k][1] += (per100 * grammi[1]) / 100;
      }
      if (!isNumero(data.kcal_per_100g)) mancanti.push(item.id);
    }

    const out = { ...meal, incompleto: mancanti.length > 0, mancanti };
    for (const [k, [min, max]] of Object.entries(tot)) {
      out[`${k}_min`] = Math.round(min);
      out[`${k}_max`] = Math.round(max);
    }
    return out;
  });
}
