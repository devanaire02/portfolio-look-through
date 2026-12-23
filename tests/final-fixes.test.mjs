// Fixes from the final whole-branch review: captions that must be true, resolution rules, and the page's
// outgoing requests. Uses the small fixture library in tests/fixtures/lib-apart (made-up funds).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Library } from '../js/library.js';
import { resolveAll } from '../js/resolve.js';
import { collectDocs } from '../js/views/holdings.js';
import { lookThrough } from '../js/engine/lookthrough.js';
import { stockGroups, pairs, contrast } from '../js/engine/overlap.js';
import { topPair } from '../js/views/panel.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const memory = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) }; };
async function library(dir = 'lib-apart') {
  const lib = new Library({ base: 'fixture:', cacheStore: null,
    fetchImpl: async url => { try { return new Response(await readFile(join(root, 'tests/fixtures', dir, url.slice(8)), 'utf8')); } catch { return new Response('', { status: 404 }); } } });
  await lib.load();
  return lib;
}
const house = rows => ({ v: 1, label: '', settings: { growth: 0.05 }, accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }],
  holdings: rows.map(([sym, value], i) => ({ id: `h${i + 1}`, acct: 'a1', sym, cusip: null, desc: sym, value, qty: null, basis: null, cash: false, kind: null, bond: null })) });
async function ctxFor(rows, dir) {
  const lib = await library(dir), h = house(rows);
  const res = await resolveAll(h, lib, { lookups: '', storage: memory(), fetchImpl: async () => new Response('{}', { status: 404 }) });
  const docs = await collectDocs(res, s => lib.doc(s));
  return { h, res, docs, lib, lt: lookThrough(h, res, docs), groups: stockGroups(h, res, docs) };
}

// ----- 1: funds that share almost nothing -----
test('two stock funds that share no companies make no "top pair"', async () => {
  const ctx = await ctxFor([['BIGX', 500000], ['INTLX', 300000], ['BNDX', 200000]]);
  assert.equal(ctx.groups.length, 2);
  assert.equal(pairs(ctx.groups)[0].v, 0);
  assert.equal(topPair(ctx), null);
});
test('a pair that rounds to 0% is not a top pair; one that rounds to 1% or more is', () => {
  const g = (id, k) => ({ id, label: id, pos: new Map(k), usd: 1, tickers: [id], holdings: [] });
  const a = g('A', [['K1', 0.5], ['K2', 0.5]]);
  assert.equal(topPair({ groups: [a, g('B', [['K1', 0.004], ['K3', 0.996]])] }), null);
  assert.equal(topPair({ groups: [a, g('B', [['K1', 0.005], ['K3', 0.995]])] }).v, 0.005);
  assert.equal(topPair({ groups: [a, g('B', [['K1', 0.3], ['K3', 0.7]])] }).v, 0.3);
});

import { overlapWords } from '../js/views/overlap.js';
test('Part 2 never says funds share much when they share almost nothing', async () => {
  const ctx = await ctxFor([['BIGX', 500000], ['INTLX', 300000], ['BNDX', 200000]]);
  const w = overlapWords(pairs(ctx.groups)[0]);
  assert.equal(w.apart, true);
  assert.doesNotMatch(`${w.heading} ${w.lead} ${w.step} ${w.panel}`, /much of the same|are different funds, but|0% of what/);
  assert.match(w.lead, /different companies/);
  assert.match(w.step, /different companies/);
  assert.match(w.step, /none of what they hold is the same/);   // an exact zero says none
});
test('Part 2 wording for a pair that shares a little, and a pair that shares a lot', async () => {
  const g = (id, k) => ({ id, label: id, pos: new Map(k), usd: 1 });
  const tiny = overlapWords({ a: g('A', []), b: g('B', []), v: 0.004 });
  assert.equal(tiny.apart, true); assert.match(tiny.step, /almost none/);
  const ctx = await ctxFor([['BIGX', 500000], ['NEARX', 300000]]);
  const w = overlapWords(pairs(ctx.groups)[0]);
  assert.equal(w.apart, false);
  assert.match(w.lead, /much of the same stock underneath/);
  assert.match(w.step, /80% of what they hold is the same/);
});

// ----- 2: the mosaic's contrast caption -----
import { contrastSay } from '../js/views/mosaic.js';
import { outsideShare } from '../js/engine/overlap.js';
test('the share of a partner that sits outside the big fund is measured, not guessed from the overlap', async () => {
  const sect = await ctxFor([['BIGX', 500000], ['NEARX', 300000], ['SECTX', 100000]]);
  const [big, , s] = [sect.groups[0], sect.groups[1], sect.groups.find(g => g.tickers.includes('SECTX'))];
  assert.equal(big.tickers[0], 'BIGX');
  assert.equal(outsideShare(s, big), 0);          // every company in the sector fund is in the big fund
  const split = await ctxFor([['BIGX', 500000], ['SPLTX', 100000]]);
  const p = split.groups.find(g => g.tickers.includes('SPLTX'));
  assert.ok(Math.abs(outsideShare(p, split.groups[0]) - 0.88) < 1e-9);
});
test('contrast caption: a partner mostly inside the big fund is not said to go elsewhere', async () => {
  const c = await ctxFor([['BIGX', 500000], ['NEARX', 300000], ['SECTX', 100000]]);
  const con = contrast(c.groups, c.groups);
  assert.ok(con.b.tickers.includes('SECTX'));
  const say = contrastSay(c.groups[0], con);
  assert.match(say, /^Swap in SECTX: only 20% of their weight is in common/);
  assert.match(say, /most of SECTX's stock is in companies BIGX also holds, in different amounts/);
  assert.doesNotMatch(say, /does not hold|goes to companies|elsewhere/);
});
test('contrast caption: a partner mostly outside the big fund says so', async () => {
  const c = await ctxFor([['BIGX', 500000], ['NEARX', 300000], ['SPLTX', 100000]]);
  const con = contrast(c.groups, c.groups);
  assert.ok(con.b.tickers.includes('SPLTX'));
  assert.match(contrastSay(c.groups[0], con), /^Swap in SPLTX: only 12% of their weight is in common, and most of SPLTX's stock is in companies BIGX does not hold\.$/);
});
test('contrast caption: when neither claim is firm it only gives the overlap', () => {
  const g = (id, k, usd) => ({ id, label: id, tickers: [id], pos: new Map(k), usd });
  const big = g('B', [['K1', .5], ['K2', .5]], 2), p = g('P', [['K1', .1], ['K2', .1], ['K3', .8]], 1);
  // outside share 80% -> goes elsewhere; flip it to exactly half outside
  const half = g('H', [['K1', .25], ['K2', .25], ['K3', .5]], 1);
  assert.match(contrastSay(big, { a: big, b: p, v: .2 }), /most of P's stock is in companies B does not hold/);
  assert.equal(contrastSay(big, { a: big, b: half, v: .5 }), 'Swap in H: only 50% of their weight is in common.');   // exactly half: no claim either way
});

// ----- 8 and 9: the Worker's tests run with the rest, and it allows the address the serve tool uses -----
test('npm test also runs the Worker tests', async () => {
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  assert.match(pkg.scripts.test, /\btests\/\s+lookups\//);
});
test('the Worker allows the local page on 127.0.0.1 as well as localhost', async () => {
  const toml = await readFile(join(root, 'lookups/wrangler.toml'), 'utf8');
  const list = /ALLOWED_ORIGINS\s*=\s*"([^"]*)"/.exec(toml)[1].split(',');
  assert.ok(list.includes('http://127.0.0.1:8137') && list.includes('http://localhost:8137') && list.includes('https://devanaire02.github.io'));
});

// ----- 7: money market funds count as cash, and still carry their fee -----
import { costs } from '../js/engine/costs.js';
test('a money market fund in the library counts as cash in the look-through, and its fee is counted in the costs', async () => {
  const ctx = await ctxFor([['MMFX', 100000], ['BIGX', 100000]]);
  assert.deepEqual(ctx.res.get('h1'), { kind: 'cash', cls: 'CP6', mmf: true, by: 'library' });
  assert.equal(ctx.res.get('h2').kind, 'fund');
  assert.equal(ctx.lt.alloc.net.cash > 0.5, true, 'the money market fund is cash');
  assert.deepEqual(ctx.lt.unknown, [], 'nothing about it is unknown or unsorted');
  const row = ctx.lt.rows.find(r => r.id === 'h1');
  assert.deepEqual(row.split, { stock: 0, unsorted: 0, other: 100000 });
  const c = costs(ctx.h, ctx.res, ctx.lib);
  const r = c.rows.find(x => x.id === 'h1');
  assert.equal(r.net, 0.0042); assert.ok(Math.abs(r.yearly - 420) < 1e-9);
  assert.equal(c.unknown.count, 0);
});
test('a money market fund with no fee record is unknown in the costs, never zero', async () => {
  const ctx = await ctxFor([['MMFX', 100000], ['BIGX', 100000]]);
  const bare = { fee: cls => (cls === 'CP6' ? null : ctx.lib.fee(cls)) };
  const c = costs(ctx.h, ctx.res, bare);
  const r = c.rows.find(x => x.id === 'h1');
  assert.equal(r.net, null); assert.equal(r.why, 'No fee data for this fund yet.');
  assert.equal(c.unknown.count, 1);
  assert.ok(c.yearly > 0 && Math.abs(c.yearly - 100000 * 0.0003) < 1e-9, 'the average leaves it out');
});

// ----- 10 to 12: header name, panel scroll, unknown cost colour -----
test('the tool name is sentence case everywhere, with a gold rule and Newsreader 300, on screen and in print', async () => {
  const [cfg, html, site, print] = await Promise.all(['js/config.js', 'index.html', 'css/site.css', 'css/print.css'].map(f => readFile(join(root, f), 'utf8')));
  assert.match(cfg, /TOOL_NAME = 'Every dollar, traced'/);
  assert.match(html, /<title>Every dollar, traced · A\.A\.I\. Research Intelligence<\/title>/);
  assert.match(html, /id="tool-name" class="aai-tool">Every dollar, traced</);
  for (const css of [site, print]) {
    const rule = css.match(/\.(?:pp-)?brand em\{[^}]*\}/)[0];
    assert.match(rule, /font:normal 300 1\.\d+rem\/1 var\(--serif\)/, rule);
    assert.match(rule, /border-left:1px solid var\(--gold\)/, rule);
  }
  // on screen the shared A.A.I. header sets the tool name: Newsreader 300 at 1.25 of its unit, with a thin gold rule
  const tool = site.match(/\.aai-tool\{[^}]*\}/)[0];
  assert.match(tool, /300 calc\(1\.25\*var\(--hu\)\)\/1\.2 'Newsreader'/, tool);
  assert.match(tool, /border-left:1px solid rgba\(220,188,124,\.45\)/, tool);
});
test('the figures panel scrolls when it is too short, and unknown costs read in the idle grey', async () => {
  const site = await readFile(join(root, 'css/site.css'), 'utf8');
  const panel = site.match(/\n\.panel\{[^}]*\}/)[0];
  assert.doesNotMatch(panel, /overflow:hidden/);
  assert.match(panel, /overflow-y:auto/);
  assert.doesNotMatch(site, /#9b958a\}\s*\n?\.ct|\.ct tr\.unk td[^{]*\{color:#9b958a/);
  assert.match(site, /\.ct tr\.unk td,\.ct tr\.unk td b,\.ct tr\.unk td span\{color:var\(--idle\)\}/);
});
