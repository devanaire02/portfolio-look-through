import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { place, RESEARCH_RANGE, TYPES, costIn, benefit, accountType, NO_TAX } from '../js/engine/location.js';
import { basis, taxes, isCollectible, collectibleRate } from '../js/engine/taxes.js';
import { rateNote } from '../js/views/sale.js';
import { RATES_BUILTIN, BRACKETS } from '../js/rates.js';
import { Library } from '../js/library.js';
import { resolveAll } from '../js/resolve.js';
import { collectDocs } from '../js/views/holdings.js';
import { taxInputs } from '../js/views/taxes.js';
import { layout, reasonOf } from '../js/views/location.js';
import { SAMPLE } from '../js/sample.js';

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
  assert.deepEqual(out.fixed, [{ id: 'muni', why: 'Municipal income is generally tax-free, so it is left where it is.' }]);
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
  // Equal drags, within float noise; the sheltered one is the smaller and later id.
  const out = at([row('a', 20000, 0.008), row('b', 10000, 0.009 - 0.001, 'tr'), row('low', 10000, 0.001, 'tr')]);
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

test('part 3\'s rate note gives the collectibles rate when a long-term metals trust is in the table, from the rates chosen', () => {
  const rows = ['gold', 'bitcoin'].map(a => row(a, 1000, 0, 'tx', { asset: a }));
  const rowOf = id => rows.find(r => r.id === id);
  const both = basis(rows, house(rows.map(r => ({ id: r.id, basis: 500 }))), RATES, TOP);
  assert.equal(rateNote(both, rowOf, RATES, TOP),
    'Long-term gains are taxed at 23.8% (31.8% on a gold, silver, platinum or palladium trust, which is taxed as a collectible) and short-term at 40.8% at the rates shown.');
  const LOW = { ord: 0.24, qual: 0.15, niit: false };
  assert.match(rateNote(basis(rows, house(rows.map(r => ({ id: r.id, basis: 500 }))), RATES, LOW), rowOf, RATES, LOW),
    /taxed at 15\.0% \(24\.0% on a gold, silver, platinum or palladium trust/, 'below 28% the ordinary rate caps it');
  near(collectibleRate(RATES, { ord: 0.32, niit: true }), 0.318);
  near(collectibleRate(RATES, { ord: 0.22, niit: true }), 0.258);
  assert.equal(isCollectible({ asset: 'gold' }), true);
  assert.equal(isCollectible({ asset: 'bitcoin' }), false);
  // no metals trust, or one marked short-term: the generic rates only
  const plain = basis(rows.slice(1), house([{ id: 'bitcoin', basis: 500 }]), RATES, TOP);
  assert.equal(rateNote(plain, rowOf, RATES, TOP), 'Long-term gains are taxed at 23.8% and short-term at 40.8% at the rates shown.');
  const short = basis(rows.slice(0, 1), house([{ id: 'gold', basis: 500, term: 'short' }]), RATES, TOP);
  assert.doesNotMatch(rateNote(short, rowOf, RATES, TOP), /collectible/);
});

test('basis leaves out sheltered holdings, debits and holdings without a usable basis', () => {
  const rows = [row('ira', 1000, 0.01, 'tr'), row('none', 1000, 0.01), row('neg', 1000, 0.01), row('text', 1000, 0.01),
    row('debit', -100, null), row('ok', 1000, 0.01)];
  const out = basis(rows, house([{ id: 'ira', basis: 500 }, { id: 'none' }, { id: 'neg', basis: -1 }, { id: 'text', basis: '500' },
    { id: 'debit', basis: 0 }, { id: 'ok', basis: 500 }]), RATES, TOP);
  assert.deepEqual(out.map(x => x.id), ['ok']);
});

// ----- the foreign tax credit: counted once, inside the drag -----

test('a dollar costs its drag in a taxable account and nothing in a sheltered one; sheltering it saves its drag', () => {
  const r = row('x', 100, 0.004);
  assert.equal(costIn(r, 'taxable'), 0.004);
  for (const t of ['traditional', 'roth', 'hsa']) assert.equal(costIn(r, t), 0);
  assert.equal(benefit(r), 0.004);
  assert.equal(benefit(row('none', 100, null)), -Infinity, 'no figures ranks last');
  assert.deepEqual(TYPES, ['taxable', 'traditional', 'roth', 'hsa']);
  assert.equal(NO_TAX, 'No tax figures for this holding yet.');
  const typeOf = accountType(ACCTS);
  assert.equal(typeOf(row('a', 1, 0, 'ro')), 'roth');
  assert.equal(typeOf({ acctId: 'gone', acctType: 'hsa' }), 'hsa', 'the row\'s own type when its account is not listed');
  assert.equal(typeOf({ acctId: null, acctType: 'other' }), 'taxable', 'a type not listed counts as taxable');
});

test('the credit is counted once: an international fund\'s drag already nets it, so a stray credit figure changes nothing', () => {
  // vxus's .011 is its drag net of the credit; sheltering it saves all of that.
  const rows = [row('vxus', 10000, 0.011, 'tx'), row('vti', 10000, 0.0027, 'tr')];
  const out = at(rows);
  assert.deepEqual(move(out, 'vxus').to, to(['traditional', 10000]));
  assert.deepEqual(move(out, 'vti').to, to(['taxable', 10000]));
  near(out.today, 110);
  near(out.illustrated, 27);
  near(out.saved, 83);
  assert.deepEqual(Object.keys(out).sort(), ['fixed', 'illustrated', 'moves', 'nothing', 'saved', 'savedBps', 'today']);
  // a credit figure carried on a row is never charged again
  assert.deepEqual(at(rows.map(r => ({ ...r, ftc: 0.003 }))), out);
});

test('order is by drag, the whole of what sheltering saves', () => {
  const out = at([row('intl', 10000, 0.006, 'tr', { ftc: 0.005 }), row('bond', 10000, 0.004, 'tx')]);
  assert.equal(out.nothing, 'nothing-moves', 'the higher drag already has the shelter');
  near(out.today, 40);
});

test('a fixed holding in a sheltered account costs nothing, today or illustrated', () => {
  const out = at([row('muni', 10000, 0, 'tr', { exempt: 1, ftc: 0.001 }), row('a', 10000, 0.01, 'tx'), row('b', 10000, 0.001, 'ro')]);
  near(out.today, 100);
  near(out.illustrated, 10);
  near(out.saved, 90);
});

// taxes() for a hand-built household: records by class, holdings docs by series.
const FED = RATES_BUILTIN[2026];
const intlDoc = { x: { alloc: { long: { intl_stock: 1 } } } }, usDoc = { x: { alloc: { long: { us_stock: 1 } } } };
const bondDoc = { x: { alloc: { long: { bond: 1 } } } };
const mix = m => ({ ltcg: 0, stcg: 0, year: 2025, ...m });
const fundRes = cls => ({ kind: 'fund', series: `S:${cls}`, cls, by: 'library' });
const hold = (id, value, acct) => ({ id, acct, sym: id.toUpperCase(), cusip: null, desc: id, value });
function taxesFor(holdings, recs, opts) {
  const res = new Map(holdings.map(x => [x.id, fundRes(recs[x.id].cls)]));
  const docs = new Map(holdings.map(x => [`S:${recs[x.id].cls}`, recs[x.id].doc]));
  const tax = new Map(holdings.map(x => [recs[x.id].cls, recs[x.id].rec]));
  return taxes({ accounts: ACCTS, holdings }, res, docs, tax, new Map(), FED, opts);
}

test('the demo case: an international fund in the taxable account and a low-yield US fund in a Roth trade places, and it saves', () => {
  const recs = {
    intl: { cls: 'C-intl', doc: intlDoc, rec: { yld: 0.03, mix: mix({ qdi: 1, s199a: 0, ftc_pct: 0.10 }) } },   // foreign tax 10% of the payout
    us: { cls: 'C-us', doc: usDoc, rec: { yld: 0.006, mix: mix({ qdi: 1, s199a: 0, ftc_pct: 0 }) } },
  };
  const t = taxesFor([hold('intl', 100000, 'tx'), hold('us', 100000, 'ro')], recs, { ord: 0.37, qual: 0.20, niit: true });
  const intl = t.rows.find(r => r.id === 'intl'), us = t.rows.find(r => r.id === 'us');
  near(intl.drag, 0.03 * 0.238 - 0.10 * 0.03, 'the credit is netted into the drag, once');
  near(us.drag, 0.006 * 0.238);
  const out = place(t.rows, ACCTS);
  assert.equal(out.nothing, null, 'a move that saves money is shown');
  assert.notEqual(reasonOf(t.rows, out), 'nothing-moves');
  assert.deepEqual(move(out, 'intl').to, to(['roth', 100000]));
  assert.deepEqual(move(out, 'us').to, to(['taxable', 100000]));
  near(out.today, 100000 * intl.drag);
  near(out.today, t.taxableUsd);
  near(out.illustrated, 100000 * us.drag);
  near(out.saved, 100000 * (intl.drag - us.drag));
  assert.ok(out.saved > 250, `${out.saved}`);
  assert.ok(layout(t.rows, ACCTS, out).threads.some(th => th.id === 'intl' && th.kind === 'move'), 'the picture draws the move');
  // no taxes() row carries a credit of its own: it lives in the drag
  for (const r of t.rows) assert.equal('ftc' in r, false);
});

test('part 2\'s today is part 1\'s taxable total, for a household with an international fund at every bracket', () => {
  const recs = {
    intl: { cls: 'C-intl', doc: intlDoc, rec: { yld: 0.034, mix: mix({ qdi: 0.62, s199a: 0, ftc_pct: 0.08 }) } },
    intl2: { cls: 'C-intl', doc: intlDoc, rec: { yld: 0.034, mix: mix({ qdi: 0.62, s199a: 0, ftc_pct: 0.08 }) } },
    us: { cls: 'C-us', doc: usDoc, rec: { yld: 0.012, mix: mix({ qdi: 0.94, s199a: 0.06, ftc_pct: 0 }) } },
    bond: { cls: 'C-bond', doc: bondDoc, rec: { yld: 0.041, mix: mix({ qdi: 0, s199a: 0, ftc_pct: 0 }) } },
    hsa: { cls: 'C-us', doc: usDoc, rec: { yld: 0.012, mix: mix({ qdi: 0.94, s199a: 0.06, ftc_pct: 0 }) } },
  };
  const holdings = [hold('intl', 250000, 'tx'), hold('us', 400000, 'tx'), hold('bond', 150000, 'tr'), hold('intl2', 90000, 'ro'), hold('hsa', 30000, 'hs')];
  for (const b of BRACKETS) {
    const t = taxesFor(holdings, recs, b);
    const out = place(t.rows, ACCTS);
    assert.ok(t.taxableUsd > 0);
    near(out.today, t.taxableUsd, `${b.key}: ${out.today} vs ${t.taxableUsd}`);
  }
});

// The fixture library, read from disk, as the page would read it.
const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = (patch = x => x) => new Library({ base: 'fixture:', cacheStore: null,
  fetchImpl: async url => {
    const f = url.slice(8);
    try {
      const text = await readFile(join(root, 'tests/fixtures/lib', f), 'utf8');
      return new Response(f === 'tax.json' ? JSON.stringify(patch(JSON.parse(text))) : text);
    } catch { return new Response('', { status: 404 }); }
  } });
const memory = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) }; };
async function sampleTaxes(lib, opts) {
  await lib.load();
  const res = await resolveAll(structuredClone(SAMPLE), lib, { lookups: '', storage: memory(), fetchImpl: async () => new Response('{}', { status: 404 }) });
  const docs = await collectDocs(res, s => lib.doc(s));
  const ti = await taxInputs(lib, res);
  return taxes(SAMPLE, res, docs, ti.tax, ti.stand, FED, opts);
}

test('part 2\'s today is part 1\'s taxable total for the sample household, with and without a foreign tax credit on its funds', async () => {
  const credit = raw => { for (const [k, v] of Object.entries(raw)) if (v.mix && k !== 'C4') v.mix.ftc_pct = 0.07; return raw; };
  for (const lib of [fixture(), fixture(credit)]) {
    for (const b of BRACKETS) {
      const t = await sampleTaxes(lib, b);
      const out = place(t.rows, SAMPLE.accounts);
      assert.ok(t.taxableUsd > 0);
      near(out.today, t.taxableUsd, `${b.key}: ${out.today} vs ${t.taxableUsd}`);
      assert.equal(out.nothing, null, 'the sample has something to place');
    }
  }
});

// ----- conservation: every account type keeps its size, every holding keeps its dollars -----

// A small seeded generator, so a failure can be run again exactly.
function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

test('conservation: across random households, each account type stays at its size and each holding\'s dollars add up to its value', () => {
  const rnd = seeded(20261222);
  const pick = list => list[Math.floor(rnd() * list.length)];
  const accts = ['tx', 'ro', 'tr', 'hs'];
  let shown = 0;
  for (let n = 0; n < 3000; n++) {
    const rows = [];
    const count = 1 + Math.floor(rnd() * 9);
    for (let i = 0; i < count; i++) {
      const value = rnd() < 0.08 ? pick([0, -500, 12, 0.004]) : Math.round(rnd() * 400000) + rnd() * 0.99;   // now and then an odd one
      const drag = rnd() < 0.12 ? null : pick([0, 0.0005, 0.002, 0.004, 0.011]) + (rnd() < 0.5 ? rnd() * 0.01 : 0);
      rows.push(row(`h${i}`, value, drag, pick(accts), { stock: rnd() < 0.15 ? null : pick([0, 0.2, 0.6, 1, rnd()]), exempt: rnd() < 0.1 ? pick([0.5, 0.9, 1]) : 0,
        ...(rnd() < 0.2 ? { ftc: rnd() * 0.004 } : {}) }));
    }
    const out = at(rows);
    const typeOf = accountType(ACCTS);
    const held = rows.filter(r => r.value > 0);
    const capacity = Object.fromEntries(TYPES.map(t => [t, 0])), placed = Object.fromEntries(TYPES.map(t => [t, 0]));
    const moved = new Map(out.moves.map(m => [m.id, m.to]));
    let illustrated = 0, today = 0;
    for (const r of held) {
      capacity[typeOf(r)] += r.value;
      const parts = moved.get(r.id) || [{ type: typeOf(r), usd: r.value }];
      const mine = parts.reduce((t, x) => t + x.usd, 0);
      assert.ok(Math.abs(mine - r.value) <= 0.02, `household ${n}: ${r.id}'s dollars ${mine} vs its value ${r.value}`);
      for (const x of parts) {
        placed[x.type] += x.usd;
        if (r.drag != null) illustrated += x.usd * costIn(r, x.type);
      }
      if (r.drag != null) today += r.value * costIn(r, typeOf(r));
    }
    for (const t of TYPES) assert.ok(Math.abs(placed[t] - capacity[t]) <= 0.02 * held.length, `household ${n}: ${t} holds ${placed[t]}, its size ${capacity[t]}`);
    // the totals are the placement's own federal tax, counted once: nothing for a sheltered dollar
    assert.ok(Math.abs(out.today - today) < 1e-6 * Math.max(1, today), `household ${n}: today`);
    if (out.nothing) {
      assert.deepEqual(out.moves, []);
      assert.equal(out.saved, 0);
      assert.equal(out.illustrated, out.today);
    } else {
      // within a cent: the engine drops sub-half-cent dust, so a fraction of a cent of value may carry no tax
      assert.ok(Math.abs(out.illustrated - illustrated) < 1e-6 * Math.max(1, illustrated) + 0.01, `household ${n}: illustrated ${out.illustrated} vs ${illustrated}`);
      assert.ok(out.saved >= 1, `household ${n}: a shown saving is at least a dollar (${out.saved})`);
      shown++;
      assert.ok(Math.abs(out.saved - (out.today - out.illustrated)) < 1e-9 * Math.max(1, out.today));
    }
  }
  assert.ok(shown > 1000, `enough households have a placement to show (${shown})`);
});
