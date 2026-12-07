import { UI_TEXT } from '../config/uiText.js';

function parseAndFormatDate(dateStr) {
  if (typeof dateStr !== 'string' || !dateStr) return null;
  const parts = dateStr.split('/');
  if (parts.length !== 3) return null;
  let [day, month, year] = parts;
  day = day.padStart(2, '0');
  month = month.padStart(2, '0');
  const iso = `${year}-${month}-${day}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

function parseAndFormatNumber(numStr) {
  if (typeof numStr !== 'string' || !numStr) return null;
  return parseFloat(numStr.replace(',', '.'));
}

const MASCHIO = new Set(['maschio', 'uomo', 'm']);
const FEMMINA = new Set(['femmina', 'donna', 'f']);

// 'male' / 'female' se il testo lo dice senza ambiguità, altrimenti null: meglio nessun sesso (BMR non calcolato)
// che uno inventato, perché il sesso cambia il BMR di 166 kcal.
function parseGender(text) {
  const words = text.toLowerCase().split(/[^a-zà-ú]+/).filter(Boolean);
  const male = words.some(w => MASCHIO.has(w));
  const female = words.some(w => FEMMINA.has(w));
  if (male === female) return null;
  return male ? 'male' : 'female';
}

// Altezza in cm dal testo della riga; accetta anche i metri ('1,75 m'). null se non c'è un numero.
function parseHeight(text) {
  const number = parseAndFormatNumber((text.match(/\d+(?:[.,]\d+)?/) || [])[0]);
  if (!Number.isFinite(number) || number <= 0) return null;
  return Math.round(number < 3 ? number * 100 : number);
}

function parseUserProfile(lines) {
  const profile = {};
  lines.forEach(line => {
    const lowerLine = line.toLowerCase();
    if (lowerLine.startsWith('sesso')) {
      const gender = parseGender(line.slice('sesso'.length));
      if (gender) profile.gender = gender;
    } else if (lowerLine.startsWith('data di nascita')) {
      const dateStr = line.trim().split(/\s+/).pop();
      profile.dateOfBirth = parseAndFormatDate(dateStr);
    } else if (lowerLine.startsWith('statura')) {
      const height = parseHeight(line.slice('statura'.length));
      if (height) profile.height = height;
    } else if (lowerLine.startsWith('nome ')) {
      profile.firstName = line.substring(line.indexOf(' ')).trim();
    } else if (lowerLine.startsWith('cognome ')) {
      profile.lastName = line.substring(line.indexOf(' ')).trim();
    }
  });
  return profile;
}

export function parseBiometricsCSV(csvText) {
  const lines = csvText.trim().split(/\r?\n/);
  
  const dataStartIndex = lines.findIndex(line => line.trim().toLowerCase().startsWith('data;ora;kg'));
  
  if (dataStartIndex === -1) {
    throw new Error(UI_TEXT.IMPORT_ERROR_FORMAT);
  }

  const profileLines = lines.slice(0, dataStartIndex);
  const userProfile = parseUserProfile(profileLines);

  const headers = lines[dataStartIndex].trim().split(';').map(h => h.toLowerCase());
  const dataLines = lines.slice(dataStartIndex + 1);

  const headerMapping = {
    'data': 'date',
    'kg': 'weight',
    'imc': 'bmi',
    'massa grassa': 'fatPercentage',
    'acqua': 'water',
    'muscoli': 'muscleMass',
  };
  
  const tempEntries = new Map();

  dataLines.forEach(line => {
    const values = line.trim().split(';');
    if (values.length < headers.length) return;

    const entry = {};
    let isValid = false;

    headers.forEach((header, index) => {
      const mappedKey = headerMapping[header];
      if (mappedKey) {
        let value = values[index];
        if (mappedKey === 'date') {
          value = parseAndFormatDate(value);
          if (value) isValid = true;
        } else {
          value = parseAndFormatNumber(value);
        }
        entry[mappedKey] = value;
      }
    });

    if (isValid) {
      if (entry.weight && entry.fatPercentage) {
        entry.fatMass = parseFloat(((entry.weight * entry.fatPercentage) / 100).toFixed(1));
      }
      tempEntries.set(entry.date, entry);
    }
  });

  return {
    userProfile,
    entries: Array.from(tempEntries.values())
  };
}
