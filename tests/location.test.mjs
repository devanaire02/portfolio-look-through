import test from 'node:test';
import assert from 'node:assert/strict';
import { place, RESEARCH_RANGE } from '../js/engine/location.js';
import { basis } from '../js/engine/taxes.js';

const near = (a, b, msg) => assert.ok(typeof a === 'number' && Math.abs(a - b) < 1e-9, msg ?? `${a} is not ${b}`);
const ACCTS = [{ id: 'tx', name: 'Brokerage', type: 'taxable' }, { id: 'ro', name: 'Roth IRA', type: 'roth' },
  { id: 'tr', name: 'IRA', type: 'traditional' }, { id: 'hs', name: 'HSA', type: 'hsa' }];
const TYPE = { tx: 'taxable', ro: 'roth', tr: 'traditional', hs: 'hsa' };
// A row as taxes() returns it, with only what placing and basis read.
const row = (id, value, drag, acct = 'tx', more = {}) => ({ id, acctId: acct, acctType: TYPE[acct], value, drag,
  sheltered: acct !== 'tx', stock: 0, exempt: 0, asset: null, ...more });
const at = rows => place(rows, ACCTS);
const move = (out, id) => out.moves.find(m => m.id === id);
const to = (...pairs) => pairs.map(([type, usd]) => ({ type, usd }));

test('the research range is 0.05% to 0.30% a year', () => {
  assert.deepEqual(RESEARCH_RANGE, { lo: 0.0005, hi: 0.0030 });
});

test('fills sheltered space highest drag first', () => {
  const out = at([row('low', 100000, 0.001, 'tr'), row('high', 100000, 0.008), row('mid', 50000, 0.004)]);
  near(out.today, 100000 * 0.008 + 50000 * 0.004);
  near(out.illustrated, 100000 * 0.001 + 50000 * 0.004);
  near(out.saved, 700);
  near(out.savedBps, 700 / 250000 * 10000);
  near(out.savedBps, 28);
  assert.deepEqual(move(out, 'high'), { id: 'high', from: 'taxable', to: to(['traditional', 100000]) });
  assert.deepEqual(move(out, 'low'), { id: 'low', from: 'traditional', to: to(['taxable', 100000]) });
  assert.equal(move(out, 'mid'), undefined);
  assert.equal(out.moves.length, 2);
  assert.deepEqual(out.fixed, []);
  assert.equal(out.nothing, null);
});

test('roth gets the highest stock share', () => {
  const out = at([row('bonds', 10000, 0.015), row('unknownShare', 10000, 0.012, 'tr', { stock: null }),
    row('stocks', 10000, 0.010, 'tx', { stock: 1 }), row('cashlike', 10000, 0.001, 'ro')]);
  // Sheltered room goes to the two highest drags. Neither has stock, so the IRA one stays and the other takes the Roth.
  assert.equal(move(out, 'unknownShare'), undefined);
  assert.deepEqual(move(out, 'bonds').to, to(['roth', 10000]));
  assert.deepEqual(move(out, 'cashlike').to, to(['taxable', 10000]));
  near(out.saved, 140);
  const two = at([row('mixed', 10000, 0.015, 'ro', { stock: 0.2 }), row('stocks', 10000, 0.010, 'tx', { stock: 1 }),
    row('other', 10000, 0.001, 'tr', { stock: null })]);
  assert.deepEqual(move(two, 'stocks'), { id: 'stocks', from: 'taxable', to: to(['roth', 10000]) });
  assert.deepEqual(move(two, 'mixed'), { id: 'mixed', from: 'roth', to: to(['traditional', 10000]) });
  assert.deepEqual(move(two, 'other'), { id: 'other', from: 'traditional', to: to(['taxable', 10000]) });
});

test('HSA room fills with Roth room, before traditional', () => {
  const out = at([row('a', 10000, 0.02, 'tx', { stock: 1 }), row('b', 10000, 0.01, 'tx', { stock: 0 }),
    row('x', 10000, 0.001, 'hs'), row('y', 10000, 0.001, 'tr')]);
  assert.deepEqual(move(out, 'a').to, to(['hsa', 10000]));
  assert.deepEqual(move(out, 'b').to, to(['traditional', 10000]));
});

test('a lower-stock holding already in the Roth is not pushed into the HSA', () => {
  const out = at([row('s', 10000, 0.02, 'tx', { stock: 1 }), row('r', 10000, 0.015, 'ro'), row('x', 10000, 0.001, 'hs')]);
  assert.equal(move(out, 'r'), undefined);
  assert.deepEqual(move(out, 's').to, to(['hsa', 10000]));
  assert.deepEqual(move(out, 'x').to, to(['taxable', 10000]));
  near(out.saved, 190);
});

test('splits the boundary holding', () => {
  const out = at([row('big', 30000, 0.01), row('small', 10000, 0.001, 'tr')]);
  assert.deepEqual(move(out, 'big'), { id: 'big', from: 'taxable', to: to(['taxable', 20000], ['traditional', 10000]) });
  assert.deepEqual(move(out, 'small'), { id: 'small', from: 'traditional', to: to(['taxable', 10000]) });
  near(out.today, (3) * 100);
  near(out.illustrated, (200 * 0.01 + 100 * 0.001) * 100);
  near(out.saved, (0.9) * 100);
});

test('equal drags go larger value first, then id, so the result never depends on input order', () => {
  const rows = [row('c', 10000, 0.01), row('b', 10000, 0.01), row('a', 5000, 0.01), row('z', 10000, 0.001, 'tr')];
  const out = at(rows);
  assert.deepEqual(move(out, 'b'), { id: 'b', from: 'taxable', to: to(['traditional', 10000]) });
  assert.equal(move(out, 'c'), undefined);
  assert.equal(move(out, 'a'), undefined);
  const byId = o => [...o.moves].sort((x, y) => x.id.localeCompare(y.id));   // the list itself follows the rows
  assert.deepEqual(byId(at([...rows].reverse())), byId(out));
});

test('munis stay taxable', () => {
  const out = at([row('muni', 10000, 0.02, 'tx', { exempt: 0.9 }), row('half', 10000, 0.02, 'tx', { exempt: 0.5 }),
    row('bond', 10000, 0.01), row('low', 10000, 0.001, 'tr')]);
  assert.equal(move(out, 'muni'), undefined);
  assert.equal(move(out, 'half'), undefined);
  assert.deepEqual(move(out, 'bond').to, to(['traditional', 10000]));
  const why = 'Municipal income is generally tax-free, so it stays in the taxable account.';
  assert.deepEqual(out.fixed, [{ id: 'muni', why }, { id: 'half', why }]);
  near(out.illustrated, (100 * 0.02 + 100 * 0.02 + 100 * 0.001) * 100);
});

test('a muni held in an IRA stays there and uses up its room', () => {
  const out = at([row('muni', 10000, 0, 'tr', { exempt: 1 }), row('bond', 10000, 0.01), row('low', 10000, 0.001, 'ro')]);
  assert.equal(move(out, 'muni'), undefined);
  assert.deepEqual(out.fixed, [{ id: 'muni', why: 'Municipal income is generally tax-free, so it stays in the traditional account.' }]);
  assert.deepEqual(move(out, 'bond').to, to(['roth', 10000]));
});

test('no sheltered space says so', () => {
  const out = at([row('a', 10000, 0.01), row('b', 10000, 0.02)]);
  assert.equal(out.nothing, 'no-sheltered');
  assert.equal(out.saved, 0);
  assert.equal(out.savedBps, 0);
  near(out.today, (3) * 100);
  near(out.illustrated, (3) * 100);
  assert.deepEqual(out.moves, []);
});

test('no taxable account says so', () => {
  const out = at([row('a', 10000, 0.01, 'tr', { stock: 1 }), row('b', 10000, 0.02, 'ro')]);
  assert.equal(out.nothing, 'no-taxable');
  assert.equal(out.saved, 0);
  assert.equal(out.savedBps, 0);
  assert.equal(out.today, 0);
  assert.equal(out.illustrated, 0);
  assert.deepEqual(out.moves, []);
});

test('nothing moves when the placement is already there', () => {
  const out = at([row('a', 10000, 0.02, 'tr'), row('b', 10000, 0.001)]);
  assert.equal(out.nothing, 'nothing-moves');
  assert.equal(out.saved, 0);
  assert.equal(out.savedBps, 0);
  near(out.today, out.illustrated);
});

test('unknown holdings stay put and are listed', () => {
  const out = at([row('mystery', 10000, null, 'tr', { stock: null }), row('lost', 10000, null), row('high', 10000, 0.01), row('low', 10000, 0.001, 'ro')]);
  assert.equal(move(out, 'mystery'), undefined);
  assert.equal(move(out, 'lost'), undefined);
  const why = 'No tax figures for this holding yet.';
  assert.deepEqual(out.fixed, [{ id: 'mystery', why }, { id: 'lost', why }]);
  assert.deepEqual(move(out, 'high').to, to(['roth', 10000]));   // the IRA room is taken
  near(out.today, (1) * 100);
  near(out.saved, (0.9) * 100);
  near(out.savedBps, 0.9 / 400 * 10000);
});

test('debit and zero rows are left out entirely', () => {
  const rows = [row('high', 10000, 0.01), row('low', 10000, 0.001, 'tr')];
  const out = at([...rows, row('debit', -50000, null, 'tr'), row('empty', 0, null)]);
  assert.deepEqual(out, at(rows));
  assert.deepEqual(out.fixed, []);
});

test('nothing held: no claim, and no division by zero', () => {
  const out = at([]);
  assert.equal(out.nothing, 'no-sheltered');
  assert.equal(out.saved, 0);
  assert.equal(out.savedBps, null);
});

test('the same fund in two accounts stays where it is', () => {
  const out = at([row('vti-tx', 100, 0.003), row('vti-ro', 50, 0.003, 'ro')]);
  assert.deepEqual(out.moves, []);
  assert.equal(out.nothing, 'nothing-moves');
  // With a real saving elsewhere, the sheltered copy of the fund still stays put.
  const big = at([row('vti-tx', 100000, 0.003), row('vti-ro', 50000, 0.003, 'ro'), row('low', 10000, 0.001, 'tr')]);
  assert.equal(move(big, 'vti-ro'), undefined);
  assert.deepEqual(move(big, 'vti-tx').to, to(['taxable', 90000], ['traditional', 10000]));
  near(big.saved, 20);
});

test('of two equal holdings, the one already sheltered stays', () => {
  // Equal benefit from different drags and credits, within float noise; the sheltered one is the smaller and later id.
  const out = at([row('a', 20000, 0.008), row('b', 10000, 0.009, 'tr', { ftc: 0.001 }), row('low', 10000, 0.001, 'tr')]);
  assert.equal(move(out, 'b'), undefined);
  assert.deepEqual(move(out, 'a').to, to(['taxable', 10000], ['traditional', 10000]));
});

test('equal stock shares keep their current account type', () => {
  const out = at([row('a', 10000, 0.02, 'tr'), row('b', 10000, 0.015, 'ro'), row('c', 10000, 0.01), row('low', 10000, 0.001, 'ro')]);
  // a, b and c tie on stock; a is in the IRA and b in the Roth, and both stay.
  assert.equal(move(out, 'a'), undefined);
  const two = at([row('a', 10000, 0.02, 'tr'), row('b', 10000, 0.015, 'ro'), row('c', 10000, 0.01), row('low', 10000, 0.001, 'tr')]);
  assert.equal(move(two, 'a'), undefined);
  assert.equal(move(two, 'b'), undefined);
  assert.deepEqual(move(two, 'c').to, to(['traditional', 10000]));
});

test('a saving under a dollar a year is not shown', () => {
  const out = at([row('high', 100, 0.01), row('low', 100, 0.001, 'tr')]);
  assert.equal(out.nothing, 'nothing-moves');
  assert.deepEqual(out.moves, []);
  assert.equal(out.saved, 0);
  assert.equal(out.savedBps, 0);
  assert.equal(out.illustrated, out.today);
  assert.equal(out.ftcIllustrated, out.ftcToday);
  const real = at([row('high', 10000, 0.01), row('low', 10000, 0.001, 'tr')]);
  assert.equal(real.nothing, null);
  near(real.saved, 90);
  assert.equal(real.moves.length, 2);
});

const RATES = { niit: 0.038 };
const TOP = { ord: 0.37, qual: 0.20, niit: true };
const house = list => ({ accounts: ACCTS, holdings: list });

test('basis: long and short term', () => {
  const rows = [row('a', 1000, 0.01), row('b', 1000, 0.01)];
  const out = basis(rows, house([{ id: 'a', basis: 600 }, { id: 'b', basis: 600, term: 'short' }]), RATES, TOP);
  assert.deepEqual(out.map(x => [x.id, x.gain, x.term]), [['a', 400, 'long'], ['b', 400, 'short']]);
  near(out[0].rate, 0.238);
  near(out[0].taxIfSold, 400 * 0.238);
  near(out[1].rate, 0.408);
  near(out[1].taxIfSold, 400 * 0.408);
  const off = basis(rows, house([{ id: 'a', basis: 600 }]), RATES, { ord: 0.24, qual: 0.15, niit: false });
  near(off[0].rate, 0.15);
});

test('loss is tax 0', () => {
  const [x] = basis([row('a', 1000, 0.01)], house([{ id: 'a', basis: 1500 }]), RATES, TOP);
  assert.equal(x.gain, -500);
  assert.equal(x.taxIfSold, 0);
  assert.equal(x.years, 0);
});

test('years of drag that the tax would equal', () => {
  const rows = [row('a', 1000, 0.01), row('none', 1000, null), row('zero', 1000, 0)];
  const out = basis(rows, house([{ id: 'a', basis: 600 }, { id: 'none', basis: 600 }, { id: 'zero', basis: 0 }]), RATES, TOP);
  near(out[0].years, 400 * 0.238 / 10);
  assert.equal(out[1].years, null);
  assert.equal(out[2].years, null);
  assert.equal(out[2].gain, 1000);
});

test('metal trusts are collectibles when long-term', () => {
  const rows = ['gold', 'silver', 'platinum', 'palladium', 'bitcoin'].map(a => row(a, 1000, 0, 'tx', { asset: a }));
  const h = house(rows.map(r => ({ id: r.id, basis: 500 })));
  const top = basis(rows, h, RATES, TOP);
  for (const x of top.slice(0, 4)) near(x.rate, 0.28 + 0.038);
  near(top[4].rate, 0.238);
  const low = basis(rows, h, RATES, { ord: 0.24, qual: 0.15, niit: false });
  near(low[0].rate, 0.24);
  near(low[4].rate, 0.15);
  const [short] = basis(rows.slice(0, 1), house([{ id: 'gold', basis: 500, term: 'short' }]), RATES, TOP);
  near(short.rate, 0.408);
});

test('basis leaves out sheltered holdings, debits and holdings without a usable basis', () => {
  const rows = [row('ira', 1000, 0.01, 'tr'), row('none', 1000, 0.01), row('neg', 1000, 0.01), row('text', 1000, 0.01),
    row('debit', -100, null), row('ok', 1000, 0.01)];
  const out = basis(rows, house([{ id: 'ira', basis: 500 }, { id: 'none' }, { id: 'neg', basis: -1 }, { id: 'text', basis: '500' },
    { id: 'debit', basis: 0 }, { id: 'ok', basis: 500 }]), RATES, TOP);
  assert.deepEqual(out.map(x => x.id), ['ok']);
});

test('the credit given up counts against sheltering a foreign fund', () => {
  const out = at([row('vxus', 10000, 0.011, 'tx', { ftc: 0.003 }), row('vti', 10000, 0.0027, 'tr', { ftc: 0 })]);
  assert.deepEqual(move(out, 'vxus').to, to(['traditional', 10000]));
  assert.deepEqual(move(out, 'vti').to, to(['taxable', 10000]));
  near(out.today, (1.1) * 100);
  near(out.illustrated, (0.27 + 0.3) * 100);
  near(out.ftcToday, (0) * 100);
  near(out.ftcIllustrated, (0.3) * 100);
  near(out.saved, (0.53) * 100);
});

test('a foreign fund whose credit beats its drag stays taxable', () => {
  const out = at([row('intl', 10000, 0.002, 'tr', { ftc: 0.0025 }), row('bond', 10000, 0.004, 'tx', { ftc: 0 })]);
  assert.deepEqual(move(out, 'bond').to, to(['traditional', 10000]));
  assert.deepEqual(move(out, 'intl').to, to(['taxable', 10000]));
  near(out.today, (0.4 + 0.25) * 100);
  near(out.illustrated, (0.2) * 100);
  near(out.ftcToday, (0.25) * 100);
  near(out.ftcIllustrated, (0) * 100);
  near(out.saved, (0.45) * 100);
  near(out.savedBps, 0.45 / 200 * 10000);
});

test('order is by the benefit of sheltering, not by drag', () => {
  // The foreign fund has the higher drag (.006) but the smaller benefit (.001).
  const out = at([row('intl', 10000, 0.006, 'tr', { ftc: 0.005 }), row('bond', 10000, 0.004, 'tx')]);
  assert.deepEqual(move(out, 'bond').to, to(['traditional', 10000]));
});

test('a fixed holding in a sheltered account gives up its credit today and in the illustration', () => {
  const out = at([row('muni', 10000, 0, 'tr', { exempt: 1, ftc: 0.001 }), row('a', 10000, 0.01, 'tx'), row('b', 10000, 0.001, 'ro')]);
  near(out.ftcToday, (0.1) * 100);
  near(out.ftcIllustrated, (0.1) * 100);
  near(out.today, (1.1) * 100);
  near(out.illustrated, (0.2) * 100);
});
