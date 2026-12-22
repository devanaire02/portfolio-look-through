import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Library } from '../js/library.js';

const base = 'https://example.test/lib/';
const dir = new URL('./fixtures/lib/', import.meta.url);
let store = new Map();   // saved copy: url -> text
beforeEach(() => { store = new Map(); });

function cacheOver(m) {
  return { async open() { return {
    async match(url) { return m.has(url) ? new Response(m.get(url)) : undefined; },
    async put(url, res) { m.set(url, await res.text()); } }; } };
}
function lib({ offline = false, empty = false, missing = [] } = {}) {
  const m = empty ? new Map() : store;
  const fetchImpl = async (url) => {
    if (offline) throw new TypeError('network down');
    const f = url.slice(base.length);
    if (missing.includes(f)) return new Response('', { status: 404 });
    try { return new Response(await readFile(new URL(f, dir), 'utf8')); }
    catch { return new Response('', { status: 404 }); }
  };
  return new Library({ base, fetchImpl, cacheStore: cacheOver(m) });
}

test('loads fresh files and keeps a copy', async () => { const L = lib(); const r = await L.load();
  assert.equal(r.saved, false); assert.equal(L.fund('voo').s, 'S1'); assert.equal(L.fee('C1').n, 0.0003);
  assert.equal(L.stock('AAPL').c, 'US'); assert.ok(store.has(base + 'tickers.json'));
  assert.equal(r.version, '2026-12-20.5'); assert.equal(L.manifest.schema, 1); });

test('opens from the saved copy when the library cannot be reached', async () => { await lib().load();
  const L = lib({ offline: true }); const r = await L.load(); assert.equal(r.saved, true); assert.equal(L.fund('VOO').s, 'S1');
  assert.equal(r.built, '2026-12-20T02:50:59Z'); });

test('no library and no saved copy: load rejects with a plain message', async () => {
  await assert.rejects(lib({ offline: true, empty: true }).load(), /fund library couldn.t be reached/); });

test('a missing holdings file is null, not an error', async () => { const L = lib(); await L.load();
  assert.equal(await L.doc('S9'), null); assert.equal(await L.doc('X:GLD'), null); assert.equal((await L.doc('S1')).s, 'S1'); });

test('no stocks file is fine', async () => { const L = lib({ missing: ['stocks.json'] }); await L.load(); assert.equal(L.stock('AAPL'), null); });

test('a missing stocks file is not served from an old saved copy', async () => { await lib().load();
  const L = lib({ missing: ['stocks.json'] }); const r = await L.load(); assert.equal(L.stock('AAPL'), null); assert.equal(r.saved, false); });

test('unknown tickers and classes are null; fund of funds and trusts read as filed', async () => { const L = lib(); await L.load();
  assert.equal(L.fund('NOPE'), null); assert.equal(L.fee('C7'), null); assert.equal(L.fee('X:GLD'), null);
  assert.equal(L.fund('GLD').asset, 'gold'); assert.equal(L.fund('VTI').s, L.fund('VTSAX').s);
  assert.equal(L.fund('NOFEE').c, 'C7'); assert.equal(L.stock('ZZZZ'), null);
  assert.ok((await L.doc('S5')).pos.every(p => p.via || p.a !== 'stock')); });

test('a holdings file is read from the saved copy when offline, and null when never saved', async () => {
  const on = lib(); await on.load(); await on.doc('S1');
  const off = lib({ offline: true }); await off.load();
  assert.equal((await off.doc('S1')).s, 'S1'); assert.equal(await off.doc('S2'), null); });

test('usedTickerInside is true when any document came from TickerInside', async () => { const L = lib(); await L.load();
  const a = await L.doc('S1'), b = { ...a, src: 'tickerinside' };
  assert.equal(L.usedTickerInside([a]), false); assert.equal(L.usedTickerInside([a, b]), true);
  assert.equal(L.usedTickerInside(new Map([['x', b]])), true); assert.equal(L.usedTickerInside([]), false); });

test('a series is named by its tickers, for the funds a fund of funds holds', async () => { const L = lib(); await L.load();
  assert.deepEqual(L.seriesName('S2'), { t: 'VTSAX · VTI', n: 'Sample Total Market Index Fund' });
  assert.deepEqual(L.seriesName('S4'), { t: 'BND', n: 'Sample Total Bond Market ETF' });
  assert.equal(L.seriesName('S404'), null); });

test('usedTickerInside with no documents is false, not an error', async () => { const L = lib(); await L.load();
  assert.equal(L.usedTickerInside(undefined), false); assert.equal(L.usedTickerInside(null), false); });

test('the library remembers whether it opened from the saved copy', async () => {
  const L = lib(); assert.equal(L.saved, false); await L.load(); assert.equal(L.saved, false);
  const off = lib({ offline: true }); await off.load(); assert.equal(off.saved, true); });

test('taxOf fetches tax.json once, on first use, and again after a reload', async () => {
  let calls = 0;
  const fetchImpl = async url => {
    if (url === base + 'tax.json') { calls++; return new Response('{"C1":{"yld":0.012}}'); }
    return new Response(await readFile(new URL(url.slice(base.length), dir), 'utf8'));
  };
  const L = new Library({ base, fetchImpl, cacheStore: cacheOver(store) });
  await L.load(); assert.equal(calls, 0);
  const [a, b] = await Promise.all([L.taxOf('C1'), L.taxOf('C7')]);
  assert.deepEqual(a, { yld: 0.012 }); assert.equal(b, null); assert.deepEqual(await L.taxOf('C1'), a); assert.equal(calls, 1);
  await L.load(); await L.taxOf('C1'); assert.equal(calls, 2);
});

test('taxOf reads the saved copy when offline, and tries again after finding nothing', async () => {
  let offline = true;
  const fetchImpl = async () => { if (offline) throw new TypeError('down'); return new Response('{"C1":{"yld":0.012}}'); };
  const L = new Library({ base, fetchImpl, cacheStore: cacheOver(store) });
  assert.equal(await L.taxOf('C1'), null);
  offline = false; assert.deepEqual(await L.taxOf('C1'), { yld: 0.012 });
  offline = true;
  assert.deepEqual(await new Library({ base, fetchImpl, cacheStore: cacheOver(store) }).taxOf('C1'), { yld: 0.012 });
});
