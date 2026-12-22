// The Taxes & location tab's rules that need no page: the bracket chosen and remembered, the tax records and
// stand-ins the engine reads, the ranking, the headline, and the cost basis typed on the holdings screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readBracket, pickBracket, optsOf, bracketChoice, taxInputs, ranked, headline, tcrYears, ratesLine, leftOut, leftNotes, BRACKET_KEY } from '../js/views/taxes.js';
import { taxesOf } from '../js/views/panel.js';
import { parseBasis } from '../js/views/holdings.js';
import { taxes } from '../js/engine/taxes.js';
import { RATES_BUILTIN } from '../js/rates.js';

const memStore = (v = null) => { let s = v; return { get: () => s, set: x => { s = x; }, peek: () => s }; };

test('the bracket reads back what was saved, and anything else is the top bracket with its defaults', () => {
  const top = { br: 'top', qual: 0.20, niit: true };
  assert.deepEqual(readBracket(null), top);
  assert.deepEqual(readBracket('not json'), top);
  assert.deepEqual(readBracket('{"br":"40"}'), top);
  assert.deepEqual(readBracket('[1,2]'), top);
  assert.deepEqual(readBracket(JSON.stringify({ br: '24', qual: 0.15, niit: false })), { br: '24', qual: 0.15, niit: false });
  assert.deepEqual(readBracket(JSON.stringify({ br: '32', qual: 0.5, niit: 'yes' })), { br: '32', qual: 0.15, niit: true }, 'a bad switch takes the bracket default');
  assert.deepEqual(readBracket(JSON.stringify({ br: '24', qual: 0.20, niit: true })), { br: '24', qual: 0.20, niit: true }, 'a saved choice off the defaults is kept');
});

test('picking a bracket brings its qualified rate and 3.8% along, except a switch set by hand this visit', () => {
  const cur = { br: 'top', qual: 0.20, niit: true };
  assert.deepEqual(pickBracket(cur, '24'), { br: '24', qual: 0.15, niit: false });
  assert.deepEqual(pickBracket(cur, '35'), { br: '35', qual: 0.20, niit: true });
  assert.deepEqual(pickBracket(cur, '24', { niit: true }), { br: '24', qual: 0.15, niit: true });
  assert.deepEqual(pickBracket({ br: '24', qual: 0.20, niit: false }, '32', { qual: true }), { br: '32', qual: 0.20, niit: true });
  assert.deepEqual(pickBracket(cur, 'nonsense'), { br: 'top', qual: 0.20, niit: true });
  assert.deepEqual(optsOf({ br: '32', qual: 0.15, niit: true }), { ord: 0.32, qual: 0.15, niit: true });
  assert.deepEqual(optsOf({ br: 'top', qual: 0.20, niit: false }), { ord: 0.37, qual: 0.20, niit: false });
});

test('the page\'s choice is remembered under lt:bracket; the hand-set switches last only for the visit', () => {
  assert.equal(BRACKET_KEY, 'lt:bracket');
  const store = memStore();
  const b = bracketChoice(store);
  assert.deepEqual(b.opts, { ord: 0.37, qual: 0.20, niit: true });
  b.pick('24');
  assert.deepEqual(JSON.parse(store.peek()), { br: '24', qual: 0.15, niit: false });
  b.setNiit(true); b.pick('32'); b.pick('24');
  assert.deepEqual(b.choice, { br: '24', qual: 0.15, niit: true }, 'the 3.8% stays as set by hand');
  b.setQual(0.5);
  assert.equal(b.choice.qual, 0.15, 'only 20% or 15%');
  const again = bracketChoice(store);   // a new visit reads the saved choice, and nothing is set by hand yet
  assert.deepEqual(again.choice, { br: '24', qual: 0.15, niit: true });
  again.pick('top');
  assert.deepEqual(again.choice, { br: 'top', qual: 0.20, niit: true });
  // blocked storage: the switches work for the visit and nothing is remembered
  const blocked = bracketChoice({ get: () => { throw new Error('blocked'); }, set: () => { throw new Error('blocked'); } });
  blocked.pick('24');
  assert.deepEqual(blocked.choice, { br: '24', qual: 0.15, niit: false });
});

// A library stand-in: tickers -> classes, and tax.json records by class, with a count of the records asked for.
function fakeLib(tickers, recs) {
  const asked = [];
  return { asked, fund: t => tickers[t] || null, taxOf: async c => { asked.push(c); return recs[c] ?? null; } };
}

test('every held class and every stand-in is read together; cash takes the first stand-in with a yield', async () => {
  const lib = fakeLib(
    { VTI: { c: 'CV' }, VXUS: { c: 'CX' }, BND: { c: 'CB' }, MUB: { c: 'CM' }, VMFXX: { c: 'CMM' }, BIL: { c: 'CBIL' } },
    { C1: { yld: 0.01 }, CV: { yld: 0.0125 }, CX: { yld: 0.03 }, CB: { yld: 0.038 }, CM: { yld: 0.031 }, CMM: { tcr: {} }, CBIL: { yld: 0.045 } });
  const res = new Map([['h1', { kind: 'fund', cls: 'C1' }], ['h2', { kind: 'fund', cls: 'C1' }], ['h3', { kind: 'fund', cls: 'C9' }], ['h4', { kind: 'stock' }]]);
  const { tax, stand } = await taxInputs(lib, res);
  assert.deepEqual([...tax.keys()], ['C1'], 'a class with no record is left out');
  assert.deepEqual([...stand.keys()].sort(), ['bond', 'cash', 'intl_stock', 'muni', 'us_stock']);
  assert.equal(stand.get('cash').yld, 0.045, 'the money market record has no yield, so the T-bill fund stands in');
  assert.equal(stand.get('cash').sym, 'BIL', 'each stand-in carries its ticker, for the sources drawer');
  assert.equal(stand.get('us_stock').sym, 'VTI');
  assert.equal(lib.asked.filter(c => c === 'C1').length, 1, 'each class asked for once');
  // a library without the stand-ins: those kinds are simply missing
  const bare = await taxInputs(fakeLib({}, { C1: { yld: 0.01 } }), res);
  assert.equal(bare.stand.size, 0);
  assert.equal(bare.tax.get('C1').yld, 0.01);
});

const RATES = { year: 2026, ...RATES_BUILTIN[2026], from: 'builtin' };
const row = (id, sym, value, o = {}) => ({ id, sym, value, sheltered: false, drag: 0.004, usd: value * 0.004, ...o });

test('ranked: largest tax drag first, a tie to the larger holding, no figure at the foot', () => {
  const rows = [row('a', 'A', 100, { drag: 0.002 }), row('b', 'B', 100, { drag: null }), row('c', 'C', 50, { drag: 0.006 }), row('d', 'D', 300, { drag: 0.002 }), row('e', 'E', -5, { drag: null })];
  assert.deepEqual(ranked(rows).map(r => r.id), ['c', 'd', 'a', 'b', 'e']);
  assert.deepEqual(rows.map(r => r.id), ['a', 'b', 'c', 'd', 'e'], 'the rows themselves are left in order');
});

test('the headline names the holding whose share of the tax most outruns its share of the money', () => {
  const t = rows => ({ rows, taxableUsd: rows.filter(r => !r.sheltered).reduce((s, r) => s + (r.usd || 0), 0),
    taxableBase: rows.filter(r => !r.sheltered && r.drag != null).reduce((s, r) => s + r.value, 0) });
  const many = t([row('a', 'VOO', 600, { usd: 2 }), row('b', 'VXUS', 120, { usd: 6 }), row('c', 'QQQ', 280, { usd: 2 })]);
  assert.equal(headline(many), 'VXUS is <b>12%</b> of the taxable money and <b>60%</b> of its tax.');
  assert.equal(headline(t([row('a', 'VOO', 600, { usd: 2 }), row('b', 'MUB', 100, { usd: 0, drag: 0 })])), '<b>VOO</b> carries all of the yearly tax.');
  assert.equal(headline(t([row('a', 'MUB', 100, { usd: 0, drag: 0 })])), 'Nothing here owes federal tax each year at the rates shown.');
  assert.equal(headline(t([row('a', 'X', 100, { drag: null, usd: 0 })])), 'No taxable holding has a tax figure yet.');
  assert.equal(headline(t([row('a', 'X', 100, { sheltered: true })])), 'No holding here sits in a taxable account, so none owes federal tax each year.');
  assert.equal(headline(t([row('a', '<b>X</b>', 600, { usd: 2 }), row('b', 'Y', 100, { usd: 6 })])), 'Y is <b>14%</b> of the taxable money and <b>75%</b> of its tax.');
  assert.match(headline(t([row('a', '<i>X</i>', 600, { usd: 9 })])), /^<b>&lt;i&gt;X&lt;\/i&gt;<\/b>/, 'names are escaped');
});

test('the reported tax cost period is the longest one given; the rates line names the year and date', () => {
  assert.equal(tcrYears({ tcr: { 1: 0.02, 5: 0.015, 10: 0.0123 } }), '10');
  assert.equal(tcrYears({ tcr: { 1: 0.02, 5: 0.015 } }), '5');
  assert.equal(tcrYears({ tcr: { 10: -1, 1: 0.01 } }), '1');
  assert.equal(tcrYears({ tcr: {} }), null);
  assert.equal(tcrYears(null), null);
  assert.equal(ratesLine({ year: 2026, lastVerified: '2026-12-22' }), 'Federal rates for 2026, last verified Dec 22, 2026');
  assert.equal(ratesLine({ year: 2027, lastVerified: '' }), 'Federal rates for 2027, last verified on an unknown date');
});

test('taxesOf works the figures out once per household and bracket', () => {
  const h = { accounts: [{ id: 'a', name: 'Joint', type: 'taxable' }], holdings: [{ id: 'h1', acct: 'a', sym: 'F', value: 1000 }] };
  const res = new Map([['h1', { kind: 'fund', cls: 'C1', series: 'S1' }]]);
  const docs = new Map([['S1', { x: { alloc: { long: { us_stock: 1 } } } }]]);
  const tax = new Map([['C1', { yld: 0.02, mix: { qdi: 1, s199a: 0, ltcg: 0, stcg: 0, year: 2025 } }]]);
  const store = memStore(), bracket = bracketChoice(store);
  const ctx = { h, res, docs, tax, stand: new Map(), rates: RATES, bracket };
  const a = taxesOf(ctx);
  assert.equal(taxesOf({ ...ctx }), a, 'a copy of the ctx (a print page) reads the same figures');
  assert.ok(Math.abs(a.taxableUsd - 1000 * 0.02 * 0.238) < 1e-9);
  bracket.pick('24');
  const b = taxesOf(ctx);
  assert.notEqual(b, a);
  assert.deepEqual(b, taxes(h, res, docs, tax, new Map(), RATES, { ord: 0.24, qual: 0.15, niit: false }));
});

test('a typed cost basis reads dollars, k and M; blank is no basis; anything else is not read', () => {
  assert.equal(parseBasis('182,000'), 182000);
  assert.equal(parseBasis(' $182k '), 182000);
  assert.equal(parseBasis('1.2M'), 1200000);
  assert.equal(parseBasis('46000.255'), 46000.26);
  assert.equal(parseBasis('0'), 0, 'a basis of zero is a basis');
  assert.equal(parseBasis(''), null);
  assert.equal(parseBasis('   '), null);
  assert.equal(parseBasis(undefined), null);
  assert.equal(parseBasis('-5,000'), undefined);
  assert.equal(parseBasis('about 5k'), undefined);
  assert.equal(parseBasis('5%'), undefined);
});

test('what the totals leave out is split by where it sits, counts debits on their own, and the taxable part reconciles', () => {
  const h = { accounts: [{ id: 'a', name: 'Joint', type: 'taxable' }, { id: 'b', name: 'Roth', type: 'roth' }], holdings: [
    { id: 'h1', acct: 'a', sym: 'F', value: 300000 },
    { id: 'h2', acct: 'a', sym: 'NOREC', value: 100000 },
    { id: 'h3', acct: 'a', sym: null, desc: 'Margin debit', cash: true, value: -50000 },
    { id: 'h4', acct: 'b', sym: 'NOREC2', value: 80000 },
    { id: 'h5', acct: 'b', sym: 'F', value: 20000 },
    { id: 'h6', acct: 'b', sym: null, desc: 'Pending', cash: true, value: -1000 }] };
  const res = new Map([['h1', { kind: 'fund', cls: 'C1', series: 'S1' }], ['h5', { kind: 'fund', cls: 'C1', series: 'S1' }]]);
  const docs = new Map([['S1', { x: { alloc: { long: { us_stock: 1 } } } }]]);
  const tax = new Map([['C1', { yld: 0.02, mix: { qdi: 1, s199a: 0, ltcg: 0, stcg: 0, year: 2025 } }]]);
  const t = taxes(h, res, docs, tax, new Map(), RATES, { ord: 0.37, qual: 0.2, niit: true });
  const L = leftOut(t);
  assert.deepEqual(L.taxable, { value: 350000, unknown: { count: 1, usd: 100000 }, debits: { count: 1, usd: 50000 } });
  assert.deepEqual(L.sheltered, { value: 99000, unknown: { count: 1, usd: 80000 }, debits: { count: 1, usd: 1000 } });
  assert.equal(t.taxableBase + L.taxable.unknown.usd - L.taxable.debits.usd, L.taxable.value, 'figured + left out - debits = the taxable value');
  assert.equal(t.unknown.count, L.taxable.unknown.count + L.sheltered.unknown.count, 'the engine counts both together');
  assert.equal(t.debits.count, L.taxable.debits.count + L.sheltered.debits.count);
  assert.deepEqual(leftNotes(L.taxable), ['1 holding, $100,000, left out: no tax figures yet', '1 debit or pending amount, $50,000, left out: no tax on it']);
  assert.deepEqual(leftNotes(L.sheltered, true), ['1 holding, $80,000, has no tax figures yet and is left out.', '1 debit or pending amount, $1,000, is left out: no tax on it.']);
  const two = { unknown: { count: 2, usd: 5 }, debits: { count: 3, usd: 7 } };
  assert.deepEqual(leftNotes(two, true), ['2 holdings, $5, have no tax figures yet and are left out.', '3 debit or pending amounts, $7, are left out: no tax on them.']);
  assert.deepEqual(leftNotes({ unknown: { count: 0, usd: 0 }, debits: { count: 0, usd: 0 } }), []);
});
