// The holdings screen's pure helpers: status lines, bond lines, column mappings, typed totals, fund files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statusOf, bondLine, mapKey, loadMap, saveMap, isPercentEntry, parseTotal, maskDigits, collectDocs, startOver } from '../js/views/holdings.js';

const hold = (o = {}) => ({ id: 'h1', acct: 'a1', sym: 'VOO', cusip: null, desc: 'SAMPLE', value: 1000, qty: null, basis: null, cash: false, kind: null, bond: null, ...o });
const store = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };

test('a library fund shows its holdings date once the file is in', () => {
  const r = { kind: 'fund', series: 'S1', cls: 'C1', by: 'library' };
  assert.equal(statusOf(hold(), r).text, 'In the fund library');
  assert.equal(statusOf(hold(), r, { asof: '2026-06-30' }).text, 'In the fund library · Jun 30, 2026');
  assert.equal(statusOf(hold(), r, null).text, 'In the fund library · holdings file not available');
  assert.equal(statusOf(hold(), r).tone, 'ok');
});

test('trusts, live funds, stocks and cash', () => {
  assert.equal(statusOf(hold({ sym: 'GLD' }), { kind: 'trust', series: 'X:GLD', asset: 'gold', by: 'library' }).text, 'In the fund library · counts as gold');
  const live = statusOf(hold({ sym: 'NEWX' }), { kind: 'fund', series: 'live:NEWX', by: 'live', doc: { url: 'https://tickerinside.com/f/newx' }, reason: 'Part of it is unmatched.' });
  assert.equal(live.text, 'Filled live from TickerInside'); assert.equal(live.url, 'https://tickerinside.com/f/newx'); assert.equal(live.note, 'Part of it is unmatched.');
  assert.equal(statusOf(hold({ sym: 'AAPL' }), { kind: 'stock', k: 'K-AAPL', name: 'Apple Inc', c: 'US', by: 'library' }).text, 'Stock: Apple Inc');
  assert.equal(statusOf(hold({ sym: 'SPAXX', cash: true }), { kind: 'cash', by: 'rule' }).text, 'Cash');
  assert.equal(statusOf(hold({ sym: null, desc: 'Pending Activity', cash: true }), { kind: 'cash', by: 'rule' }).text, 'Pending activity, counted as cash');
});

test('bonds say how they were sorted, with the shared labels', () => {
  const b = (bondType, by) => statusOf(hold({ sym: null, cusip: '912828ZQ6' }), { kind: 'bond', bondType, by }).text;
  assert.equal(b('treasury', 'rule'), 'Treasuries, sorted by its number');
  assert.equal(b('muni', 'words'), 'Municipal bonds, from its description');
  assert.equal(b('corporate', 'figi'), 'Corporate bonds, from its lookup');
});

test('set by you, not yet sorted, and still looking', () => {
  const you = statusOf(hold(), { kind: 'fund', series: null, by: 'you', reason: 'Marked as a fund, but it is not in the fund library.' });
  assert.equal(you.text, 'Set by you'); assert.equal(you.tone, 'you'); assert.match(you.note, /not in the fund library/);
  const none = statusOf(hold(), { kind: 'other', by: 'none', reason: 'Not in the fund library, and no live source had it.' });
  assert.equal(none.text, 'Not yet sorted: Not in the fund library, and no live source had it.'); assert.equal(none.tone, 'none');
  assert.equal(statusOf(hold(), { kind: 'other', by: 'none' }).text, 'Not yet sorted: Not identified.');
  assert.equal(statusOf(hold(), undefined).tone, 'wait');
});

test('coupon and maturity show only for fixed-income types', () => {
  assert.equal(bondLine({ kind: 'bond', bondType: 'muni', coupon: 0.05, maturity: '2034-08-01' }), '5% coupon · due Aug 1, 2034');
  assert.equal(bondLine({ kind: 'bond', bondType: 'treasury', coupon: 0.00625, maturity: null }), '0.625% coupon');
  assert.equal(bondLine({ kind: 'bond', bondType: 'cd', coupon: null, maturity: '2027-03-15' }), 'due Mar 15, 2027');
  assert.equal(bondLine({ kind: 'bond', bondType: 'structured', coupon: 0.1, maturity: '2029-01-01' }), '');
  assert.equal(bondLine({ kind: 'fund' }), '');
  assert.equal(bondLine(undefined), '');
});

test('a column mapping is kept under the header row, and only if it still fits', () => {
  const cols = ['Holder', ' Code', 'What it is', 'Amount'];
  assert.equal(mapKey(cols), 'lt:map:Holder|Code|What it is|Amount');
  const s = store();
  saveMap(s, cols, { sym: 1, value: 3, desc: null, bogus: 2 });
  assert.deepEqual(JSON.parse(s.m.get('lt:map:Holder|Code|What it is|Amount')), { sym: 1, value: 3 });
  assert.deepEqual(loadMap(s, cols), { sym: 1, value: 3 });
  s.setItem(mapKey(cols), JSON.stringify({ sym: 9, value: 3 }));
  assert.equal(loadMap(s, cols), null, 'a column past the end is not used');
  s.setItem(mapKey(cols), 'not json');
  assert.equal(loadMap(s, cols), null);
  assert.equal(loadMap(store(), cols), null);
  assert.doesNotThrow(() => saveMap({ setItem() { throw new Error('full'); } }, cols, { sym: 1 }));
});

test('no mapping is saved, loaded or keyed from a row that holds data', () => {
  for (const cols of [['Z12345678', 'Joint', 'VOO', 'S&P 500 ETF', '$310,000.00'], ['Holder', '2026-12-20', 'Amount'], ['Holder', '$310,000.00'], ['Holder', 'Code', '12345']]) {
    const s = store();
    assert.equal(mapKey(cols), null, cols.join('|'));
    saveMap(s, cols, { sym: 1, value: 1 });
    assert.equal(s.m.size, 0, 'nothing is saved');
    s.setItem('lt:map:' + cols.join('|'), JSON.stringify({ sym: 0, value: 1 }));
    assert.equal(loadMap(s, cols), null, 'nothing is used');
  }
  const ok = ['Holder', 'Code', 'What it is', 'Amount ($)', 'Q1 return'];
  assert.equal(mapKey(ok), 'lt:map:' + ok.join('|'));
});

test('typed entries are percentages only when a number carries %', () => {
  assert.equal(isPercentEntry('VOO 60%\nBND 40 %'), true);
  assert.equal(isPercentEntry('VOO 310,000'), false);
  assert.equal(isPercentEntry(''), false);
});

test('a household total reads like money', () => {
  assert.equal(parseTotal('1,000,000'), 1000000);
  assert.equal(parseTotal('$2.3M'), 2300000);
  assert.equal(parseTotal(' 750k '), 750000);
  assert.equal(parseTotal(''), null);
  assert.equal(parseTotal('abc'), null);
  assert.equal(parseTotal('0'), null);
  assert.equal(parseTotal('-5'), null);
});

test('long digit runs are masked in the column preview', () => {
  assert.equal(maskDigits('Z00000001'), 'Z••••••••');
  assert.equal(maskDigits('$12,500.00'), '$12,500.00');
  assert.equal(maskDigits('VOO'), 'VOO');
});

test('fund files are asked for once per series; live funds bring their own', async () => {
  const res = new Map([
    ['h1', { kind: 'fund', series: 'S2', by: 'library' }],
    ['h2', { kind: 'fund', series: 'S2', by: 'library' }],
    ['h3', { kind: 'fund', series: 'S9', by: 'library' }],
    ['h4', { kind: 'trust', series: 'X:GLD', asset: 'gold', by: 'library' }],
    ['h5', { kind: 'fund', series: 'live:NEWX', by: 'live', doc: { s: 'live:NEWX' } }],
    ['h6', { kind: 'fund', series: null, by: 'you' }],
    ['h7', { kind: 'stock', k: 'K-AAPL', by: 'library' }],
  ]);
  const asked = [];
  const docs = await collectDocs(res, async s => { asked.push(s); return s === 'S9' ? null : { s }; });
  assert.deepEqual(asked, ['S2', 'S9']);
  assert.deepEqual([...docs.keys()].sort(), ['S2', 'live:NEWX']);
  assert.deepEqual(docs.get('live:NEWX'), { s: 'live:NEWX' });
});

test('Start over forgets the household, what was found, typed text, the total and any left-out note', () => {
  const st = {
    screen: 'review', gen: 4, lib: { built: '2026-12-20' }, busy: false,
    h: { label: 'Sample family', accounts: [{ id: 'a1', name: 'Joint' }], holdings: [{ id: 'h1', sym: 'VOO', value: 300000 }] },
    res: new Map([['h1', { kind: 'fund', series: 'S1', by: 'library' }]]), stamp: new Map([['h1', 2]]), runs: new Set([Promise.resolve()]),
    left: [{ sym: 'ABCD' }], mapping: { rows: [['Holder', 'Amount']], columns: ['Holder', 'Amount'], headerRow: 0, guess: {} },
    typed: 'VOO 60%\nBND 40%', total: '500,000',
  };
  const back = startOver(st);
  assert.equal(back, st);
  assert.equal(st.screen, 'start');
  assert.equal(st.gen, 5, 'answers still on their way are dropped');
  for (const k of ['h', 'mapping']) assert.equal(st[k], null, k);
  for (const k of ['typed', 'total']) assert.equal(st[k], '', k);
  assert.deepEqual(st.left, []);
  for (const k of ['res', 'stamp', 'runs']) assert.equal(st[k].size, 0, k);
  assert.deepEqual(st.lib, { built: '2026-12-20' }, 'the fund library is not client data');
});
