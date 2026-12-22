import test from 'node:test';
import assert from 'node:assert/strict';
import { taxes } from '../js/engine/taxes.js';

const near = (a, b, msg) => assert.ok(typeof a === 'number' && Math.abs(a - b) < 1e-12, msg ?? `${a} is not ${b}`);
const RATES = { year: 2026, ordinary: [0.10, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37], qualified: [0, 0.15, 0.20], niit: 0.038, reitDeduction: 0.20,
  src: 'test', lastVerified: '2026-12-22', from: 'builtin' };
const TOP = { ord: 0.37, qual: 0.20, niit: true };
const LOW = { ord: 0.24, qual: 0.15, niit: false };
const ACCTS = [{ id: 'tx', name: 'Brokerage', type: 'taxable' }, { id: 'ro', name: 'Roth IRA', type: 'roth' },
  { id: 'tr', name: 'IRA', type: 'traditional' }, { id: 'hs', name: 'HSA', type: 'hsa' }];
const NO_TAX = 'No tax figures for this holding yet.';

const doc = (long, bondmix) => ({ x: { alloc: { long: { cash: 0, us_stock: 0, intl_stock: 0, bond: 0, other: 0, not_classified: 0, ...long } }, ...(bondmix ? { bondmix } : {}) } });
const hold = (id, sym, value, acct = 'tx') => ({ id, acct, sym, cusip: null, desc: `${sym} holding`, value });
const fund = (cls, series = 'S:' + cls) => ({ kind: 'fund', series, cls, by: 'library' });
const run = ({ holdings, res = {}, docs = {}, tax = {}, stand = {}, opts = TOP, accounts = ACCTS }) =>
  taxes({ accounts, holdings }, new Map(Object.entries(res)), new Map(Object.entries(docs)), new Map(Object.entries(tax)), new Map(Object.entries(stand)), RATES, opts);
// One fund in the taxable account; its record and its holdings doc.
const oneFund = (rec, d, opts = TOP) => run({ holdings: [hold('h1', 'F', 100000)], res: { h1: fund('C1', 'S1') },
  docs: d ? { S1: d } : {}, tax: rec ? { C1: rec } : {}, opts }).rows[0];
const mix = m => ({ ltcg: 0, stcg: 0, year: 2025, ...m });

// Stand-ins, shaped like their tax.json records.
const VTI = { yld: 0.0125, mix: mix({ qdi: 0.9358, s199a: 0.0642, ftc_pct: 0 }), tcr: { 10: 0.004 } };
const VXUS = { yld: 0.03, mix: mix({ qdi: 0.585, s199a: 0, ftc_pct: 0.0711 }) };
const BND = { yld: 0.038, mix: mix({ qdi: 0, s199a: 0, ftc_pct: 0 }) };
const MUB = { yld: 0.031, mix: { ftc_pct: 0, ltcg: 0, year: 2025 }, tcr: { 10: 0 } };   // no qdi, s199a or stcg, as in the library
const VMFXX = { yld: 0.042, mix: mix({ qdi: 0, s199a: 0, ftc_pct: 0 }) };
const STAND = { us_stock: VTI, intl_stock: VXUS, bond: BND, muni: MUB, cash: VMFXX };
// Their drags at the top bracket with the 3.8%.
const D_VTI = 0.0125 * (0.9358 * 0.20 + 0.0642 * 0.37 * 0.8 + 0.038);
const D_VXUS = 0.03 * (0.585 * 0.20 + 0.415 * 0.37 + 0.038) - 0.0711 * 0.03;
const D_BND = 0.038 * 0.408;
const D_CASH = 0.042 * 0.408;

test('top bracket matches the spec rates', () => {
  const all = doc({ us_stock: 1 });
  near(oneFund({ yld: 0.02, mix: mix({ qdi: 1, s199a: 0 }) }, all).drag, 0.02 * 0.238);
  near(oneFund({ yld: 0.02, mix: mix({ qdi: 1, s199a: 0 }) }, all).drag, 0.00476);
  near(oneFund({ yld: 0.02, mix: mix({ qdi: 0, s199a: 0 }) }, all).drag, 0.00816);
  near(oneFund({ yld: 0.02, mix: mix({ qdi: 0, s199a: 1 }) }, all).drag, 0.00668);
  // 24% bracket, 15% qualified, without the 3.8%
  near(oneFund({ yld: 0.02, mix: mix({ qdi: 1, s199a: 0 }) }, all, LOW).drag, 0.003);
  near(oneFund({ yld: 0.02, mix: mix({ qdi: 0, s199a: 0 }) }, all, LOW).drag, 0.0048);
  near(oneFund({ yld: 0.02, mix: mix({ qdi: 0, s199a: 1 }) }, all, LOW).drag, 0.00384);
  const low = run({ holdings: [hold('h1', 'AAPL', 1000), hold('h2', 'UST', 1000)], res: { h1: { kind: 'stock' }, h2: { kind: 'bond', bondType: 'treasury' } },
    stand: STAND, opts: LOW }).rows;
  near(low[0].drag, 0.0125 * 0.15, 'a held stock');
  near(low[1].drag, 0.038 * 0.24, 'a single taxable bond');
  const r = oneFund({ yld: 0.02, mix: mix({ qdi: 1, s199a: 0 }) }, all);
  assert.equal(r.src, 'distributions');
  assert.equal(r.note, "From the fund's distributions over the last year and its 2025 tax makeup.");
});

test('muni fund with no qdi is exempt', () => {
  // The exempt share comes from the holdings doc: .98 x .99 = .9702, so 2.98% of the income is taxable.
  const r = oneFund({ yld: 0.03, mix: { ftc_pct: 0, ltcg: 0, stcg: 0, year: 2025 } }, doc({ bond: 0.98, cash: 0.02 }, { muni: 0.99 }));
  assert.equal(r.src, 'distributions');
  near(r.drag, 0.03 * (1 - 0.98 * 0.99) * 0.408);
  assert.ok(r.drag <= 0.03 * 0.03 * 0.408);
  assert.ok(r.drag < 0.03 * 0.408 / 30, 'far below the all-ordinary figure');
  near(r.exempt, 0.98 * 0.99);
});

test('capital-gain-heavy yield without a gain split uses reported', () => {
  // An 11.8% trailing yield that is mostly gain distributions, and a tax makeup with no gain split.
  const rec = { yld: 0.118, mix: { qdi: 0.9, s199a: 0.01, ftc_pct: 0.001, year: 2025 }, tcr: { 1: 0.02, 5: 0.015, 10: 0.0123 } };
  const r = oneFund(rec, doc({ us_stock: 0.85, intl_stock: 0.1, cash: 0.05 }));
  assert.equal(r.src, 'reported');
  const top = 0.20 * 0.95 + 0.37 * 0.05;
  near(r.drag, 0.0123 + 0.0123 / top * 0.038);
  assert.ok(r.drag < 0.02);
  assert.equal(r.note, "From the fund's own reported tax cost (10-year), adjusted to the rates shown.");
  // the gain split alone decides it, whatever the fund holds or yields
  const balanced = doc({ us_stock: 0.6, bond: 0.4 });
  assert.equal(oneFund(rec, balanced).src, 'reported');
  assert.equal(oneFund({ ...rec, yld: 0.03 }, balanced).src, 'reported');
  assert.equal(oneFund({ ...rec, mix: { ...rec.mix, stcg: 0 } }, balanced).src, 'reported', 'both gain figures are required');
  assert.equal(oneFund({ ...rec, mix: { ...rec.mix, ltcg: 0 } }, balanced).src, 'reported', 'both gain figures are required');
  assert.equal(oneFund({ ...rec, mix: { ...rec.mix, ltcg: 0, stcg: 0 } }, balanced).src, 'distributions');
});

test('reported scales with the bracket', () => {
  const rec = { tcr: { 10: 0.004 } }, all = doc({ us_stock: 0.6, intl_stock: 0.4 });
  near(oneFund(rec, all, TOP).drag, 0.004 * (0.20 + 0.038) / 0.20);
  near(oneFund(rec, all, LOW).drag, 0.004 * 0.15 / 0.20);
  // a balanced fund: stocks at the qualified rate, taxable bonds and cash at the ordinary rate; munis carry no rate
  const bal = doc({ us_stock: 0.5, bond: 0.4, cash: 0.1 }, { muni: 0.5 });
  const s = 0.5, b = 0.4 * 0.5 + 0.1, top = (0.20 * s + 0.37 * b) / (s + b), chosen = (0.15 * s + 0.24 * b) / (s + b);
  near(oneFund(rec, bal, LOW).drag, 0.004 * chosen / top);
  near(oneFund(rec, bal, { ...LOW, niit: true }).drag, 0.004 * chosen / top + 0.004 / top * 0.038);
  // the 5-year and 1-year figures are used in turn; a fund with no stock, bond or cash share takes the figure as reported
  assert.equal(oneFund({ tcr: { 5: 0.003, 1: 0.009 } }, all).note, "From the fund's own reported tax cost (5-year), adjusted to the rates shown.");
  const flat = oneFund({ tcr: { 1: 0.009 } }, doc({ other: 1 }), LOW);
  near(flat.drag, 0.009);
  assert.equal(flat.note, "From the fund's own reported tax cost (1-year), as reported at top rates.");
});

test('foreign tax credit lowers taxable drag', () => {
  const intl = doc({ intl_stock: 1 });
  const withFtc = oneFund(VXUS, intl), without = oneFund({ ...VXUS, mix: { ...VXUS.mix, ftc_pct: 0 } }, intl);
  near(withFtc.drag, D_VXUS);
  near(without.drag, 0.03 * (0.585 * 0.20 + 0.415 * 0.37 + 0.038));
  assert.ok(withFtc.drag < without.drag);
  // never below zero
  assert.equal(oneFund({ yld: 0.01, mix: mix({ qdi: 1, s199a: 0, ftc_pct: 0.9 }) }, intl).drag, 0);
});

test('sheltered rows carry drag but no dollars', () => {
  const rec = { yld: 0.02, mix: mix({ qdi: 0, s199a: 0 }) }, d = 0.02 * 0.408;
  const t = run({
    holdings: [hold('h1', 'F', 100000, 'tx'), hold('h2', 'F', 50000, 'ro'), hold('h3', 'F', 20000, 'tr'), hold('h4', 'F', 10000, 'hs'), hold('h5', 'F', 5000, 'gone')],
    res: { h1: fund('C1', 'S1'), h2: fund('C1', 'S1'), h3: fund('C1', 'S1'), h4: fund('C1', 'S1'), h5: fund('C1', 'S1') },
    docs: { S1: doc({ bond: 1 }) }, tax: { C1: rec } });
  const by = id => t.rows.find(r => r.id === id);
  for (const [id, type] of [['h2', 'roth'], ['h3', 'traditional'], ['h4', 'hsa']]) {
    assert.equal(by(id).sheltered, true); assert.equal(by(id).usd, 0); assert.equal(by(id).acctType, type); near(by(id).drag, d);
  }
  assert.equal(by('h1').sheltered, false); assert.equal(by('h1').acctType, 'taxable'); assert.equal(by('h1').acct, 'Brokerage');
  near(by('h1').usd, 100000 * d);
  assert.equal(by('h5').sheltered, false, 'a holding whose account is missing counts as taxable');
  assert.equal(by('h5').acctType, 'taxable'); assert.equal(by('h5').acct, null);
  near(t.taxableUsd, 105000 * d); assert.equal(t.taxableBase, 105000);
  near(t.sheltered.usd, 80000 * d);
  assert.deepEqual(t.unknown, { count: 0, usd: 0 });
});

test('unknown rows are counted with their dollars; debits are left out of unknown and counted on their own', () => {
  // A holding with no figure is left out of the totals and counted, with its dollars.
  const t = run({
    holdings: [hold('h1', 'F', 100000), hold('h2', 'NOFIG', 40000), hold('h3', 'ZZZ', 3000), hold('h4', 'ANN', 25000),
      hold('h5', 'NOID', 2000), hold('h6', 'CASH', -5000), hold('h7', 'NOFIG', -1000), hold('h8', 'NOFIG', 7000, 'ro')],
    res: { h1: fund('C1', 'S1'), h2: fund('C9', 'S9'), h4: { kind: 'bond', bondType: 'annuity', by: 'rule' },
      h5: { kind: 'other', by: 'none' }, h6: { kind: 'cash', by: 'rule' }, h7: fund('C9', 'S9'), h8: fund('C9', 'S9') },
    docs: { S1: doc({ us_stock: 1 }) }, tax: { C1: { tcr: { 10: 0.004 } } }, stand: STAND });
  const by = id => t.rows.find(r => r.id === id);
  for (const id of ['h2', 'h3', 'h5', 'h8']) { assert.equal(by(id).drag, null, id); assert.equal(by(id).usd, 0); assert.equal(by(id).note, NO_TAX); assert.equal(by(id).src, null); }
  assert.equal(by('h4').drag, null);
  assert.equal(by('h4').note, "Tax figures for this kind of holding aren't published in a standard form.");
  assert.deepEqual(t.unknown, { count: 5, usd: 40000 + 3000 + 25000 + 2000 + 7000 });
  assert.deepEqual(t.debits, { count: 2, usd: 6000 });
  near(t.taxableUsd, 100000 * 0.004 * 0.238 / 0.20); assert.equal(t.taxableBase, 100000);
  assert.equal(t.sheltered.usd, 0);
});

test('rows carry kind, asset, stock and exempt', () => {
  const t = run({
    holdings: [hold('h1', 'BAL', 1000), hold('h2', 'AAPL', 1000), hold('h3', 'MUNI', 1000), hold('h4', 'UST', 1000), hold('h5', 'CASH', 1000),
      hold('h6', 'GLD', 1000), hold('h7', 'NODOC', 1000), hold('h8', 'X', 1000), hold('h9', 'MMF', 1000), hold('h10', 'NOMIX', 1000)],
    res: { h1: fund('C1', 'S1'), h2: { kind: 'stock', name: 'Apple', by: 'library' }, h3: { kind: 'bond', bondType: 'muni', by: 'rule' },
      h4: { kind: 'bond', bondType: 'treasury', by: 'rule' }, h5: { kind: 'cash', by: 'rule' },
      h6: { kind: 'trust', series: 'X:GLD', cls: 'X:GLD', asset: 'gold', by: 'library' }, h7: fund('C7', 'S7'),
      h8: { kind: 'other', by: 'none' }, h9: { kind: 'cash', cls: 'CM', mmf: true, by: 'library' }, h10: fund('C10', 'S10') },
    docs: { S1: doc({ us_stock: 0.4, intl_stock: 0.2, bond: 0.3, cash: 0.1 }, { muni: 0.5 }), S10: doc({ us_stock: 0.5, bond: 0.5 }) },
    stand: STAND });
  const f = id => { const r = t.rows.find(x => x.id === id); return [r.kind, r.asset, r.stock, r.exempt]; };
  const [k1, a1, s1, e1] = f('h1');
  assert.equal(k1, 'fund'); assert.equal(a1, null); near(s1, 0.6); near(e1, 0.15);
  assert.deepEqual(f('h2'), ['stock', null, 1, 0]);
  assert.deepEqual(f('h3'), ['bond', null, 0, 1]);
  assert.deepEqual(f('h4'), ['bond', null, 0, 0]);
  assert.deepEqual(f('h5'), ['cash', null, 0, 0]);
  assert.deepEqual(f('h6'), ['trust', 'gold', 0, 0]);
  assert.deepEqual(f('h7'), ['fund', null, null, 0], 'no doc: stock share unknown');
  assert.deepEqual(f('h8'), ['other', null, null, 0]);
  assert.deepEqual(f('h9'), ['cash', null, 0, 0]);
  assert.deepEqual(f('h10'), ['fund', null, 0.5, 0], 'no bond mix: no exempt share');
  assert.equal(t.rows.find(x => x.id === 'h2').name, 'Apple');
});

test('a fund with no figures of its own is estimated from stand-ins', () => {
  const r = run({ holdings: [hold('h1', 'BAL', 100000)], res: { h1: fund('C1', 'S1') },
    docs: { S1: doc({ us_stock: 0.5, intl_stock: 0.2, bond: 0.2, cash: 0.1 }, { muni: 0.25 }) }, stand: STAND }).rows[0];
  assert.equal(r.src, 'estimate');
  assert.equal(r.note, 'Estimated from broad stand-in funds.');
  // the muni stand-in has no gain split, so it falls to its own reported figure (0)
  near(r.drag, 0.5 * D_VTI + 0.2 * D_VXUS + 0.15 * D_BND + 0.05 * 0 + 0.1 * D_CASH);
  near(r.usd, 100000 * r.drag);
  // a live fund carries its doc on the resolution
  const live = run({ holdings: [hold('h1', 'LIVE', 1000)], stand: STAND,
    res: { h1: { kind: 'fund', series: 'live:LIVE', cls: null, by: 'live', doc: doc({ us_stock: 1 }) } } }).rows[0];
  near(live.drag, D_VTI); assert.equal(live.src, 'estimate'); assert.equal(live.stock, 1);
});

test('a muni share at 0 does not call for the muni stand-in', () => {
  const { muni, ...noMuni } = STAND;
  const r = run({ holdings: [hold('h1', 'B', 1000)], res: { h1: fund('C1', 'S1') }, docs: { S1: doc({ bond: 0.9, cash: 0.1 }, { muni: 0 }) }, stand: noMuni }).rows[0];
  near(r.drag, 0.9 * D_BND + 0.1 * D_CASH);
  const m = run({ holdings: [hold('h1', 'M', 1000)], res: { h1: fund('C1', 'S1') }, docs: { S1: doc({ bond: 1 }, { muni: 1 }) }, stand: STAND }).rows[0];
  assert.equal(m.drag, 0); assert.equal(m.src, 'estimate');
});

test('a missing stand-in leaves the holding unknown', () => {
  const { intl_stock, ...noIntl } = STAND;
  const t = run({ holdings: [hold('h1', 'G', 1000)], res: { h1: fund('C1', 'S1') }, docs: { S1: doc({ us_stock: 0.7, intl_stock: 0.3 }) }, stand: noIntl });
  assert.equal(t.rows[0].drag, null); assert.equal(t.rows[0].note, NO_TAX);
  assert.deepEqual(t.unknown, { count: 1, usd: 1000 });
  // a stand-in record with neither distributions nor a reported figure is the same as none
  const t2 = run({ holdings: [hold('h1', 'G', 1000)], res: { h1: fund('C1', 'S1') }, docs: { S1: doc({ us_stock: 1 }) }, stand: { ...STAND, us_stock: { yld: 0.01 } } });
  assert.equal(t2.rows[0].drag, null);
  // and a fund with no doc can't be estimated
  const t3 = run({ holdings: [hold('h1', 'G', 1000)], res: { h1: fund('C1', 'S1') }, stand: STAND });
  assert.equal(t3.rows[0].drag, null); assert.equal(t3.rows[0].note, NO_TAX);
});

test('a stand-in without distributions uses its reported tax cost', () => {
  const bondOnly = { tcr: { 10: 0.01 } }, stockOnly = { tcr: { 5: 0.005 } };
  const r = run({ holdings: [hold('h1', 'B', 1000), hold('h2', 'S', 1000)], res: { h1: fund('C1', 'S1'), h2: fund('C2', 'S2') },
    docs: { S1: doc({ bond: 1 }), S2: doc({ intl_stock: 1 }) }, stand: { ...STAND, bond: bondOnly, intl_stock: stockOnly }, opts: LOW }).rows;
  near(r[0].drag, 0.01 * 0.24 / 0.37, 'all taxable bond: ordinary over top ordinary');
  near(r[1].drag, 0.005 * 0.15 / 0.20, 'all stock: qualified over top qualified');
});

test('loose shares over a tenth leave a fund unknown; smaller ones are renormalised', () => {
  const at = long => run({ holdings: [hold('h1', 'F', 1000)], res: { h1: fund('C1', 'S1') }, docs: { S1: doc(long) }, stand: STAND }).rows[0];
  near(at({ us_stock: 0.95, not_classified: 0.05 }).drag, D_VTI);
  near(at({ us_stock: 0.9, other: 0.04, not_classified: 0.06 }).drag, D_VTI);
  assert.equal(at({ us_stock: 0.85, other: 0.1, not_classified: 0.05 }).drag, null);
  assert.equal(at({ other: 1 }).drag, null);
});

test("held stocks, single bonds and cash use the stand-ins' yields", () => {
  const t = run({
    holdings: [hold('h1', 'AAPL', 10000), hold('h2', 'UST', 10000), hold('h3', 'CORP', 10000), hold('h4', 'CD', 10000), hold('h5', 'AGY', 10000),
      hold('h6', 'MUNI', 10000), hold('h7', 'NOTE', 10000), hold('h8', 'PVT', 10000), hold('h9', 'ODD', 10000), hold('h10', 'CASH', 10000)],
    res: { h1: { kind: 'stock', by: 'library' }, h2: { kind: 'bond', bondType: 'treasury' }, h3: { kind: 'bond', bondType: 'corporate' },
      h4: { kind: 'bond', bondType: 'cd' }, h5: { kind: 'bond', bondType: 'agency' }, h6: { kind: 'bond', bondType: 'muni' },
      h7: { kind: 'bond', bondType: 'structured' }, h8: { kind: 'bond', bondType: 'private' }, h9: { kind: 'bond', bondType: 'other', by: 'none' },
      h10: { kind: 'cash', by: 'rule' } },
    stand: STAND });
  const by = id => t.rows.find(r => r.id === id);
  near(by('h1').drag, 0.0125 * 0.238); assert.equal(by('h1').src, 'estimate');
  for (const id of ['h2', 'h3', 'h4', 'h5']) near(by(id).drag, 0.038 * 0.408, id);
  assert.equal(by('h6').drag, 0); assert.equal(by('h6').src, 'estimate');
  assert.equal(by('h6').note, 'Interest on municipal bonds is generally free of federal income tax.');
  for (const id of ['h7', 'h8']) assert.equal(by(id).note, "Tax figures for this kind of holding aren't published in a standard form.");
  assert.equal(by('h9').drag, null); assert.equal(by('h9').note, NO_TAX);
  near(by('h10').drag, D_CASH);
  assert.deepEqual(t.unknown, { count: 3, usd: 30000 });
  // no stand-in yield, no figure
  const none = run({ holdings: [hold('h1', 'AAPL', 1), hold('h2', 'UST', 1)], res: { h1: { kind: 'stock' }, h2: { kind: 'bond', bondType: 'treasury' } } });
  assert.deepEqual(none.rows.map(r => r.drag), [null, null]);
});

test('trusts: metal and coin trusts pay nothing yearly; futures funds are not estimated', () => {
  const t = run({
    holdings: [hold('h1', 'GLD', 20000), hold('h2', 'IBIT', 10000), hold('h3', 'USO', 5000), hold('h4', 'DBC', 4000), hold('h5', 'UNG', 3000), hold('h6', 'DBA', 2000)],
    res: { h1: { kind: 'trust', series: 'X:GLD', cls: 'X:GLD', asset: 'gold' }, h2: { kind: 'trust', series: 'X:IBIT', cls: 'X:IBIT', asset: 'bitcoin' },
      h3: { kind: 'trust', series: 'X:USO', cls: 'X:USO', asset: 'oil' }, h4: { kind: 'trust', series: 'X:DBC', cls: 'X:DBC', asset: 'commodities' },
      h5: { kind: 'trust', series: 'X:UNG', cls: 'X:UNG', asset: 'natural gas' }, h6: { kind: 'trust', series: 'X:DBA', cls: 'X:DBA', asset: 'agriculture' } },
    tax: { 'X:USO': { tcr: { 10: 0.02 } } }, stand: STAND });
  const by = id => t.rows.find(r => r.id === id);
  for (const id of ['h1', 'h2']) {
    assert.equal(by(id).drag, 0); assert.equal(by(id).src, 'estimate'); assert.equal(by(id).note, 'Holds the asset itself; no yearly distributions.');
  }
  for (const id of ['h3', 'h4', 'h5', 'h6']) {
    assert.equal(by(id).drag, null, id); assert.equal(by(id).note, 'Futures funds are taxed each year on gains, paid out or not; not estimated here.');
  }
  assert.equal(by('h3').tcr, 0.02, 'the reported figure still shows for the cross-check');
  assert.equal(t.taxableBase, 30000); assert.equal(t.taxableUsd, 0);
  assert.deepEqual(t.unknown, { count: 4, usd: 14000 });
});

test('a stock fund with a very high trailing yield falls to reported', () => {
  const rec = { yld: 0.07, mix: mix({ qdi: 0.95, s199a: 0 }), tcr: { 10: 0.006 } };
  assert.equal(oneFund(rec, doc({ us_stock: 0.92 })).src, 'reported');
  assert.equal(oneFund(rec, doc({ us_stock: 0.5, bond: 0.5 })).src, 'distributions', 'not a stock fund');
  assert.equal(oneFund({ ...rec, yld: 0.06 }, doc({ us_stock: 0.92 })).src, 'distributions', 'not above 6%');
});

test('cash and money market funds', () => {
  const mmf = cls => ({ kind: 'cash', cls, mmf: true, by: 'library' });
  const t = run({
    holdings: [hold('h1', 'CORE', 10000), hold('h2', 'MMA', 10000), hold('h3', 'MMB', 10000), hold('h5', 'MMD', 10000), hold('h6', 'MME', 10000)],
    res: { h1: { kind: 'cash', by: 'rule' }, h2: mmf('A'), h3: mmf('B'), h5: mmf('D'), h6: mmf('E') },
    tax: { A: { yld: 0.045, mix: mix({ qdi: 0, s199a: 0 }) }, B: { tcr: { 10: 0.015 } }, D: {} },
    stand: STAND });
  const by = id => t.rows.find(r => r.id === id);
  near(by('h1').drag, D_CASH); assert.equal(by('h1').src, 'estimate');
  near(by('h2').drag, 0.045 * 0.408); assert.equal(by('h2').src, 'distributions');
  near(by('h3').drag, 0.015 + 0.015 / 0.37 * 0.038); assert.equal(by('h3').src, 'reported');
  near(by('h5').drag, D_CASH); assert.equal(by('h5').src, 'estimate', 'a record with no figures');
  near(by('h6').drag, D_CASH); assert.equal(by('h6').src, 'estimate', 'no record at all');
  assert.equal(by('h3').tcr, 0.015); assert.equal(by('h3').stock, 0);
  // the cash stand-in takes only a yield; without one, cash has no figure
  const bare = run({ holdings: [hold('h1', 'CORE', 1)], res: { h1: { kind: 'cash' } }, stand: { cash: { yld: 0.04 } }, opts: LOW }).rows[0];
  near(bare.drag, 0.04 * 0.24);
  const none = run({ holdings: [hold('h1', 'CORE', 1)], res: { h1: { kind: 'cash' } }, stand: { cash: { tcr: { 10: 0.01 } } } }).rows[0];
  assert.equal(none.drag, null); assert.equal(none.note, NO_TAX);
});

test('debits and pending amounts are left out, not counted', () => {
  const t = run({ holdings: [hold('h1', 'F', 1000), hold('h2', 'CASH', -500), hold('h3', 'F', -300, 'ro')],
    res: { h1: fund('C1', 'S1'), h2: { kind: 'cash' }, h3: fund('C1', 'S1') }, docs: { S1: doc({ us_stock: 1 }) },
    tax: { C1: { tcr: { 10: 0.004 } } }, stand: STAND });
  for (const id of ['h2', 'h3']) {
    const r = t.rows.find(x => x.id === id);
    assert.equal(r.drag, null); assert.equal(r.usd, 0); assert.equal(r.note, 'A debit or pending amount; no tax on it.'); assert.equal(r.src, null);
  }
  assert.deepEqual(t.unknown, { count: 0, usd: 0 });
  assert.deepEqual(t.debits, { count: 2, usd: 800 }, 'counted on their own, as positive dollars');
  assert.equal(t.taxableBase, 1000); assert.equal(t.sheltered.usd, 0);
  assert.deepEqual(run({ holdings: [hold('h1', 'F', 1000)], res: { h1: fund('C1', 'S1') }, tax: { C1: { tcr: { 10: 0.004 } } } }).debits, { count: 0, usd: 0 });
});

test('a fund waits for its holdings doc before using its distributions', () => {
  // without the doc there is no muni share or stock share to go on, so the reported figure is used
  const rec = { yld: 0.03, mix: { ftc_pct: 0, ltcg: 0, stcg: 0, year: 2025 }, tcr: { 10: 0.0002 } };
  const r = oneFund(rec, null);
  assert.equal(r.src, 'reported'); near(r.drag, 0.0002);
  assert.equal(r.note, "From the fund's own reported tax cost (10-year), as reported at top rates.");
  assert.equal(oneFund({ yld: 0.03, mix: rec.mix }, null).drag, null);
});

test("tcr carries the fund's own reported figure", () => {
  assert.equal(oneFund({ tcr: { 1: 0.01, 5: 0.008, 10: 0.006 } }, doc({ us_stock: 1 })).tcr, 0.006);
  assert.equal(oneFund({ tcr: { 1: 0.01, 5: 0.008 } }, doc({ us_stock: 1 })).tcr, 0.008);
  assert.equal(oneFund({ tcr: { 10: 0 } }, doc({ us_stock: 1 })).tcr, 0, 'a reported 0 is a figure');
  assert.equal(oneFund({ yld: 0.01, mix: mix({ qdi: 1, s199a: 0 }) }, doc({ us_stock: 1 })).tcr, null);
  const s = run({ holdings: [hold('h1', 'AAPL', 1)], res: { h1: { kind: 'stock' } }, stand: STAND }).rows[0];
  assert.equal(s.tcr, null);
});

test('tax-exempt money market funds pay no federal tax', () => {
  const NOTE = 'Tax-exempt money market fund; its income is generally free of federal tax.';
  const mmf = (cls, name) => ({ kind: 'cash', cls, mmf: true, by: 'library', ...(name ? { name } : {}) });
  const ordinary = { yld: 0.03, mix: mix({ qdi: 0, s199a: 0 }), tcr: { 10: 0.01 } };   // figures that would tax it as ordinary income
  const t = run({
    holdings: [hold('h1', 'VMSXX', 10000), { ...hold('h2', 'MMX', 10000), desc: 'MUNICIPAL MONEY MARKET' },
      hold('h3', 'BCTXX', 10000), { ...hold('h4', 'CORE', 10000), desc: 'TAX-EXEMPT MONEY MARKET' }, hold('h5', 'GOVT', 10000),
      { ...hold('h6', 'CORE', 10000), desc: 'MONEY MARKET (SWEEP)' }, { ...hold('h7', 'TEL', 10000), desc: 'COMMUNICATIONS TREASURY MONEY MARKET' }],
    res: { h1: mmf('VMS', 'Vanguard Municipal Money Market Fund'), h2: mmf('MX'), h3: mmf('BCT', 'California Tax-Free Money Market Fund'),
      h4: { kind: 'cash', by: 'rule' }, h5: mmf('GV', 'Government Money Market Fund'), h6: { kind: 'cash', by: 'rule' }, h7: mmf('TL') },
    tax: { VMS: ordinary, MX: ordinary, BCT: ordinary }, stand: STAND });
  const by = id => t.rows.find(r => r.id === id);
  for (const id of ['h1', 'h2', 'h3', 'h4']) {
    const r = by(id);
    assert.equal(r.drag, 0, id); assert.equal(r.exempt, 1, id); assert.equal(r.src, 'estimate', id); assert.equal(r.note, NOTE, id);
  }
  near(by('h5').drag, D_CASH); assert.equal(by('h5').exempt, 0); assert.equal(by('h5').src, 'estimate');
  near(by('h6').drag, D_CASH); assert.equal(by('h6').exempt, 0);
  near(by('h7').drag, D_CASH, '"Communications" is not "municipal"'); assert.equal(by('h7').exempt, 0);
  assert.equal(by('h1').tcr, 0.01, 'the reported figure still shows for the cross-check');
  near(t.taxableUsd, 30000 * D_CASH); assert.equal(t.taxableBase, 70000);
});

test('stock and exempt shares stay between 0 and 1', () => {
  // a futures-hedged fund's long side can sum above 1: long bond 1.05 x muni .99 = 1.04
  const r = oneFund({ tcr: { 10: 0 } }, doc({ bond: 1.05, cash: 0.02 }, { muni: 0.99 }));
  assert.equal(r.exempt, 1);
  const s = oneFund({ tcr: { 10: 0.004 } }, doc({ us_stock: 0.8, intl_stock: 0.45, cash: -0.25 }));
  assert.ok(s.stock <= 1); assert.equal(s.stock, 1);
});

test('ftc: the foreign tax credit a taxable account can use', () => {
  const foreign = doc({ intl_stock: 1 });
  const rule1 = oneFund({ yld: 0.045, mix: mix({ qdi: 0.6, s199a: 0, ftc_pct: 0.07 }) }, foreign);
  assert.equal(rule1.src, 'distributions');
  near(rule1.ftc, 0.00315);

  // Estimated from stand-ins: the fund's international share of the international stand-in's credit.
  const stand = { ...STAND, intl_stock: { yld: 0.03, mix: mix({ qdi: 0.585, s199a: 0, ftc_pct: 0.1 }) } };
  const one = (s, d = doc({ us_stock: 0.6, intl_stock: 0.4 })) => run({ holdings: [hold('h1', 'F', 100000)],
    res: { h1: fund('C1', 'S1') }, docs: { S1: d }, stand: s }).rows[0];
  assert.equal(one(stand).src, 'estimate');
  near(one(stand).ftc, 0.0012);
  assert.equal(one({ ...STAND, intl_stock: { yld: 0.03, mix: mix({ qdi: 0.585, s199a: 0 }) } }).ftc, 0);   // no credit on the stand-in
  assert.equal(one({ ...STAND, intl_stock: undefined }).ftc, 0);
  assert.equal(one({ ...stand, intl_stock: { yld: 0.03, mix: mix({ ftc_pct: -0.1 }) } }).ftc, 0);

  assert.equal(oneFund({ yld: 0.038, mix: mix({ qdi: 0, s199a: 0, ftc_pct: 0 }) }, doc({ bond: 1 })).ftc, 0);
  const others = run({ holdings: [hold('b', 'BOND', 1000), hold('s', 'STK', 1000), hold('d', 'DEBIT', -5)],
    res: { b: { kind: 'bond', bondType: 'treasury' }, s: { kind: 'stock' } }, stand }).rows;
  assert.deepEqual(others.map(r => r.ftc), [0, 0, 0]);
});

test('how: what each figure rests on, for the sources drawer', () => {
  const all = doc({ us_stock: 1 });
  assert.equal(oneFund({ yld: 0.02, mix: mix({ qdi: 1, s199a: 0 }) }, all).how, null, 'distributions name their source in the record');
  assert.deepEqual(oneFund({ tcr: { 1: 0.02, 5: 0.01 } }, all).how, { years: '5', adjusted: true }, 'the longest period reported');
  assert.deepEqual(oneFund({ tcr: { 10: 0.01 } }, doc({ other: 1 })).how, { years: '10', adjusted: false }, 'no stock or bond share: as reported');
  const est = run({ holdings: [hold('h1', 'F', 1000), hold('h2', 'AAPL', 1000), hold('h3', 'UST', 1000), hold('h4', 'CASH', 1000), hold('h5', 'MUNI', 1000), hold('h6', 'X', 1000)],
    res: { h1: fund('C1', 'S1'), h2: { kind: 'stock' }, h3: { kind: 'bond', bondType: 'treasury' }, h4: { kind: 'cash' }, h5: { kind: 'bond', bondType: 'muni' } },
    docs: { S1: doc({ us_stock: 0.6, intl_stock: 0.3, cash: 0.1 }) }, stand: STAND }).rows;
  assert.deepEqual(est.map(r => r.src), ['estimate', 'estimate', 'estimate', 'estimate', 'estimate', null]);
  assert.deepEqual(est[0].how, { stands: ['us_stock', 'intl_stock', 'cash'] }, 'only the kinds the fund holds');
  assert.deepEqual(est[1].how, { stands: ['us_stock'] });
  assert.deepEqual(est[2].how, { stands: ['bond'] });
  assert.deepEqual(est[3].how, { stands: ['cash'] });
  assert.equal(est[4].how, null, 'a muni bond: its note says why the tax is zero');
  assert.equal(est[5].how, null, 'no figure');
  assert.equal(run({ holdings: [{ ...hold('h1', 'F', -50) }], res: { h1: fund('C1') } }).rows[0].how, null, 'a debit');
});
