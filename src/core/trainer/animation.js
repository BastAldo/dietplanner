import { getWorkoutState, updateState } from './state.js';
import { log } from '../../utils/logger.js';

// Il tempo si misura con l'orologio (performance.now), non con i frame: a schermo spento o con l'app in background
// requestAnimationFrame si ferma, mentre il timer di sicurezza continua (il browser lo rallenta, non lo ferma).
// I frame servono solo a far scorrere l'anello in modo fluido quando la pagina è visibile.
const INTERVALLO_SICUREZZA_MS = 250;

let animationFrameId = null;
let safetyTimerId = null;
let currentAnimationPromiseResolver = null;

function cancelTimers() {
  if (animationFrameId !== null) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
    log('Trainer-Animation', 'Animation frame cancelled.');
  }
  if (safetyTimerId !== null) {
    clearInterval(safetyTimerId);
    safetyTimerId = null;
  }
}

/**
 * The specialized "Animator" function.
 * Its only job is to run a timer for a given duration and update the UI,
 * while correctly handling pause and resume.
 * @param {number} durationMs - The total duration of the animation.
 * @returns {Promise<void>}
 */
export function runTimerAnimation(durationMs) {
  // Un solo timer alla volta: uno ancora attivo viene chiuso (e la sua promise risolta) prima di crearne un altro.
  stopAllAnimations();
  updateState({ phaseTimeElapsed: 0, lastTimerDuration: 0 });

  // Durata assente o non numerica: con NaN `elapsed >= durationMs` non sarebbe mai vero e la fase non finirebbe.
  if (!(durationMs > 0)) return Promise.resolve();

  return new Promise(resolve => {
    currentAnimationPromiseResolver = resolve;
    let lastNow = performance.now();
    let elapsed = 0;

    function tick() {
      // Timer fermato o sostituito da un altro: questo tick non deve toccare né lo stato né la promise del nuovo.
      if (currentAnimationPromiseResolver !== resolve) return;

      // Hard stop for termination
      if (getWorkoutState().status === 'finished') {
        stopAllAnimations();
        return;
      }

      const now = performance.now();

      // Handle Pause State
      if (getWorkoutState().status === 'paused') {
        lastNow = now; // Il tempo in pausa non conta
        scheduleFrame();
        return;
      }

      elapsed += now - lastNow;
      lastNow = now;

      if (elapsed >= durationMs) {
        updateState({ phaseTimeElapsed: durationMs, lastTimerDuration: durationMs });
        cancelTimers();
        currentAnimationPromiseResolver = null;
        resolve();
      } else {
        updateState({ phaseTimeElapsed: elapsed, lastTimerDuration: elapsed });
        document.dispatchEvent(new CustomEvent('workoutStateChange'));
        scheduleFrame();
      }
    }

    // Un solo frame in attesa alla volta: se la pagina è nascosta resta in sospeso e il timer di sicurezza fa avanzare il tempo.
    function scheduleFrame() {
      if (animationFrameId === null) {
        animationFrameId = requestAnimationFrame(() => {
          animationFrameId = null;
          tick();
        });
      }
    }

    scheduleFrame();
    safetyTimerId = setInterval(tick, INTERVALLO_SICUREZZA_MS);
    log('Trainer-Animation', `Animation started for ${durationMs}ms.`);
  });
}

/**
 * Stops any currently active animation frame loop and resolves its promise.
 * This is a hard stop, used for workout termination.
 */
export function stopAllAnimations() {
  cancelTimers();
  if (currentAnimationPromiseResolver) {
    log('Trainer-Animation', 'Resolving pending animation promise for termination.');
    currentAnimationPromiseResolver();
    currentAnimationPromiseResolver = null;
  }
}

// --- Schermo acceso durante l'allenamento ---
// Con lo schermo spento il telefono sospende la pagina e le voci si fermano: finché l'allenamento è in corso si chiede
// al browser di tenerlo acceso (Screen Wake Lock). Il browser rilascia il blocco da solo quando la pagina viene
// nascosta, perciò lo si richiede di nuovo quando torna visibile.
let schermoRichiesto = false;
let richiestaInCorso = false;
let wakeLock = null;
let ascoltaVisibilita = false;

async function richiediWakeLock() {
  const api = globalThis.navigator?.wakeLock;
  if (!schermoRichiesto || wakeLock || richiestaInCorso || !api) return;
  richiestaInCorso = true;
  try {
    const sentinella = await api.request('screen');
    if (!schermoRichiesto) {
      sentinella.release().catch(() => {}); // rilasciato mentre si aspettava la risposta
    } else {
      wakeLock = sentinella;
      sentinella.addEventListener?.('release', () => { if (wakeLock === sentinella) wakeLock = null; });
    }
  } catch (e) {
    log('Trainer-Animation', 'Wake Lock non concesso (batteria scarica o pagina nascosta): si prosegue senza.', e);
  } finally {
    richiestaInCorso = false;
  }
}

export function mantieniSchermoAcceso() {
  schermoRichiesto = true;
  if (!ascoltaVisibilita && typeof document !== 'undefined') {
    ascoltaVisibilita = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') richiediWakeLock();
    });
  }
  return richiediWakeLock();
}

export function rilasciaSchermo() {
  schermoRichiesto = false;
  const sentinella = wakeLock;
  wakeLock = null;
  if (sentinella) sentinella.release().catch(() => {});
}
