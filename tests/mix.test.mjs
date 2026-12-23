import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Library } from '../js/library.js';
import { resolveAll, tiDoc } from '../js/resolve.js';
import { mix, mixOf, share, furthest, SECTORS, REGIONS, GROUPS, CELLS } from '../js/engine/mix.js';

const base = 'https://example.test/lib/';
const dir = new URL('./fixtures/lib-mix/', import.meta.url);
const near = (a, b) => assert.ok(Math.abs(a - b) <= 1e-6, `${a} is not ${b}`);
const sum = a => a.reduce((x, y) => x + y, 0);

function library(missing = []) {
  const fetchImpl = async url => {
    const f = url.slice(base.length);
    if (missing.includes(f)) return new Response('', { status: 404 });
    try { return new Response(await readFile(new URL(f, dir), 'utf8')); }
    catch { return new Response('', { status: 404 }); }
  };
  return new Library({ base, fetchImpl, cacheStore: undefined });
}

const hold = (sym, value, extra = {}) => ({ id: sym, acct: 'a1', sym, cusip: null, desc: sym, value, qty: null, basis: null, cash: false, kind: null, bond: null, ...extra });
const house = holdings => ({ v: 1, label: '', accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }], holdings, settings: {} });
const H = house([hold('USF', 100000), hold('VT', 50000), hold('VTI', 20000), hold('BND', 40000), hold('AAPL', 5000), hold('TSM', 10000), hold('CASH', 3000, { cash: true })]);

let lib, res, docs;
before(async () => {
  lib = library();
  await lib.load();
  res = await resolveAll(H, lib, { lookups: '', fetchImpl: async () => { throw new TypeError('no network in tests'); }, storage: { getItem: () => null, setItem: () => {} } });
  docs = new Map(await Promise.all(['M1', 'M2', 'M3', 'M4', 'M6'].map(async s => [s, await lib.doc(s)])));
});

// Every box, and the grid with its not-sorted parts, adds up to the stock money; no figure is NaN or negative.
function addsUp(m) {
  for (const box of ['sector', 'region']) near(sum(Object.values(m[box]).map(e => e.usd)), m.stock);
  near(sum(CELLS.map(c => m.grid[c]?.usd || 0)) + sum(Object.values(m.intl)) + m.usNoStyle + m.small, m.stock);
  for (const box of ['sector', 'region', 'grid']) for (const e of Object.values(m[box])) {
    assert.ok(e.usd > 0);
    near(sum(e.via.map(v => v.usd)), e.usd);
  }
  for (const v of [m.stock, ...Object.values(m.intl), m.usNoStyle, m.small]) assert.ok(v >= 0);
}
const one = (sym, value, extra) => {
  const h = house([hold(sym, value, extra)]);
  return mix(h, new Map([[sym, res.get(sym)]]), docs, lib);
};

test('sectors, regions and the grid each add up to the stock money', () => {
  const m = mix(H, res, docs, lib);
  near(m.stock, 100000 + 45000 + 19800 + 5000 + 10000);
  addsUp(m);
  assert.deepEqual(m.sector.technology.via.map(v => v.id), ['USF', 'VT', 'VTI', 'AAPL', 'TSM']);
});

test('the companies are listed once each, largest first, with what they come through', () => {
  const m = mix(H, res, docs, lib);
  const [a] = m.companies;
  assert.deepEqual([a.k, a.n, a.t, a.c, a.sec, a.sz, a.ss], ['K-AAPL', 'AAPL', 'AAPL', 'US', 'technology', 'L', 'LB']);
  near(a.usd, 6000 + 1500 + 1300 + 5000);
  assert.deepEqual(a.via.map(v => v.id), ['USF', 'VT', 'VTI', 'AAPL']);
  assert.equal(new Set(m.companies.map(c => c.k)).size, m.companies.length);
  assert.deepEqual(m.companies.map(c => c.usd), m.companies.map(c => c.usd).sort((x, y) => y - x));
  assert.ok(!m.companies.some(c => c.k === 'B1'));
});

test('North America is split into the U.S. and Canada', () => {
  const m = one('VT', 1000);
  near(share(m, 'region', 'us'), .6); near(share(m, 'region', 'canada'), .05); near(share(m, 'region', 'japan'), .1);
  assert.equal(m.region.north_america, undefined);
  addsUp(m);
});

test('the grid takes the fund’s totals; listed positions without a style are sorted by size', () => {
  const m = one('VT', 1000);   // stock 900: cells .8, listed without a style .02 + .01 + .01 + .01 of the fund
  near(m.grid.LB.usd, 270);
  near(m.intl.L, 30); near(m.intl.M, 10); near(m.intl.N, 10); near(m.intl.S, 0); near(m.usNoStyle, 0);
  near(m.small, 180 - 50);
  near(one('USF', 1000).usNoStyle, 50);
});

test('what a fund file leaves out is not yet sorted', () => {
  const m = one('USF', 1000);
  near(share(m, 'sector', 'technology'), .5); near(share(m, 'sector', 'not_classified'), .1);
  addsUp(m);
});

test('a fund whose companies have a country and no sector or size: its regions are sorted, the rest says it isn’t', () => {
  const m = mixOf(docs.get('M6'), lib);
  near(share(m, 'sector', 'not_classified'), .96); near(share(m, 'region', 'japan'), .26);
  assert.equal(m.region.not_classified, undefined);
  assert.deepEqual(Object.fromEntries(Object.entries(m.intl).map(([k, v]) => [k, Math.round(v * 1e6) / 1e6])), { L: .02, M: .02, S: 0, N: .88 });
  near(m.small, .08); assert.deepEqual(m.grid, {});
  addsUp(m);
});

test('the U.S. and North America, rounded separately in a file, leave no speck of Canada, or of anything else', () => {
  const one = (us, na) => {
    const d = structuredClone(docs.get('M1'));
    d.x.alloc.long = { ...d.x.alloc.long, us_stock: us, intl_stock: 1 - us };
    d.x.region = { north_america: na, europe_developed: 1 - na, not_classified: 0 };
    const m = mix(house([hold('USF', 1e6)]), new Map([['USF', res.get('USF')]]), new Map([['M1', d]]), lib);
    addsUp(m);
    return m;
  };
  const m = one(.973633, .9736336);
  assert.deepEqual(Object.keys(m.region).sort(), ['europe_developed', 'us']);
  assert.ok(Math.abs(share(m, 'region', 'us') - .973633) < 1e-5);
  assert.equal(one(.9736336, .973633).region.canada, undefined, 'nor the other way around');
  near(share(one(.97, .9702), 'region', 'canada'), .0002);   // a little of Canada that is really there stays
});

test('a stock held directly is sorted from stocks.json', () => {
  const m = one('TSM', 10000);
  near(m.stock, 10000);
  near(m.sector.technology.usd, 10000); near(m.region.asia_developed.usd, 10000); near(m.intl.L, 10000);
  assert.deepEqual(m.sector.technology.via, [{ id: 'TSM', usd: 10000 }]);
  addsUp(m);
  near(one('AAPL', 5000).grid.LB.usd, 5000);
  near(one('AAPL', 5000).region.us.usd, 5000);
});

test('a direct stock’s ticker is read the way it is resolved, and a Canadian one is in Canada', async () => {
  const h = house([hold(' shop ', 100)]);
  const r = new Map([[' shop ', { kind: 'stock', k: 'K-SHOP', name: 'Shopify Inc', c: 'CA', by: 'library' }]]);
  const m = mix(h, r, docs, lib);
  near(m.sector.technology.usd, 100); near(m.region.canada.usd, 100); near(m.intl.L, 100);
});

test('a stock the library does not know is not yet sorted', () => {
  const h = house([hold('ZZZ', 700, { kind: 'stock' })]);
  const r = new Map([['ZZZ', { kind: 'stock', k: 'H:ZZZ', name: 'ZZZ', c: null, by: 'you' }]]);
  const m = mix(h, r, docs, lib);
  near(m.stock, 700);
  near(m.sector.not_classified.usd, 700); near(m.region.not_classified.usd, 700);
  near(m.small, 700); near(sum(Object.values(m.intl)), 0); near(m.usNoStyle, 0);
  addsUp(m);
  assert.equal(m.companies[0].k, 'H:ZZZ');
});

const liveMix = (json, value = 1000) => mix(house([hold('LIVE', value)]),
  new Map([['LIVE', { kind: 'fund', series: 'live:LIVE', by: 'live', doc: tiDoc(json, lib, 'LIVE') }]]), new Map(), lib);
const TI = { ticker: 'LIVE', stock_pct: 100, unmapped_pct: 0, holdings: { AAPL: 60, ZZZ: 40 }, breakdown: { countries_pct: { US: 100 } } };

test('a live fund is sorted from its positions', () => {
  const m = liveMix(TI);
  near(share(m, 'sector', 'technology'), .6); near(share(m, 'sector', 'not_classified'), .4);
  near(share(m, 'region', 'us'), 1);
  near(share(m, 'grid', 'LB'), .6); near(m.small, 400);
  addsUp(m);
});

test('a live fund’s companies abroad are placed by country', () => {
  const m = liveMix({ ...TI, holdings: { AAPL: 50, TSM: 20 }, breakdown: { countries_pct: { US: 70, TW: 30 } } });
  near(share(m, 'region', 'us'), .7); near(share(m, 'region', 'asia_developed'), .2); near(share(m, 'region', 'not_classified'), .1);
  near(m.intl.L, 200); near(m.small, 300);
  addsUp(m);
});

const companyUsd = m => sum(m.companies.map(c => c.usd));

test('a live fund’s stock is at least what its positions come to', () => {
  const m = liveMix({ ...TI, stock_pct: 60, holdings: { AAPL: 60, TSM: 30 }, breakdown: { countries_pct: { US: 50, TW: 50 } } });
  near(m.stock, 900);
  near(m.region.us.usd, 300); near(m.region.asia_developed.usd, 300);
  near(companyUsd(m), 900); near(m.unread.usd, 100);
  addsUp(m);
});

test('a live fund’s positions over the whole fund are scaled down, companies and boxes alike', () => {
  const m = liveMix({ ...TI, stock_pct: 60, holdings: { AAPL: 80, TSM: 40 }, breakdown: { countries_pct: { US: 50, TW: 50 } } });
  near(m.stock, 1000);
  near(m.sector.technology.usd, 1000); near(m.grid.LB.usd, 2000 / 3); near(m.intl.L, 1000 / 3); near(m.small, 0);
  near(m.region.us.usd, 300); near(m.region.asia_developed.usd, 1000 / 3);
  near(m.companies[0].usd, 2000 / 3); near(m.companies[0].via[0].usd, 2000 / 3); near(companyUsd(m), 1000);
  near(m.unread.usd, 0);
  addsUp(m);
});

test('a live fund with no country split still counts its positions', () => {
  const m = liveMix({ ...TI, holdings: { AAPL: 60, TSM: 20 }, breakdown: undefined });
  near(m.stock, 800);
  near(m.region.us.usd, 600); near(m.region.asia_developed.usd, 200);
  near(m.grid.LB.usd, 600); near(m.intl.L, 200);
  near(companyUsd(m), 800); near(m.unread.usd, 200);
  addsUp(m);
});

test('a live fund with a partial country split', () => {
  const m = liveMix({ ...TI, holdings: { AAPL: 60, TSM: 30 }, breakdown: { countries_pct: { US: 100 }, no_country_pct: 40 } });
  near(m.stock, 900);
  near(m.region.us.usd, 600); near(m.region.asia_developed.usd, 300);
  near(companyUsd(m), 900); near(m.unread.usd, 100);
  addsUp(m);
});

test('a fund with no holdings file and an unidentified holding are unread, not stock; one marked Other is neither', async () => {
  const h = house([hold('GONE', 100), hold('NOPE', 200), hold('NORES', 300), hold('GLD', 400), hold('SHORT', -500), hold('ANNUITY', 600, { sym: null, kind: 'other' })]);
  const r = new Map([['GONE', { kind: 'fund', series: 'M9' }], ['NOPE', { kind: 'other', by: 'none' }], ['GLD', { kind: 'trust', series: 'M9' }], ['SHORT', { kind: 'other' }]]);
  const marked = await resolveAll(house([h.holdings.at(-1)]), lib, { lookups: '', storage: { getItem: () => null, setItem: () => {} } });
  r.set('ANNUITY', marked.get('ANNUITY'));
  const m = mix(h, r, docs, lib);
  assert.equal(m.stock, 0);
  assert.deepEqual(m.unread, { usd: 600, via: [{ id: 'GONE', usd: 100 }, { id: 'NOPE', usd: 200 }, { id: 'NORES', usd: 300 }] });
});

const withAlloc = long => {
  const d = structuredClone(docs.get('M3'));
  d.x.alloc.long = { ...d.x.alloc.long, ...long };
  return mix(house([hold('VTI', 1000)]), new Map([['VTI', res.get('VTI')]]), new Map([['M3', d]]), lib);
};

test('the part of a fund file with no asset type is unread; a rounding hair is not', () => {
  const m = withAlloc({ us_stock: .95, not_classified: .03 });
  near(m.stock, 960); near(m.unread.usd, 30);
  assert.deepEqual(m.unread.via.map(v => v.id), ['VTI']);
  addsUp(m);
  near(withAlloc({ us_stock: .976, not_classified: .004 }).unread.usd, 0);
  near(mixOf({ ...docs.get('M4'), x: { ...docs.get('M4').x, alloc: { long: { bond: .9 } } } }, lib).unread.usd, .1);
});

test('a leveraged fund’s unsorted part is unread even when the rest adds to the whole fund or more', () => {
  const m = withAlloc({ cash: 0, us_stock: 1, intl_stock: 0, bond: .5, other: 0, not_classified: .1 });
  near(m.stock, 1000); near(m.unread.usd, 100);
  addsUp(m);
});

test('a file whose unsorted share runs past the whole fund leaves no more unread than the fund is worth', () => {
  const m = withAlloc({ cash: 0, us_stock: 0, intl_stock: 0, bond: 0, other: 0, not_classified: 1.4 });
  near(m.stock, 0); near(m.unread.usd, 1000);
  near(withAlloc({ cash: 0, us_stock: .5, intl_stock: 0, bond: 0, other: 0, not_classified: 1.4 }).unread.usd, 1000);
});

test('U.S. dollars never come to more than the fund’s stock', () => {
  // a short position abroad: the U.S. share alone is more than U.S. and international together
  const m = withAlloc({ cash: 0, us_stock: 1.2, intl_stock: -.3, bond: 0, other: 0, not_classified: 0 });
  near(m.stock, 900); near(m.region.us.usd, 900);
  assert.deepEqual(Object.keys(m.region), ['us'], 'and nothing is left for anywhere else');
  addsUp(m);
});

test('cash and bonds are known: nothing unread', () => {
  const h = house([hold('BND', 40000), hold('CASH', 3000, { cash: true })]);
  assert.deepEqual(mix(h, new Map([['BND', res.get('BND')], ['CASH', res.get('CASH')]]), docs, lib).unread, { usd: 0, via: [] });
  near(mix(H, res, docs, lib).unread.usd, 0);
});

test('a fund file whose shares run over still adds up', () => {
  const d = structuredClone(docs.get('M2'));
  d.x.sector = { technology: .8, financials: .4 };
  d.x.region = { north_america: .3, japan: .7 };   // less North America than the fund holds in U.S. stock
  d.x.ss = { LB: .99, not_classified: .01 };
  const m = mix(house([hold('VT', 1000)]), new Map([['VT', res.get('VT')]]), new Map([['M2', d]]), lib);
  near(share(m, 'sector', 'technology'), 2 / 3);
  near(share(m, 'region', 'us'), .6); near(share(m, 'region', 'japan'), .4); assert.equal(m.region.canada, undefined);
  near(sum(Object.values(m.intl)), 9); near(m.small, 0);
  addsUp(m);
});

test('a leveraged fund’s shares still add to the whole of its stock', () => {
  const d = structuredClone(docs.get('M3'));
  d.x.alloc.long = { ...d.x.alloc.long, us_stock: 1.8, intl_stock: .2 };
  d.pos.push({ k: 'K-SHORT', n: 'Short', t: 'SH', a: 'stock', p: -.1, c: 'US', sec: 'energy', sz: 'L' });
  const m = mix(house([hold('VTI', 1000)]), new Map([['VTI', res.get('VTI')]]), new Map([['M3', d]]), lib);
  near(m.stock, 2000);
  assert.ok(!m.companies.some(c => c.k === 'K-SHORT'));
  addsUp(m);
});

test('a negative holding adds nothing', () => {
  const h = house([...H.holdings, hold('MARGIN', -50000, { cash: true }), hold('SHORTED', -50000)]);
  const r = new Map([...res, ['MARGIN', { kind: 'cash', by: 'rule' }], ['SHORTED', res.get('VT')]]);
  assert.deepEqual(mix(h, r, docs, lib), mix(H, res, docs, lib));
});

test('a household with no stock has stock 0 and empty boxes', () => {
  const empty = { stock: 0, sector: {}, region: {}, grid: {}, intl: { L: 0, M: 0, S: 0, N: 0 }, usNoStyle: 0, small: 0, unread: { usd: 0, via: [] }, companies: [] };
  assert.deepEqual(mix(house([]), new Map(), new Map(), lib), empty);
  const h = house([hold('BND', 40000), hold('CASH', 3000, { cash: true })]);
  const m = mix(h, new Map([['BND', res.get('BND')], ['CASH', res.get('CASH')]]), docs, lib);
  assert.deepEqual(m, empty);
  assert.equal(share(m, 'sector', 'technology'), 0);
});

test('trusts, unidentified holdings and funds with no file add no stock', () => {
  const h = house([hold('GLD', 100), hold('NOPE', 100), hold('GONE', 100)]);
  const r = new Map([['GLD', { kind: 'trust', series: 'M1' }], ['NOPE', { kind: 'other' }], ['GONE', { kind: 'fund', series: 'M9' }]]);
  assert.equal(mix(h, r, docs, lib).stock, 0);
});

test('mixOf gives shares of the fund’s own stock', () => {
  const m = mixOf(docs.get('M2'), lib);
  near(m.stock, .9);
  near(share(m, 'sector', 'healthcare'), .4); near(share(m, 'region', 'us'), .6); near(share(m, 'grid', 'LV'), .2);
  near(m.intl.L / m.stock, .03 / .9);
  assert.equal(share(m, 'sector', 'utilities'), 0);
  addsUp(m);
});

test('furthest ranks by the size of the gap, either way', () => {
  const pairs = [['a', .10, .11], ['b', .05, .30], ['c', .50, .20], ['d', .2, .2]];
  assert.deepEqual(furthest(pairs).map(p => p[0]), ['c', 'b', 'a', 'd']);
  assert.deepEqual(furthest(pairs, 2), [pairs[2], pairs[1]]);
  assert.equal(pairs[0][0], 'a');
  assert.equal(furthest(Array.from({ length: 9 }, (_, i) => [i, i, 0])).length, 6);
});

test('a stock held directly carries its ticker tidied, however it was typed', () => {
  const m = one('AAPL', 5000, { sym: ' aapl ' });
  assert.equal(m.companies[0].t, 'AAPL');
  assert.equal(m.sector.technology.usd, 5000);
});

test('one set of sector names, shared with Pick and compare', async () => {
  assert.equal(SECTORS.healthcare, 'Healthcare');
  assert.equal(SECTORS.consumer_defensive, 'Everyday consumer');
  assert.equal(SECTORS.consumer_cyclical, 'Discretionary consumer');
  const src = await readFile(new URL('../js/views/mosaic.js', import.meta.url), 'utf8');
  assert.match(src, /import \{ SECTORS \} from '\.\.\/engine\/mix\.js';/);
  assert.doesNotMatch(src, /const SECTORS\b/);
});

test('the labels and groups cover every region once', () => {
  assert.equal(Object.keys(SECTORS).length, 11);
  assert.deepEqual(GROUPS.map(g => g.key), ['us', 'developed', 'emerging']);
  assert.deepEqual(GROUPS.flatMap(g => g.of).sort(), Object.keys(REGIONS).sort());
  assert.deepEqual(CELLS, ['LV', 'LB', 'LG', 'MV', 'MB', 'MG', 'SV', 'SB', 'SG']);
});

test('the library places a country in its region, and does without the file', async () => {
  assert.equal(lib.region('TW'), 'asia_developed'); assert.equal(lib.region('ZZ'), null); assert.equal(lib.region(null), null);
  const L = library(['regions.json']);
  await L.load();
  assert.equal(L.region('TW'), null);
});

test('a live fund’s positions carry size and style', () => {
  const [a, z] = tiDoc(TI, lib, 'LIVE').pos;
  assert.deepEqual([a.sz, a.ss, z.sz, z.ss], ['L', 'LB', null, null]);
});
