// Part 2's picture, worked out without a page: the blocks of today's bar and the illustrated one, and the threads
// between them, laid out from what the engine places.
import test from 'node:test';
import assert from 'node:assert/strict';
import { place, TYPES } from '../js/engine/location.js';
import { layout, reasonOf, leftAll, NOTHING, bpsText, shareText, rangeWord, FTC_NOTE } from '../js/views/location.js';
import { leftNotes } from '../js/views/taxes.js';

const near = (a, b, msg) => assert.ok(typeof a === 'number' && Math.abs(a - b) < 1e-6, msg ?? `${a} is not ${b}`);
const ACCTS = [{ id: 'tx', name: 'Brokerage', type: 'taxable' }, { id: 'ro', name: 'Roth IRA', type: 'roth' },
  { id: 'tr', name: 'IRA', type: 'traditional' }, { id: 'hs', name: 'HSA', type: 'hsa' }];
const TYPE = { tx: 'taxable', ro: 'roth', tr: 'traditional', hs: 'hsa' };
const row = (id, value, drag, acct = 'tx', more = {}) => ({ id, acctId: acct, acctType: TYPE[acct], value, drag,
  sheltered: acct !== 'tx', stock: 0, exempt: 0, ...more });
const both = rows => { const p = place(rows, ACCTS); return { p, L: layout(rows, ACCTS, p) }; };
const sumBy = (list, f) => list.reduce((t, x) => t + f(x), 0);

// A, the holding that gains most from shelter, fills the IRA's $50,000 and keeps $70,000 in the brokerage; C, the
// IRA's own holding, is placed in the brokerage. So A is split across two accounts.
const SPLIT = [row('A', 120000, 0.03, 'tx', { stock: 1 }), row('B', 60000, 0.002), row('C', 50000, 0.001, 'tr'), row('N', 10000, null, 'tr')];

test('every account type keeps its size: the blocks in each type add up to what it holds, today and illustrated', () => {
  const { L } = both(SPLIT);
  assert.deepEqual(L.kinds, ['taxable', 'traditional']);
  assert.deepEqual(L.cap, { taxable: 180000, traditional: 60000, roth: 0, hsa: 0 });
  assert.equal(L.total, 240000);
  assert.deepEqual(L.start, { taxable: 0, traditional: 180000 });
  for (const side of [L.today, L.ill]) for (const t of L.kinds) near(sumBy(side.filter(b => b.t === t), b => b.usd), L.cap[t], `${t}`);
});

test('the blocks in an account run end to end, from where its segment starts to where it ends', () => {
  const { L } = both(SPLIT);
  for (const side of [L.today, L.ill]) {
    for (const t of L.kinds) {
      const bs = side.filter(b => b.t === t);
      near(bs[0].at, L.start[t]);
      for (let i = 1; i < bs.length; i++) near(bs[i].at, bs[i - 1].at + bs[i - 1].usd);
      near(bs.at(-1).at + bs.at(-1).usd, L.start[t] + L.cap[t]);
    }
  }
});

test('a holding split across two accounts draws two threads: the part that stays and the part placed elsewhere', () => {
  const { p, L } = both(SPLIT);
  assert.deepEqual(p.moves.find(m => m.id === 'A').to.map(x => x.type), ['taxable', 'traditional']);
  const a = L.threads.filter(th => th.id === 'A');
  assert.equal(a.length, 2);
  assert.deepEqual(a.map(th => [th.kind, th.from, th.to]), [['stay', 'taxable', 'taxable'], ['move', 'taxable', 'traditional']]);
  near(a[0].usd, 70000); near(a[1].usd, 50000);
  const tA = L.today.find(b => b.id === 'A'), iA = L.ill.filter(b => b.id === 'A');
  near(a[0].a, tA.at); near(a[1].a, tA.at + 70000);   // the threads leave today's block side by side
  near(a[0].b, iA.find(b => b.t === 'taxable').at); near(a[1].b, iA.find(b => b.t === 'traditional').at);
  // C moves whole; B and the holding with no figures stay whole
  assert.deepEqual(L.threads.filter(th => th.id === 'C').map(th => th.kind), ['move']);
  assert.deepEqual(L.threads.filter(th => th.id === 'B' || th.id === 'N').map(th => th.kind), ['stay', 'stay']);
  for (const r of SPLIT) near(sumBy(L.threads.filter(th => th.id === r.id), th => th.usd), r.value, `${r.id}'s threads carry all of it`);
});

test('within an account the holdings run most benefit first, the ones with no figures last', () => {
  const { L } = both(SPLIT);
  assert.deepEqual(L.today.filter(b => b.t === 'taxable').map(b => b.id), ['A', 'B']);
  assert.deepEqual(L.today.filter(b => b.t === 'traditional').map(b => b.id), ['C', 'N']);
  assert.deepEqual(L.ill.filter(b => b.t === 'taxable').map(b => b.id), ['A', 'B', 'C']);
  assert.deepEqual(L.ill.filter(b => b.t === 'traditional').map(b => b.id), ['A', 'N']);
});

test('the copper adds up to the engine\'s figures: drag in a taxable account, nothing when sheltered', () => {
  // a credit figure on a row, were one ever there, is never charged again
  const rows = [...SPLIT.slice(0, 3).map(r => (r.id === 'C' ? { ...r, ftc: 0.0004 } : r)), { ...SPLIT[3] }];
  rows[0] = { ...rows[0], ftc: 0.002 };
  const { p, L } = both(rows);
  near(sumBy(L.today, b => b.tax ?? 0), p.today);
  near(sumBy(L.ill, b => b.tax ?? 0), p.illustrated);
  for (const b of [...L.today, ...L.ill].filter(x => x.t !== 'taxable' && x.tax != null)) assert.equal(b.tax, 0, `${b.id} sheltered in the ${b.t}`);
  near(p.today, 120000 * 0.03 + 60000 * 0.002);
  assert.equal(L.today.find(b => b.id === 'N').tax, null, 'no figures is never a zero');
});

test('the foreign tax credit note names no figure and makes no recommendation', () => {
  assert.doesNotMatch(FTC_NOTE, /\$|\d/);
  assert.match(FTC_NOTE, /already counted in its tax drag/);
  assert.match(FTC_NOTE, /only in a taxable account, so sheltering an international fund saves less than its payout alone would suggest\.$/);
  assert.doesNotMatch(FTC_NOTE, /lean/, 'no direction: the picture decides where a fund goes');
  assert.doesNotMatch(FTC_NOTE, /\b(should|need|sell|recommend)/i);
});

test('with nothing to place, the illustrated bar is today\'s and every thread stays', () => {
  const rows = [row('a', 10000, 0.01), row('b', 20000, 0.02)];
  const { p, L } = both(rows);
  assert.equal(p.nothing, 'no-sheltered');
  assert.deepEqual(L.ill.map(b => [b.id, b.t, b.usd, b.at]), L.today.map(b => [b.id, b.t, b.usd, b.at]));
  assert.ok(L.threads.every(th => th.kind === 'stay'));
  assert.equal(reasonOf(rows, p), 'no-sheltered');
});

test('the reason the picture is today\'s: the engine\'s, or no tax figures for anything held', () => {
  const none = [row('a', 10000, null), row('b', 10000, null, 'tr')];
  assert.equal(place(none, ACCTS).nothing, 'nothing-moves');
  assert.equal(reasonOf(none, place(none, ACCTS)), 'no-figures');
  const some = [row('a', 10000, 0.02, 'tr'), row('b', 10000, 0.001)];
  assert.equal(reasonOf(some, place(some, ACCTS)), 'nothing-moves');
  assert.equal(reasonOf(SPLIT, place(SPLIT, ACCTS)), null);
  // whatever the accounts, nothing with figures means no tax to show: taxable only, or sheltered only
  const txOnly = [row('a', 10000, null), row('b', 5000, null)], shOnly = [row('a', 10000, null, 'tr'), row('b', 5000, null, 'ro')];
  assert.equal(place(txOnly, ACCTS).nothing, 'no-sheltered');
  assert.equal(reasonOf(txOnly, place(txOnly, ACCTS)), 'no-figures');
  assert.equal(place(shOnly, ACCTS).nothing, 'no-taxable');
  assert.equal(reasonOf(shOnly, place(shOnly, ACCTS)), 'no-figures');
  // one holding with figures keeps the engine's reason
  const mixed = [row('a', 10000, 0.01), row('b', 5000, null)];
  assert.equal(reasonOf(mixed, place(mixed, ACCTS)), 'no-sheltered');
});

test('the nothing-moves sentence says exactly what the engine found: a change of less than a dollar a year', () => {
  assert.match(NOTHING['nothing-moves'], /less than a dollar/);
  assert.doesNotMatch(NOTHING['nothing-moves'], /least/);
});

test('what part 2\'s totals leave out: holdings with no tax figures and debits, taxable and sheltered together', () => {
  const t = { rows: [row('a', 100000, 0.01), row('b', 40000, null), row('c', 30000, null, 'tr'), row('d', -5000, null), row('e', 20000, 0.002, 'ro')] };
  const L = leftAll(t);
  assert.deepEqual(L, { unknown: { count: 2, usd: 70000 }, debits: { count: 1, usd: 5000 } });
  assert.deepEqual(leftNotes(L, true), ['2 holdings, $70,000, have no tax figures yet and are left out.', '1 debit or pending amount, $5,000, is left out: no tax on it.']);
  assert.deepEqual(leftAll({ rows: [row('a', 1, 0.01)] }), { unknown: { count: 0, usd: 0 }, debits: { count: 0, usd: 0 } });
});

test('a holding whose account is missing or unknown counts as taxable, as the engine counts it', () => {
  const rows = [row('a', 10000, 0.02, 'tx'), { ...row('b', 5000, 0.01, 'tx'), acctId: null, acctType: 'other' }, row('c', 5000, 0.001, 'tr')];
  const { L } = both(rows);
  assert.equal(L.cap.taxable, 15000);
  assert.ok(TYPES.includes(L.today.find(b => b.id === 'b').t));
});

test('basis points read aloud, and the research range as a fact', () => {
  assert.equal(bpsText(0.04), 'under 0.1');
  assert.equal(bpsText(2.587), '2.6');
  assert.equal(bpsText(28.4), '28');
  assert.equal(shareText(0.0000061), 'under 0.001%', 'agrees with under 0.1 basis points');
  assert.equal(shareText(0.00026), '0.026%');
  assert.equal(rangeWord(0.0001), 'below');
  assert.equal(rangeWord(0.001), 'inside');
  assert.equal(rangeWord(0.004), 'above');
});
