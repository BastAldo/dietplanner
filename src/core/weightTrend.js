// Andamento del peso: media mobile e tendenza RECENTE. La tendenza su tutto lo storico mescola fasi diverse
// (dimagrimento e ripresa) e non dice niente di utile su come sta andando adesso.

const GIORNO = 24 * 60 * 60 * 1000;

const parseData = (s) => {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
};

/** Pesate valide in ordine di data: [{ t, kg }]. Più pesate nello stesso giorno: vale la media. */
export function weightSeries(entries) {
  const perGiorno = new Map();
  for (const e of entries || []) {
    const kg = parseFloat(e && e.weight);
    if (!e || !e.date || !Number.isFinite(kg) || kg <= 0) continue;
    const t = parseData(e.date);
    if (!Number.isFinite(t)) continue;
    const v = perGiorno.get(t) || [];
    v.push(kg);
    perGiorno.set(t, v);
  }
  return [...perGiorno.entries()].sort((a, b) => a[0] - b[0])
    .map(([t, v]) => ({ t, kg: v.reduce((s, x) => s + x, 0) / v.length }));
}

/** Media delle pesate nei `giorni` che finiscono a `fine` (compresa). null se non ce ne sono. */
export function averageInWindow(series, fine, giorni = 7) {
  const da = fine - (giorni - 1) * GIORNO;
  const v = series.filter((p) => p.t >= da && p.t <= fine);
  return v.length ? { media: v.reduce((s, p) => s + p.kg, 0) / v.length, n: v.length } : null;
}

/** Media mobile a 7 giorni per ogni pesata: [{ t, media }]. */
export function movingAverage(series, giorni = 7) {
  return series.map((p) => ({ t: p.t, media: averageInWindow(series, p.t, giorni).media }));
}

/**
 * Tendenza delle ultime `giorni` (retta dei minimi quadrati), in kg a settimana.
 * null se ci sono meno di 3 pesate o coprono meno di 7 giorni: troppo poco per dire qualcosa.
 */
export function recentTrend(series, oggi = Date.now(), giorni = 28) {
  const d = new Date(oggi);
  const fine = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() + GIORNO - 1; // fine del giorno LOCALE
  const v = series.filter((p) => p.t > fine - giorni * GIORNO && p.t <= fine);
  if (v.length < 3 || v[v.length - 1].t - v[0].t < 7 * GIORNO) return null;
  const n = v.length;
  const mx = v.reduce((s, p) => s + p.t, 0) / n;
  const my = v.reduce((s, p) => s + p.kg, 0) / n;
  const num = v.reduce((s, p) => s + (p.t - mx) * (p.kg - my), 0);
  const den = v.reduce((s, p) => s + (p.t - mx) ** 2, 0);
  return { kgPerWeek: (num / den) * 7 * GIORNO, n, giorni };
}

/** Settimane all'obiettivo al ritmo attuale; null se il ritmo va nella direzione sbagliata o è quasi fermo. */
export function weeksToGoal(attuale, obiettivo, kgPerWeek) {
  if (!(obiettivo > 0) || !Number.isFinite(attuale) || !Number.isFinite(kgPerWeek) || Math.abs(kgPerWeek) < 0.05) return null;
  const diff = obiettivo - attuale;
  if (Math.abs(diff) < 0.05) return 0;
  return Math.sign(diff) === Math.sign(kgPerWeek) ? Math.ceil(diff / kgPerWeek) : null;
}

/** Giorni dall'ultima pesata (giorni di calendario locali), o null se non ce ne sono. */
export function daysSinceLastWeighIn(series, oggi = Date.now()) {
  if (!series.length) return null;
  const d = new Date(oggi);
  const inizioOggi = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.max(0, Math.round((inizioOggi - series[series.length - 1].t) / GIORNO));
}

/** Testo del promemoria se l'ultima pesata è più vecchia di `soglia` giorni (o non ce n'è nessuna), altrimenti null. */
export function weighInReminder(series, oggi = Date.now(), soglia = 3) {
  const giorni = daysSinceLastWeighIn(series, oggi);
  if (giorni === null) return 'Nessuna pesata registrata: pesati domattina, a digiuno, e registra il peso in Biometria.';
  if (giorni <= soglia) return null;
  return `Ultima pesata ${giorni} giorni fa: pesati domattina, a digiuno. Senza pesate non si vede se il piano funziona.`;
}
