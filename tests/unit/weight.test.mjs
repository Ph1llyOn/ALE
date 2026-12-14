import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { weekStart, lastWeeks, alignWeekly, parseKg, validateWeight, formatKg, chartRange } from '../../js/data/weight-util.js';

test('settimana ISO: il lunedì', () => {
  assert.equal(weekStart('2026-12-14'), '2026-12-14');
  assert.equal(weekStart('2026-12-20'), '2026-12-14');
  assert.equal(weekStart('2026-12-13'), '2026-12-07');
  assert.equal(weekStart('2027-01-01'), '2026-12-28');
});
test('ultime settimane e allineamento (le mancanti restano vuote)', () => {
  const ws = lastWeeks('2026-12-16', 4);
  assert.deepEqual(ws, ['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14']);
  assert.deepEqual(alignWeekly([{ week_start: '2026-12-07', weight_kg: '58.4' }], ws), [null, null, 58.4, null]);
});
test('parseKg: virgola o punto, un decimale, niente testo', () => {
  assert.equal(parseKg('58,4'), 58.4); assert.equal(parseKg(' 58.45 '), 58.5); assert.equal(parseKg('60'), 60);
  for (const b of ['', 'abc', '58,4kg', '-5', '1e3', '1234']) assert.equal(parseKg(b), null, b);
});
test('validazione: intervallo e giorno non futuro', () => {
  assert.equal(validateWeight({ kg: 58.4, day: '2026-12-14' }, '2026-12-14'), null);
  assert.match(validateWeight({ kg: 10, day: '2026-12-14' }, '2026-12-14'), /tra 25 e 300/);
  assert.match(validateWeight({ kg: null, day: '2026-12-14' }, '2026-12-14'), /Scrivi il peso/);
  assert.match(validateWeight({ kg: 58, day: '2026-12-15' }, '2026-12-14'), /futuro/);
});
test('grafico: intervallo ampio almeno 6 kg, nessun giudizio', () => {
  const r = chartRange([58.4, 58.9, null, 58.2]);
  assert.ok(r.max - r.min >= 6);
  assert.ok(r.min < 58.2 && r.max > 58.9);
  assert.equal(formatKg(58.4), '58,4 kg');
});
test('l\'interfaccia del peso non usa stili inline né colori di "andamento"', () => {
  for (const f of ['js/features/weight/weight.js', 'js/features/weight/weight-chart.js']) {
    const s = fs.readFileSync(f, 'utf8');
    assert.ok(!/style\s*:|setAttribute\('style'/.test(s), f);
    assert.ok(!/\bBMI\b|obiettiv|ideale|dimagr|ingrass/i.test(s.replace(/^\/\/.*$/gm, '')), `${f}: nessun obiettivo o giudizio`);
  }
});
