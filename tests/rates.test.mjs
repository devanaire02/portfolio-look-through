import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RATES_BUILTIN, BRACKETS, loadRates } from '../js/rates.js';

const URL_ = 'https://devanaire02.github.io/figures/limits.json';
const today = new Date(2026, 11, 22);
const good = (over = {}) => ({ ordinary: [0.1, 0.12, 0.22, 0.24, 0.32, 0.35, 0.39], qualified: [0, 0.15, 0.2], niit: 0.038, reitDeduction: 0.2, src: 'from the file', ...over });
const year = (rates, lastVerified = '2027-01-05') => ({ source: 's', lastVerified, ...(rates ? { rates } : {}) });
const serving = years => async url => { assert.equal(url, URL_); return new Response(JSON.stringify({ years })); };
const builtin = (r, y = 2026) => {
  assert.equal(r.from, 'builtin'); assert.equal(r.year, y); assert.equal(r.lastVerified, '2026-12-22');
  assert.equal(r.src, RATES_BUILTIN[y].src); assert.deepEqual(r.ordinary, RATES_BUILTIN[y].ordinary);
};

test('built-in rates carry the statutory values for both years', () => {
  for (const y of ['2026', '2027']) {
    const { src, lastVerified, ...r } = RATES_BUILTIN[y];
    assert.deepEqual(r, { ordinary: [0.10, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37], qualified: [0, 0.15, 0.20], niit: 0.038, reitDeduction: 0.20 });
    assert.equal(src, 'IRC §1(j) (rates made permanent by P.L. 119-21); IRC §1(h); IRC §1411; IRC §199A (made permanent by P.L. 119-21)');
    assert.equal(lastVerified, '2026-12-22');
  }
});

test('bracket presets, with the investment income tax on down to 32%', () => {
  assert.deepEqual(BRACKETS, [{ key: 'top', ord: 0.37, qual: 0.20, niit: true }, { key: '35', ord: 0.35, qual: 0.20, niit: true },
    { key: '32', ord: 0.32, qual: 0.15, niit: true }, { key: '24', ord: 0.24, qual: 0.15, niit: false }]);
});

test('uses figures year when present', async () => {
  const r = await loadRates({ fetchImpl: serving({ 2026: year(good()) }), today });
  assert.deepEqual(r, { year: 2026, ...good(), lastVerified: '2027-01-05', from: 'figures' });
});

test('falls back to builtin when the fetch fails', async () => {
  builtin(await loadRates({ fetchImpl: async () => { throw new TypeError('network down'); }, today }));
  builtin(await loadRates({ fetchImpl: async () => new Response('', { status: 503 }), today }));
  builtin(await loadRates({ fetchImpl: async () => new Response('not json'), today }));
  builtin(await loadRates({ fetchImpl: async () => new Response('null'), today }));
});

test('falls back when the year lacks rates', async () => {
  builtin(await loadRates({ fetchImpl: serving({ 2026: year(null) }), today }));
  builtin(await loadRates({ fetchImpl: serving({ 2026: year(null) }), today: new Date(2027, 0, 2) }), 2027);
});

test('picks latest year not after today', async () => {
  const years = { 2024: year(good({ src: '2024' })), 2025: year(good({ src: '2025' }), '2025-12-15'), 2026: year(null), 2027: year(good({ src: '2027' })) };
  const r = await loadRates({ fetchImpl: serving(years), today });
  assert.equal(r.year, 2025); assert.equal(r.src, '2025'); assert.equal(r.lastVerified, '2025-12-15'); assert.equal(r.from, 'figures');
  // only a later year in the file: built-in; far future with the file unreachable: the latest built-in year
  builtin(await loadRates({ fetchImpl: serving({ 2027: year(good()) }), today }));
  builtin(await loadRates({ fetchImpl: serving({}), today: new Date(2030, 0, 1) }), 2027);
});

test('a malformed rates block is not used', async () => {
  const bad = [good({ ordinary: [0.1, 0.2] }), good({ ordinary: 'x' }), good({ ordinary: [10, 12, 22, 24, 32, 35, 37] }),
    good({ qualified: [0, 0.15] }), good({ qualified: [0, -0.15, 0.2] }), good({ niit: '0.038' }), good({ reitDeduction: 20 }), good({ niit: undefined }), 'rates'];
  for (const b of bad) builtin(await loadRates({ fetchImpl: serving({ 2026: year(b) }), today }));
});

test("prefers the rates block's own last-verified date", async () => {
  const r = await loadRates({ fetchImpl: serving({ 2026: year(good({ lastVerified: '2026-12-22' })) }), today });
  assert.equal(r.from, 'figures'); assert.equal(r.lastVerified, '2026-12-22');
});

test("falls back to the year's date when the rates date is missing or malformed", async () => {
  for (const d of [undefined, null, '', 'Dec 22, 2026', '2026-13-01', '2026-02-30', '2026-12-22T00:00:00Z', 20261222]) {
    const r = await loadRates({ fetchImpl: serving({ 2026: year(good({ lastVerified: d })) }), today });
    assert.equal(r.from, 'figures', String(d)); assert.equal(r.lastVerified, '2027-01-05', String(d));
  }
});

test('a caller cannot change the built-in copy', async () => {
  const r = await loadRates({ fetchImpl: serving({}), today });
  r.ordinary[6] = 0; r.qualified[2] = 0;
  assert.equal(RATES_BUILTIN[2026].ordinary[6], 0.37); assert.equal(RATES_BUILTIN[2026].qualified[2], 0.20);
});
