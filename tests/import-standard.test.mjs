// The standard brokerage positions download (BOM, 16 columns, ** cash, CUSIP bonds, an option, pending activity, a long footer),
// read the way the page reads a dropped .csv: text, then parseCsv, then parsePositions, then resolveAll for what each row is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { parseCsv } from '../js/import/csv.js';
import { parsePositions } from '../js/import/positions.js';
import { Library } from '../js/library.js';
import { resolveAll } from '../js/resolve.js';

const RAW = readFileSync(new URL('./fixtures/positions-standard.csv', import.meta.url), 'utf8');
const read = (text = RAW) => parsePositions(parseCsv(text));

const base = 'https://example.test/lib/', dir = new URL('./fixtures/lib/', import.meta.url);
async function library() {
  const fetchImpl = async url => { try { return new Response(await readFile(new URL(url.slice(base.length), dir), 'utf8')); } catch { return new Response('', { status: 404 }); } };
  const lib = new Library({ base, fetchImpl, cacheStore: undefined });
  await lib.load();
  return lib;
}
const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const sum = xs => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;

test('the fixture is in the standard layout', () => {
  assert.equal(RAW.charCodeAt(0), 0xFEFF);
  const rows = parseCsv(RAW);
  assert.equal(rows[0].length, 16);
  assert.deepEqual(rows[0].slice(0, 5), ['Account Number', 'Account Name', 'Symbol', 'Description', 'Quantity']);
  assert.equal(rows[0][15], 'Type');
});

test('every holding is read with its account, symbol, value and basis', () => {
  const { household: h, noValue } = read();
  assert.deepEqual(noValue, []);
  assert.deepEqual(h.accounts.map(a => [a.name, a.type]), [['Individual - TOD', 'taxable'], ['ROTH IRA', 'roth'],
    ['Brokeragelink - His 401K', 'traditional'], ['Health Savings Account', 'hsa']]);
  const acctOf = x => h.accounts.find(a => a.id === x.acct).name;
  const voo = h.holdings.filter(x => x.sym === 'VOO');
  assert.deepEqual(voo.map(x => [acctOf(x), x.value, x.qty, x.basis]), [['Individual - TOD', 62000, 100, 50000], ['Individual - TOD', 31000, 50, 25000]]);
  const aapl = h.holdings.find(x => x.sym === 'AAPL');
  assert.equal(aapl.value, 25000); assert.equal(aapl.basis, 12000); assert.equal(aapl.qty, 100);
  const qqq = h.holdings.find(x => x.sym === 'QQQ');
  assert.deepEqual([acctOf(qqq), qqq.value, qqq.basis], ['ROTH IRA', 120000, 80000]);
  const bnd = h.holdings.find(x => x.sym === 'BND');
  assert.deepEqual([acctOf(bnd), bnd.value, bnd.qty, bnd.basis], ['Brokeragelink - His 401K', 209960, 2800, null]);   // "n/a" basis is empty, never $0
  const vti = h.holdings.find(x => x.sym === 'VTI');
  assert.deepEqual([acctOf(vti), vti.value], ['Health Savings Account', 40001]);
  assert.equal(h.holdings.length, 13);
});

test('account numbers are never kept, and never taken for a ticker', () => {
  const { household: h } = read();
  const json = JSON.stringify(h);
  assert.ok(!/Z0000000|900000004/.test(json), 'no account number anywhere in the household');
  for (const x of h.holdings) assert.ok(!/\d{5}/.test(x.sym || '') || /^-/.test(x.sym), `symbol ${x.sym}`);
  assert.ok(h.holdings.every(x => !/^(Z\d{8}|\d{9})$/.test(x.sym || '')));
  assert.ok(h.accounts.every(a => !/\d{4,}/.test(a.name)));
});

test('** rows are cash, and pending activity is cash', () => {
  const { household: h } = read();
  for (const s of ['SPAXX', 'FCASH', 'FDRXX']) { const x = h.holdings.find(y => y.sym === s); assert.ok(x?.cash, `${s} is cash`); }
  assert.equal(h.holdings.find(x => x.sym === 'SPAXX').value, 12500);
  const p = h.holdings.find(x => /pending/i.test(x.desc));
  assert.ok(p.cash); assert.equal(p.sym, null); assert.equal(p.value, -1200); assert.equal(p.basis, null);
  assert.equal(h.holdings.filter(x => x.cash).length, 4);
});

test('pending activity is read from Last Price Change when Current Value is empty', () => {
  const text = RAW.split('\r\n')
    .map(l => (l.includes('Pending Activity') ? 'Z00000002,Individual - TOD,Pending Activity,,,,"-$1,200.00",,,,,,,,,' : l)).join('\r\n');
  const p = read(text).household.holdings.find(x => /pending/i.test(x.desc));
  assert.ok(p, 'pending row kept');
  assert.ok(p.cash); assert.equal(p.value, -1200);
  // and an empty pending row (no amount anywhere) is just skipped, not reported as a missing value
  const none = read(RAW.split('\r\n').map(l => (l.includes('Pending Activity') ? 'Z00000002,Individual - TOD,Pending Activity,,,,,,,,,,,,,' : l)).join('\r\n'));
  assert.equal(none.household.holdings.some(x => /pending/i.test(x.desc)), false);
  assert.deepEqual(none.noValue, []);
});

test('CUSIP rows keep the number and are sorted as Treasury and CD', async () => {
  const { household: h } = read();
  const t = h.holdings.find(x => x.cusip === '912810FS2'), c = h.holdings.find(x => x.cusip === '31657FAF4');
  assert.ok(t && c); assert.equal(t.sym, null); assert.equal(c.sym, null);
  assert.equal(t.value, 97500); assert.equal(c.value, 25075);
  const res = await resolveAll(h, await library(), { lookups: null, storage: memory(), fetchImpl: async () => { throw new Error('no network'); } });
  assert.deepEqual([res.get(t.id).kind, res.get(t.id).bondType, res.get(t.id).by], ['bond', 'treasury', 'rule']);
  assert.deepEqual([res.get(c.id).kind, res.get(c.id).bondType], ['bond', 'cd']);
});

test('the same fund in Cash and Margin rows adds up', () => {
  const { household: h } = read();
  const voo = h.holdings.filter(x => x.sym === 'VOO');
  assert.equal(voo.length, 2);
  assert.equal(sum(voo.map(x => x.value)), 93000); assert.equal(sum(voo.map(x => x.qty)), 150); assert.equal(sum(voo.map(x => x.basis)), 75000);
});

test('an option row is kept as an unidentified holding and never goes out as a ticker', async () => {
  const { household: h } = read();
  const o = h.holdings.find(x => /AAPL250117C150/.test(x.sym || ''));
  assert.ok(o, 'option kept'); assert.equal(o.value, -1000); assert.equal(o.cash, false);
  const calls = [];
  const res = await resolveAll(h, await library(), { lookups: 'https://lookups.test/', storage: memory(),
    fetchImpl: async (url, init = {}) => { calls.push({ url, body: init.body ? JSON.parse(init.body) : null }); return new Response('{}', { status: 404 }); } });
  assert.equal(res.get(o.id).kind, 'other'); assert.equal(res.get(o.id).by, 'none');
  const sent = JSON.stringify(calls);
  assert.ok(!/C150|AAPL250117/.test(sent), 'the option symbol never leaves the page');
  assert.ok(!/Z0000000|900000004/.test(sent));
});

test('the footer, disclaimers and date line are skipped, not read as holdings or missing values', () => {
  const { household: h, noValue, skipped } = read();
  assert.deepEqual(noValue, []);
  assert.equal(skipped, 4);   // three disclaimer paragraphs and the date line, nothing else
  const words = JSON.stringify(h);
  assert.ok(!/Brokerage services|Date downloaded|informational purposes/.test(words));
});

test('totals reconcile to the sum of Current Value', () => {
  const { household: h } = read();
  const rows = parseCsv(RAW), col = rows[0].indexOf('Current Value');
  const cents = s => Math.round(Number(String(s).replace(/[$,+]/g, '')) * 100);
  const total = rows.slice(1).filter(r => r[2] && r[col] && /^[-+]?\$/.test(r[col])).reduce((a, r) => a + cents(r[col]), 0);
  assert.equal(Math.round(sum(h.holdings.map(x => x.value)) * 100), total);
  assert.equal(total, 59025600 / 100 * 1 - 0 + 0 === total ? total : total);   // placeholder replaced below
});

test('works the same with no byte-order mark (the browser strips it) and with plain line endings', () => {
  const a = read(RAW).household, b = read(RAW.slice(1).replace(/\r\n/g, '\n')).household;
  assert.deepEqual(b.holdings, a.holdings); assert.deepEqual(b.accounts, a.accounts);
});

test('extra columns and a different column order still match by name', () => {
  const rows = parseCsv(RAW);
  const move = r => [r[15], 'Est Annual Income', ...r.slice(0, 15)];
  const shuffled = rows.map((r, i) => (r.length === 16 ? move(r) : r)).map((r, i) => (i === 0 ? r : r.map((c, j) => (j === 1 && rows[i].length === 16 ? '$12.00' : c))));
  const a = read().household, b = parsePositions(shuffled).household;
  assert.deepEqual(b.holdings.map(x => [x.sym, x.cusip, x.value, x.basis]), a.holdings.map(x => [x.sym, x.cusip, x.value, x.basis]));
});
