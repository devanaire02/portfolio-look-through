// The Mix tab's shared pieces (js/views/mix.js): the comparison chosen, the comparison funds read, and the html
// the three parts share. No page: ctx is a plain object.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Library } from '../js/library.js';
import { mix, mixOf, share } from '../js/engine/mix.js';
import { CMP, CMP_KEY, cmpChoice, readCmp, cmpOf, cmpName, frame, cmpControl, farRows, unranked, moneyTop, fundNoun, sources, unreadNote, shr, headShr } from '../js/views/mix.js';

const base = 'https://example.test/lib/';
const dir = new URL('./fixtures/lib-mix/', import.meta.url);
async function library(missing = []) {
  const lib = new Library({ base, cacheStore: undefined, fetchImpl: async url => {
    const f = url.slice(base.length);
    if (missing.includes(f)) throw new TypeError('blocked');
    try { return new Response(await readFile(new URL(f, dir), 'utf8')); } catch { return new Response('', { status: 404 }); }
  } });
  await lib.load();
  return lib;
}
const store = (v = null) => ({ get: () => v, set: x => { v = x; }, get v() { return v; } });

let lib;
before(async () => { lib = await library(); });

test('the comparison starts at total world, is remembered, and anything unreadable is total world', () => {
  const s = store(), c = cmpChoice(s);
  assert.equal(c.key, 'VT');
  c.pick('VTI');
  assert.equal(c.key, 'VTI'); assert.equal(s.v, 'VTI'); assert.equal(cmpChoice(s).key, 'VTI');
  c.pick('QQQ');
  assert.equal(c.key, 'VTI', 'only the two are offered');
  for (const v of ['', 'QQQ', 'toString', '{}']) assert.equal(cmpChoice(store(v)).key, 'VT');
  assert.equal(CMP_KEY, 'lt:cmp');
  assert.deepEqual(CMP, { VT: 'total-world fund', VTI: 'total U.S. fund' });
});

test('blocked storage: the choice still works for the visit', () => {
  const c = cmpChoice({ get() { throw new Error('blocked'); }, set() { throw new Error('blocked'); } });
  assert.equal(c.key, 'VT');
  c.pick('VTI');
  assert.equal(c.key, 'VTI');
});

test('the comparison funds are read through the library; one that is missing is null and never throws', async () => {
  const both = await readCmp(lib);
  const said = { asof: '2026-09-30', src: 'sec_nport' };
  assert.deepEqual(both, { VT: { ...mixOf(await lib.doc('M2'), lib), ticker: 'VT', name: 'Sample Total World Fund', ...said }, VTI: { ...mixOf(await lib.doc('M3'), lib), ticker: 'VTI', name: 'Sample Total U.S. Fund', ...said } });
  const one = await readCmp(await library(['h/M2.json']));
  assert.equal(one.VT, null); assert.ok(one.VTI.stock > 0.9);
  assert.deepEqual(await readCmp(await library(['h/M2.json', 'h/M3.json'])), { VT: null, VTI: null });
  assert.deepEqual(await readCmp({ fund: () => null, doc: async () => { throw new Error('never asked'); } }), { VT: null, VTI: null });
  assert.deepEqual(await readCmp({ fund: () => ({ s: 'M2' }), doc: async () => { throw new Error('broken'); } }), { VT: null, VTI: null });
});

test('read again after a failure: the fund that is in is kept as it is, and only the other is asked for', async () => {
  const first = await readCmp(await library(['h/M2.json'])), asked = [];
  const again = await readCmp({ fund: t => lib.fund(t), region: c => lib.region(c), doc: s => { asked.push(s); return lib.doc(s); } }, first);
  assert.equal(again.VTI, first.VTI, 'the very same one, so nothing drawn from it is drawn again');
  assert.equal(again.VT.ticker, 'VT'); assert.deepEqual(asked, ['M2']);
});

// a household's ctx: its stock dollars by fund file
const ctxOf = async (key = 'VT', dollars = { M1: 50, M2: 50 }) => {
  const ids = Object.keys(dollars), docs = new Map(await Promise.all(ids.map(async s => [s, await lib.doc(s)])));
  const h = { holdings: ids.map(id => ({ id, value: dollars[id] })) };
  return { choice: cmpChoice(store(key)), cmp: await readCmp(lib), mix: mix(h, new Map(ids.map(s => [s, { kind: 'fund', series: s }])), docs, lib) };
};
const words = html => html.replace(/<[^>]*>/g, '');

test('the chosen comparison and its name', async () => {
  const ctx = await ctxOf('VTI');
  assert.equal(cmpOf(ctx), ctx.cmp.VTI); assert.equal(cmpName(ctx), 'total U.S. fund');
  assert.equal(cmpOf({ choice: ctx.choice, cmp: null }), null, 'still on its way');
  const html = cmpControl(ctx);
  assert.match(html, /role="group" aria-label="Comparison fund"/);
  assert.match(html, /data-cmp="VT" aria-pressed="false">Total world \(VT\)</); assert.match(html, /data-cmp="VTI" aria-pressed="true">Total U\.S\. \(VTI\)</);
});

test('the rows furthest from the comparison: six, widest gap first, and none without a comparison', async () => {
  const ctx = await ctxOf();
  const pairs = [['A & B', .10, .11], ['b', .05, .30], ['c', .50, .20], ['d', .2, .2], ['e', .2, .21], ['f', .2, .22], ['g', .2, .23]];
  const html = farRows(ctx, 'sector', pairs).replace(/<\/?span[^>]*>/g, '');   // the words, without what keeps two of them together
  assert.match(html, /<h3>Furthest from the total-world fund<\/h3>/);
  assert.deepEqual([...html.matchAll(/<dt>([^<]*)<small>([^<]*)<\/small><\/dt><dd>([^<]*)</g)].map(m => m.slice(1)).slice(0, 2),
    [['c', '20.0% in the total-world fund', '50.0%'], ['b', '30.0% in the total-world fund', '5.0%']]);
  assert.equal([...html.matchAll(/<dt>/g)].length, 6);
  assert.match(farRows(ctx, 'sector', pairs.slice(0, 1)), /A &amp; B/);
  assert.doesNotMatch(farRows(ctx, 'sector', [['c', .50, .20], ['same', .20, .20], ['close', .20001, .20]]), /same|close/, 'two figures that read the same are not a difference');
  assert.equal(farRows(ctx, 'sector', [['same', .20, .20], ['none', 0, 0]]), '', 'nothing differs: no list and no heading');
  assert.equal(farRows({ ...ctx, cmp: null }, 'sector', pairs), '');
  assert.equal(farRows({ ...ctx, cmp: { VT: null, VTI: null } }, 'sector', pairs), '');
});

test('a household with far more unsorted than the comparison is not ranked against it: one sentence says so on each part', async () => {
  const ctx = await ctxOf('VT', { M1: 50, M6: 50 }), pairs = [['c', .50, .20]];   // half in a fund with countries and no sectors or sizes
  assert.equal(words(farRows(ctx, 'sector', pairs)), "53% of the stock money has no sector yet, so its sectors aren't ranked against the total-world fund.");
  assert.equal(words(farRows(ctx, 'size', pairs)), "58% of the stock money has no size or style yet, so its sizes and styles aren't ranked against the total-world fund.");
  assert.match(farRows(ctx, 'region', pairs), /Furthest from the/, 'its regions are all known, so they are ranked');
  assert.match(farRows(ctx, 'sector', pairs), /<span class="nb">total-world<\/span>/);
  ctx.choice.pick('VTI');
  assert.match(words(farRows(ctx, 'sector', pairs)), /against the total U\.S\. fund\.$/);
  assert.equal(farRows({ ...ctx, cmp: null }, 'sector', pairs), '', 'nothing to rank against, nothing said');
  // regions
  const lost = { ...ctx, mix: { ...ctx.mix, region: { us: { usd: 60 }, not_classified: { usd: 40 } } } };
  assert.equal(words(farRows(lost, 'region', pairs)), "40% of the stock money has no region yet, so its regions aren't ranked against the total U.S. fund.");
  const nearly = { ...ctx, mix: { ...ctx.mix, sector: { not_classified: { usd: 99.8 }, energy: { usd: .2 } } } };
  assert.match(words(farRows(nearly, 'sector', pairs)), /^Over 99% of the stock money has no sector yet/);
});

test('ten points more unsorted is still ranked; anything past that is not', () => {
  const of = (mine, theirs) => ({ choice: cmpChoice(store()), mix: { stock: 100, sector: { not_classified: { usd: mine * 100 } } }, cmp: { VT: { stock: 1, sector: { not_classified: { usd: theirs } } }, VTI: null } });
  assert.deepEqual([[.2, .1], [.4, .3], [.05, .1], [0, 0]].map(([a, b]) => unranked(of(a, b), 'sector')), [0, 0, 0, 0]);
  assert.equal(unranked(of(.201, .1), 'sector'), .201);
});

test('the panel’s top: what the stock money is out of, and that everything else is left out', () => {
  const html = moneyTop({ mix: { stock: 60000 }, lt: { total: 100000 } });
  assert.match(html, /<p class="k">The stock money<\/p>/);
  assert.match(html, /of the household's \$100,000\. Bonds, cash and the rest are left out\.<\/p>$/);
});

test('what a box comes from: one entry per fund series, labeled with its tickers, and one per stock held', async () => {
  const holdings = [['h1', 'VT', 100], ['h2', 'VTWAX', 60], ['h3', 'vt', 10], ['h4', 'AAPL', 50], ['h5', null, 30]].map(([id, sym, value]) => ({ id, sym, desc: sym ? '' : 'Pooled <trust>', value }));
  const doc = await lib.doc('M2');
  const res = new Map([...['h1', 'h2', 'h3'].map(id => [id, { kind: 'fund', series: 'M2' }]), ['h4', { kind: 'stock', k: 'K-AAPL', c: 'US', name: 'Apple Inc' }], ['h5', { kind: 'fund', series: 'M1', doc: await lib.doc('M1') }]]);
  const h = { holdings }, m = mix(h, res, new Map([['M2', doc]]), lib);
  const got = sources({ h, res }, m.sector.technology.via);
  assert.deepEqual(got.map(s => [s.label, s.fund, Math.round(s.usd * 10) / 10]), [['AAPL', false, 50], ['VT · VTWAX', true, 45.9], ['Pooled <trust>', true, 15]]);
});

test('funds only where every one is a fund, else holdings', () => {
  const fund = { fund: true }, stock = { fund: false };
  assert.deepEqual([[fund], [fund, fund], [fund, stock], [stock, stock], [stock]].map(l => fundNoun(l)), ['fund', 'funds', 'holdings', 'holdings', 'holding']);
});

test('dollars that couldn’t be read are said, and only when there are some', () => {
  assert.equal(unreadNote({ mix: { unread: { usd: 250000 } } }), "$250,000 of this household couldn't be read, so it isn't counted here.");
  assert.equal(unreadNote({ mix: { unread: { usd: 0 } } }), '');
  assert.equal(unreadNote({ mix: { unread: { usd: 0.2 } } }), '');
});

test('a small share is never shown as nothing, nor nearly all as all', () => {
  assert.deepEqual([0, .0004, .0006, .333, 1].map(shr), ['0.0%', '<0.1%', '0.1%', '33.3%', '100.0%']);
  assert.deepEqual([.002, .333, .998, 1].map(headShr), ['under 1%', '33%', 'over 99%', '100%']);
});

test('the frame: a kicker over a statement, with a lead when there is one', () => {
  assert.equal(frame('Sectors', 'A <b>1</b>', 'L'), '<header><p class="kicker">Sectors</p><h2>A <b>1</b></h2><p class="lead">L</p></header>');
  assert.doesNotMatch(frame('Sectors', 'A'), /lead/);
  assert.equal(share({ stock: 0, sector: {} }, 'sector', 'x'), 0);
});
