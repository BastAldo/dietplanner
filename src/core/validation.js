// Regole della giornata. Non bloccano: il planner le mostra come avviso nel giorno che le supera.
// La regola predefinita viene dal piano dell'utente (BastAldo/bio, dieta.md): soia al massimo una volta al giorno.
// Un pacchetto può aggiungerne altre in pasti.json → "rules": [{ type: 'daily-block', tag | tags, ingredienti?, limit, message }].

export const DEFAULT_RULES = [{
  id: 'soia',
  type: 'daily-block',
  label: 'soia',
  tags: ['contiene-soia', 'soia'], // le etichette dei pacchetti non sono uniformi
  ingredienti: ['tofu', 'b_soia_secca'], // si guarda anche dentro il pasto: un'etichetta mancante non deve sfuggire
  limit: 1,
  message: 'Soia più di una volta nello stesso giorno: la regola del piano dice al massimo una.',
}];

/** Regole in vigore: le predefinite più quelle valide dei pacchetti (state.rules). */
export function allRules(packageRules = []) {
  const extra = (Array.isArray(packageRules) ? packageRules : [])
    .filter((r) => r && r.type === 'daily-block' && (r.tag || Array.isArray(r.tags)) && Number.isFinite(Number(r.limit)));
  return [...DEFAULT_RULES, ...extra];
}

function matches(rule, meal) {
  if (!meal || typeof meal !== 'object') return false;
  const tags = rule.tags || [rule.tag];
  if (Array.isArray(meal.etichette) && meal.etichette.some((t) => tags.includes(t))) return true;
  return Array.isArray(meal.ingredienti) && Array.isArray(rule.ingredienti)
    && meal.ingredienti.some((i) => i && rule.ingredienti.includes(i.id));
}

/** Regole superate dai pasti di una giornata: [{ rule, count, message }]. */
export function dayRuleViolations(meals, rules = DEFAULT_RULES) {
  const out = [];
  for (const rule of rules) {
    if (rule.type !== 'daily-block') continue;
    const count = (meals || []).filter((m) => matches(rule, m)).length;
    const limit = Number(rule.limit);
    if (count > limit) out.push({ rule, count, message: rule.message || `${rule.label || rule.tag}: più di ${limit} al giorno` });
  }
  return out;
}
