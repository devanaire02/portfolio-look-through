import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookThrough } from '../js/engine/lookthrough.js';
import { stockGroups, overlapOf, pairs, shared, grid, contrast, dotRem } from '../js/engine/overlap.js';

const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;
const side = o => ({ cash: 0, us_stock: 0, intl_stock: 0, bond: 0, other: 0, not_classified: 0, ...o });
const doc = (s, stock, pos) => ({
  s, n: s, asof: '2026-11-30', src: 'library', url: null, cov: 1, partial: false, stale: false, fof: false, other: 0,
  x: { alloc: { long: side({ us_stock: stock, cash: 1 - stock }), short: side(), net: side({ us_stock: stock, cash: 1 - stock }) }, bond: { dur: null, ig: null } },
  pos: pos.map(([k, p]) => ({ k, n: k, t: k, a: 'stock', p, c: 'US', sec: null, via: null })),
});
const build = list => {
  const holdings = [], res = new Map(), docs = new Map();
  list.forEach(([s, value, d], i) => {
    const id = 'H' + (i + 1);
    holdings.push({ id, acct: 'a1', sym: s, cusip: null, desc: s, value, qty: null, basis: null, cash: false, kind: null, bond: null });
    res.set(id, { kind: 'fund', series: s, cls: null, by: 'library' }); docs.set(s, d);
  });
  const h = { v: 1, label: '', accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }], holdings, settings: { growth: .05 } };
  return { h, res, docs, lt: lookThrough(h, res, docs), groups: stockGroups(h, res, docs) };
};

test('overlap is the smaller weight, summed', () => {
  const { groups } = build([['A', 600, doc('A', .9, [['K1', .5], ['K2', .4]])], ['B', 400, doc('B', .5, [['K1', .25], ['K3', .25]])]]);
  const [a, b] = ['A', 'B'].map(id => groups.find(g => g.id === id));
  assert.ok(near(overlapOf(a, b), 0.25)); assert.ok(near(overlapOf(b, a), 0.25));
  assert.deepEqual(pairs(groups).map(p => [p.a.id, p.b.id, p.v]), [['A', 'B', 0.25]]);
});

test('bond-heavy funds are not groups', () => {
  const { groups } = build([['A', 600, doc('A', .9, [['K1', .5]])], ['Z', 400, doc('Z', .05, [['K1', .05]])]]);
  assert.deepEqual(groups.map(g => g.id), ['A']);
});

test('companies shared by several funds', () => {
  const { lt, groups } = build([['A', 500, doc('A', 1, [['K1', .5], ['K2', .5]])], ['B', 300, doc('B', 1, [['K1', .4], ['K3', .6]])], ['C', 200, doc('C', 1, [['K1', .3], ['K4', .7]])]]);
  const s = shared(lt, groups);
  assert.equal(s.k, 3); assert.equal(s.count, 1);
  assert.ok(near(s.usd, 250 + 120 + 60)); assert.ok(near(s.share, 430 / 1000));
});

test('one stock fund: nothing to pair', () => {
  const { lt, groups } = build([['A', 500, doc('A', 1, [['K1', 1]])]]);
  assert.deepEqual(pairs(groups), []); assert.equal(shared(lt, groups), null); assert.equal(contrast(groups, groups), null);
});

test('contrast picks a modest overlap first', () => {
  const { groups } = build([
    ['L', 900, doc('L', 1, [['K1', .88], ['K2', .12]])],
    ['X', 300, doc('X', 1, [['K1', .88], ['K5', .12]])],
    ['Y', 200, doc('Y', 1, [['K2', .18], ['K6', .82]])],
    ['W', 100, doc('W', 1, [['K1', .05], ['K7', .95]])]]);
  const c = contrast(groups, groups);
  assert.equal(c.a.id, 'L'); assert.equal(c.b.id, 'Y'); assert.ok(near(c.v, .12));
});

test('contrast falls back to the lowest overlap above zero, then null', () => {
  let { groups } = build([['L', 900, doc('L', 1, [['K1', .9], ['K2', .1]])], ['X', 300, doc('X', 1, [['K1', .5], ['K5', .5]])], ['W', 100, doc('W', 1, [['K1', .05], ['K7', .95]])]]);
  const c = contrast(groups, groups);
  assert.equal(c.b.id, 'W'); assert.ok(near(c.v, .05));
  ({ groups } = build([['L', 900, doc('L', 1, [['K1', 1]])], ['X', 300, doc('X', 1, [['K2', 1]])]]));
  assert.equal(contrast(groups, groups), null);
});

test('grid: top funds as columns, companies held by them as rows', () => {
  const { lt, groups } = build([['A', 600, doc('A', 1, [['K1', .5], ['K2', .5]])], ['B', 300, doc('B', 1, [['K1', .5], ['K3', .5]])], ['C', 100, doc('C', 1, [['K9', 1]])]]);
  const g = grid(lt, groups, 2, 2);
  assert.deepEqual(g.cols.map(c => c.id), ['A', 'B']);
  assert.deepEqual(g.rows.map(r => [r.company.k, r.cells]), [['K1', [300, 150]], ['K2', [300, 0]]]);
});

test('contrast: the brief values (.88, .18, .05 gives .18)', () => {
  const { groups } = build([
    ['L', 900, doc('L', 1, [['K1', .88], ['K2', .12]])],
    ['X', 300, doc('X', 1, [['K1', .88], ['K5', .12]])],
    ['Y', 200, doc('Y', 1, [['K2', .12], ['K3', .06], ['K6', .82]])],
    ['W', 100, doc('W', 1, [['K1', .05], ['K7', .95]])]]);
  const l = groups.find(g => g.id === 'L');
  l.pos = new Map([['K1', .88], ['K2', .12], ['K3', 0.06]]);
  const c = contrast(groups, groups);
  assert.ok(near(c.v, .18)); assert.equal(c.b.id, 'Y');
  assert.ok(near(overlapOf(l, groups.find(g => g.id === 'X')), .88)); assert.ok(near(overlapOf(l, groups.find(g => g.id === 'W')), .05));
});

test('contrast: lowest of two modest partners; boundaries count', () => {
  let { groups } = build([['L', 900, doc('L', 1, [['K1', .25], ['K2', .15], ['K3', .6]])], ['X', 300, doc('X', 1, [['K1', .25], ['K9', .75]])], ['Y', 200, doc('Y', 1, [['K2', .15], ['K8', .85]])]]);
  assert.equal(contrast(groups, groups).b.id, 'Y');
  for (const edge of [.10, .30]) {
    ({ groups } = build([['L', 900, doc('L', 1, [['K1', edge], ['K3', 1 - edge]])], ['X', 300, doc('X', 1, [['K1', edge], ['K9', 1 - edge]])]]));
    assert.equal(contrast(groups, groups).b.id, 'X');
  }
});

test('a dot is 0.35rem plus 1.15rem times the square root of its share of the largest cell; a zero cell has none', () => {
  assert.ok(near(dotRem(100, 100), 1.5));
  assert.ok(near(dotRem(25, 100), 0.35 + 1.15 * 0.5));
  assert.ok(near(dotRem(1, 100), 0.35 + 1.15 * 0.1));
  assert.equal(dotRem(0, 100), 0);
  assert.equal(dotRem(-5, 100), 0);
  assert.equal(dotRem(10, 0), 0);
  assert.equal(dotRem(NaN, 100), 0);
});
