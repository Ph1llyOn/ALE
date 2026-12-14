// Peso settimanale: funzioni pure (nessun obiettivo, nessun BMI, nessun giudizio: solo i numeri che Alessia sceglie di segnare).
export const MIN_KG = 25;
export const MAX_KG = 300;

const pad = (n) => String(n).padStart(2, '0');
const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromKey = (k) => new Date(`${k}T12:00:00`);

/** Lunedì della settimana (ISO) che contiene il giorno `YYYY-MM-DD`. */
export function weekStart(day) {
  const d = fromKey(day);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return toKey(d);
}

/** Le ultime `n` settimane (lunedì), dalla più vecchia alla corrente. */
export function lastWeeks(today, n = 12) {
  const out = []; const d = fromKey(weekStart(today));
  for (let i = n - 1; i >= 0; i--) { const x = new Date(d); x.setDate(x.getDate() - 7 * i); out.push(toKey(x)); }
  return out;
}

/** Valori allineati alle settimane (null se manca la misura). */
export function alignWeekly(records, weeks) {
  const by = new Map(records.map((r) => [r.week_start, Number(r.weight_kg)]));
  return weeks.map((w) => by.get(w) ?? null);
}

/** Accetta "58,4" e "58.4"; restituisce un numero con un decimale oppure null. */
export function parseKg(text) {
  const t = String(text ?? '').trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const n = Math.round(Number(t) * 10) / 10;
  return Number.isFinite(n) ? n : null;
}

export function validateWeight({ kg, day }, today) {
  if (kg == null) return `Scrivi il peso in kg, per esempio 58,4 (tra ${MIN_KG} e ${MAX_KG}).`;
  if (kg < MIN_KG || kg > MAX_KG) return `Il peso deve essere tra ${MIN_KG} e ${MAX_KG} kg.`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day ?? ''))) return 'Scegli un giorno valido.';
  if (day > today) return 'Non puoi segnare un giorno futuro.';
  return null;
}

export const formatKg = (v) => `${Number(v).toFixed(1).replace('.', ',')} kg`;

/**
 * Intervallo del grafico: sempre almeno 6 kg di ampiezza, centrato sui dati, così piccole oscillazioni
 * (normalissime) non sembrano grandi salti.
 */
export function chartRange(values) {
  const v = values.filter((x) => x != null);
  if (!v.length) return { min: 0, max: 1 };
  const lo = Math.min(...v); const hi = Math.max(...v);
  const span = Math.max(6, hi - lo + 2);
  const mid = (lo + hi) / 2;
  return { min: mid - span / 2, max: mid + span / 2 };
}
