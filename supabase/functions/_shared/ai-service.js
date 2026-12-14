// Servizio AI lato server: carica SOLO i dati autorizzati, applica consensi e limiti, chiama Claude (se la chiave c'è),
// registra ogni generazione. Riceve il client Supabase con service role come argomento: nessuna dipendenza npm qui.
import { buildContext, runGeneration, fallbackFor, KINDS, SYSTEM_PROMPT, titlePrompt, validateTitle } from './ai-core.js';
import { aiConfigured, makeCallModel } from './llm.js';
export { aiConfigured };

export const DAILY_LIMIT = 12;   // generazioni (compresi i tentativi scartati) per persona nelle ultime 24 ore

const TZ = 'Europe/Rome';
export const romeDay = (d = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(d);
export const romeHour = (d = new Date()) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(d));
export const romeHM = (d = new Date()) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
const daysAgo = (n, d = new Date()) => romeDay(new Date(d.getTime() - n * 864e5));


/** Legge dal database SOLO ciò che le preferenze consentono. Restituisce { profile, prefs, ctx }. */
export async function loadAiContext(sb, userId, now = new Date()) {
  const [{ data: profile }, { data: prefs }, { data: settings }] = await Promise.all([
    sb.from('profiles').select('id, role, display_name').eq('id', userId).maybeSingle(),
    sb.from('ai_preferences').select('*').eq('user_id', userId).maybeSingle(),
    sb.from('user_settings').select('spaces, limitations, professional_notes, prefers_no_equipment, fitness_level, session_minutes, avoid_flags, preferences').eq('user_id', userId).maybeSingle(),
  ]);
  if (!profile) return { profile: null, prefs: null, ctx: null };
  const consents = {
    use_equipment: Boolean(prefs?.ai_enabled && prefs.use_equipment), use_wellbeing: Boolean(prefs?.ai_enabled && prefs.use_wellbeing),
    use_journal: Boolean(prefs?.ai_enabled && prefs.use_journal), reminders_enabled: Boolean(prefs?.ai_enabled && prefs.reminders_enabled),
  };
  const from7 = daysAgo(7, now); const from30 = daysAgo(30, now);
  const [eq, wb, jr, sessions, habitLogs, goals, wbCount, hist, fbk, recent] = await Promise.all([
    consents.use_equipment ? sb.from('equipment').select('name, avoid').eq('owner_id', userId) : { data: [] },
    consents.use_wellbeing ? sb.from('wellbeing_logs').select('day, mood, energy').eq('owner_id', userId).gte('day', from7).order('day') : { data: [] },
    consents.use_journal ? sb.from('journal_entries').select('title, body, created_at').eq('owner_id', userId).order('created_at', { ascending: false }).limit(3) : { data: [] },
    sb.from('workout_sessions').select('id', { count: 'exact', head: true }).eq('owner_id', userId).eq('status', 'completed').gte('started_at', `${from7}T00:00:00Z`),
    sb.from('habit_logs').select('day').eq('owner_id', userId).eq('done', true).gte('day', from7),
    sb.from('goals').select('id', { count: 'exact', head: true }).eq('owner_id', userId).eq('status', 'done').gte('completed_at', `${from30}T00:00:00Z`),
    sb.from('wellbeing_logs').select('id', { count: 'exact', head: true }).eq('owner_id', userId).gte('day', from7),
    // storico e feedback servono SOLO alle regole deterministiche del server (adattamento, recupero, dolore): non finiscono mai nel testo per il modello
    sb.from('workout_sessions').select('started_at, plan, session_exercise_progress(exercise_key, sets_done)').eq('owner_id', userId).in('status', ['completed', 'stopped']).gte('started_at', `${daysAgo(90, now)}T00:00:00Z`).limit(200),
    sb.from('exercise_feedback').select('exercise_key, rating, created_at').eq('owner_id', userId).gte('created_at', `${daysAgo(90, now)}T00:00:00Z`),
    // gli ultimi pensieri già scritti per lei (testi nostri): servono a non ripeterli
    sb.from('ai_generations').select('output').eq('user_id', userId).eq('kind', 'daily').eq('status', 'ok').order('created_at', { ascending: false }).limit(6),
  ]);
  const recentDaily = (recent.data ?? []).map((r) => r.output?.value).filter((v) => v?.text).map((v) => ({ title: v.title, text: v.text }));
  const history = [];
  for (const row of hist.data ?? []) {
    const items = new Map((row.plan?.items ?? []).map((i) => [i.exercise_key, i]));
    for (const p of row.session_exercise_progress ?? []) {
      if (!p.exercise_key || !(p.sets_done > 0)) continue;
      const it = items.get(p.exercise_key);
      history.push({ day: romeDay(new Date(row.started_at)), key: p.exercise_key, setsDone: p.sets_done, seconds: it?.mode === 'time' ? it.seconds * p.sets_done : null });
    }
  }
  const feedback = (fbk.data ?? []).map((f) => ({ key: f.exercise_key, rating: f.rating, day: romeDay(new Date(f.created_at)) }));
  const ctx = buildContext({
    firstName: profile.display_name, hour: romeHour(now), today: romeDay(now), consents, recentDaily,
    equipment: eq.data ?? [], wellbeing: wb.data ?? [], journal: jr.data ?? [],
    professionalNotes: settings?.professional_notes, spaces: settings?.spaces, limitations: settings?.limitations, prefersNoEquipment: settings?.prefers_no_equipment,
    training: { level: settings?.fitness_level, minutes: settings?.session_minutes, avoidFlags: settings?.avoid_flags ?? [], prefs: settings?.preferences ?? {}, history, feedback, today: romeDay(now), seed: now.getDate() + now.getMonth() * 31 },
    stats: { sessions7: sessions.count ?? 0, habitDays7: new Set((habitLogs.data ?? []).map((l) => l.day)).size, goalsDone30: goals.count ?? 0, wellbeingDays7: wbCount.count ?? 0 },
  });
  return { profile, prefs, ctx };
}

const shape = (kind, source, value, state) => ({ ok: true, kind, source, ...(state ? { state } : {}), ...value });

/**
 * Genera (o restituisce quella già fatta oggi, per la motivazione) un contenuto per l'utente.
 * Errori "attesi" come { ok:false, error }: ai_disabled | rate_limited | wrong_role | no_profile.
 */
export async function generateFor(sb, { userId, kind, env, now = new Date(), callModelImpl = null }) {
  if (!KINDS.includes(kind)) return { ok: false, error: 'bad_kind' };
  const { profile, prefs, ctx } = await loadAiContext(sb, userId, now);
  if (!profile) return { ok: false, error: 'no_profile' };
  if (profile.role !== 'alessia') return { ok: false, error: 'wrong_role' };
  if (!prefs?.ai_enabled) return { ok: false, error: 'ai_disabled' };

  const day = romeDay(now);
  const moodNow = ctx.mood?.state ?? 'neutro';
  const journalNow = ctx.journal_sig ?? null;
  let revising = null;
  if (kind === 'daily') {
    const { data: cached } = await sb.from('ai_generations').select('id, output, created_at').eq('user_id', userId).eq('kind', 'daily').eq('for_day', day).eq('status', 'ok').maybeSingle();
    if (cached?.output?.value) {
      // Un solo pensiero al giorno. Si riscrive UNA volta sola se nel frattempo Alessia ha indicato come sta (lo stato è cambiato)
      // oppure se il primo era di ripiego perché il modello non rispondeva (e sono passati 30 minuti): mai di più, niente richieste inutili.
      const stateChanged = (cached.output.state ?? 'neutro') !== moodNow;
      // una voce di diario nuova (con il consenso) conta come un cambio: stessa unica riscrittura al giorno, nessuna richiesta in più
      const journalChanged = journalNow !== null && journalNow !== (cached.output.journal ?? null);
      const staleFallback = cached.output.source === 'fallback' && aiConfigured(env) && now.getTime() - new Date(cached.created_at).getTime() > 30 * 60_000;
      if (cached.output.revised || !(stateChanged || journalChanged || staleFallback)) return shape('daily', cached.output.source, cached.output.value, cached.output.state ?? 'neutro');
      revising = cached;
    }
  }
  const since = new Date(now.getTime() - 864e5).toISOString();
  const { count } = await sb.from('ai_generations').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', since);
  if ((count ?? 0) >= DAILY_LIMIT) return { ok: false, error: 'rate_limited' };

  let result;
  const callModel = callModelImpl ?? makeCallModel(env);
  if (callModel) result = await runGeneration({ kind, ctx, callModel, now });
  else result = { source: 'fallback', value: fallbackFor(kind, ctx, now), rejections: [{ stage: 'not_configured', reason: 'nessuna chiave AI impostata' }] };

  // archivio: i tentativi scartati senza il testo, quello finale con il testo
  for (const r of result.rejections.slice(0, 3)) {
    await sb.from('ai_generations').insert({ user_id: userId, kind, status: 'rejected', output: { stage: r.stage, reason: r.reason } });
  }
  const output = { source: result.source, value: result.value, ...(kind === 'daily' ? { state: moodNow, journal: journalNow, revised: Boolean(revising) } : {}) };
  if (revising) {
    await sb.from('ai_generations').update({ output }).eq('id', revising.id);
    return shape('daily', result.source, result.value, moodNow);
  }
  const { error } = await sb.from('ai_generations').insert({ user_id: userId, kind, status: 'ok', output, for_day: kind === 'daily' ? day : null });
  if (error && error.code === '23505') {   // corsa con un'altra richiesta: vince la prima
    const { data: again } = await sb.from('ai_generations').select('output').eq('user_id', userId).eq('kind', 'daily').eq('for_day', day).eq('status', 'ok').maybeSingle();
    if (again?.output?.value) return shape('daily', again.output.source, again.output.value, again.output.state ?? 'neutro');
  }
  return shape(kind, result.source, result.value, kind === 'daily' ? moodNow : null);
}

export const TITLE_LIMIT = 30;   // titoli per persona nelle ultime 24 ore

/**
 * Titolo breve di una voce di diario. Richiede AI attiva E il consenso a usare le voci del diario (stesso consenso che già autorizza
 * l'invio di estratti). Legge la voce dal database (mai dal client), registra solo il fatto (senza testo). Se il modello fallisce
 * restituisce { ok:true, source:'fallback', title:null }: il client userà il titolo ricavato sul dispositivo.
 */
export async function titleFor(sb, { userId, entryId, env, now = new Date(), callModelImpl = null }) {
  const [{ data: profile }, { data: prefs }] = await Promise.all([
    sb.from('profiles').select('role').eq('id', userId).maybeSingle(),
    sb.from('ai_preferences').select('ai_enabled, use_journal').eq('user_id', userId).maybeSingle(),
  ]);
  if (!profile) return { ok: false, error: 'no_profile' };
  if (profile.role !== 'alessia') return { ok: false, error: 'wrong_role' };
  if (!(prefs?.ai_enabled && prefs.use_journal)) return { ok: false, error: 'ai_disabled' };
  if (typeof entryId !== 'string' || !/^[0-9a-f-]{36}$/i.test(entryId)) return { ok: false, error: 'bad_kind' };
  const { data: entry } = await sb.from('journal_entries').select('body').eq('id', entryId).eq('owner_id', userId).maybeSingle();
  if (!entry) return { ok: false, error: 'no_profile' };
  const since = new Date(now.getTime() - 864e5).toISOString();
  const { count } = await sb.from('ai_generations').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('kind', 'journal_title').gte('created_at', since);
  if ((count ?? 0) >= TITLE_LIMIT) return { ok: false, error: 'rate_limited' };
  const callModel = callModelImpl ?? makeCallModel(env);
  let title = null;
  if (callModel) {
    try { title = validateTitle(await callModel({ system: SYSTEM_PROMPT, user: titlePrompt(entry.body) })); } catch { title = null; }
  }
  await sb.from('ai_generations').insert({ user_id: userId, kind: 'journal_title', status: title ? 'ok' : 'rejected', output: { source: title ? 'ai' : 'fallback' } });
  return { ok: true, source: title ? 'ai' : 'fallback', title };
}

export const ERROR_STATUS = { ai_disabled: 403, rate_limited: 429, wrong_role: 403, no_profile: 404, bad_kind: 400 };
