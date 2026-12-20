import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv } from '../js/import/csv.js';
import { readSheet } from '../js/import/sheet.js';
import { parsePositions, findHeader, money, FIELDS } from '../js/import/positions.js';
import { parseTyped } from '../js/import/typed.js';
import { guessType, cleanName } from '../js/import/accounts.js';

const read = f => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');

// SheetJS is a UMD file; the site loads it with a script tag, the tests evaluate it directly.
const XLSX = (() => {
  const exports = {};
  new Function('exports', readFileSync(new URL('../vendor/xlsx.mini.min.js', import.meta.url), 'utf8'))(exports);
  return exports;
})();

test('reads a positions download', () => {
  const { household: h, skipped } = parsePositions(parseCsv(read('positions.csv')));
  assert.deepEqual(h.accounts.map(a => [a.name, a.type]), [['Joint WROS - TOD', 'taxable'], ['ROLLOVER IRA', 'traditional'],
    ['ROTH IRA', 'roth'], ['Health Savings Account', 'hsa'], ['Individual - TOD', 'taxable'], ['ROTH IRA (2)', 'roth']]);
  assert.equal(h.holdings.length, 13); assert.equal(skipped, 3);
  assert.equal(h.v, 1); assert.equal(h.settings.growth, 0.05);
  const voo = h.holdings.find(x => x.sym === 'VOO'); assert.equal(voo.value, 310000); assert.equal(voo.basis, 250000); assert.equal(voo.qty, 500);
  assert.equal(h.holdings.find(x => x.desc.startsWith('UNITED STATES')).cusip, '912828ZQ6');
  assert.equal(h.holdings.find(x => x.desc.startsWith('NEW YORK')).sym, null);
  assert.ok(h.holdings.find(x => x.sym === 'SPAXX').cash); assert.equal(h.holdings.find(x => /pending/i.test(x.desc)).value, -1200);
  assert.ok(h.holdings.find(x => x.sym === 'FCASH').cash);
  assert.equal(h.holdings.find(x => x.sym === 'VXUS').value, -500); assert.equal(h.holdings.find(x => x.sym === 'VXUS').qty, null);
  assert.equal(h.holdings.find(x => x.sym === 'VXUS').acct, h.accounts[5].id);
  const json = JSON.stringify(h); assert.ok(!/Z0000000|X1234/.test(json));
});

test('csv quirks: byte-order mark, quotes, line endings', () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\n'), [['a', 'b'], ['x, y', 'say "hi"']]);
  assert.deepEqual(parseCsv('a,"two\nlines"\nz'), [['a', 'two\nlines'], ['z']]);
});

test('the header can sit below a title', () => {
  const found = findHeader(parseCsv(read('positions.csv')));
  assert.equal(found.row, 2); assert.deepEqual(Object.keys(found.map).sort(), [...FIELDS].sort());
});

test('money in every shape', () => {
  assert.equal(money('$(1,200.00)'), -1200); assert.equal(money('-$1,200.00'), -1200); assert.equal(money('($1,200.00)'), -1200);
  assert.equal(money('--'), null); assert.equal(money('n/a'), null); assert.equal(money(''), null); assert.equal(money('1,234.5'), 1234.5);
});

test('unknown columns ask to be matched', () => {
  const r = parsePositions([['Acct', 'Ticker Code', 'Mkt Val $'], ['IRA', 'VOO', '100']]);
  assert.equal(r.needsMap, true); assert.deepEqual(r.columns, ['Acct', 'Ticker Code', 'Mkt Val $']); assert.equal(r.headerRow, 0);
  const again = parsePositions([['Acct', 'Ticker Code', 'Mkt Val $'], ['IRA', 'VOO', '100']], { acct: 0, sym: 1, value: 2 }, 0);
  assert.equal(again.household.holdings[0].value, 100); assert.equal(again.household.accounts[0].name, 'IRA');
});

test('a header without a value column asks to be matched', () => {
  const r = parsePositions([['Symbol', 'Description', 'Quantity'], ['VOO', 'ETF', '5']]);
  assert.equal(r.needsMap, true); assert.equal(r.guess.sym, 0);
});

test('a numeric CUSIP that lost its leading zero is restored', () => {
  const rows = [['Symbol', 'Description', 'Current Value'], ['42712349', 'SOME BOND', '$1,000.00'], ['12345', 'NOT A CUSIP', '$5.00']];
  const { household: h } = parsePositions(rows);
  assert.equal(h.holdings[0].cusip, '042712349'); assert.equal(h.holdings[0].sym, null);
  assert.equal(h.holdings[1].cusip, null); assert.equal(h.holdings[1].sym, '12345');
});

test('typed holdings', () => {
  const a = parseTyped('VOO 310,000, VTSAX 240000; QQQ 120k\nRoth IRA:\nAVUV $155,000');
  assert.equal(a.household.holdings.length, 4);
  assert.equal(a.household.holdings[2].value, 120000); assert.deepEqual(a.household.accounts.map(x => x.name), ['Typed holdings', 'Roth IRA']);
  assert.equal(a.household.accounts[1].type, 'roth'); assert.equal(a.household.holdings[3].acct, a.household.accounts[1].id);
  const p = parseTyped('VOO 60%\nBND 40%', 500000); assert.deepEqual(p.household.holdings.map(x => x.value), [300000, 200000]);
  assert.match(parseTyped('VOO 60%\nBND 200000').error, /dollars for all or percentages for all/);
  assert.match(parseTyped('VOO 60%\nBND 30%').error, /add up to 90%/);
  assert.ok(parseTyped('nothing here').error);
});

test('account types from names', () => {
  for (const [n, t] of [['Roth 401(k)', 'roth'], ['Inherited IRA', 'traditional'], ['SEP-IRA', 'traditional'], ['HSA', 'hsa'],
    ['Joint WROS - TOD', 'taxable'], ['Trust', 'taxable']]) assert.equal(guessType(n), t);
});

test('account numbers are cut from names', () => {
  assert.equal(cleanName('Individual - TOD X12345678'), 'Individual - TOD');
  assert.equal(cleanName('IRA *4821'), 'IRA'); assert.equal(cleanName('Joint #123456 TOD'), 'Joint TOD');
});

test('masking characters left by a masked number are cut too', () => {
  assert.equal(cleanName('IRA ****4821'), 'IRA');
  assert.equal(cleanName('IRA XXXX4821'), 'IRA');
  assert.equal(cleanName('Roth IRA (****1234)'), 'Roth IRA');
  assert.equal(cleanName('Joint ## TOD'), 'Joint TOD');
  assert.equal(cleanName('Trust #2'), 'Trust #2');
  assert.equal(cleanName('XXL Family Trust'), 'XXL Family Trust');
  assert.equal(cleanName('Max Fund'), 'Max Fund');
});

test('a spreadsheet the reader cannot open gives a plain message', async () => {
  const msg = "Couldn't open that spreadsheet here. Save it as .csv and try again.";
  await assert.rejects(readSheet(new Uint8Array([1, 2, 3]), { read() { throw new Error('Unsupported file 0'); } }), { message: msg });
  await assert.rejects(readSheet(new Uint8Array([1, 2, 3]), {}), { message: msg });
});

test('an xlsx sheet reads as text', async () => {
  const ws = XLSX.utils.aoa_to_sheet([['Symbol', 'Description', 'Current Value'], ['012345', 'TEXT CELL', '$1,000.00'], ['VOO', 'ETF', '$2,000.00']]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Positions');
  const rows = await readSheet(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }), XLSX);
  assert.deepEqual(rows[1], ['012345', 'TEXT CELL', '$1,000.00']); assert.equal(rows.length, 3);
});

test('rows without a readable value are never stored as zero', () => {
  const head = ['Symbol', 'Description', 'Current Value'];
  const r = parsePositions([head,
    ['Data in this download is illustrative', '', ''],
    ['VOO', 'ETF', '--'],
    ['64971XAB4', 'SOME BOND', ''],
    ['AAPL', 'APPLE', '$100.00']]);
  assert.deepEqual(r.household.holdings.map(h => h.sym), ['AAPL']);
  assert.deepEqual(r.noValue.map(n => n.sym), ['VOO', null]); assert.equal(r.skipped, 1);
});

test('"--" in a text column is empty', () => {
  const r = parsePositions([['Symbol', 'Description', 'Current Value'], ['--', 'MYSTERY FUND', '$5.00']]);
  assert.equal(r.household.holdings[0].sym, null); assert.equal(r.household.holdings[0].desc, 'MYSTERY FUND');
});

test('totals are only lines without a symbol', () => {
  const r = parsePositions([['Symbol', 'Description', 'Current Value'],
    ['TTD', 'TOTAL SE SPONSORED ADS', '$10.00'], ['', 'Grand Total', '$500.00'], ['', '', '$500.00']]);
  assert.deepEqual(r.household.holdings.map(h => h.sym), ['TTD']); assert.equal(r.skipped, 2);
});

test('typed amounts: a suffix must touch the number', () => {
  const r = parseTyped('VOO 100000 MSFT 50000');
  assert.deepEqual(r.household.holdings.map(h => [h.sym, h.value]), [['VOO', 100000], ['MSFT', 50000]]);
});

test('typed amounts: a space before the suffix still counts, a new line does not', () => {
  const p = parseTyped('VOO 60 %\nBND 40 %', 500000);
  assert.deepEqual(p.household.holdings.map(h => h.value), [300000, 200000]);
  assert.equal(parseTyped('VOO 100 k').household.holdings[0].value, 100000);
  const two = parseTyped('VOO 100\nM 50');
  assert.deepEqual(two.household.holdings.map(h => [h.sym, h.value]), [['VOO', 100], ['M', 50]]);
});

test('a file with no column names is not read as if its first row were the names, and keeps every holding', () => {
  const rows = [['Z12345678', 'Joint', 'VOO', 'S&P 500 ETF', '$310,000.00'], ['Z12345678', 'Joint', 'BND', 'Bond ETF', '$100,000.00'], ['Z12345678', 'IRA', 'QQQ', 'Nasdaq ETF', '$50,000.00']];
  const r = parsePositions(rows);
  assert.equal(r.needsMap, true);
  assert.equal(r.headerRow, -1, 'no header row: every row is a holding');
  assert.equal(r.columns.length, 5);
  assert.ok(r.columns.every(c => c === ''), `the columns carry nothing from the data: ${JSON.stringify(r.columns)}`);
  const out = parsePositions(rows, { acctNo: 0, acct: 1, sym: 2, desc: 3, value: 4 }, r.headerRow);
  assert.deepEqual(out.household.holdings.map(h => [h.sym, h.value]), [['VOO', 310000], ['BND', 100000], ['QQQ', 50000]]);
  // a preamble that carries an account number is not taken for the column names either
  const pre = parsePositions([['Account:', 'Z12345678'], ['Acct', 'Ticker Code', 'Mkt Val $'], ['IRA', 'VOO', '100']]);
  assert.equal(pre.needsMap, true); assert.equal(pre.headerRow, -1); assert.ok(pre.columns.every(c => c === ''));
});
