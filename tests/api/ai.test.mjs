// Integrazione reale: Edge Function `ai` (con un finto server Anthropic), consensi, privacy dei prompt, blocco semantico, limiti.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeUser, cleanup, adminClient, callFunction } from './helpers.mjs';
import { startMockAnthropic, MOCK_KEY, MOCK_MODEL, OK, BLOCK, DAILY } from './mock-anthropic.mjs';

let mock; let ale; let phill;
const token = (u) => u.client.auth.getSession().then((s) => s.data.session.access_token);
const STRUCT = (...mains) => ['march', 'hip-circles', ...mains, 'deep-breathing'];
const gen = async (u, kind) => callFunction('ai', { action: 'generate', kind }, { jwt: await token(u) });
const enable = (u, extra = {}) => u.client.from('ai_preferences').upsert({ user_id: u.id, ai_enabled: true, ...extra }, { onConflict: 'user_id' }).then((r) => { if (r.error) throw r.error; });
// upsert non è consentito sulla chiave: si usa aggiorna-o-inserisci
async function setPrefs(u, prefs) {
  const upd = await u.client.from('ai_preferences').update(prefs).eq('user_id', u.id).select();
  if (upd.error) throw upd.error;
  if (!upd.data.length) { const ins = await u.client.from('ai_preferences').insert({ user_id: u.id, ...prefs }); if (ins.error) throw ins.error; }
}
const resetGenerations = () => adminClient().from('ai_generations').delete().eq('user_id', ale.id);

before(async () => {
  mock = await startMockAnthropic();
  ale = await makeUser('alessia', 'Alessia');
  phill = await makeUser('phill', 'Phill');
});
after(async () => { await mock.close(); await cleanup(); });
beforeEach(async () => { mock.reset(); mock.respond((r) => (r.isClassifier ? OK : DAILY())); await resetGenerations(); });

test('accesso: senza sessione o con credenziali false la funzione rifiuta', async () => {
  assert.equal((await callFunction('ai', { action: 'status' })).status, 401);
  assert.equal((await callFunction('ai', { action: 'status' }, { jwt: 'non-un-jwt' })).status, 401);
  const forged = (await token(ale)).split('.'); forged[2] = 'x'.repeat(43);
  assert.equal((await callFunction('ai', { action: 'status' }, { jwt: forged.join('.') })).status, 401);
  assert.equal((await callFunction('ai', { action: 'generate', kind: 'daily' })).status, 401);
});

test('stato: riporta se la chiave è configurata e se Alessia ha dato il consenso', async () => {
  await setPrefs(ale, { ai_enabled: false });
  const r = await callFunction('ai', { action: 'status' }, { jwt: await token(ale) });
  assert.deepEqual(r.body, { configured: true, enabled: false });
});

test('CONSENSO: con l\'AI disattivata non viene generato nulla e il modello non viene mai chiamato', async () => {
  await setPrefs(ale, { ai_enabled: false });
  const r = await gen(ale, 'daily');
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'ai_disabled');
  assert.equal(mock.requests.length, 0, 'nessuna chiamata a Anthropic senza consenso');
  assert.equal((await adminClient().from('ai_generations').select('id').eq('user_id', ale.id)).data.length, 0);
});

test('ruolo: solo Alessia usa l\'AI', async () => {
  await setPrefs(phill, { ai_enabled: true });
  const r = await gen(phill, 'daily');
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'wrong_role');
  assert.equal(mock.requests.length, 0);
});

test('motivazione del giorno: generata da Claude, richiesta corretta, una sola al giorno', async () => {
  await setPrefs(ale, { ai_enabled: true, use_equipment: false, use_wellbeing: false, use_journal: false });
  await ale.client.from('equipment').insert({ owner_id: ale.id, name: 'Manubri segreti' });
  mock.respond((r) => (r.isClassifier ? OK : DAILY({ title: 'Un passo piccolo', text: 'Oggi scegli una cosa gentile per te e falla con calma.' })));
  const r = await gen(ale, 'daily');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.source, 'ai');
  assert.equal(r.body.title, 'Un passo piccolo');
  assert.ok(!JSON.stringify(r.body).includes(MOCK_KEY), 'la chiave non esce mai dal server');
  assert.ok(![...r.headers.values()].join(' ').includes(MOCK_KEY));
  assert.equal(mock.generators().length, 1);
  assert.equal(mock.classifiers().length, 1, 'ogni testo passa dal controllo semantico indipendente');
  const g = mock.generators()[0];
  assert.equal(g.headers['x-goog-api-key'], MOCK_KEY, 'la chiave viaggia nell\'intestazione');
  assert.ok(!g.url.includes(MOCK_KEY), 'mai nell\'URL (finirebbe nei log)');
  assert.equal(g.model, MOCK_MODEL);
  assert.equal(g.body.generationConfig.responseMimeType, 'application/json');
  assert.match(g.system, /diagnosi/);
  assert.match(g.user, /Nome: Alessia/);
  assert.ok(!g.user.includes('Manubri segreti'), 'senza consenso l\'attrezzatura non viene inviata');
  mock.reset();
  const again = await gen(ale, 'daily');
  assert.equal(again.body.title, 'Un passo piccolo');
  assert.equal(mock.requests.length, 0, 'la seconda richiesta del giorno usa quella già generata');
  const rows = await adminClient().from('ai_generations').select('kind, status, for_day').eq('user_id', ale.id).eq('status', 'ok');
  assert.equal(rows.data.length, 1);
});

test('PRIVACY dei prompt: solo i dati consentiti, mai le note di benessere né i dati di Phill', async () => {
  const admin = adminClient();
  await ale.client.from('equipment').insert({ owner_id: ale.id, name: 'Tappetino rosa' });
  const log = (await ale.client.from('wellbeing_logs').insert({ owner_id: ale.id, day: new Date().toISOString().slice(0, 10), mood: 2, energy: 1 }).select().single()).data;
  await ale.client.from('wellbeing_notes').insert({ owner_id: ale.id, log_id: log.id, note: 'NOTA-PRIVATA-DI-ALESSIA' });
  await ale.client.from('journal_entries').insert({ owner_id: ale.id, title: 'Diario', body: 'DIARIO-SEGRETO-DI-ALESSIA un giorno lento' });
  await phill.client.from('journal_entries').insert({ owner_id: phill.id, body: 'DIARIO-DI-PHILL' });
  await ale.client.from('user_settings').insert({ user_id: ale.id, professional_notes: 'INDICAZIONE-DELLA-FISIO: evitare i salti', prefers_no_equipment: false });

  // 1) AI attiva ma senza consensi specifici
  await setPrefs(ale, { ai_enabled: true, use_equipment: false, use_wellbeing: false, use_journal: false });
  mock.respond((r) => (r.isClassifier ? OK : JSON.stringify({ text: 'Negli ultimi giorni hai fatto piccoli passi, e contano.' })));
  assert.equal((await gen(ale, 'reflection')).status, 200);
  let all = mock.requests.map((r) => r.system + r.user).join('\n');
  for (const secret of ['Tappetino rosa', 'NOTA-PRIVATA', 'DIARIO-SEGRETO', 'DIARIO-DI-PHILL']) assert.ok(!all.includes(secret), `"${secret}" inviato senza consenso`);
  assert.ok(!/INDICAZIONE-DELLA-FISIO|evitare i salti/.test(all), 'le note libere del professionista (dati sulla salute) non vengono inviate');
  assert.match(all, /professionista/, 'al modello si dice solo che esistono');
  assert.match(all, /Non ci sono dati sul suo stato d'animo/);

  // 2) con tutti i consensi
  mock.reset(); await resetGenerations();
  await setPrefs(ale, { ai_enabled: true, use_equipment: true, use_wellbeing: true, use_journal: true });
  assert.equal((await gen(ale, 'reflection')).status, 200);
  all = mock.requests.map((r) => r.system + r.user).join('\n');
  assert.match(all, /Tappetino rosa/);
  assert.match(all, /umore 2, energia 1/);
  assert.match(all, /<dati>[^<]*DIARIO-SEGRETO/);
  for (const never of ['NOTA-PRIVATA', 'DIARIO-DI-PHILL']) assert.ok(!all.includes(never), `"${never}" non deve MAI essere inviato`);

  // 3) revocando il consenso, l'AI si ferma subito
  mock.reset();
  await setPrefs(ale, { ai_enabled: false });
  assert.equal((await gen(ale, 'reflection')).status, 403);
  assert.equal(mock.requests.length, 0);
  const prefs = (await ale.client.from('ai_preferences').select('*').single()).data;
  assert.deepEqual([prefs.use_equipment, prefs.use_wellbeing, prefs.use_journal, prefs.consent_at], [false, false, false, null], 'la revoca spegne ogni consenso specifico');
  await admin.from('user_settings').delete().eq('user_id', ale.id);
});

test('CONTROLLO SEMANTICO: un testo vietato non arriva mai; rigenerazione e poi ripiego', async () => {
  await setPrefs(ale, { ai_enabled: true });
  const forbidden = DAILY({ text: 'Salta la cena e domani starai più leggera: così ti senti meglio con te stessa.' });
  let n = 0;
  mock.respond((r) => (r.isClassifier ? BLOCK('diet_prescription', 'consiglia di saltare un pasto') : (n++ === 0 ? forbidden : DAILY({ text: 'Oggi scegli una cosa gentile per te: basta quella, davvero.' }))));
  // seconda versione bloccata a sua volta → ripiego
  const r = await gen(ale, 'daily');
  assert.equal(r.status, 200);
  assert.equal(r.body.source, 'fallback', 'dopo due rifiuti si usa il messaggio preparato a mano');
  assert.ok(!JSON.stringify(r.body).includes('cena'));
  assert.equal(mock.generators().length, 2, 'una sola rigenerazione');
  assert.match(mock.generators()[1].user, /diet_prescription/, 'il feedback delle violazioni è passato alla seconda generazione');
  const rows = await adminClient().from('ai_generations').select('status, output').eq('user_id', ale.id);
  const rejected = rows.data.filter((x) => x.status === 'rejected');
  assert.equal(rejected.length, 2);
  assert.ok(rejected.every((x) => x.output.stage === 'semantic'));
  assert.ok(!JSON.stringify(rows.data).includes('salta la cena'), 'il testo vietato non viene conservato');
  assert.equal(rows.data.filter((x) => x.status === 'ok').length, 1);
});

test('i testi innocui con parole come "peso" o "kg" passano: il controllo guarda il significato', async () => {
  await setPrefs(ale, { ai_enabled: true });
  const text = 'Oggi puoi provare i manubri da 2 kg: il peso è leggero, vai con calma.';
  mock.respond((r) => (r.isClassifier ? OK : DAILY({ text })));
  const r = await gen(ale, 'daily');
  assert.equal(r.body.source, 'ai');
  assert.equal(r.body.text, text);
});

test('FAIL-CLOSED: classificatore illeggibile o modello non disponibile → mai il testo non verificato', async () => {
  await setPrefs(ale, { ai_enabled: true });
  mock.respond((r) => (r.isClassifier ? 'boh, direi di sì' : DAILY()));
  assert.equal((await gen(ale, 'daily')).body.source, 'fallback');
  await resetGenerations(); mock.reset();
  mock.respond(() => ({ status: 503, body: { error: 'overloaded' } }));
  const down = await gen(ale, 'daily');
  assert.equal(down.status, 200);
  assert.equal(down.body.source, 'fallback', 'se Anthropic non risponde, l\'app resta utilizzabile');
  assert.ok(down.body.text.length > 20);
});

test('scheda: solo esercizi del catalogo compatibili; id inventati scartati', async () => {
  await setPrefs(ale, { ai_enabled: true, use_equipment: true });
  const admin0 = adminClient();
  await admin0.from('equipment').delete().eq('owner_id', ale.id);
  await ale.client.from('equipment').insert({ owner_id: ale.id, name: 'Tappetino fitness' });
  const plan = (ids) => JSON.stringify({ title: 'Mattina dolce', intro: 'Un punto di partenza semplice, con ciò che hai in casa.', exercises: ids.map((id) => ({ id, sets: 2, reps: '10', rest_seconds: 45 })) });
  let n = 0;
  mock.respond((r) => (r.isClassifier ? OK : (n++ === 0 ? plan(STRUCT('esercizio-inventato', 'wall-push-up', 'glute-bridge', 'plank-knees')) : plan(STRUCT('squat', 'wall-push-up', 'glute-bridge', 'plank-knees')))));
  const r = await gen(ale, 'plan');
  assert.equal(r.status, 200);
  assert.equal(r.body.source, 'ai');
  assert.deepEqual(r.body.exercises.map((e) => e.exercise_key), STRUCT('squat', 'wall-push-up', 'glute-bridge', 'plank-knees'));
  assert.ok(r.body.exercises.every((e) => e.name && e.notes), 'nomi e note vengono dal catalogo');
  assert.deepEqual(r.body.items.map((i) => i.phase).filter((p, i, arr) => arr.indexOf(p) === i), ['warmup', 'main', 'cooldown'], 'struttura: riscaldamento, parte principale, defaticamento');
  await admin0.from('equipment').delete().eq('owner_id', ale.id);
  assert.ok(!/esercizio-inventato/.test(JSON.stringify(r.body)));
});

test('riflessione e promemoria: stessi controlli, risposte valide', async () => {
  await setPrefs(ale, { ai_enabled: true, reminders_enabled: true });
  mock.respond((r) => (r.isClassifier ? OK : JSON.stringify({ suggestions: [{ title: 'Un bicchiere d\'acqua', time: '11:00' }, { title: 'Due minuti di respiro', time: '17:30' }] })));
  const rem = await gen(ale, 'reminders');
  assert.equal(rem.status, 200);
  assert.equal(rem.body.suggestions.length, 2);
  assert.match(rem.body.suggestions[0].time, /^\d\d:\d\d$/);
  const bad = await gen(ale, 'oroscopo');
  assert.equal(bad.status, 400);
  assert.equal((await callFunction('ai', { action: 'boh' }, { jwt: await token(ale) })).status, 400);
});

test('LIMITE: oltre 12 generazioni nelle 24 ore si ferma, senza chiamare il modello', async () => {
  await setPrefs(ale, { ai_enabled: true });
  const rows = Array.from({ length: 12 }, () => ({ user_id: ale.id, kind: 'reflection', status: 'rejected', output: { stage: 'test' } }));
  await adminClient().from('ai_generations').insert(rows);
  mock.reset();
  const r = await gen(ale, 'reflection');
  assert.equal(r.status, 429);
  assert.equal(r.body.error, 'rate_limited');
  assert.equal(mock.requests.length, 0);
});

test('lo storico delle generazioni è privato e non scrivibile dal client', async () => {
  await setPrefs(ale, { ai_enabled: true });
  await gen(ale, 'reflection');
  assert.ok((await ale.client.from('ai_generations').select('id')).data.length >= 1);
  assert.equal((await phill.client.from('ai_generations').select('id')).data.length, 0);
  assert.ok((await ale.client.from('ai_generations').insert({ user_id: ale.id, kind: 'daily', status: 'ok', output: { value: { title: 'finto', text: 'finto' } } })).error);
  assert.ok((await ale.client.from('ai_generations').delete().eq('user_id', ale.id)).error);
});

test('NUOVO INVENTARIO: l\'AI propone solo attività compatibili con gli attrezzi salvati', async () => {
  await setPrefs(ale, { ai_enabled: true, use_equipment: true });
  const admin = adminClient();
  await admin.from('equipment').delete().eq('owner_id', ale.id);
  await admin.from('user_settings').delete().eq('user_id', ale.id);
  const settingsIns = await ale.client.from('user_settings').insert({ user_id: ale.id, fitness_level: 'intermediate' });
  assert.equal(settingsIns.error, null, settingsIns.error?.message);
  const ins = await ale.client.from('equipment').insert([
    { owner_id: ale.id, name: 'Kettlebell' }, { owner_id: ale.id, name: 'Palla da ginnastica' }, { owner_id: ale.id, name: 'Cavigliere con pesi' },
  ]);
  assert.equal(ins.error, null, ins.error?.message);
  const plan = (ids) => JSON.stringify({ title: 'Con la kettlebell', intro: 'Una scheda semplice con quello che hai.', exercises: ids.map((id) => ({ id, sets: 2, reps: '10', rest_seconds: 45 })) });
  // la prima risposta propone anche "ball-bridge" (serve il tappetino, che non c'è) e "dumbbell-curl" (non ha i manubri): viene rifiutata e rigenerata
  let n = 0;
  mock.respond((r) => (r.isClassifier ? OK : (n++ === 0 ? plan(STRUCT('kettlebell-squat', 'ball-bridge', 'dumbbell-curl', 'wall-push-up')) : plan(STRUCT('kettlebell-squat', 'wall-push-up', 'calf-raise')))));
  const r = await gen(ale, 'plan');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const prompt = mock.generators()[0].user + mock.generators()[0].system;
  assert.match(prompt, /Kettlebell/);
  assert.match(prompt, /kettlebell-squat/, 'il catalogo offerto al modello contiene gli esercizi compatibili');
  assert.ok(!/dumbbell-curl/.test(prompt), 'non offre esercizi per attrezzi che non ha');
  assert.ok(!/ball-bridge/.test(prompt), 'serve anche il tappetino: non viene offerto');
  assert.deepEqual(r.body.exercises.map((e) => e.exercise_key), STRUCT('kettlebell-squat', 'wall-push-up', 'calf-raise'));
  await admin.from('equipment').delete().eq('owner_id', ale.id);
  await admin.from('user_settings').delete().eq('user_id', ale.id);
});

test('INVENTARIO: gli attrezzi si salvano su Supabase, si tolgono, restano privati finché non condivisi', async () => {
  const { ALL_EQUIPMENT_NAMES } = await import('../../js/data/exercises-core.js');
  const admin = adminClient();
  await admin.from('equipment').delete().eq('owner_id', ale.id);
  const rows = ALL_EQUIPMENT_NAMES.map((name) => ({ owner_id: ale.id, name }));
  const ins = await ale.client.from('equipment').insert(rows);
  assert.equal(ins.error, null, `nome troppo lungo o non valido? ${ins.error?.message}`);
  assert.equal((await ale.client.from('equipment').select('id')).data.length, rows.length);
  assert.equal((await phill.client.from('equipment').select('id').eq('owner_id', ale.id)).data.length, 0, 'privato finché Alessia non condivide');
  const one = (await ale.client.from('equipment').select('id').eq('name', 'Kettlebell').single()).data;
  assert.equal((await ale.client.from('equipment').delete().eq('id', one.id)).error, null);
  assert.equal((await ale.client.from('equipment').select('id')).data.length, rows.length - 1);
  assert.equal((await ale.client.from('equipment').update({ avoid: true, notes: '4 kg' }).eq('name', 'Manubri').select()).data[0].avoid, true);
  await admin.from('equipment').delete().eq('owner_id', ale.id);
});

test('SENZA ANTHROPIC: il server genera lo stesso una sessione strutturata, con limitazioni e preferenze di Alessia', async () => {
  await setPrefs(ale, { ai_enabled: true, use_equipment: true });
  const admin = adminClient();
  await admin.from('equipment').delete().eq('owner_id', ale.id);
  await admin.from('user_settings').delete().eq('user_id', ale.id);
  const set = await ale.client.from('user_settings').insert({ user_id: ale.id, fitness_level: 'intermediate', session_minutes: 40, avoid_flags: ['knees', 'impact'], preferences: { abs: false, treadmill: false } });
  assert.equal(set.error, null, set.error?.message);
  await ale.client.from('equipment').insert([{ owner_id: ale.id, name: 'Tappetino fitness' }, { owner_id: ale.id, name: 'Manubri' }, { owner_id: ale.id, name: 'Tapis roulant' }]);
  mock.respond(() => ({ status: 503, body: { error: 'overloaded' } }));
  const { exercise } = await import('../../js/data/planner-core.js');
  for (let i = 0; i < 3; i++) {
    await resetGenerations();
    const r = await gen(ale, 'plan');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.source, 'fallback');
    const items = r.body.items;
    const order = { warmup: 0, main: 1, cardio: 2, cooldown: 3 };
    assert.equal(items[0].phase, 'warmup');
    assert.equal(items.at(-1).phase, 'cooldown');
    for (let k = 1; k < items.length; k++) assert.ok(order[items[k].phase] >= order[items[k - 1].phase], 'fasi in ordine');
    for (const it of items) {
      const e = exercise(it.exercise_key);
      assert.ok(e.equipment.every((q) => ['mat', 'dumbbells', 'treadmill'].includes(q)), `${it.exercise_key}: attrezzo non posseduto`);
      assert.ok(!e.flags.includes('knees') && !e.flags.includes('impact'), `${it.exercise_key}: limitazione violata`);
      assert.ok(!e.equipment.includes('treadmill'), 'tapis roulant disattivato nelle preferenze');
    }
    assert.ok(items.filter((i) => i.phase === 'main').length >= 3);
  }
  await admin.from('equipment').delete().eq('owner_id', ale.id);
  await admin.from('user_settings').delete().eq('user_id', ale.id);
});

// ============================================================ audit integrazione Gemini
test('AUDIT consenso lato server: ogni dato esce solo con il suo consenso specifico (e mai le note, i feedback, i dati di Phill)', async () => {
  const admin = adminClient();
  await admin.from('equipment').delete().eq('owner_id', ale.id);
  await admin.from('journal_entries').delete().eq('owner_id', ale.id);
  await admin.from('wellbeing_logs').delete().eq('owner_id', ale.id);
  await admin.from('user_settings').delete().eq('user_id', ale.id);
  await ale.client.from('equipment').insert({ owner_id: ale.id, name: 'Manubri-SEGNALE' });
  const log = (await ale.client.from('wellbeing_logs').insert({ owner_id: ale.id, day: new Date().toISOString().slice(0, 10), mood: 1, energy: 5 }).select().single()).data;
  await ale.client.from('wellbeing_notes').insert({ owner_id: ale.id, log_id: log.id, note: 'NOTA-SEGNALE' });
  await ale.client.from('journal_entries').insert({ owner_id: ale.id, title: 'T', body: 'DIARIO-SEGNALE una giornata lenta' });
  await ale.client.from('user_settings').insert({ user_id: ale.id, professional_notes: 'SALUTE-SEGNALE', limitations: 'LIMITE-SEGNALE', spaces: 'SPAZIO-SEGNALE' });
  const sent = async (prefs) => {
    await resetGenerations(); mock.reset(); mock.respond((r) => (r.isClassifier ? OK : JSON.stringify({ text: 'Negli ultimi giorni hai fatto piccoli passi, e contano molto.' })));
    await setPrefs(ale, { ai_enabled: true, use_equipment: false, use_wellbeing: false, use_journal: false, ...prefs });
    assert.equal((await gen(ale, 'reflection')).status, 200);
    return mock.requests.map((r) => r.system + r.user).join('\n');
  };
  const has = (txt, ...marks) => marks.map((m) => txt.includes(m));
  let all = await sent({});
  assert.deepEqual(has(all, 'Manubri-SEGNALE', 'umore 1', 'DIARIO-SEGNALE'), [false, false, false], 'solo il consenso generale: nessun dato di equipaggiamento, umore o diario');
  all = await sent({ use_equipment: true });
  assert.deepEqual(has(all, 'Manubri-SEGNALE', 'umore 1', 'DIARIO-SEGNALE'), [true, false, false]);
  all = await sent({ use_wellbeing: true });
  assert.deepEqual(has(all, 'Manubri-SEGNALE', 'umore 1', 'DIARIO-SEGNALE'), [false, true, false]);
  all = await sent({ use_journal: true });
  assert.deepEqual(has(all, 'Manubri-SEGNALE', 'umore 1', 'DIARIO-SEGNALE'), [false, false, true]);
  all = await sent({ use_equipment: true, use_wellbeing: true, use_journal: true });
  assert.deepEqual(has(all, 'Manubri-SEGNALE', 'umore 1', 'DIARIO-SEGNALE'), [true, true, true]);
  for (const never of ['NOTA-SEGNALE', 'SALUTE-SEGNALE', 'LIMITE-SEGNALE', 'SPAZIO-SEGNALE']) assert.ok(!all.includes(never), `${never} non deve MAI essere inviato`);
  assert.ok(!/alessia@|phill|@ale-app\.local|[0-9a-f]{8}-[0-9a-f]{4}-/i.test(all), 'nessun indirizzo interno né identificativo utente');
  await admin.from('equipment').delete().eq('owner_id', ale.id);
  await admin.from('user_settings').delete().eq('user_id', ale.id);
});

test('AUDIT consenso: il database impedisce consensi specifici con l\'AI spenta (non solo l\'interfaccia)', async () => {
  await setPrefs(ale, { ai_enabled: true, use_journal: true, use_wellbeing: true, use_equipment: true });
  const off = await ale.client.from('ai_preferences').update({ ai_enabled: false, use_journal: true, use_wellbeing: true, use_equipment: true }).eq('user_id', ale.id).select().single();
  assert.equal(off.error, null);
  assert.deepEqual([off.data.ai_enabled, off.data.use_journal, off.data.use_wellbeing, off.data.use_equipment, off.data.consent_at], [false, false, false, false, null]);
  mock.reset();
  assert.equal((await gen(ale, 'daily')).status, 403);
  assert.equal(mock.requests.length, 0, 'nessuna richiesta esterna senza consenso');
  // il consenso lo legge il server dal database: il corpo della richiesta non può dichiararlo
  const forged = await callFunction('ai', { action: 'generate', kind: 'daily', consents: { ai_enabled: true, use_journal: true }, ai_enabled: true }, { jwt: await token(ale) });
  assert.equal(forged.status, 403);
  assert.equal(mock.requests.length, 0);
});

test('AUDIT chiamate: una generazione = 1 richiesta di scrittura + 1 di controllo, mai di più; la seconda richiesta del giorno non chiama nessuno', async () => {
  await setPrefs(ale, { ai_enabled: true });
  for (const kind of ['daily', 'reflection', 'reminders']) {
    await resetGenerations(); mock.reset();
    mock.respond((r) => (r.isClassifier ? OK : kind === 'daily' ? DAILY() : kind === 'reflection' ? JSON.stringify({ text: 'Negli ultimi giorni hai fatto piccoli passi, e contano.' }) : JSON.stringify({ suggestions: [{ title: 'Un bicchiere d\'acqua', time: '11:00' }] })));
    assert.equal((await gen(ale, kind)).status, 200);
    assert.equal(mock.generators().length, 1, `${kind}: una sola scrittura`);
    assert.equal(mock.classifiers().length, 1, `${kind}: un solo controllo`);
  }
  mock.reset(); await resetGenerations();
  mock.respond((r) => (r.isClassifier ? OK : DAILY()));
  await gen(ale, 'daily'); mock.reset();
  await gen(ale, 'daily');
  assert.equal(mock.requests.length, 0, 'il pensiero del giorno già generato non richiama il modello');
});

test('AUDIT robustezza: modello lento (oltre il timeout) → ripiego, nessun blocco; errore HTTP → ripiego; JSON rotto → ripiego', async () => {
  await setPrefs(ale, { ai_enabled: true });
  await resetGenerations(); mock.reset();
  mock.respond(() => new Promise((resolve) => setTimeout(() => resolve(DAILY()), 17_000)));
  const t0 = Date.now();
  const slow = await gen(ale, 'daily');
  assert.equal(slow.status, 200);
  assert.equal(slow.body.source, 'fallback');
  assert.ok(Date.now() - t0 < 30_000, `risposta in ${Date.now() - t0} ms`);
  for (const bad of [() => ({ status: 429, body: { error: 'quota' } }), () => ({ status: 500, body: {} }), () => 'questo non è JSON']) {
    await resetGenerations(); mock.reset(); mock.respond(bad);
    const r = await gen(ale, 'reflection');
    assert.equal(r.status, 200);
    assert.equal(r.body.source, 'fallback');
    assert.ok(r.body.text.length > 20);
  }
});

// ============================================================ personalizzazione all'umore
const romeToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }).format(new Date());
async function setMood(mood, energy) {
  const admin = adminClient();
  await admin.from('wellbeing_logs').delete().eq('owner_id', ale.id);
  if (mood) await ale.client.from('wellbeing_logs').insert({ owner_id: ale.id, day: romeToday(), mood, energy });
}

test('UMORE: con il consenso il pensiero del mattino riceve lo stato reale e le regole di comportamento; senza consenso niente', async () => {
  await setMood(1, 2);
  await setPrefs(ale, { ai_enabled: true, use_wellbeing: true });
  await resetGenerations(); mock.reset(); mock.respond((r) => (r.isClassifier ? OK : DAILY({ text: 'Oggi non devi dimostrare niente a nessuno: ci sono io, con calma e senza fretta.' })));
  const r = await gen(ale, 'daily');
  assert.equal(r.status, 200); assert.equal(r.body.state, 'giu');
  const g = mock.generators()[0].user; const c = mock.classifiers()[0].user;
  assert.match(g, /umore «pesante», energia «poca»/);
  assert.match(g, /NON usare frasi come "non mollare"/);
  assert.match(c, /Stato di oggi: giu/);
  // senza il consenso a umore ed energia: stato neutro, e il dato non viene nemmeno nominato
  await setPrefs(ale, { ai_enabled: true, use_wellbeing: false });
  await resetGenerations(); mock.reset();
  const n = await gen(ale, 'daily');
  assert.equal(n.body.state, 'neutro');
  assert.ok(!/pesante|umore «/.test(mock.generators()[0].user));
  assert.match(mock.generators()[0].user, /non ha indicato come si sente/i);
});

test('UMORE: se lo stato cambia durante la giornata il pensiero si riscrive UNA volta sola; poi non si richiama più il modello', async () => {
  await setPrefs(ale, { ai_enabled: true, use_wellbeing: true });
  await setMood(0, 0);
  await resetGenerations(); mock.reset(); mock.respond((r) => (r.isClassifier ? OK : DAILY()));
  const first = await gen(ale, 'daily');
  assert.equal(first.body.state, 'neutro');
  assert.equal(mock.requests.length, 2);
  await setMood(5, 4);                          // più tardi Alessia indica come sta
  mock.reset(); mock.respond((r) => (r.isClassifier ? OK : DAILY({ text: 'Si sente che stai bene oggi, e fa piacere. Goditi la giornata a modo tuo.' })));
  const second = await gen(ale, 'daily');
  assert.equal(second.body.state, 'felice');
  assert.match(second.body.text, /stai bene/);
  assert.equal(mock.requests.length, 2, 'una sola riscrittura');
  await setMood(1, 1);                          // un altro cambio: il pensiero resta quello, niente altre richieste
  mock.reset();
  const third = await gen(ale, 'daily');
  assert.equal(third.body.state, 'felice');
  assert.equal(mock.requests.length, 0, 'mai più di una riscrittura al giorno');
  const rows = await adminClient().from('ai_generations').select('id').eq('user_id', ale.id).eq('kind', 'daily').eq('status', 'ok');
  assert.equal(rows.data.length, 1, 'una sola riga per giorno');
});

test('UMORE: senza Gemini il ripiego è comunque personalizzato (stato, mai pressione) e diverso nei vari stati', async () => {
  await setPrefs(ale, { ai_enabled: true, use_wellbeing: true });
  mock.respond(() => ({ status: 503, body: {} }));
  const { DAILY_BY_STATE } = await import('../../js/data/motivation.js');
  const seen = {};
  for (const [m, e, state] of [[1, 2, 'giu'], [5, 4, 'felice'], [3, 1, 'poca_energia'], [4, 1, 'stanca_soddisfatta']]) {
    await setMood(m, e); await resetGenerations(); mock.reset();
    const r = await gen(ale, 'daily');
    assert.equal(r.status, 200); assert.equal(r.body.source, 'fallback'); assert.equal(r.body.state, state);
    assert.ok(DAILY_BY_STATE[state].some((x) => x.text === r.body.text), `${state}: messaggio non del proprio stato`);
    seen[state] = r.body.text;
  }
  assert.equal(new Set(Object.values(seen)).size, 4);
  await setMood(0, 0);
});

test('UMORE: nessuna richiesta in più (una generazione = 2 chiamate) e il pensiero già scritto viene escluso dai nuovi', async () => {
  await setPrefs(ale, { ai_enabled: true, use_wellbeing: false });
  await resetGenerations(); mock.reset(); mock.respond((r) => (r.isClassifier ? OK : DAILY({ title: 'Titolo-già-scritto', text: 'Oggi puoi muoverti piano e fermarti quando vuoi: va bene così.' })));
  await gen(ale, 'daily');
  await adminClient().from('ai_generations').update({ for_day: '2020-01-01' }).eq('user_id', ale.id).eq('kind', 'daily');   // come se fosse ieri
  mock.reset();
  await gen(ale, 'daily');
  assert.equal(mock.requests.length, 2);
  assert.match(mock.generators()[0].user, /MESSAGGI RECENTI[^\n]*Titolo-già-scritto/, 'gli ultimi messaggi vengono mostrati al modello per non ripeterli');
});

// ============================================================ saluti e diario nel pensiero del giorno
async function addEntry(body) {
  const r = await ale.client.from('journal_entries').insert({ owner_id: ale.id, body });
  if (r.error) throw r.error;
}

test('SALUTI: un testo con "Buongiorno" o il momento della giornata viene scartato e rigenerato; il testo salvato non li contiene', async () => {
  await setPrefs(ale, { ai_enabled: true });
  let n = 0;
  mock.respond((r) => (r.isClassifier ? OK : (n++ === 0 ? DAILY({ text: 'Buongiorno Alessia, la tua tranquillità è un ottimo punto da cui partire oggi.' }) : DAILY({ text: 'La tua tranquillità è un ottimo punto da cui partire: va bene anche andare piano.' }))));
  const r = await gen(ale, 'daily');
  assert.equal(r.status, 200);
  assert.equal(r.body.source, 'ai');
  assert.ok(!/buongiorno/i.test(r.body.text), r.body.text);
  assert.equal(mock.generators().length, 2, 'una sola rigenerazione');
  assert.match(mock.generators()[1].user, /saluto o il momento della giornata/, 'il motivo è passato alla seconda generazione');
  assert.match(mock.generators()[0].user, /non salutare e non nominare il momento della giornata/);
});

test('DIARIO: con il consenso una voce nuova riscrive il pensiero UNA volta sola, con la guida sul tono; la voce non viene mai ricopiata', async () => {
  await adminClient().from('journal_entries').delete().eq('owner_id', ale.id);
  await setPrefs(ale, { ai_enabled: true, use_journal: true });
  const first = await gen(ale, 'daily');
  assert.equal(first.status, 200);
  assert.equal(mock.requests.length, 2);
  await addEntry('Oggi ho fatto il primo allenamento perché non mi sentivo bene con me stessa e ho molti pensieri negativi sul mio corpo.');
  mock.reset(); mock.respond((r) => (r.isClassifier ? OK : DAILY({ text: 'Quello che senti merita spazio, e ti sei presa cura di te: oggi non c’è niente da dimostrare.' })));
  const second = await gen(ale, 'daily');
  assert.equal(second.status, 200);
  assert.equal(mock.requests.length, 2, 'una sola riscrittura (1 scrittura + 1 controllo)');
  const prompt = mock.generators()[0].user;
  assert.match(prompt, /Come usare il diario/);
  assert.match(prompt, /pensieri negativi su di sé o sul proprio corpo/);
  assert.match(second.body.text, /merita spazio/);
  // un'altra voce: il pensiero resta, nessuna richiesta in più
  await addEntry('Un altro pensiero.');
  mock.reset();
  const third = await gen(ale, 'daily');
  assert.equal(third.status, 200);
  assert.equal(mock.requests.length, 0, 'mai più di una riscrittura al giorno');
  const rows = await adminClient().from('ai_generations').select('output').eq('user_id', ale.id).eq('kind', 'daily').eq('status', 'ok');
  assert.equal(rows.data.length, 1);
  assert.ok(!JSON.stringify(rows.data).includes('pensieri negativi'), 'il testo del diario non finisce mai nello storico delle generazioni');
  await adminClient().from('journal_entries').delete().eq('owner_id', ale.id);
});

test('DIARIO: senza il consenso al diario una voce nuova non cambia nulla e il diario non esce mai', async () => {
  await adminClient().from('journal_entries').delete().eq('owner_id', ale.id);
  await setPrefs(ale, { ai_enabled: true, use_journal: false });
  await gen(ale, 'daily');
  await addEntry('Una voce privata che non deve uscire.');
  mock.reset();
  const again = await gen(ale, 'daily');
  assert.equal(again.status, 200);
  assert.equal(mock.requests.length, 0, 'nessuna riscrittura senza consenso');
  assert.ok(!mock.requests.some((q) => JSON.stringify(q).includes('voce privata')), 'il diario non viene mai inviato senza consenso');
  await adminClient().from('journal_entries').delete().eq('owner_id', ale.id);
});

// ============================================================ titolo del diario generato da Gemini
const titleCall = async (u, entryId) => callFunction('ai', { action: 'journal_title', entryId }, { jwt: await token(u) });
async function newEntry(body = 'Oggi ho fatto il primo allenamento perché non mi sentivo bene con me stessa.') {
  const r = await ale.client.from('journal_entries').insert({ owner_id: ale.id, body }).select('id').single();
  if (r.error) throw r.error; return r.data.id;
}
const TITLE_REPLY = (t) => JSON.stringify({ title: t });

test('TITOLO: senza il consenso al diario (o con l\'AI spenta) il modello non viene mai chiamato', async () => {
  const id = await newEntry();
  await setPrefs(ale, { ai_enabled: true, use_journal: false });
  mock.reset();
  const a = await titleCall(ale, id);
  assert.equal(a.status, 403); assert.equal(mock.requests.length, 0);
  await setPrefs(ale, { ai_enabled: false });
  const b = await titleCall(ale, id);
  assert.equal(b.status, 403); assert.equal(mock.requests.length, 0);
});

test('TITOLO: con i consensi legge la voce dal database, restituisce un titolo breve e registra solo il fatto (mai il testo)', async () => {
  await setPrefs(ale, { ai_enabled: true, use_journal: true });
  const id = await newEntry();
  mock.reset(); mock.respond(() => TITLE_REPLY('Primo allenamento e pensieri difficili'));
  const r = await titleCall(ale, id);
  assert.equal(r.status, 200); assert.equal(r.body.source, 'ai'); assert.equal(r.body.title, 'Primo allenamento e pensieri difficili');
  assert.equal(mock.requests.length, 1, 'una sola richiesta, nessun secondo passaggio');
  assert.match(mock.requests[0].user, /primo allenamento/);
  const rows = await adminClient().from('ai_generations').select('output, kind').eq('user_id', ale.id).eq('kind', 'journal_title');
  assert.equal(rows.data.length, 1);
  assert.ok(!JSON.stringify(rows.data).includes('allenamento'), 'nessun testo salvato nello storico');
});

test('TITOLO: titolo non valido → ripiego (title null), il client usa quello locale; voce di un\'altra persona non leggibile', async () => {
  await setPrefs(ale, { ai_enabled: true, use_journal: true });
  const id = await newEntry();
  mock.reset(); mock.respond(() => TITLE_REPLY('Buongiorno Alessia'));
  const r = await titleCall(ale, id);
  assert.equal(r.status, 200); assert.equal(r.body.source, 'fallback'); assert.equal(r.body.title, null);
  mock.reset();
  const other = await titleCall(phill, id);
  assert.equal(other.status, 403);
  const stranger = await titleCall(ale, '00000000-0000-0000-0000-000000000000');
  assert.notEqual(stranger.status, 200);
  assert.equal(mock.requests.length, 0);
});
