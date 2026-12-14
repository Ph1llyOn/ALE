// Peso settimanale: stesse query dell'app (api-weight.js) contro PostgREST reale.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeUser, cleanup, link } from './helpers.mjs';

let ale; let phill; let stranger;
const today = new Date().toISOString().slice(0, 10);

before(async () => {
  ale = await makeUser('alessia', 'Ale'); phill = await makeUser('phill', 'Phill'); stranger = await makeUser('phill', 'Estraneo');
  await link(ale, phill);
});
after(cleanup);

const insert = (u, row) => u.client.from('weight_records').insert(row).select('id, week_start').single();
const count = async (u) => (await u.client.from('weight_records').select('id', { count: 'exact', head: true })).count;

test('Alessia salva, corregge e legge il proprio peso; una sola misura a settimana', async () => {
  const a = await insert(ale, { owner_id: ale.id, measured_on: today, weight_kg: 58.4 });
  assert.equal(a.error, null, a.error?.message);
  const dup = await insert(ale, { owner_id: ale.id, measured_on: today, weight_kg: 58.6 });
  assert.equal(dup.error?.code, '23505', 'nessun duplicato nella stessa settimana');
  const upd = await ale.client.from('weight_records').update({ weight_kg: 58.1 }).eq('id', a.data.id).select('weight_kg').single();
  assert.equal(Number(upd.data.weight_kg), 58.1);
  const bad = await insert(ale, { owner_id: ale.id, measured_on: '2020-01-06', weight_kg: 5 });
  assert.equal(bad.error?.code, '23514', 'valore fuori misura rifiutato');
});

test('PRIVACY: Phill e l\'estraneo non vedono nulla finché Alessia non condivide; revoca immediata', async () => {
  assert.equal(await count(phill), 0); assert.equal(await count(stranger), 0);
  assert.equal((await ale.client.rpc('set_sharing', { p_category: 'weight', p_enabled: true })).data?.ok, true);
  assert.equal(await count(phill), 1, 'Phill vede la misura condivisa');
  assert.equal(await count(stranger), 0, 'l\'estraneo no');
  assert.equal((await ale.client.rpc('set_sharing', { p_category: 'weight', p_enabled: false })).data?.ok, true);
  assert.equal(await count(phill), 0, 'dopo la revoca non vede più nulla');
});

test('Phill non può scrivere né modificare né cancellare il peso di Alessia', async () => {
  const ins = await insert(phill, { owner_id: ale.id, measured_on: '2020-02-03', weight_kg: 60 });
  assert.ok(ins.error);
  await ale.client.rpc('set_sharing', { p_category: 'weight', p_enabled: true });
  const upd = await phill.client.from('weight_records').update({ weight_kg: 99 }).eq('owner_id', ale.id).select();
  assert.equal((upd.data ?? []).length, 0);
  const del = await phill.client.from('weight_records').delete().eq('owner_id', ale.id).select();
  assert.equal((del.data ?? []).length, 0);
  await ale.client.rpc('revoke_all_sharing');
  assert.equal(await count(ale), 1, 'la misura di Alessia è intatta');
});
