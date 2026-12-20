import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookThrough, lineUnit, nextUnit, pickUnit, MAX_LINES } from '../js/engine/lookthrough.js';
import { stockGroups } from '../js/engine/overlap.js';

const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;
const side = o => ({ cash: 0, us_stock: 0, intl_stock: 0, bond: 0, other: 0, not_classified: 0, ...o });
const doc = (s, long, pos, extra = {}) => ({
  s, n: s, asof: '2026-11-30', src: 'library', url: null, cov: 1, partial: false, stale: false, fof: false, other: 0,
  x: { alloc: { long: side(long), short: side(extra.short || {}), net: side(extra.net || long) }, bond: extra.bond || { dur: null, ig: null } },
  pos,
});
const stk = (k, p, extra = {}) => ({ k, n: 'Name ' + k, t: k, a: 'stock', p, c: 'US', sec: 'Tech', via: null, ...extra });

const A = doc('A', { us_stock: .9, cash: .1 }, [stk('K1', .5), stk('K2', .4)]);
const B = doc('B', { us_stock: .5, bond: .5 }, [stk('K1', .25), stk('K3', .25), { k: 'B1', n: 'Bond', t: null, a: 'bond', p: .5, c: 'US', sec: null, via: null }], { bond: { dur: 6, ig: .9 } });
const acct = [{ id: 'a1', name: 'Joint', type: 'taxable' }, { id: 'a2', name: 'Roth', type: 'roth' }];
const hold = (id, acct, sym, value, extra = {}) => ({ id, acct, sym, cusip: null, desc: sym, value, qty: null, basis: null, cash: false, kind: null, bond: null, ...extra });
const house = holdings => ({ v: 1, label: '', accounts: acct, holdings, settings: { growth: .05 } });
const fundRes = (s, extra = {}) => ({ kind: 'fund', series: s, cls: null, by: 'library', ...extra });

const base = () => ({
  h: house([hold('H1', 'a1', 'AAA', 600), hold('H2', 'a2', 'BBB', 400)]),
  res: new Map([['H1', fundRes('A')], ['H2', fundRes('B')]]),
  docs: new Map([['A', A], ['B', B]]),
});

test('weights become dollars', () => {
  const { h, res, docs } = base();
  const lt = lookThrough(h, res, docs);
  assert.equal(lt.total, 1000);
  assert.ok(near(lt.alloc.net.us_stock, 0.74)); assert.ok(near(lt.alloc.net.cash, 0.06)); assert.ok(near(lt.alloc.net.bond, 0.2));
  assert.deepEqual(lt.companies.map(c => [c.k, c.usd]), [['K1', 400], ['K2', 240], ['K3', 100]]);
  assert.deepEqual(lt.companies[0].via, [{ id: 'H1', usd: 300 }, { id: 'H2', usd: 100 }]);
  assert.equal(lt.bonds.usd, 200); assert.equal(lt.bonds.dur, 6); assert.equal(lt.bonds.ig, 0.9);
  assert.equal(lt.bonds.durCover, 1); assert.equal(lt.hasShort, false);
  assert.equal(lt.stockUsd, 740); assert.equal(lt.coverage, 1);
  assert.equal(lt.rows.length, 2); assert.equal(lt.rows[0].acct, 'Joint'); assert.equal(lt.rows[0].live, false);
});

test('a stock held directly joins the same company', () => {
  const { h, res, docs } = base();
  h.holdings.push(hold('H3', 'a1', 'AAPL', 100));
  res.set('H3', { kind: 'stock', k: 'K2', name: 'Name K2', c: 'US', by: 'library' });
  const lt = lookThrough(h, res, docs);
  assert.equal(lt.companies.find(c => c.k === 'K2').usd, 340);
  assert.equal(lt.companies.find(c => c.k === 'K2').via.length, 2);
  assert.ok(near(lt.alloc.net.us_stock, 840 / 1100));
});

test('trusts, missing documents and unknowns are counted and explained', () => {
  const { h, res, docs } = base();
  h.holdings.push(hold('H3', 'a1', 'GLD', 50), hold('H4', 'a1', 'DROPX', 100), hold('H5', 'a2', 'ZZZ', 30));
  res.set('H3', { kind: 'trust', series: 'G', cls: null, asset: 'gold', by: 'library' });
  res.set('H4', fundRes('D'));
  res.set('H5', { kind: 'other', by: 'none', reason: 'Not found.' });
  docs.set('D', null);
  const lt = lookThrough(h, res, docs);
  assert.equal(lt.total, 1180);
  assert.equal(lt.other.gold, 50);
  assert.ok(near(lt.alloc.net.other, 50 / 1180));
  assert.ok(near(lt.alloc.net.not_classified, 130 / 1180));
  assert.deepEqual(lt.unknown, [{ id: 'H4', reason: 'Holdings file not available.' }, { id: 'H5', reason: 'Not found.' }]);
  assert.ok(lt.coverage < 1 && lt.coverage > 0.8);
});

test('negatives and shorts', () => {
  const { h, res, docs } = base();
  h.holdings.push(hold('H3', 'a1', 'CASH', -100, { cash: true }));
  res.set('H3', { kind: 'cash', by: 'rule' });
  let lt = lookThrough(h, res, docs);
  assert.equal(lt.total, 900);
  const S = doc('S', { us_stock: 1.1 }, [stk('K1', 1.1), stk('K9', -.1)], { short: { us_stock: -.1 }, net: { us_stock: 1 } });
  h.holdings.push(hold('H4', 'a1', 'SSS', 100));
  res.set('H4', fundRes('S')); docs.set('S', S);
  lt = lookThrough(h, res, docs);
  assert.equal(lt.hasShort, true);
  assert.ok(near(lt.alloc.short.us_stock, -10 / 1000));
  assert.ok(!lt.companies.some(c => c.k === 'K9'));
  assert.equal(lt.companies.find(c => c.k === 'K1').usd, 300 + 100 + 110);
});

test('an empty household has no NaN', () => {
  const lt = lookThrough(house([]), new Map(), new Map());
  assert.equal(lt.total, 0); assert.equal(lt.coverage, 0); assert.equal(lt.alloc.net.cash, 0);
  assert.deepEqual(lt.companies, []); assert.equal(lt.bonds.dur, null);
  finite(lt);
});

function finite(v, path = 'lt') {
  if (typeof v === 'number') assert.ok(Number.isFinite(v), `${path} is ${v}`);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) finite(x, `${path}.${k}`);
}

test('an all-negative household has no NaN or Infinity', () => {
  const h = house([hold('H1', 'a1', 'CASH', -100, { cash: true }), hold('H2', 'a1', 'BBB', -50)]);
  const res = new Map([['H1', { kind: 'cash', by: 'rule' }], ['H2', fundRes('B')]]);
  finite(lookThrough(h, res, new Map([['B', B]])));
});

test('a fund with no asset mix is unknown, not zero', () => {
  const h = house([hold('H1', 'a1', 'NOMIX', 100)]);
  const lt = lookThrough(h, new Map([['H1', fundRes('N')]]), new Map([['N', { pos: [], cov: 1 }]]));
  assert.equal(lt.alloc.net.not_classified, 1);
  assert.deepEqual(lt.unknown, [{ id: 'H1', reason: "This fund's holdings file has no asset mix." }]);
});

test('a small rounding remainder is not flagged; a big shortfall is topped up; excess is kept', () => {
  const run = long => {
    const h = house([hold('H1', 'a1', 'AAA', 1000)]);
    return lookThrough(h, new Map([['H1', fundRes('R')]]), new Map([['R', doc('R', long, [])]]));
  };
  let lt = run({ us_stock: .998 });
  assert.deepEqual(lt.unknown, []);
  lt = run({ us_stock: .8 });
  assert.ok(near(lt.alloc.net.not_classified, .2)); assert.ok(near(lt.alloc.long.not_classified, .2)); assert.equal(lt.unknown.length, 1);
  lt = run({ us_stock: 1.02 });
  assert.ok(near(lt.alloc.net.us_stock, 1.02)); assert.equal(lt.alloc.net.not_classified, 0); assert.deepEqual(lt.unknown, []);
});

test('a stock with no country is listed as unknown', () => {
  const h = house([hold('H1', 'a1', 'XYZ', 100)]);
  const lt = lookThrough(h, new Map([['H1', { kind: 'stock', k: 'K', name: 'X', c: null, by: 'library' }]]), new Map());
  assert.equal(lt.alloc.net.not_classified, 1);
  assert.deepEqual(lt.unknown, [{ id: 'H1', reason: 'Country not available.' }]);
});

test('a missing document always says so, and unknown coverage stays null', () => {
  const h = house([hold('H1', 'a1', 'DROPX', 100), hold('H2', 'a1', 'LIVE', 100)]);
  const res = new Map([['H1', fundRes('D', { reason: 'earlier reason' })], ['H2', fundRes('live:LIVE', { by: 'live' })]]);
  const lt = lookThrough(h, res, new Map([['D', null], ['live:LIVE', { ...A, s: 'live:LIVE', cov: null }]]));
  assert.deepEqual(lt.unknown, [{ id: 'H1', reason: 'Holdings file not available.' }]);
  assert.equal(lt.rows[1].cov, null); assert.equal(lt.rows[0].cov, null); assert.equal(lt.rows[1].live, true);
  assert.equal(lt.coverage, 0);
});

test('individual bonds count by type and years to maturity', () => {
  const h = house([hold('H1', 'a1', null, 100), hold('H2', 'a1', null, 300)]);
  const res = new Map([
    ['H1', { kind: 'bond', bondType: 'muni', maturity: '2029-01-01', by: 'figi' }],
    ['H2', { kind: 'bond', bondType: 'treasury', maturity: '2031-01-01', by: 'figi' }]]);
  const lt = lookThrough(h, res, new Map(), { today: new Date('2027-01-01T00:00:00Z') });
  assert.equal(lt.bonds.own.usd, 400); assert.deepEqual(lt.bonds.own.byType, { muni: 100, treasury: 300 });
  assert.ok(Math.abs(lt.bonds.own.years - (2 * .25 + 4 * .75)) < 0.05);
  assert.equal(lt.bonds.usd, 400); assert.equal(lt.bonds.dur, null);
});

test('line size', () => {
  assert.equal(lineUnit(2300000), 2500); assert.equal(lineUnit(300000), 500); assert.equal(lineUnit(5000), 5);
  assert.equal(lineUnit(40000000), 50000); assert.equal(lineUnit(0), 1);
});

test('the same series twice is one fund', () => {
  const h = house([hold('H1', 'a1', 'VTSAX', 300), hold('H2', 'a2', 'VTI', 100)]);
  const res = new Map([['H1', fundRes('A')], ['H2', fundRes('A')]]);
  const docs = new Map([['A', A]]);
  const lt = lookThrough(h, res, docs);
  assert.deepEqual(lt.companies.find(c => c.k === 'K1').via, [{ id: 'H1', usd: 150 }, { id: 'H2', usd: 50 }]);
  const g = stockGroups(h, res, docs);
  assert.equal(g.length, 1); assert.equal(g[0].label, 'VTSAX · VTI'); assert.equal(g[0].usd, 400);
  assert.deepEqual(g[0].holdings, ['H1', 'H2']);
});

// What the lines picture draws, per holding: stock to companies, not_classified to "Not yet sorted", the rest to
// "Bonds, cash and other". It has to add up to the same figures as the mix.
test('each holding splits into stock, not yet sorted and other, matching the mix', () => {
  const { h, res, docs } = base();
  docs.set('G', doc('G', { us_stock: .6, cash: .2 }, [stk('K1', .3), stk('K4', .2)]));   // an asset mix that sums to 0.8
  h.holdings.push(hold('H3', 'a1', 'GAP', 100000), hold('H4', 'a1', 'DROPX', 500), hold('H5', 'a2', 'ZZZ', 300),
    hold('H6', 'a1', 'GLD', 200), hold('H7', 'a1', 'AAPL', 700), hold('H8', 'a1', null, 50, { cash: true }));
  res.set('H3', fundRes('G')); res.set('H4', fundRes('D')); docs.set('D', null);
  res.set('H5', { kind: 'other', by: 'none', reason: 'Not found.' });
  res.set('H6', { kind: 'trust', series: 'T', cls: null, asset: 'gold', by: 'library' });
  res.set('H7', { kind: 'stock', k: 'K2', name: 'Name K2', c: null, by: 'library' });
  res.set('H8', { kind: 'cash', by: 'rule' });
  const lt = lookThrough(h, res, docs);
  const row = id => Object.fromEntries(Object.entries(lt.rows.find(r => r.id === id).split).map(([k, x]) => [k, Math.round(x * 1e6) / 1e6]));
  assert.deepEqual(row('H3'), { stock: 60000, unsorted: 20000, other: 20000 }, 'the 20% the asset mix leaves out is not yet sorted');
  assert.deepEqual(row('H1'), { stock: 540, unsorted: 0, other: 60 });
  assert.deepEqual(row('H4'), { stock: 0, unsorted: 500, other: 0 }, 'no holdings file');
  assert.deepEqual(row('H5'), { stock: 0, unsorted: 300, other: 0 }, 'not identified');
  assert.deepEqual(row('H6'), { stock: 0, unsorted: 0, other: 200 }, 'a trust counts as other');
  assert.deepEqual(row('H7'), { stock: 700, unsorted: 0, other: 0 }, 'a stock held directly is a company');
  assert.deepEqual(row('H8'), { stock: 0, unsorted: 0, other: 50 });
  for (const r of lt.rows) assert.ok(near(r.split.stock + r.split.unsorted + r.split.other, Math.max(0, r.value)), r.id);
  // Not yet sorted in the picture is the mix's not_classified, less a direct stock whose country is unknown
  // (still a company in the picture, still unsorted by region in the mix).
  const unsorted = lt.rows.reduce((t, r) => t + r.split.unsorted, 0);
  assert.ok(near(unsorted, lt.alloc.net.not_classified * lt.total - 700, 1e-6));
});

test('a fund whose own file has unsorted weight sends it to not yet sorted', () => {
  const { h, res, docs } = base();
  docs.set('A', doc('A', { us_stock: .85, cash: .05, not_classified: .1 }, [stk('K1', .5), stk('K2', .3)]));
  const lt = lookThrough(h, res, docs);
  const r = lt.rows[0].split;
  assert.ok(near(r.stock, 510, 1e-6) && near(r.unsorted, 60, 1e-6) && near(r.other, 30, 1e-6), JSON.stringify(r));
});

test('negative holdings draw nothing; the line size comes from what is drawn', () => {
  const h = house([hold('H1', 'a1', 'AAA', 2300000), hold('H2', 'a1', null, -2000000, { cash: true })]);
  const res = new Map([['H1', fundRes('A')], ['H2', { kind: 'cash', by: 'rule' }]]);
  const lt = lookThrough(h, res, new Map([['A', A]]));
  assert.equal(lt.total, 300000); assert.equal(lt.positiveTotal, 2300000);
  assert.deepEqual(lt.rows[1].split, { stock: 0, unsorted: 0, other: 0 });
  assert.equal(lineUnit(lt.positiveTotal), 2500, 'a margin debit does not shrink the line size');
  const under = lookThrough(house([hold('H1', 'a1', 'AAA', 1000000), hold('H2', 'a1', null, -1500000, { cash: true })]),
    new Map([['H1', fundRes('A')], ['H2', { kind: 'cash', by: 'rule' }]]), new Map([['A', A]]));
  assert.ok(under.total < 0); assert.equal(lineUnit(under.positiveTotal), 1000, 'a total at or below zero still has a sane line size');
});

test('the line size steps up the same ladder until the lines are few enough', () => {
  assert.deepEqual([1, 2, 2.5, 5, 10, 2500, 5000, 10000].map(nextUnit), [2, 2.5, 5, 10, 20, 5000, 10000, 20000]);
  assert.equal(MAX_LINES, 1200);
  assert.equal(pickUnit([1000000, 1300000], 2300000), 2500, 'few pieces: the plain line size');
  const crumbs = Array(2000).fill(500);   // $1M in 2,000 pieces of half a line each: each rounds up to a line
  const u = pickUnit(crumbs, 1000000);
  assert.equal(u, 2000);
  assert.ok(crumbs.reduce((n, v) => n + Math.round(v / u), 0) <= MAX_LINES);
  assert.equal(pickUnit([], 0), 1); assert.equal(pickUnit([-5], 0), 1);
});
