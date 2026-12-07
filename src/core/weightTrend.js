// Andamento del peso: media mobile e tendenza RECENTE. La tendenza su tutto lo storico mescola fasi diverse
// (dimagrimento e ripresa) e non dice niente di utile su come sta andando adesso.

const GIORNO = 24 * 60 * 60 * 1000;

const parseData = (s) => {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
};

// Numero progressivo del giorno di calendario (locale) di un istante. Le finestre si contano in giorni di calendario:
// sottrarre multipli di 24 h dalla mezzanotte locale sbaglia di un giorno quando c'è il cambio d'ora.
const giornoDi = (t) => {
  const d = new Date(t);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / GIORNO;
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

const conGiorni = (series) => series.map((p) => ({ g: giornoDi(p.t), kg: p.kg }));

function mediaFinestra(punti, fine, giorni) {
  const v = punti.filter((p) => p.g > fine - giorni && p.g <= fine);
  return v.length ? { media: v.reduce((s, p) => s + p.kg, 0) / v.length, n: v.length } : null;
}

/** Media delle pesate nei `giorni` che finiscono a `fine` (compresa). null se non ce ne sono. */
export function averageInWindow(series, fine, giorni = 7) {
  return mediaFinestra(conGiorni(series), giornoDi(fine), giorni);
}

/** Media mobile a 7 giorni per ogni pesata: [{ t, media }]. */
export function movingAverage(series, giorni = 7) {
  const punti = conGiorni(series);
  return series.map((p, i) => ({ t: p.t, media: mediaFinestra(punti, punti[i].g, giorni).media }));
}

/**
 * Tendenza delle ultime `giorni` (retta dei minimi quadrati), in kg a settimana.
 * null se ci sono meno di 3 pesate o coprono meno di 7 giorni: troppo poco per dire qualcosa.
 */
export function recentTrend(series, oggi = Date.now(), giorni = 28) {
  const fine = giornoDi(oggi); // il giorno LOCALE di oggi vale per intero, anche subito dopo mezzanotte
  const v = conGiorni(series).filter((p) => p.g > fine - giorni && p.g <= fine);
  if (v.length < 3 || v[v.length - 1].g - v[0].g < 7) return null;
  const n = v.length;
  const mx = v.reduce((s, p) => s + p.g, 0) / n;
  const my = v.reduce((s, p) => s + p.kg, 0) / n;
  const num = v.reduce((s, p) => s + (p.g - mx) * (p.kg - my), 0);
  const den = v.reduce((s, p) => s + (p.g - mx) ** 2, 0);
  return { kgPerWeek: (num / den) * 7, n, giorni };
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
  return Math.max(0, giornoDi(oggi) - giornoDi(series[series.length - 1].t));
}

/** Testo del promemoria se l'ultima pesata è più vecchia di `soglia` giorni (o non ce n'è nessuna), altrimenti null. */
export function weighInReminder(series, oggi = Date.now(), soglia = 3) {
  const giorni = daysSinceLastWeighIn(series, oggi);
  if (giorni === null) return 'Nessuna pesata registrata: pesati domattina, a digiuno, e registra il peso in Biometria.';
  if (giorni <= soglia) return null;
  return `Ultima pesata ${giorni} giorni fa: pesati domattina, a digiuno. Senza pesate non si vede se il piano funziona.`;
}
