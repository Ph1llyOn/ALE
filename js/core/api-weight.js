// Peso settimanale di Alessia. Privato di default; Phill lo legge solo se Alessia condivide la categoria "weight" (decide il database).
import { sb } from './supabase.js';
import { fail, AppError } from './api-base.js';
import { weekStart, validateWeight } from '../data/weight-util.js';

const COLS = 'id, measured_on, weight_kg, week_start, updated_at';

export async function listWeights(ownerId, { limit = 60 } = {}) {
  const { data, error } = await sb.from('weight_records').select(COLS).eq('owner_id', ownerId).order('week_start', { ascending: false }).limit(limit);
  if (error) fail(error);
  return data;
}

/** Una misura a settimana: se esiste già per quella settimana la si corregge, altrimenti si inserisce. */
export async function saveWeight(ownerId, { kg, day }, today) {
  const problem = validateWeight({ kg, day }, today);
  if (problem) throw new AppError(problem);
  const { data: existing, error: e1 } = await sb.from('weight_records').select('id').eq('owner_id', ownerId).eq('week_start', weekStart(day)).maybeSingle();
  if (e1) fail(e1);
  if (existing) {
    const { data, error } = await sb.from('weight_records').update({ measured_on: day, weight_kg: kg }).eq('id', existing.id).select(COLS).single();
    if (error) fail(error);
    return { record: data, updated: true };
  }
  const { data, error } = await sb.from('weight_records').insert({ owner_id: ownerId, measured_on: day, weight_kg: kg }).select(COLS).single();
  if (error) fail(error);
  return { record: data, updated: false };
}

export async function deleteWeight(id) {
  const { error } = await sb.from('weight_records').delete().eq('id', id);
  if (error) fail(error);
}

/** Lato Phill: la RLS restituisce righe vuote se la categoria non è condivisa. */
export async function sharedWeights(ownerId, limit = 12) {
  const { data, error } = await sb.from('weight_records').select(COLS).eq('owner_id', ownerId).order('week_start', { ascending: false }).limit(limit);
  if (error) fail(error);
  return data;
}
