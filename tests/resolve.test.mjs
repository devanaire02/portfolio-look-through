import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Library } from '../js/library.js';
import { TI } from '../js/config.js';
import { isCusip } from '../js/import/bonds.js';
import { resolveAll, outbound, tiDoc } from '../js/resolve.js';

const base = 'https://example.test/lib/', LK = 'https://lookups.test/';
const dir = new URL('./fixtures/lib/', import.meta.url);

async function library() {
  const fetchImpl = async url => {
    try { return new Response(await readFile(new URL(url.slice(base.length), dir), 'utf8')); } catch { return new Response('', { status: 404 }); }
  };
  const lib = new Library({ base, fetchImpl, cacheStore: undefined });
  await lib.load();
  return lib;
}
// A valid CUSIP from its first eight characters.
function cusip(first8) {
  for (let d = 0; d < 10; d++) if (isCusip(first8 + d)) return first8 + d;
  throw new Error('no check digit');
}
const MUNI = cusip('64971XAB'), TREAS = cusip('912828ZQ'), UNKNOWN = cusip('00000ZZZ');
assert.ok(isCusip(TREAS));

const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m }; };
const hold = (id, extra) => ({ id, acct: 'a1', sym: null, cusip: null, desc: '', value: 1000, qty: null, basis: null, cash: false, kind: null, bond: null, ...extra });
const house = holdings => ({ v: 1, label: '', accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }], holdings, settings: { growth: 0.05 } });
const NEWETF = { ticker: 'NEWETF', name: 'New Sample ETF', page_url: 'https://tickerinside.com/etf/newetf/', holdings_as_of: '2026-09-30', stock_pct: 98, unmapped_pct: 2, abroad: [],
  expense_ratio: 0.25, holdings: { AAPL: 6.5, NVDA: 5, ZZZSTOCK: 1.5 }, breakdown: { countries_pct: { US: 90, JP: 10 } } };

// A fake network: records every request and answers by address.
function net({ ti = {}, figi = null, down = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    if (down) throw new TypeError('network down');
    if (url.startsWith(TI)) {
      const t = url.slice(TI.length).replace('.json', '').toUpperCase();
      return ti[t] ? new Response(JSON.stringify(ti[t])) : new Response('', { status: 404 });
    }
    if (url === LK + 'figi') return figi ? figi(JSON.parse(init.body)) : new Response('{"error":"lookup unavailable"}', { status: 502 });
    if (url === LK + 'wanted') return new Response(null, { status: 204 });
    throw new Error('unexpected request ' + url);
  };
  return { fetchImpl, calls };
}
const figiRows = rows => body => new Response(JSON.stringify({ rows: rows.filter(r => body.ids.includes(r.id)) }));

test('resolution order', async () => {
  const lib = await library();
  const { fetchImpl, calls } = net({ ti: { NEWETF }, figi: figiRows([{ id: MUNI, none: true }]) });
  const h = house([
    hold('h1', { sym: 'VOO' }),
    hold('h2', { sym: 'GLD' }),
    hold('h3', { sym: 'SPAXX', cash: true }),
    hold('h4', { cusip: TREAS, desc: 'UNITED STATES TREAS NTS 0.625% 05/15/2030' }),
    hold('h5', { cusip: MUNI, desc: 'NEW YORK N Y CITY MUN WTR FIN AUTH REV 3.5% 06/15/2035' }),
    hold('h6', { sym: 'AAPL' }),
    hold('h7', { sym: 'NEWETF' }),
    hold('h8', { sym: 'ZZZZ' }),
    hold('h9', { sym: 'VOO', kind: 'cash' }),
    hold('h10', { cusip: UNKNOWN, desc: 'SOMETHING ODD' }),
  ]);
  const seen = [];
  const r = await resolveAll(h, lib, { lookups: LK, fetchImpl, storage: memory(), wanted: new Set(), onUpdate: (id, res) => seen.push(id) });

  assert.deepEqual(r.get('h1'), { kind: 'fund', series: 'S1', cls: 'C1', by: 'library' });
  assert.deepEqual(r.get('h2'), { kind: 'trust', series: 'X:GLD', cls: 'X:GLD', asset: 'gold', by: 'library' });
  assert.equal(r.get('h3').kind, 'cash');
  assert.deepEqual(r.get('h4'), { kind: 'bond', bondType: 'treasury', by: 'rule', coupon: 0.00625, maturity: '2030-05-15' });
  assert.equal(r.get('h5').bondType, 'muni'); assert.equal(r.get('h5').by, 'words');
  assert.equal(r.get('h5').coupon, 0.035); assert.equal(r.get('h5').maturity, '2035-06-15');
  assert.deepEqual(r.get('h6'), { kind: 'stock', k: 'K-AAPL', name: 'Apple Inc', c: 'US', by: 'library' });
  const live = r.get('h7');
  assert.equal(live.kind, 'fund'); assert.equal(live.by, 'live'); assert.equal(live.series, 'live:NEWETF'); assert.equal(live.cls, null);
  assert.equal(live.er, 0.0025); assert.equal(live.doc.src, 'tickerinside'); assert.equal(live.doc.s, 'live:NEWETF');
  assert.deepEqual(r.get('h8'), { kind: 'other', by: 'none', reason: 'Not in the fund library, and no live source had it.' });
  assert.deepEqual(r.get('h9'), { kind: 'cash', by: 'you' });
  assert.equal(r.get('h10').kind, 'bond'); assert.equal(r.get('h10').bondType, 'other'); assert.equal(r.get('h10').by, 'none');
  assert.equal(r.get('h10').reason, "Couldn't tell what kind of bond this is.");

  assert.deepEqual([...seen].sort(), h.holdings.map(x => x.id).sort());   // each holding reported once
  // Only identifiers left: the muni and unknown CUSIPs (not the Treasury, which a rule settles), and the live ticker.
  const posts = calls.filter(c => c.method === 'POST');
  const figiCall = posts.find(c => c.url === LK + 'figi');
  assert.deepEqual(figiCall.body, { ids: [MUNI, UNKNOWN] });
  await new Promise(res => setTimeout(res, 0));
  // every ticker the library didn't have goes on the wanted list, whether or not the live source knew it
  assert.deepEqual(calls.filter(c => c.url === LK + 'wanted').map(c => c.body), [{ tickers: ['NEWETF', 'ZZZZ'] }]);
  assert.deepEqual(calls.filter(c => c.url.startsWith(TI)).map(c => c.url), [TI + 'newetf.json', TI + 'zzzz.json']);
  for (const c of calls) assert.ok(!/1000|Joint|desc/i.test(JSON.stringify(c.body)));
  // the complete set of outgoing requests: bare tickers and CUSIPs, and nothing else
  const all = calls.map(c => `${c.method} ${c.url} ${JSON.stringify(c.body)}`).sort();
  assert.deepEqual(all, [
    `GET ${TI}newetf.json null`, `GET ${TI}zzzz.json null`,
    `POST ${LK}figi ${JSON.stringify({ ids: [MUNI, UNKNOWN] })}`,
    `POST ${LK}wanted ${JSON.stringify({ tickers: ['NEWETF', 'ZZZZ'] })}`,
  ].sort());
});

test('the wanted list gets every ticker not in the library: live answers, 404s and saved answers, once per page run', async () => {
  const lib = await library();
  const h = house([hold('h1', { sym: 'NEWETF' }), hold('h2', { sym: 'ZZZZ' }), hold('h3', { sym: 'VOO' }), hold('h4', { sym: 'AAPL' })]);
  const store = memory(), sent = new Set();
  const tick = () => new Promise(res => setTimeout(res, 0));
  const wantedOf = n => n.calls.filter(c => c.url === LK + 'wanted').map(c => c.body);
  const first = net({ ti: { NEWETF } });
  await resolveAll(h, lib, { lookups: LK, fetchImpl: first.fetchImpl, storage: store, wanted: sent }); await tick();
  assert.deepEqual(wantedOf(first), [{ tickers: ['NEWETF', 'ZZZZ'] }], 'library funds and library stocks are not wanted');
  // a second look in the same page run: saved answers, and nothing is posted twice
  const second = net({ ti: { NEWETF } });
  await resolveAll(h, lib, { lookups: LK, fetchImpl: second.fetchImpl, storage: store, wanted: sent }); await tick();
  assert.equal(second.calls.length, 0);
  // a new page run with the answers saved a day ago: both tickers are still wanted
  const third = net({ ti: { NEWETF } });
  await resolveAll(h, lib, { lookups: LK, fetchImpl: third.fetchImpl, storage: store, wanted: new Set() }); await tick();
  assert.deepEqual(third.calls.map(c => c.url), [LK + 'wanted']);
  assert.deepEqual(wantedOf(third), [{ tickers: ['NEWETF', 'ZZZZ'] }]);
  // a ticker the live source could not be reached for is wanted too
  const down = net({ down: true });
  await resolveAll(house([hold('h1', { sym: 'QQQZ' })]), lib, { lookups: LK, fetchImpl: down.fetchImpl, storage: memory(), wanted: new Set() }); await tick();
  assert.deepEqual(wantedOf(down), [{ tickers: ['QQQZ'] }]);
});

test('a symbol that looks like an account number is never looked up or posted', async () => {
  const o = { lookups: LK, ti: TI };
  for (const bad of ['Z12345678', '123-456789', '12345', 'X1234567', '00123456789']) {
    assert.throws(() => outbound('ti', bad, o), /bare ticker/, bad);
    assert.throws(() => outbound('wanted', { tickers: [bad.toUpperCase()] }, o), /bare identifiers/, bad);
  }
  for (const ok of ['VOO', 'BRK.B', 'ABC-D', '2800', '123-4567', 'A1234', 'BF.B']) {
    assert.ok(outbound('ti', ok, o).url.endsWith(ok.toLowerCase() + '.json'), ok);
    assert.deepEqual(JSON.parse(outbound('wanted', { tickers: [ok.toUpperCase()] }, o).init.body), { tickers: [ok.toUpperCase()] });
  }
  const lib = await library(), n = net();
  const h = house([hold('h1', { sym: 'Z12345678' }), hold('h2', { sym: '123-456789' }), hold('h3', { cusip: TREAS, desc: 'TREAS NOTE' })]);
  const r = await resolveAll(h, lib, { lookups: LK, fetchImpl: n.fetchImpl, storage: memory(), wanted: new Set() });
  assert.deepEqual(r.get('h1'), { kind: 'other', by: 'none', reason: 'No ticker or CUSIP to look it up by.' });
  assert.deepEqual(r.get('h2'), { kind: 'other', by: 'none', reason: 'No ticker or CUSIP to look it up by.' });
  assert.equal(r.get('h3').kind, 'bond', 'a valid CUSIP stays on the CUSIP path');
  assert.equal(n.calls.length, 0, 'nothing left the page');
});

test('the advisor’s override wins, and tickers are normalised', async () => {
  const lib = await library();
  const stub = { fund: t => lib.fund(t), stock: t => (t === 'BRK.B' ? { k: 'K-BRK', n: 'Berkshire', c: 'US', sec: 'financials' } : lib.stock(t)) };
  const { fetchImpl, calls } = net();
  const h = house([hold('h1', { sym: 'BRK/B' }), hold('h2', { sym: 'brk b' }), hold('h3', { sym: 'voo ' }),
    hold('h4', { sym: 'ZZZZ', kind: 'fund' }), hold('h5', { sym: 'AAPL', kind: 'other' }), hold('h6', { desc: 'X', kind: 'bond', bond: { type: 'cd', coupon: 0.04, maturity: '2028-01-01' } })]);
  const r = await resolveAll(h, stub, { lookups: LK, fetchImpl, storage: memory() });
  assert.equal(r.get('h1').k, 'K-BRK'); assert.equal(r.get('h2').k, 'K-BRK'); assert.equal(r.get('h3').series, 'S1');
  assert.equal(r.get('h4').kind, 'fund'); assert.equal(r.get('h4').by, 'you'); assert.equal(r.get('h4').series, null); assert.ok(r.get('h4').reason);
  assert.deepEqual(r.get('h5'), { kind: 'other', by: 'you' });
  assert.deepEqual(r.get('h6'), { kind: 'bond', bondType: 'cd', by: 'you', coupon: 0.04, maturity: '2028-01-01' });
  assert.equal(calls.length, 0);
});

test('outbound carries identifiers only', () => {
  const o = { lookups: LK };
  assert.throws(() => outbound('figi', { ids: [TREAS], value: 1 }, o));
  assert.throws(() => outbound('figi', { ids: ['310000'] }, o));
  assert.throws(() => outbound('figi', { ids: [] }, o));
  assert.throws(() => outbound('figi', { ids: Array(101).fill(TREAS) }, o));
  assert.throws(() => outbound('figi', { cusips: [TREAS] }, o));
  assert.throws(() => outbound('figi', { ids: [TREAS], name: 'ROTH IRA' }, o));
  assert.throws(() => outbound('wanted', { tickers: ['ROTH IRA'] }, o));
  assert.throws(() => outbound('wanted', { tickers: ['VOO'], amount: 5 }, o));
  assert.throws(() => outbound('wanted', { tickers: ['voo'] }, o));
  assert.throws(() => outbound('wanted', { tickers: Array(51).fill('VOO') }, o));
  assert.throws(() => outbound('ti', 'VOO?x=1'));
  assert.throws(() => outbound('ti', 'VOO/../x'));
  assert.throws(() => outbound('ti', { sym: 'VOO' }));
  assert.throws(() => outbound('ti', ''));
  assert.throws(() => outbound('figi', { ids: [TREAS] }, { lookups: '' }));   // no service, no request
  assert.throws(() => outbound('other', {}));
  assert.equal(outbound('ti', 'VOO').url, TI + 'voo.json');
  assert.equal(outbound('ti', 'BRK.B').url, TI + 'brk.b.json');
  const f = outbound('figi', { ids: [TREAS, MUNI] }, o);
  assert.equal(f.url, LK + 'figi'); assert.equal(f.init.method, 'POST'); assert.deepEqual(JSON.parse(f.init.body), { ids: [TREAS, MUNI] });
  assert.deepEqual(JSON.parse(outbound('wanted', { tickers: ['ABC.D'] }, o).init.body), { tickers: ['ABC.D'] });
});

test('no lookup service configured: bonds fall back to words, nothing is posted', async () => {
  const lib = await library();
  const { fetchImpl, calls } = net({ ti: { NEWETF } });
  const h = house([hold('h1', { cusip: MUNI, desc: 'NEW YORK N Y CITY MUN WTR FIN AUTH REV 3.5% 06/15/2035' }), hold('h2', { sym: 'NEWETF' })]);
  const r = await resolveAll(h, lib, { lookups: '', fetchImpl, storage: memory() });
  assert.equal(r.get('h1').bondType, 'muni'); assert.equal(r.get('h1').by, 'words');
  assert.equal(r.get('h2').by, 'live');
  await new Promise(res => setTimeout(res, 0));
  assert.deepEqual(calls.filter(c => c.method === 'POST'), []);
});

test('the lookup service answers out of order and for duplicates: rows match by id', async () => {
  const lib = await library();
  const A = cusip('13063DAB'), B = cusip('037833BX');
  const { fetchImpl, calls } = net({ figi: body => new Response(JSON.stringify({ rows: [
    { id: B, sector: 'Corp', type: 'GLOBAL', type2: 'Corp', name: 'APPLE INC', ticker: 'AAPL' },
    { id: A, sector: 'Muni', type: 'REV', type2: 'Muni', name: 'SOME AUTH', ticker: 'X' }] })) });
  const h = house([hold('h1', { cusip: A, desc: 'ODD' }), hold('h2', { cusip: B, desc: 'ODD' }), hold('h3', { cusip: A, desc: 'ODD' })]);
  const r = await resolveAll(h, lib, { lookups: LK, fetchImpl, storage: memory() });
  assert.equal(r.get('h1').bondType, 'muni'); assert.equal(r.get('h3').bondType, 'muni'); assert.equal(r.get('h2').bondType, 'corporate');
  assert.equal(r.get('h1').by, 'figi');
  assert.deepEqual(calls.find(c => c.url === LK + 'figi').body, { ids: [A, B] });   // asked once each
});

test('a lookup service that is down sends bonds to their words', async () => {
  const lib = await library();
  const { fetchImpl } = net();   // /figi answers 502
  const h = house([hold('h1', { cusip: MUNI, desc: 'NEW YORK N Y CITY MUN WTR FIN AUTH REV 3.5% 06/15/2035' }), hold('h2', { cusip: UNKNOWN, desc: 'ODD' })]);
  const store = memory();
  const r = await resolveAll(h, lib, { lookups: LK, fetchImpl, storage: store });
  assert.equal(r.get('h1').bondType, 'muni'); assert.equal(r.get('h1').by, 'words'); assert.equal(r.get('h2').by, 'none');
  assert.equal([...store.m.keys()].length, 0);   // a failure is never saved
  const bad = await resolveAll(h, lib, { lookups: LK, fetchImpl: async () => new Response('not json'), storage: memory() });
  assert.equal(bad.get('h1').by, 'words');
});

test('a live source that is down is a reason, not a failure', async () => {
  const lib = await library();
  const h = house([hold('h1', { sym: 'NEWETF' }), hold('h2', { sym: 'VOO' })]);
  const store = memory();
  const r = await resolveAll(h, lib, { lookups: LK, fetchImpl: net({ down: true }).fetchImpl, storage: store });
  assert.deepEqual(r.get('h1'), { kind: 'other', by: 'none', reason: 'Not in the fund library, and no live source had it.' });
  assert.equal(r.get('h2').kind, 'fund');
  assert.equal(store.m.size, 0);   // a network error is not an answer, so it is not saved

  // one that never answers is cut off by the time limit
  const hang = (url, init) => new Promise((_, no) => init.signal?.addEventListener('abort', () => no(new Error('aborted'))));
  const t0 = Date.now();
  const slow = await resolveAll(h, lib, { lookups: LK, fetchImpl: hang, storage: memory(), timeoutMs: 20 });
  assert.equal(slow.get('h1').by, 'none'); assert.ok(Date.now() - t0 < 1000);
  // even one that ignores the abort signal
  const stuck = await resolveAll(h, lib, { lookups: LK, fetchImpl: () => new Promise(() => {}), storage: memory(), timeoutMs: 20 });
  assert.equal(stuck.get('h1').by, 'none');
  // a server error is not an answer either
  const boom = await resolveAll(h, lib, { lookups: LK, fetchImpl: async () => new Response('', { status: 500 }), storage: store });
  assert.equal(boom.get('h1').by, 'none'); assert.equal(store.m.size, 0);
});

test('real answers are kept for a week, keyed by identifier only', async () => {
  const lib = await library();
  const h = house([hold('h1', { sym: 'NEWETF' }), hold('h2', { sym: 'ZZZZ' }), hold('h3', { cusip: MUNI, desc: 'ODD' })]);
  const store = memory();
  let t = 1_000_000;
  const sentBefore = new Set(['NEWETF', 'ZZZZ']);
  const first = net({ ti: { NEWETF }, figi: figiRows([{ id: MUNI, sector: 'Muni', type: 'REV', type2: 'Muni', name: 'X AUTH', ticker: 'X' }]) });
  await resolveAll(h, lib, { lookups: LK, fetchImpl: first.fetchImpl, storage: store, now: () => t, wanted: new Set() });
  assert.deepEqual([...store.m.keys()].sort(), ['lt:figi:' + MUNI, 'lt:ti:NEWETF', 'lt:ti:ZZZZ'].sort());   // a 404 is kept too: "not there"
  for (const v of store.m.values()) assert.ok(typeof JSON.parse(v).t === 'number');
  assert.ok(!JSON.stringify([...store.m.values()]).includes('1000,'), 'no amounts saved');

  // a day later, same page run: nothing is asked again, and nothing is posted to /wanted twice
  const again = net({ ti: { NEWETF }, figi: figiRows([]) });
  t += 24 * 3600 * 1000;
  const r = await resolveAll(h, lib, { lookups: LK, fetchImpl: again.fetchImpl, storage: store, now: () => t, wanted: sentBefore });
  assert.equal(again.calls.length, 0);
  assert.equal(r.get('h1').by, 'live'); assert.equal(r.get('h1').doc.pos.length, 3); assert.equal(r.get('h1').er, 0.0025);
  assert.equal(r.get('h2').by, 'none'); assert.equal(r.get('h3').bondType, 'muni');

  // eight days later: asked again
  const late = net({ ti: { NEWETF }, figi: figiRows([]) });
  t += 7 * 24 * 3600 * 1000;
  await resolveAll(h, lib, { lookups: LK, fetchImpl: late.fetchImpl, storage: store, now: () => t, wanted: sentBefore });
  assert.ok(late.calls.some(c => c.url === TI + 'newetf.json'));
});

test('a storage that fails never breaks resolution; the same ticker is asked once', async () => {
  const lib = await library();
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } };
  const n = net({ ti: { NEWETF } });
  const h = house([hold('h1', { sym: 'NEWETF' }), hold('h2', { sym: 'NEWETF' })]);
  const r = await resolveAll(h, lib, { lookups: LK, fetchImpl: n.fetchImpl, storage: broken, wanted: new Set() });
  assert.equal(r.get('h1').by, 'live'); assert.equal(r.get('h2').by, 'live');
  assert.equal(n.calls.filter(c => c.url.startsWith(TI)).length, 1);
  await new Promise(res => setTimeout(res, 0));
  assert.equal(n.calls.filter(c => c.url === LK + 'wanted').length, 1);   // once per ticker per run
  // no storage given and none in the runtime: still works
  assert.equal((await resolveAll(h, lib, { lookups: LK, fetchImpl: net({ ti: { NEWETF } }).fetchImpl })).get('h1').by, 'live');
});

test('a wanted post that fails is swallowed', async () => {
  const lib = await library();
  const fetchImpl = async url => {
    if (url.startsWith(TI)) return new Response(JSON.stringify(NEWETF));
    throw new Error('post failed');
  };
  const r = await resolveAll(house([hold('h1', { sym: 'NEWETF' })]), lib, { lookups: LK, fetchImpl, storage: memory() });
  assert.equal(r.get('h1').by, 'live');
});

test('tiDoc turns TickerInside percents into a library-style document', async () => {
  const lib = await library();
  const d = tiDoc(NEWETF, lib, 'NEWETF');
  assert.equal(d.s, 'live:NEWETF'); assert.equal(d.asof, '2026-09-30'); assert.equal(d.src, 'tickerinside');
  assert.equal(d.url, 'https://tickerinside.com/etf/newetf/'); assert.equal(d.cov, 0.98); assert.equal(d.partial, false);
  const aapl = d.pos.find(p => p.t === 'AAPL');
  assert.deepEqual([aapl.k, aapl.a, aapl.p, aapl.c, aapl.sec], ['K-AAPL', 'stock', 0.065, 'US', 'technology']);
  const odd = d.pos.find(p => p.t === 'ZZZSTOCK');
  assert.deepEqual([odd.k, odd.c, odd.sec], ['T:ZZZSTOCK', null, null]);
  const a = d.x.alloc.long;
  assert.ok(Math.abs(a.us_stock - 0.98 * 0.9) < 1e-9 && Math.abs(a.intl_stock - 0.98 * 0.1) < 1e-9 && Math.abs(a.not_classified - 0.02) < 1e-9);
  assert.deepEqual(d.x.alloc.net, a); assert.equal(Object.values(d.x.alloc.short).reduce((x, y) => x + y, 0), 0);
  assert.equal(tiDoc({ ...NEWETF, unmapped_pct: 6 }, lib, 'NEWETF').partial, true);
  assert.equal(tiDoc({ ...NEWETF, ticker: 'abc' }, lib).s, 'live:ABC');
  assert.ok(lib.usedTickerInside([d]));
});

test('tiDoc never turns unknown into a figure', async () => {
  const lib = await library();
  const sum = o => Object.values(o).reduce((x, y) => x + y, 0);
  const voo = tiDoc({ ...NEWETF, stock_pct: 99.9, breakdown: { countries_pct: { US: 99.9 } } }, lib, 'VOO').x.alloc.long;
  assert.ok(voo.us_stock > 0.998 && voo.intl_stock === 0);
  const vxus = tiDoc({ ...NEWETF, stock_pct: 98.9, breakdown: { countries_pct: { JP: 15.2, GB: 8.4, TW: 8.1 } } }, lib, 'VXUS').x.alloc.long;
  assert.equal(vxus.us_stock, 0); assert.ok(Math.abs(vxus.intl_stock - 0.989) < 1e-9);
  for (const bd of [undefined, {}, { countries_pct: {} }, { countries_pct: [] }, { countries_pct: 'US' }]) {
    const d = tiDoc({ ...NEWETF, stock_pct: 98, abroad: [], breakdown: bd }, lib, 'X');
    assert.equal(d.x.alloc.long.us_stock, 0); assert.equal(d.x.alloc.long.intl_stock, 0);
    assert.ok(Math.abs(d.x.alloc.long.not_classified - 1) < 1e-9);
    assert.equal(d.partial, true); assert.match(d.reason, /US from international/);
  }
  const nc = tiDoc({ ...NEWETF, stock_pct: 100, unmapped_pct: 0, breakdown: { countries_pct: { US: 50, JP: 50 }, no_country_pct: 5 } }, lib, 'X');
  assert.ok(Math.abs(nc.x.alloc.long.not_classified - 0.05) < 1e-9 && Math.abs(nc.x.alloc.long.us_stock - 0.475) < 1e-9);
  assert.ok(Math.abs(sum(nc.x.alloc.long) - 1) < 1e-9);
  const noStock = tiDoc({ ...NEWETF, stock_pct: undefined }, lib, 'X').x.alloc.long;
  assert.equal(noStock.not_classified, 1);
  const { unmapped_pct, ...noUnmapped } = NEWETF;
  const u = tiDoc(noUnmapped, lib, 'X');
  assert.equal(u.cov, null); assert.equal(u.partial, true); assert.match(u.reason, /how much of the fund it covers/);
  assert.equal(tiDoc({ ...NEWETF, unmapped_pct: 'n/a' }, lib, 'X').cov, null);
  assert.equal(tiDoc({ ...NEWETF, unmapped_pct: 0 }, lib, 'X').cov, 1);
});
