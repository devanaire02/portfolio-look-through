import test from 'node:test';
import assert from 'node:assert/strict';
import { costs, costOverTime } from '../js/engine/costs.js';

const near = (a, b) => Math.abs(a - b) < 1e-12;
const table = {
  CLOW: { g: 0.0003, n: 0.0003, wv: null, we: null, af: null, fl: null, dl: null, ib: null, d: '2026-04-28', url: 'https://example.org/a' },
  CHI: { g: 0.002, n: 0.002, wv: null, we: null, af: null, fl: null, dl: null, ib: null, d: '2026-04-28', url: 'https://example.org/b' },
  CWV: { g: 0.006, n: 0.0045, wv: 0.0015, we: '2027-04-30', af: 0.0008, fl: 0.0575, dl: 0.01, ib: 0.0002, d: '2026-05-01', url: 'https://example.org/c' },
};
const lib = { fee: cls => table[cls] ?? null };
const acct = [{ id: 'a1', name: 'Brokerage', type: 'taxable' }];
const hold = (id, sym, value, extra = {}) => ({ id, acct: 'a1', sym, cusip: null, desc: `${sym} fund`, value, ...extra });
const mk = (holdings, res) => [{ v: 1, label: '', accounts: acct, holdings, settings: { growth: 0.05 } }, new Map(Object.entries(res))];

test('yearly cost and the weighted ratio', () => {
  const [h, res] = mk(
    [hold('h1', 'AAPL', 50000), hold('h2', 'LOW', 600000), hold('h3', 'HI', 400000), hold('h4', 'NOFEE', 100000)],
    { h1: { kind: 'stock', name: 'Apple' }, h2: { kind: 'fund', cls: 'CLOW' }, h3: { kind: 'fund', cls: 'CHI' }, h4: { kind: 'fund', cls: 'NOCLASS' } });
  const c = costs(h, res, lib);
  assert.equal(c.yearly, 980);
  assert.equal(c.base, 1050000);
  assert.ok(near(c.ratio, 980 / 1050000));
  assert.deepEqual(c.unknown, { count: 1, usd: 100000 });
  const nf = c.rows.find(r => r.sym === 'NOFEE');
  assert.equal(nf.why, 'No fee data for this fund yet.');
  assert.equal(nf.net, null);
  assert.equal(c.rows.find(r => r.sym === 'AAPL').yearly, 0);
});

test('sales charges and waivers are shown, not added', () => {
  const [h, res] = mk([hold('h1', 'WV', 100000)], { h1: { kind: 'fund', cls: 'CWV' } });
  const c = costs(h, res, lib);
  const r = c.rows[0];
  assert.ok(near(c.yearly, 450));
  assert.equal(r.net, 0.0045); assert.equal(r.gross, 0.006); assert.equal(r.waiverEnd, '2027-04-30');
  assert.equal(r.front, 0.0575); assert.equal(r.deferred, 0.01);
  assert.equal(r.af, 0.0008); assert.equal(r.ib, 0.0002);
  assert.equal(r.url, 'https://example.org/c'); assert.equal(r.d, '2026-05-01'); assert.equal(r.why, null);
  const plain = costs(...mk([hold('h1', 'HI', 1000)], { h1: { kind: 'fund', cls: 'CHI' } }), lib).rows[0];
  assert.equal(plain.gross, null); assert.equal(plain.waiverEnd, null); assert.equal(plain.front, null);
});

test('live funds, trusts, bonds and other kinds', () => {
  const [h, res] = mk(
    [hold('h1', 'LIVE', 100000), hold('h2', 'LNOER', 50000), hold('h3', 'GLD', 20000), hold('h4', 'MUNI', 10000),
     hold('h5', 'ANN', 30000), hold('h6', 'X', 5000), hold('h7', 'CASH', 7000)],
    { h1: { kind: 'fund', series: 'live:LIVE', cls: null, by: 'live', er: 0.001, doc: { url: 'https://example.org/live', asof: '2026-12-01' } },
      h2: { kind: 'fund', cls: null, by: 'live', er: null }, h3: { kind: 'trust', cls: 'CHI', asset: 'gold' },
      h4: { kind: 'bond', bondType: 'muni' }, h5: { kind: 'bond', bondType: 'annuity' }, h6: { kind: 'other' }, h7: { kind: 'cash' } });
  const c = costs(h, res, lib);
  assert.ok(near(c.yearly, 100 + 40));
  assert.equal(c.base, 100000 + 20000 + 10000 + 7000);
  assert.deepEqual(c.unknown, { count: 3, usd: 85000 });
  const by = s => c.rows.find(r => r.sym === s);
  assert.equal(by('LIVE').url, 'https://example.org/live'); assert.equal(by('LIVE').d, '2026-12-01');
  assert.equal(by('LNOER').why, 'No fee data for this fund yet.');
  assert.equal(by('ANN').why, "Costs for this kind of holding aren't published in a standard form.");
  assert.equal(by('X').why, "Costs for this kind of holding aren't published in a standard form.");
  assert.equal(by('MUNI').yearly, 0);
});

test('negative values are left out entirely', () => {
  const [h, res] = mk([hold('h1', 'HI', 100000), hold('h2', 'CASH', -5000), hold('h3', 'NOFEE', -2000)],
    { h1: { kind: 'fund', cls: 'CHI' }, h2: { kind: 'cash' }, h3: { kind: 'fund', cls: 'NOCLASS' } });
  const c = costs(h, res, lib);
  assert.equal(c.base, 100000); assert.equal(c.yearly, 200);
  assert.deepEqual(c.unknown, { count: 0, usd: 0 });
  const r = c.rows.find(x => x.id === 'h3');
  assert.equal(r.why, null); assert.equal(r.yearly, 0);
});

test('cost over time', () => {
  const r = costOverTime(1000000, 0.002, 0.05);
  assert.deepEqual(r.map(x => [x.years, x.paid.toFixed(2), x.lost.toFixed(2)]),
    [[10, '26156.11', '6130.14'], [20, '67917.17', '36222.23'], [30, '134593.23', '117341.63']]);
  assert.equal(r[0].gross.toFixed(2), '1628894.63');
  assert.equal(r[0].net.toFixed(2), '1596608.38');
});

test('nothing known: no ratio, not zero', () => {
  const [h, res] = mk([hold('h1', 'NOFEE', 100000)], { h1: { kind: 'fund', cls: 'NOCLASS' } });
  const c = costs(h, res, lib);
  assert.equal(c.ratio, null); assert.equal(c.yearly, null); assert.equal(c.base, 0);
  assert.deepEqual(c.unknown, { count: 1, usd: 100000 });
  assert.deepEqual(costOverTime(c.base, c.ratio, 0.05), []);
  assert.deepEqual(costOverTime(0, 0, 0.05), []);
});

test('an unidentified holding never gets the "not published" reason', () => {
  const NOT_STANDARD = "Costs for this kind of holding aren't published in a standard form.";
  const [h, res] = mk([hold('h1', 'AGTHX', 1000), hold('h2', 'ZZZ', 2000), hold('h3', 'ANN', 3000), hold('h4', 'MINE', 4000)], {
    h1: { kind: 'other', by: 'none', reason: 'fund library' },   // looked up, not found
    h3: { kind: 'bond', bondType: 'annuity' },
    h4: { kind: 'other', by: 'user' } });                       // h2 has no resolution at all
  const by = s => costs(h, res, lib).rows.find(r => r.sym === s);
  assert.equal(by('AGTHX').why, 'No fee data for this holding yet.');
  assert.notEqual(by('AGTHX').why, NOT_STANDARD);
  assert.equal(by('ZZZ').why, 'No fee data for this holding yet.');
  assert.equal(by('ANN').why, NOT_STANDARD);
  assert.equal(by('MINE').why, NOT_STANDARD);
});
