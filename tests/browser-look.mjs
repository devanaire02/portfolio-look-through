// Browser test for the Look-through tab. Run on its own: PW=<playwright package folder> node tests/browser-look.mjs
// Serves the repo with tools/serve.mjs on a free port and opens the sample household with the fixture library
// (?lib=…&sample=1, honoured only on this machine). TickerInside answers 404 from a stub; any other outside
// request is refused and fails the test. Clicks are real mouse clicks; keys are real key presses.
import { spawn } from 'node:child_process';
import { stubLookup } from './lookup-stub.mjs';
import { readFile, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { Library } from '../js/library.js';
import { resolveAll } from '../js/resolve.js';
import { collectDocs } from '../js/views/holdings.js';
import { lookThrough, lineUnit } from '../js/engine/lookthrough.js';
import { stockGroups, pairs, grid, shared, dotRem, overlapOf, contrast } from '../js/engine/overlap.js';
import { costs, costOverTime } from '../js/engine/costs.js';
import { SAMPLE } from '../js/sample.js';
import { usd, kd, pct } from '../js/format.js';
import { taxes as taxEngine, basis as basisEngine } from '../js/engine/taxes.js';
import { loadRates } from '../js/rates.js';
import { taxInputs, ranked, leftOut, leftNotes } from '../js/views/taxes.js';
import { place } from '../js/engine/location.js';
import { NOTHING, bpsText, leftAll, FTC_NOTE } from '../js/views/location.js';
import { RESEARCH_RANGE } from '../js/engine/location.js';
import { taxSource, taxNotes, taxLeftOut } from '../js/views/sources.js';
import { FIGURES } from '../js/rates.js';

const PW = process.env.PW;
if (!PW) { console.error('Set PW to a Playwright package folder.'); process.exit(2); }
const { chromium } = await import(pathToFileURL(join(PW, 'index.mjs')).href);
const root = fileURLToPath(new URL('..', import.meta.url));
const tmp = await mkdtemp(join(tmpdir(), 'lt-look-'));

// What the engines make of the sample household with the fixture library: the page has to show the same.
const fixLib = new Library({
  base: 'fixture:', cacheStore: null,
  fetchImpl: async url => { try { return new Response(await readFile(join(root, 'tests/fixtures/lib', url.slice(8)), 'utf8')); } catch { return new Response('', { status: 404 }); } },
});
await fixLib.load();
const memory = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) }; };
const res = await resolveAll(structuredClone(SAMPLE), fixLib, { lookups: '', storage: memory(), fetchImpl: async () => new Response('{}', { status: 404 }) });
const docs = await collectDocs(res, s => fixLib.doc(s));
const LT = lookThrough(SAMPLE, res, docs);
const GROUPS = stockGroups(SAMPLE, res, docs);
const TOP = pairs(GROUPS)[0];
const COSTS = costs(SAMPLE, res, fixLib);
const COT = g => costOverTime(COSTS.base, COSTS.ratio, g);
const TOP3 = COSTS.rows.filter(r => r.yearly > 0).sort((a, b) => b.yearly - a.yearly).slice(0, 3).map(r => r.id);
const rx = s => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
// The Taxes & location tab: the figures file the page is answered with, and what the engines make of it.
const FIG = { years: { 2026: { lastVerified: '2026-12-19', rates: { ordinary: [0.10, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37], qualified: [0, 0.15, 0.20],
  niit: 0.038, reitDeduction: 0.20, src: 'IRC sections as filed (test figures)', lastVerified: '2026-12-19' } } } };
const RATES_FIG = await loadRates({ fetchImpl: async () => new Response(JSON.stringify(FIG), { status: 200 }) });
const RATES_OWN = await loadRates({ fetchImpl: async () => { throw new Error('blocked'); } });
const TIN = await taxInputs(fixLib, res);
const BR = { top: { ord: 0.37, qual: 0.20, niit: true }, 24: { ord: 0.24, qual: 0.15, niit: false }, '24n': { ord: 0.24, qual: 0.15, niit: true } };
const TAX = (o, h = SAMPLE, r = RATES_FIG) => taxEngine(h, res, docs, TIN.tax, TIN.stand, r, o);
const GAINS = (o, h = SAMPLE) => basisEngine(TAX(o, h).rows, h, RATES_FIG, o);
const PLACE = (o, h = SAMPLE) => place(TAX(o, h).rows, h.accounts);
const P2_BEATS = ['Today’s accounts', 'Today’s federal tax', 'Where the dollars go', 'The illustration', 'The saving'];
const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);
const TAXABLE_HELD = SAMPLE.holdings.filter(x => SAMPLE.accounts.find(a => a.id === x.acct)?.type === 'taxable');
const BIG = LT.companies[0];
const nice = n => n.replace(/\s+(Inc|Corp)$/, '');

// Saved client files: a tiny bonds-only household, and one whose names carry markup and quotes.
const file = async (name, h) => { const p = join(tmp, name); await writeFile(p, JSON.stringify({ v: 1, label: '', settings: { growth: 0.05 }, ...h })); return p; };
const tinyPath = await file('tiny.json', { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }],
  holdings: [{ id: 'h1', acct: 'a1', sym: 'BND', cusip: null, desc: 'Bond fund', value: 5000, qty: null, basis: null, cash: false, kind: null, bond: null }] });
const oddPath = await file('odd.json', { label: `O'Brien "family"`, accounts: [{ id: 'a1', name: '<b>Joint</b> & co', type: 'taxable' }, { id: 'a2', name: `Kid's "IRA"`, type: 'roth' }],
  holdings: [
    { id: 'h1', acct: 'a1', sym: 'VOO', cusip: null, desc: '<img src=x onerror="window.__pwned=1">', value: 310000, qty: null, basis: null, cash: false, kind: null, bond: null },
    { id: 'h2', acct: 'a2', sym: null, cusip: null, desc: `<script>window.__pwned=2</script> O'Neil "fund"`, value: 20000, qty: null, basis: null, cash: false, kind: 'other', bond: null },
  ] });

// A margin household (a debit larger than most of it), one whose total is below zero, and one fund whose asset
// mix covers only 80% of it (the library file is swapped for that test).
const cashRow = (id, value) => ({ id, acct: 'a1', sym: null, cusip: null, desc: 'Margin debit', value, qty: null, basis: null, cash: true, kind: null, bond: null });
const vooRow = value => ({ id: 'h1', acct: 'a1', sym: 'VOO', cusip: null, desc: 'VOO', value, qty: null, basis: null, cash: false, kind: null, bond: null });
const marginPath = await file('margin.json', { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }], holdings: [vooRow(2300000), cashRow('h2', -2000000)] });
const underPath = await file('under.json', { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }], holdings: [vooRow(1000000), cashRow('h2', -1500000)] });
const gapPath = await file('gap.json', { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }], holdings: [vooRow(100000)] });
const S1gap = JSON.parse(await readFile(join(root, 'tests/fixtures/lib/h/S1.json'), 'utf8'));
for (const side of ['long', 'net']) S1gap.x.alloc[side] = { cash: 0.2, us_stock: 0.6, intl_stock: 0, bond: 0, other: 0, not_classified: 0 };

const holdRow = (id, sym, value) => ({ id, acct: 'a1', sym, cusip: null, desc: sym, value, qty: null, basis: null, cash: false, kind: null, bond: null });
const onePath = await file('one.json', { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }], holdings: [holdRow('h1', 'VOO', 100000)] });
const twinPath = await file('twin.json', { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }], holdings: [holdRow('h1', 'VTSAX', 100000), holdRow('h2', 'VTI', 50000), holdRow('h3', 'VOO', 80000)] });

const nofeePath = await file('nofee.json', { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }],
  holdings: [{ id: 'h1', acct: 'a1', sym: null, cusip: null, desc: 'Deferred annuity', value: 250000, qty: null, basis: null, cash: false, kind: 'other', bond: null }] });
const widePath = await file('wide.json', { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }], holdings: [holdRow('h1', 'FUNDA', 600000), holdRow('h2', 'FUNDB', 400000)] });

// Small fixture library lib-apart: funds that share nothing, a sector fund inside a big one, a split fund, a money market fund.
const apartPath = await file('apart.json', { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }], holdings: [holdRow('h1', 'BIGX', 500000), holdRow('h2', 'INTLX', 300000), holdRow('h3', 'BNDX', 200000)] });
const sectPath = await file('sect.json', { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }], holdings: [holdRow('h1', 'BIGX', 500000), holdRow('h2', 'NEARX', 300000), holdRow('h3', 'SECTX', 100000)] });
const splitPath = await file('split.json', { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }], holdings: [holdRow('h1', 'BIGX', 500000), holdRow('h2', 'NEARX', 300000), holdRow('h3', 'SPLTX', 100000)] });
const SHOTS_DIR = join(root, '.superpowers/sdd/2026-12-20-portfolio-look-through-site-plan/shots');

const server = spawn(process.execPath, ['tools/serve.mjs'], { cwd: root, env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((ok, no) => {
  server.stdout.on('data', d => { const m = String(d).match(/http:\/\/127\.0\.0\.1:\d+\//); if (m) ok(m[0]); });
  server.on('exit', c => no(new Error(`server exited (${c})`)));
  setTimeout(() => no(new Error('server did not start')), 5000);
});
const browser = await chromium.launch();

async function open({ viewport = { width: 1720, height: 1440 }, query = '?lib=/tests/fixtures/lib/&sample=1', reducedMotion = 'no-preference', routes = [], init = null } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion });
  const log = { outside: [], bad: [], errors: [] };
  await ctx.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.hostname === '127.0.0.1') return route.continue();
    if (u.hostname === 'tickerinside.com' || u.hostname.endsWith('.tickerinside.com')) {
      return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{}' });
    }
    if (stubLookup(route, log)) return;
    // the shared rates file, read as soon as a household is looked through (a test's own route answers first)
    if (u.hostname === 'devanaire02.github.io' && u.pathname === '/figures/limits.json') {
      (log.figures ||= []).push(u.href);
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(FIG) });
    }
    log.outside.push(u.href);
    return route.abort();
  });
  for (const [glob, fn] of routes) await ctx.route(glob, fn);   // registered last, so they answer first
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.on('pageerror', e => log.errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) log.errors.push(m.text()); });
  page.on('response', r => { const u = new URL(r.url()); if (u.hostname === '127.0.0.1' && r.status() >= 400) log.bad.push(`${r.status()} ${u.pathname}`); });
  await page.goto(base + query);
  return { ctx, page, log };
}

async function text(loc, re, timeout = 6000) {
  const end = Date.now() + timeout;
  let last = '';
  for (;;) {
    try { last = await loc.first().innerText({ timeout: 500 }); if (re.test(last)) return last; } catch { /* not there yet */ }
    if (Date.now() > end) throw new Error(`expected ${re} but saw ${JSON.stringify(last.slice(0, 400))}`);
    await new Promise(r => setTimeout(r, 80));
  }
}
// Every page of a print, in order: the three parts of Look-through, the three of Mix, Costs, the three of Taxes & location.
const PAGES = ['a', 'b', 'c', 'm1', 'm2', 'm3', 'costs', 't1', 't2', 't3'];
// Presses Print, and waits for the print: it may first wait for the comparison funds or the tax figures.
const printOut = async page => {
  const n = await page.evaluate(() => window.__printed);
  await page.locator('#print').click();
  await until(async () => (await page.evaluate(() => window.__printed)) === n + 1, 'the print');
};
async function until(fn, what, timeout = 6000) {
  const end = Date.now() + timeout;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise(r => setTimeout(r, 60));
  }
}

let failed = 0, n = 0;
async function step(name, fn) {
  n++;
  try { await fn(); console.log(`✔ ${name}`); }
  catch (e) { failed++; console.log(`✘ ${name}\n  ${String(e.stack || e).split('\n').slice(0, 10).join('\n  ')}`); throw e; }
}

const looked = page => until(async () => (await page.locator('#tab-look').getAttribute('aria-current')) === 'page'
  && (await page.locator('#view-a path.th').count()) > 0, 'the Look-through tab with its lines', 10000);
const current = page => page.locator('#rail button').evaluateAll(bs => bs.findIndex(b => b.getAttribute('aria-current') === 'step'));
const settled = page => page.evaluate(() => !document.body.classList.contains('busy'));
// Every line, and every label, stays on the light sheet.
async function onSheet(page) {
  const out = await page.evaluate(() => {
    const s = document.getElementById('sheet').getBoundingClientRect(), bad = [];
    // a picture taller than the sheet scrolls inside it: then only the sides are checked
    const tall = document.querySelector('#view-a .threads')?.classList.contains('tall');
    const inside = r => r.left >= s.left - 0.5 && r.right <= s.right + 0.5 && (tall || (r.top >= s.top - 0.5 && r.bottom <= s.bottom + 0.5));
    if (document.documentElement.scrollWidth > innerWidth + 0.5) bad.push('the page is wider than the window');
    const lines = document.querySelector('#view-a .threads g.lines');
    if (!lines || !inside(lines.getBoundingClientRect())) bad.push('the lines leave the sheet');
    for (const t of document.querySelectorAll('#view-a .threads text')) if (t.textContent && !inside(t.getBoundingClientRect())) bad.push(`label off the sheet: ${t.textContent}`);
    return bad;
  });
  assert.deepEqual(out, []);
}
// Part 2: everything sits inside the sheet's sides, and the view itself may scroll.
async function onSheetB(page) {
  const bad = await page.evaluate(() => {
    const s = document.getElementById('sheet').getBoundingClientRect(), out = [];
    for (const el of document.querySelectorAll('#view-b .ovc, #view-b .own table')) { const r = el.getBoundingClientRect(); if (r.left < s.left - 0.5 || r.right > s.right + 0.5) out.push(`${el.className || el.tagName} leaves the sheet's sides`); }
    return out;
  });
  assert.deepEqual(bad, []);
}
// No two labels in the picture sit on top of each other.
async function noOverlap(page) {
  const out = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('#view-a .threads text')].filter(t => t.textContent).map(t => ({ t: t.textContent, r: t.getBoundingClientRect() }));
    const bad = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].r, b = boxes[j].r;
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left), oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox > 1 && oy > 1) bad.push(`${boxes[i].t} / ${boxes[j].t}`);
    }
    return bad;
  });
  assert.deepEqual(out, []);
}


// ----- part 2, Where funds overlap -----
const GRID = grid(LT, GROUPS);
const SHARED = shared(LT, GROUPS);
const goPart = async (page, id) => { await page.locator(`#parts button[data-part="${id}"]`).click(); await until(async () => !(await page.locator(`#view-${id}`).getAttribute('hidden') !== null), `part ${id}`); };
// The grid's rows, its scroller, whether the header row is still at the scroller's top edge, and the cue's state.
const rowsInfo = page => page.evaluate(() => {
  const gs = document.querySelector('#view-b .own .ovg'), box = gs.getBoundingClientRect(), th = gs.querySelector('thead th.dt').getBoundingClientRect();
  return { rows: gs.querySelectorAll('tbody tr').length, hiddenRows: gs.querySelectorAll('tbody tr[hidden]').length, scrollable: gs.scrollHeight > gs.clientHeight + 1,
    top: gs.scrollTop, atEnd: gs.scrollHeight - gs.scrollTop - gs.clientHeight <= 2, headerAtTop: Math.abs(th.top - box.top) <= 1.5 && th.bottom <= box.bottom,
    more: document.querySelector('#view-b .own').classList.contains('more'), fade: +getComputedStyle(document.querySelector('#view-b .own .gfade')).opacity,
    pageGrew: document.getElementById('view-b').scrollHeight > document.getElementById('view-b').clientHeight + 1 };
});
const gridInfo = page => page.evaluate(() => {
  const own = document.querySelector('#view-b .own'), box = own.getBoundingClientRect(), root = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const rows = [...own.querySelectorAll('tbody tr')];
  return {
    heads: [...own.querySelectorAll('thead th.dt')].map(t => t.innerText.trim()),
    rows: rows.length,
    dots: rows.map(r => [...r.querySelectorAll('td.dt')].map(td => { const i = td.querySelector('i'); return i ? +(i.getBoundingClientRect().width / root).toFixed(3) : 0; })),
    funds: rows.map(r => +r.querySelector('.nf').textContent),
  };
});

// ----- part 3, Pick and compare -----
const MOS = ['#ebe6da', '#e2cc98', '#b58c3e', '#6e4f1a'];   // not picked, one, two, three or more
const rgbOf = hex => { const n = parseInt(hex.slice(1), 16); return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`; };
const BIGG = GROUPS[0];
const PARTNER = GROUPS.slice(1).map(g => ({ g, v: overlapOf(BIGG, g) })).reduce((m, x) => (x.v > m.v ? x : m)).g;
const CON = contrast(GROUPS, GROUPS);
const largestName = n => (n >= 10 ? 'The ten largest' : n === 1 ? 'The largest' : `The ${['', '', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'][n]} largest`);
const MOSAIC_BEATS = ['Everything', largestName(Math.min(10, LT.companies.length)), BIGG.label, `Add ${PARTNER.label}`, ...(CON && CON.b !== PARTNER ? [`${BIGG.label} and ${CON.b.label}`] : [])];
const LAST = CON && CON.b !== PARTNER ? [BIGG, CON.b] : [BIGG, PARTNER];
const countIn = (k, ids) => GROUPS.filter(g => ids.includes(g.id) && g.pos.get(k) > 0).length;
const LIST700 = LT.companies.filter(c => c.usd > 0).slice(0, 700);
const tiles = page => page.evaluate(() => [...document.querySelectorAll('#view-c rect.tile')].map(r => ({ k: r.dataset.k, n: +r.dataset.n, fill: getComputedStyle(r).fill, gr: r.classList.contains('gr') })));
const pressed = page => page.evaluate(() => [...document.querySelectorAll('#view-c .pk[aria-pressed="true"]')].map(b => b.dataset.s));
const pick = (page, id) => page.locator(`#view-c .pk[data-s="${id}"]`).click();
// every tile has the color its count asks for, once the fades have ended
const painted = (page, ids) => until(async () => (await tiles(page)).every(t => t.fill === rgbOf(MOS[Math.min(3, countIn(t.k, ids))]) && t.n === Math.min(3, countIn(t.k, ids))), `tiles colored for ${ids.length} picked`);
// a label never leaves its tile
const labelFit = page => page.evaluate(() => {
  const rects = new Map([...document.querySelectorAll('#view-c rect.tile')].map(r => [r.dataset.k, r])), bad = [];
  let n = 0;
  for (const t of document.querySelectorAll('#view-c text.tl')) {
    n++;
    const r = rects.get(t.dataset.k), b = t.getBBox();
    if (!r) { bad.push(`no tile for ${t.textContent}`); continue; }
    const x = +r.getAttribute('x'), y = +r.getAttribute('y'), w = +r.getAttribute('width'), h = +r.getAttribute('height');
    if (b.x < x - 0.5 || b.y < y - 0.5 || b.x + b.width > x + w + 0.5 || b.y + b.height > y + h + 0.5) bad.push(`${t.textContent}: ${b.width.toFixed(1)}x${b.height.toFixed(1)} in ${w.toFixed(1)}x${h.toFixed(1)}`);
  }
  return { n, bad };
});
const mosaicBox = page => page.evaluate(() => {
  const s = document.getElementById('sheet').getBoundingClientRect(), m = document.querySelector('#view-c .mosaic').getBoundingClientRect();
  return { inside: m.left >= s.left - 0.5 && m.right <= s.right + 0.5, w: m.width, h: m.height };
});

try {
  const A = await open();
  const { page } = A;

  await step('the sample opens straight into the Look-through tab, and the lines draw', async () => {
    await looked(page);
    assert.equal(await page.locator('#view-holdings').isVisible(), false);
    assert.equal(await page.locator('#present').isVisible(), true);
    assert.equal(await page.locator('#full').isVisible(), false);
    assert.equal(await page.locator('#parts button').count(), 3);
    assert.equal(await page.locator('#parts button[data-part="a"]').getAttribute('aria-current'), 'true');
    const unit = lineUnit(LT.positiveTotal);
    await text(page.locator('#view-a .key'), new RegExp(`\\${usd(unit)} in one of these five companies`));
    const lines = await page.locator('#view-a path.th').count();
    assert.ok(lines > 0.9 * LT.positiveTotal / unit && lines < 1.1 * LT.positiveTotal / unit, `about one line per ${usd(unit)}: ${lines}`);
    assert.ok(await page.locator('#view-a path.th.g').count() > 50, 'gold lines to the largest companies');
    await until(async () => (await page.locator('#view-a .cl').getAttribute('class')).includes('on'), 'the companies to show');
    await onSheet(page); await noOverlap(page);
  });

  await step('the home panel shows the household\'s own figures', async () => {
    const p = await text(page.locator('#panel'), new RegExp(`^[\\s\\S]*${LT.companies.length}\\s*companies`));
    assert.match(p, new RegExp(`${nice(BIG.n)}`));
    assert.match(p, new RegExp(`${TOP.a.label} and ${TOP.b.label} hold the same`));
    assert.match(p, new RegExp(usd(COSTS.yearly).replace('$', '\\$')));
    assert.match(p, /Not yet sorted/, 'the unsorted holdings show in the mix');
    assert.match(p, /investment grade, approximate/i);
    assert.match(p, /Coverage/);
  });

  await step('clicking the largest company sets its panel; empty space brings the home panel back', async () => {
    await page.locator('#view-a [data-c="0"] .row-hit').click();
    const p = await text(page.locator('#panel'), /Where it comes from/);
    assert.match(p, new RegExp(nice(BIG.n)));
    assert.match(p, new RegExp(usd(BIG.usd).replace('$', '\\$')));
    assert.ok(await page.locator('#view-a .threads.focus').count() === 1, 'its lines are lit, the rest greyed');
    await page.locator('#view-a h2').click();
    await text(page.locator('#panel'), /companies/);
    assert.equal(await page.locator('#view-a .threads.focus').count(), 0);
  });

  await step('a fund\'s panel names its date, source, coverage and cost', async () => {
    await page.locator('#view-a [data-r="h1"] .row-hit').click();
    const p = await text(page.locator('#panel'), /Holdings as of/);
    assert.match(p, /VOO/); assert.match(p, /Jun 30, 2026/); assert.match(p, /0\.03%/); assert.match(p, /Coverage\s*100%/);
    assert.equal(await page.locator('#panel a[href="https://example.org/S1"]').count(), 1);
    await page.locator('#view-a [data-r="h7"] .row-hit').click();   // the target-date fund holds two others
    await text(page.locator('#panel'), /Funds it holds[\s\S]*VTSAX · VTI[\s\S]*60%[\s\S]*BND[\s\S]*40%/);
    await page.locator('#view-a [data-r="h5"] .row-hit').click();   // VXUS: not in the fixture library
    await text(page.locator('#panel'), /Not yet sorted/);
    await page.locator('#view-a h2').click();
  });

  await step('Present: every step, PageDown and PageUp step, one step settles before the next', async () => {
    await page.locator('#present').click();
    await until(async () => (await page.locator('#rail button').count()) === 7 + MOSAIC_BEATS.length, 'every step on the rail');
    assert.deepEqual(await page.locator('#rail button').allInnerTexts(),
      ['The funds', 'Opened up', nice(BIG.n), `${TOP.a.label} and ${TOP.b.label}`, 'The whole picture', 'Overlap', 'Fund by fund', ...MOSAIC_BEATS]);
    assert.equal(await current(page), 0);
    assert.ok(await page.evaluate(() => document.body.classList.contains('presenting')));
    assert.equal(await page.locator('#notes').isVisible(), true);
    assert.equal(await page.locator('#full').isVisible(), true);
    assert.equal(await page.locator('#present').innerText(), 'Stop presenting');
    await text(page.locator('#foot'), /Educational illustration · Not tax or investment advice · \d{4}/);
    assert.equal(await page.locator('#foot .legal').isVisible(), true, 'the footer stays in Present');
    assert.equal(await page.locator('#view-a .cl').getAttribute('class').then(c => c.includes('on')), false, 'step 1: the funds alone');
    await page.keyboard.press('PageDown');
    assert.equal(await current(page), 1);
    await page.keyboard.press('PageDown');
    assert.equal(await current(page), 1, 'a second key while the lines draw is ignored');
    await until(() => settled(page), 'the step to settle');
    await page.keyboard.press('PageDown');
    assert.equal(await current(page), 2);
    await text(page.locator('#notes'), new RegExp(nice(BIG.n)));
    await until(() => settled(page), 'the step to settle');
    await page.keyboard.press('PageUp');
    assert.equal(await current(page), 1);
    await until(() => settled(page), 'the step to settle');
    await page.keyboard.press('ArrowRight');
    assert.equal(await current(page), 2);
    await until(() => settled(page), 'the step to settle');
    await onSheet(page);
  });

  await step('Esc stops; F lands on the last step; the rail can be clicked', async () => {
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#rail').isVisible(), false);
    assert.equal(await page.locator('#notes').isVisible(), false);
    assert.equal(await page.evaluate(() => document.body.classList.contains('presenting')), false);
    assert.equal(await page.locator('#present').innerText(), 'Present');
    assert.ok((await page.locator('#view-a .cl').getAttribute('class')).includes('on'), 'the whole picture again');
    await page.locator('#present').click();
    await until(async () => (await current(page)) === 0, 'step 1');
    await page.keyboard.press(' ');   // Space with the Present button still focused steps on; it does not press the button
    assert.equal(await current(page), 1);
    assert.equal(await page.evaluate(() => document.body.classList.contains('presenting')), true);
    assert.equal(await settled(page), false, 'the lines are drawing');
    await page.keyboard.press('f');   // Full view while the lines draw: a jump, taken at once
    assert.equal(await current(page), 4);
    assert.equal(await settled(page), true, 'a jump is never left settling');
    await page.keyboard.press('PageUp');
    assert.equal(await current(page), 3);
    await page.locator('#rail button').nth(1).click();   // a rail click while that step settles: also a jump
    assert.equal(await current(page), 1);
    assert.equal(await settled(page), true);
    await page.locator('#full').click();
    assert.equal(await current(page), 4);
    await until(() => settled(page), 'the step to settle');
    await page.locator('#present').click();
    assert.equal(await page.locator('#rail').isVisible(), false);
  });

  await step('the Sources drawer lists every holding and closes on a click outside it', async () => {
    await text(page.locator('#foot'), /Holdings from each fund's latest filing \(Jun 30, 2026\)\. Fees from fund prospectuses\. Library built Dec 20, 2026\./);
    await page.locator('#sources').click();
    const d = page.locator('#drawer');
    await d.waitFor({ state: 'visible' });
    assert.equal(await d.locator('tbody tr.hold').count(), SAMPLE.holdings.length);
    await text(d, /VOO[\s\S]*Jun 30, 2026/);
    assert.match(await d.innerText(), /coverage unknown|Not yet sorted/);
    const hrefs = await d.locator('a').evaluateAll(as => as.map(a => a.getAttribute('href')));
    assert.ok(hrefs.length > 0 && hrefs.every(h => h.startsWith('https://')), hrefs.join(', '));
    await page.locator('#view-a h2').click();
    await d.waitFor({ state: 'hidden' });
    await page.locator('#sources').click();
    await d.waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await d.waitFor({ state: 'hidden' });
  });

  await step('a smaller window lays the picture out again, still on the sheet', async () => {
    // his half-ultra-wide window, 1920x1080 and 1366x768, and the last three at 150% zoom
    for (const viewport of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }, { width: 1147, height: 960 }, { width: 1280, height: 720 }, { width: 911, height: 512 }]) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(400);
      await onSheet(page); await noOverlap(page);
    }
    // the smallest window in Present: every button still in the window, the page no wider than it
    await page.locator('#present').click();
    await until(async () => (await current(page)) === 0, 'step 1');
    await page.waitForTimeout(400);
    await onSheet(page);
    for (const id of ['#holdings', '#present', '#full']) {
      const b = await page.locator(id).boundingBox();
      assert.ok(b && b.x >= 0 && b.x + b.width <= 911 + 0.5, `${id} inside the window`);
    }
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1720, height: 1440 });
  });

  await step('part 2: four cards, the first is the engine\'s top pair; the panel names it and the shared companies', async () => {
    await goPart(page, 'b');
    const cards = page.locator('#view-b .ovc');
    assert.equal(await cards.count(), Math.min(4, pairs(GROUPS).length));
    assert.equal(await cards.nth(0).locator('b').innerText(), pct(TOP.v, 0));
    for (const [i, p] of pairs(GROUPS).slice(0, 4).entries()) {
      assert.equal(await cards.nth(i).locator('b').innerText(), pct(p.v, 0));
      assert.equal(await cards.nth(i).locator('span').innerText(), `${p.a.label} and ${p.b.label}`);
    }
    const t = await text(page.locator('#panel'), /The two funds that overlap most/);
    assert.match(t, new RegExp(pct(TOP.v, 0)));
    assert.match(t, new RegExp(`Companies that come through ${SHARED.k} or more funds`));
    assert.match(t, new RegExp(`How many\\s*${SHARED.count}`));
    assert.match(t, new RegExp(usd(SHARED.usd).replace('$', '\\$')));
    assert.deepEqual(A.log.errors, []);
  });

  await step('part 2: the grid holds every company of the list, one column per fund, dots sized by the formula, empty cells empty', async () => {
    const g = await gridInfo(page);
    assert.equal(g.rows, GRID.rows.length, 'every company of the list is a row');
    assert.ok(g.rows > 0 && g.rows <= 18, `${g.rows} rows`);
    assert.deepEqual(g.heads, GRID.cols.map(c => c.label));
    assert.equal(g.heads.filter(h => h === 'VTSAX · VTI').length, 1, 'VTSAX and VTI share one column');
    assert.ok(!g.heads.includes('VTI') && !g.heads.includes('VTSAX'));
    const vmax = Math.max(...GRID.rows.flatMap(r => r.cells));   // the view's rule: every cell of the grid
    GRID.rows.slice(0, g.rows).forEach((r, i) => r.cells.forEach((v, j) => {
      assert.ok(Math.abs(g.dots[i][j] - dotRem(v, vmax)) < 0.02, `dot ${i},${j}: ${g.dots[i][j]} vs ${dotRem(v, vmax)}`);
      if (!v) assert.equal(g.dots[i][j], 0, 'a zero cell draws no dot');
    }));
    assert.deepEqual(g.funds, GRID.rows.slice(0, g.rows).map(r => GROUPS.filter(x => x.pos.has(r.company.k)).length));
    await onSheetB(page);
  });

  await step('part 2 in Present: Overlap, then Fund by fund; Full view lands on the last', async () => {
    await page.locator('#present').click();   // from part 2, Present starts at its first step
    await until(async () => (await current(page)) === 5, 'its first step');
    assert.equal(await page.locator('#view-b').isVisible(), true);
    await text(page.locator('#notes'), new RegExp(`${pct(TOP.v, 0)} of what they hold is the same`));
    assert.equal(await page.locator('#view-b .blk.wait').count(), 1, 'the grid waits');
    await until(() => settled(page), 'settled');
    await page.keyboard.press('PageDown');
    assert.equal(await current(page), 6);
    await text(page.locator('#notes'), /Every dot is a fund/);
    assert.equal(await page.locator('#view-b .blk.wait').count(), 0);
    await until(() => settled(page), 'settled');
    await page.keyboard.press('PageUp');
    assert.equal(await current(page), 5);
    await until(() => settled(page), 'settled');
    await page.keyboard.press('f');
    assert.equal(await current(page), 6);
    await text(page.locator('#panel'), /The two funds that overlap most/);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#view-b').isVisible(), true, 'stopping leaves the part on screen');
    assert.equal(await page.locator('#view-b .blk.wait').count(), 0);
  });

  await step('part 2 holds every row at every window size and scrolls inside its box rather than cramming', async () => {
    for (const viewport of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }, { width: 1147, height: 960 }, { width: 1280, height: 720 }, { width: 911, height: 512 }, { width: 1720, height: 1440 }]) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(450);
      const g = await gridInfo(page);
      assert.equal(g.rows, GRID.rows.length, `${JSON.stringify(viewport)}: ${g.rows} rows`);
      assert.equal((await rowsInfo(page)).hiddenRows, 0, `${JSON.stringify(viewport)}: no row is hidden`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 0.5), true, 'page no wider than the window');
      await onSheetB(page);
    }
    assert.deepEqual(A.log.errors, []);
    await goPart(page, 'a');
  });

  await step('part 2 with 28 companies: all 18 rows are in the grid, it scrolls inside its box with the header held, the fade goes at the end, Present keys still step, print shows every row', async () => {
    const W = await open({ query: '?lib=/tests/fixtures/lib-wide/' });
    const wp = W.page;
    await wp.locator('input[data-in="saved"]').setInputFiles(widePath);
    await until(async () => (await wp.locator('#view-holdings tr.hrow').count()) === 2, 'two rows');
    await wp.locator('[data-act="look"]').click();
    await looked(wp);
    await goPart(wp, 'b');
    const seen = {};
    for (const [w, h] of [[1720, 1440], [1366, 768], [911, 512]]) {
      await wp.setViewportSize({ width: w, height: h });
      await wp.waitForTimeout(450);
      { const b0 = await wp.locator('#view-b .own .ovg').boundingBox(); await wp.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2); await wp.mouse.wheel(0, -6000); await wp.mouse.move(2, 2); await until(async () => (await rowsInfo(wp)).top === 0, 'the grid back at its top'); await wp.waitForTimeout(450); }
      const r = await rowsInfo(wp);
      assert.equal(r.rows, 18, `${w}x${h}: all 18 rows are in the DOM`);
      assert.equal(r.hiddenRows, 0, `${w}x${h}: none hidden`);
      seen[w] = r;
      { // however short the window, the grid box shows its header and at least three whole rows, and the page itself does not scroll
        const whole = await wp.evaluate(() => { const gs = document.querySelector('#view-b .ovg'), b = gs.getBoundingClientRect(), th = gs.querySelector('thead').getBoundingClientRect(), v = document.getElementById('view-b');
          return { n: [...gs.querySelectorAll('tbody tr')].filter(t => { const q = t.getBoundingClientRect(); return q.top >= th.bottom - 1 && q.bottom <= b.bottom + 1; }).length, grew: v.scrollHeight - v.clientHeight }; });
        assert.ok(whole.n >= 3, `${w}x${h}: at least 3 whole rows under the header, saw ${whole.n}`);
        assert.ok(whole.grew <= 1, `${w}x${h}: the page does not scroll (${whole.grew})`);
        if (h === 512) await wp.screenshot({ path: join(SHOTS_DIR, 'part2-911x512-rows.png') });
      }
      if (w !== 1720) {
        assert.ok(r.scrollable, `${w}x${h}: the grid scrolls (rows exceed the box): ${JSON.stringify(r)}`);
        assert.equal(r.top, 0);
        assert.ok(r.more && r.fade > 0.9, `${w}x${h}: the fade shows while rows are below: ${JSON.stringify(r)}`);
        assert.equal(r.pageGrew, false, `${w}x${h}: the page itself does not grow: ${JSON.stringify(r)}`);
        // a real wheel over the grid scrolls the grid, to its end, with the header row still at the top
        const box = await wp.locator('#view-b .own .ovg').boundingBox();
        await wp.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await wp.mouse.wheel(0, 6000);
        await until(async () => (await rowsInfo(wp)).atEnd, 'the end of the grid');
        await wp.waitForTimeout(450);
        const e = await rowsInfo(wp);
        assert.ok(e.top > 0 && e.headerAtTop, `${w}x${h}: header stays in view after scrolling: ${JSON.stringify(e)}`);
        assert.equal(e.more, false, `${w}x${h}: the cue is gone at the end`);
        assert.equal(e.fade, 0, `${w}x${h}: the fade is gone at the end`);
        const solid = await wp.evaluate(() => getComputedStyle(document.querySelector('#view-b .own thead th.dt')).backgroundColor);
        assert.ok(!/rgba\(.*, 0\)|transparent/.test(solid), `the sticky header is opaque (${solid})`);
        // the last row is reachable and whole
        const last = await wp.locator('#view-b .own tbody tr').last().evaluate(t => { const g = t.closest('.ovg').getBoundingClientRect(), b = t.getBoundingClientRect(); return b.bottom <= g.bottom + 1; });
        assert.ok(last, 'the last row ends inside the box');
        await wp.mouse.wheel(0, -6000);
        await until(async () => (await rowsInfo(wp)).top === 0, 'back to the top');
        await wp.mouse.move(2, 2);
      }
      // Present: the step keys still drive the steps; a wheel over the grid scrolls the grid, not the steps
      await wp.locator('#present').click();
      await until(async () => (await current(wp)) >= 0, 'present');
      const at = await current(wp);
      await wp.keyboard.press('PageDown');
      assert.equal(await current(wp), at + 1, `${w}x${h}: PageDown steps in Present`);
      await until(() => settled(wp), 'settled');
      await wp.keyboard.press('PageUp');
      assert.equal(await current(wp), at, `${w}x${h}: PageUp steps back`);
      await until(() => settled(wp), 'settled');
      await wp.keyboard.press('f');
      await until(() => settled(wp), 'settled');
      const fin = await current(wp);
      const gbox = await wp.locator('#view-b .own .ovg').boundingBox();
      await wp.mouse.move(gbox.x + gbox.width / 2, gbox.y + gbox.height / 2);
      await wp.mouse.wheel(0, 400);
      await wp.waitForTimeout(300);
      assert.equal(await current(wp), fin, `${w}x${h}: a wheel over the grid does not advance Present`);
      const pr = await rowsInfo(wp);
      // nobody scrolls in Present: the rows that fit are whole, from the largest company down, and the rest step aside
      assert.equal(pr.rows, 18, `${w}x${h} in Present: all rows are still in the grid`);
      assert.ok(!pr.scrollable && pr.top === 0, `${w}x${h} in Present: nothing is left to scroll to: ${JSON.stringify(pr)}`);
      const whole = await wp.evaluate(() => {
        const gs = document.querySelector('#view-b .ovg'), b = gs.getBoundingClientRect(), all = [...gs.querySelectorAll('tbody tr')], on = all.filter(t => !t.hidden);
        return { n: on.length, first: on.every((t, i) => t === all[i]), cut: on.filter(t => t.getBoundingClientRect().bottom > b.bottom + 1).length };
      });
      assert.ok(whole.n >= 3 && whole.first && whole.cut === 0, `${w}x${h} in Present: whole rows only: ${JSON.stringify(whole)}`);
      await wp.mouse.move(2, 2);
      await wp.keyboard.press('Escape');
      await until(async () => (await rowsInfo(wp)).hiddenRows === 0, `${w}x${h}: every row is back after Present`);
    }
    assert.equal(seen[1720].rows, 18);
    // print: every row on the page, no scroller, none clipped by the page's picture box
    await wp.setViewportSize({ width: 1720, height: 1440 });
    await wp.evaluate(() => { window.print = () => {}; dispatchEvent(new Event('beforeprint')); });
    await wp.emulateMedia({ media: 'print' });
    await wp.waitForTimeout(250);
    const pp = await wp.evaluate(() => {
      const sec = document.querySelector('#pp section[data-sec="b"]'), gs = sec.querySelector('.ovg'), box = sec.querySelector('.pp-view').getBoundingClientRect();
      const rows = [...gs.querySelectorAll('table > tbody > tr')], cs = getComputedStyle(gs), th = getComputedStyle(gs.querySelector('thead th.dt'));
      return { rows: rows.length, shown: rows.filter(r => r.getBoundingClientRect().height > 4).length, clipped: rows.filter(r => r.getBoundingClientRect().bottom > box.bottom + 0.5).length,
        overflow: cs.overflowY, scrolls: gs.scrollHeight > gs.clientHeight + 1, sticky: th.position, fade: getComputedStyle(sec.querySelector('.gfade')).display };
    });
    assert.equal(pp.rows, 18, 'print: every row');
    assert.equal(pp.shown, 18, 'print: every row has height');
    assert.equal(pp.clipped, 0, `print: no row clipped by the page: ${JSON.stringify(pp)}`);
    assert.equal(pp.overflow, 'visible', 'print: no scroller');
    assert.equal(pp.scrolls, false);
    assert.equal(pp.sticky, 'static');
    assert.equal(pp.fade, 'none');
    await wp.emulateMedia({ media: 'screen' });
    assert.deepEqual(W.log.errors, []); assert.deepEqual(W.log.outside, []);
    await W.ctx.close();
  });

  await step('part 3: the default view is the last step, two funds picked, tiles colored by how many picked funds hold them', async () => {
    await goPart(page, 'c');
    await until(async () => (await page.locator('#view-c rect.tile').count()) > 0, 'tiles');
    const nTiles = await page.locator('#view-c rect.tile').count();
    assert.ok(nTiles > 0 && nTiles <= 700, `${nTiles} tiles`);
    assert.deepEqual((await pressed(page)).sort(), LAST.map(g => g.id).sort());
    await painted(page, LAST.map(g => g.id));
    const t = await tiles(page);
    assert.ok(t.some(x => x.n >= 2) && t.some(x => x.n === 1), 'deeper golds where two picked funds meet');
    assert.equal(t.length, LIST700.length, 'one tile or grain slice for each of the largest companies');
    assert.deepEqual(t.map(x => x.k).sort(), LIST700.map(c => c.k).sort());
    const key = await text(page.locator('#view-c .ckey'), /In one picked fund/);
    assert.match(key, /In one picked fund[\s\S]*In two[\s\S]*Not in the funds picked/);
    const box = await mosaicBox(page);
    assert.ok(box.inside && box.w > 300 && box.h > 200, JSON.stringify(box));
    assert.deepEqual(A.log.errors, []);
  });

  await step('part 3: picking one, two, then three funds colors the tiles; the panel counts are not zero', async () => {
    for (const id of await pressed(page)) await pick(page, id);   // clear the default picks, with real clicks
    assert.deepEqual(await pressed(page), []);
    await painted(page, []);
    assert.ok((await tiles(page)).every(x => x.fill === rgbOf(MOS[0])), 'nothing picked: every tile is the neutral fill');
    await text(page.locator('#panel'), /Pick one or more funds/);
    assert.doesNotMatch(await page.locator('#panel').innerText(), /\$0\b|\b0 compan/);

    const ids = [GROUPS[0].id, GROUPS[1].id, GROUPS[2].id];
    await pick(page, ids[0]);
    await painted(page, ids.slice(0, 1));
    let tl = await tiles(page);
    assert.ok(tl.some(x => x.n === 1) && !tl.some(x => x.n >= 2), 'one picked fund: only the lightest gold');
    const landed = k => LIST700.filter(c => countIn(c.k, ids.slice(0, k)) >= 1).length;
    let panel = await text(page.locator('#panel'), /Lands on/);
    assert.match(panel, new RegExp(`Lands on\\s*${landed(1)} of the`));
    assert.ok(landed(1) > 0);
    assert.match(panel, new RegExp(kd(GROUPS[0].usd).replace('$', '\\$')));
    assert.match(panel, /Where the money lands/);
    assert.doesNotMatch(panel, /hold the same companies/i, 'the overlap figure waits for exactly two');

    await pick(page, ids[1]);
    await painted(page, ids.slice(0, 2));
    tl = await tiles(page);
    assert.ok(tl.some(x => x.n === 2), 'a second pick: companies both hold turn the middle gold');
    const ov = overlapOf(GROUPS[0], GROUPS[1]);
    panel = await text(page.locator('#panel'), new RegExp(`${landed(2)} of the`));
    assert.match(panel, /Hold the same companies/);
    assert.match(panel, new RegExp(`${pct(ov, 0)}`));
    assert.ok(tl.filter(x => x.n === 2).length > 0);

    await pick(page, ids[2]);
    await painted(page, ids);
    tl = await tiles(page);
    assert.ok(tl.some(x => x.n >= 3 && x.fill === rgbOf(MOS[3])), 'a third pick: the deepest gold');
    panel = await text(page.locator('#panel'), new RegExp(`${landed(3)} of the`));
    assert.doesNotMatch(panel, /Hold the same companies/, 'the overlap figure is for exactly two');
    for (const [label, tier] of [['In one picked fund', 1], ['In two', 2], ['In three or more', 3]]) {
      const n = LIST700.filter(c => Math.min(3, countIn(c.k, ids)) === tier).length;
      if (n) assert.match(panel, new RegExp(`${label}\\s*${n}\\b`)); else assert.doesNotMatch(panel, new RegExp(label), 'a color with no companies has no row');
    }
    assert.ok(LIST700.some(c => countIn(c.k, ids) >= 3), 'the sample has companies in three picked funds');
    await pick(page, ids[1]);   // and a pick can be taken back
    await painted(page, [ids[0], ids[2]]);
    assert.deepEqual(A.log.errors, []);
  });

  await step('part 3: no label leaves its tile, at every window size', async () => {
    for (const viewport of [{ width: 1720, height: 1440 }, { width: 1920, height: 1080 }, { width: 1366, height: 768 }, { width: 1147, height: 960 }, { width: 911, height: 512 }]) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(450);
      const f = await labelFit(page);
      assert.deepEqual(f.bad, [], `${JSON.stringify(viewport)}`);
      assert.ok(f.n > 0, `${JSON.stringify(viewport)}: some tiles are labeled`);
      const box = await mosaicBox(page);
      assert.ok(box.inside, `${JSON.stringify(viewport)}: the picture stays on the sheet`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 0.5), true, 'page no wider than the window');
    }
    await page.setViewportSize({ width: 1720, height: 1440 });
    await page.waitForTimeout(450);
    assert.deepEqual(A.log.errors, []);
  });

  await step('part 3 in Present: the steps, rings on the ten largest, the funds picked at each step, Full view lands on the last', async () => {
    await page.locator('#present').click();   // from part 3, Present starts at its first step
    const first = 7;
    await until(async () => (await current(page)) === first, 'its first step');
    assert.equal(await page.locator('#view-c').isVisible(), true);
    assert.deepEqual(await page.locator('#rail button').allInnerTexts(), ['The funds', 'Opened up', nice(BIG.n), `${TOP.a.label} and ${TOP.b.label}`, 'The whole picture', 'Overlap', 'Fund by fund', ...MOSAIC_BEATS]);
    assert.deepEqual(await pressed(page), []);
    await painted(page, []);
    assert.equal(await page.locator('#view-c svg.rings-on').count(), 0);
    await text(page.locator('#notes'), /one tile per company|Everything the household owns/);
    await until(() => settled(page), 'settled');
    await page.keyboard.press('PageDown');
    assert.equal(await current(page), first + 1);
    await page.keyboard.press('PageDown');
    assert.equal(await current(page), first + 1, 'a second key while the step settles is ignored');
    await until(() => settled(page), 'settled');
    assert.equal(await page.locator('#view-c svg.rings-on').count(), 1, 'rings on the ten largest');
    const rings = await page.locator('#view-c rect.ring').count();
    assert.equal(rings, Math.min(10, LIST700.length));
    assert.ok((await tiles(page)).every(x => x.fill === rgbOf(MOS[0])), 'rings do not change the fills');
    await page.keyboard.press('PageDown');
    await until(() => settled(page), 'settled');
    assert.equal(await current(page), first + 2);
    assert.deepEqual(await pressed(page), [BIGG.id]);
    await painted(page, [BIGG.id]);
    assert.equal(await page.locator('#view-c svg.rings-on').count(), 0);
    await text(page.locator('#panel'), new RegExp(kd(BIGG.usd).replace('$', '\\$')));
    await page.keyboard.press('PageDown');
    await until(() => settled(page), 'settled');
    assert.equal(await current(page), first + 3);
    assert.deepEqual((await pressed(page)).sort(), [BIGG.id, PARTNER.id].sort());
    await painted(page, [BIGG.id, PARTNER.id]);
    await text(page.locator('#notes'), new RegExp(`${pct(overlapOf(BIGG, PARTNER), 0)} of their weight`));
    await text(page.locator('#panel'), /Hold the same companies/);
    if (MOSAIC_BEATS.length === 5) {
      await page.keyboard.press('PageDown');
      await until(() => settled(page), 'settled');
      assert.equal(await current(page), first + 4);
      assert.deepEqual((await pressed(page)).sort(), [BIGG.id, CON.b.id].sort());
      await painted(page, [BIGG.id, CON.b.id]);
      await text(page.locator('#notes'), new RegExp(`only ${pct(CON.v, 0)} in common`));
    }
    await page.keyboard.press('PageUp');
    await until(() => settled(page), 'settled');
    await page.keyboard.press('f');   // Full view: the last step, at once
    assert.equal(await current(page), first + MOSAIC_BEATS.length - 1);
    assert.equal(await settled(page), true);
    await painted(page, LAST.map(g => g.id));
    assert.deepEqual((await labelFit(page)).bad, []);
    // picks do not change while presenting
    const before = await pressed(page);
    await page.locator(`#view-c .pk[data-s="${GROUPS[GROUPS.length - 1].id}"]`).click({ force: true }).catch(() => {});
    assert.deepEqual(await pressed(page), before, 'a click on a picker does not change the step while presenting');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#view-c').isVisible(), true, 'stopping leaves the part on screen');
    assert.deepEqual((await pressed(page)).sort(), LAST.map(g => g.id).sort(), 'stopping shows the whole part');
    assert.deepEqual(A.log.errors, []);
  });

  await step('part 3 with 28 companies in a small window: smaller companies become grain, labels still fit, the picture is not rebuilt for a pick', async () => {
    const W = await open({ query: '?lib=/tests/fixtures/lib-wide/', viewport: { width: 911, height: 512 } });
    const wp = W.page;
    await wp.locator('input[data-in="saved"]').setInputFiles(widePath);
    await until(async () => (await wp.locator('#view-holdings tr.hrow').count()) === 2, 'two rows');
    await wp.locator('[data-act="look"]').click();
    await looked(wp);
    await goPart(wp, 'c');
    await until(async () => (await wp.locator('#view-c rect.tile').count()) > 0, 'tiles');
    const all = await tiles(wp);
    assert.ok(all.some(t => t.gr), 'the small companies at the end of each sector are one band of grain');
    assert.ok(all.some(t => !t.gr), 'the larger ones are tiles');
    assert.deepEqual((await labelFit(wp)).bad, []);
    // sectors: each is a band with its name (unknown sectors fall in Other)
    const sectors = await wp.locator('#view-c text.slab').allInnerTexts();
    assert.ok(sectors.length >= 1, 'sectors are named');
    await wp.evaluate(() => { document.querySelector('#view-c rect.tile').dataset.mark = '1'; });
    await wp.locator('#view-c .pk').first().click();
    assert.equal(await wp.evaluate(() => document.querySelector('#view-c rect.tile').dataset.mark), '1', 'a pick repaints the colors; it does not rebuild the tiles');
    await wp.setViewportSize({ width: 1720, height: 1440 });
    await wp.waitForTimeout(500);
    assert.deepEqual((await labelFit(wp)).bad, []);
    const big = await tiles(wp);
    assert.ok(big.filter(t => !t.gr).length >= all.filter(t => !t.gr).length, 'a larger window makes more tiles');
    assert.deepEqual(W.log.errors, []); assert.deepEqual(W.log.outside, []);
    await W.ctx.close();
  });


  // ----- the Costs tab -----
  const costsUp = page => until(async () => (await page.locator('#tab-costs').getAttribute('aria-current')) === 'page' && (await page.locator('#view-costs table.ct').count()) > 0, 'the Costs tab', 10000);
  const bar = (page, y) => page.locator(`#view-costs .cb[data-y="${y}"]`).evaluate(e => ({ paid: +e.dataset.paid, lost: +e.dataset.lost, h: e.querySelector('.cbar').getBoundingClientRect().height }));
  const growthText = page => page.locator('#view-costs .gs output').innerText();
  const stored = page => page.evaluate(() => { try { return localStorage.getItem('lt:growth'); } catch { return 'blocked'; } });
  const barsDrawn = page => page.locator('#view-costs .cst-bars').evaluate(e => e.classList.contains('drawn'));
  const RAIL = ['What the funds cost a year', 'Fund by fund', 'Over time', 'Where it comes from'];

  await step('the Costs tab: same frame, no parts row, grouped by account, with the engine\'s figures', async () => {
    assert.equal(await page.locator('#tab-costs').isEnabled(), true);
    await page.locator('#tab-costs').click();
    await costsUp(page);
    assert.equal(await page.locator('#parts').isVisible(), false);
    assert.equal(await page.locator('#view-main').isVisible(), false);
    assert.equal(await page.locator('#present').isVisible(), true);
    await text(page.locator('#view-costs h2'), /What the funds cost each year/);
    await text(page.locator('#panel .big'), new RegExp('^' + rx(usd(COSTS.yearly)).source + '$'));
    await text(page.locator('#panel .wear .wl'), /^Weighted average expense ratio$/);
    await text(page.locator('#panel .wear .wv'), new RegExp('^' + rx(pct(COSTS.ratio, 2)).source + '$'));
    await text(page.locator('#panel .wear .wo'), new RegExp('^' + rx(`of ${usd(COSTS.base)}`).source + '$'));
    // each account row carries its own weighted average over the holdings with fee data
    for (const a of SAMPLE.accounts) {
      const rs = COSTS.rows.filter(r => r.acct === a.name && r.net !== null && r.value >= 0), cv = rs.reduce((t, r) => t + r.value, 0);
      const cell = page.locator('#view-costs tr.acct', { has: page.locator('.an', { hasText: a.name }) }).locator('.cn');
      assert.equal((await cell.innerText()).trim(), cv > 0 ? pct(rs.reduce((t, r) => t + r.yearly, 0) / cv, 2) : '', `${a.name} weighted ratio`);
    }
    await text(page.locator('#panel'), rx(`${COSTS.unknown.count} holdings with no fee data, ${usd(COSTS.unknown.usd)}, left out of the average`));
    assert.deepEqual(await page.locator('#view-costs tr.acct .an').allInnerTexts(), SAMPLE.accounts.map(a => a.name));
    assert.equal(await page.locator('#view-costs tr.cr').count(), SAMPLE.holdings.length);
    for (const r of COSTS.rows) {
      const tr = page.locator(`#view-costs tr.cr[data-id="${r.id}"]`);
      assert.equal(await tr.locator('.cn').innerText(), r.net === null ? 'unknown' : pct(r.net, 2), `ratio of ${r.sym}`);
      assert.equal(await tr.locator('.cy').innerText(), r.net === null ? '—' : usd(r.yearly), `yearly cost of ${r.sym}`);
      assert.equal(await tr.locator('.cv').innerText(), usd(r.value));
      assert.equal(await tr.evaluate(e => e.classList.contains('unk')), r.net === null);
    }
    const unkText = await page.locator('#view-costs tr.cr.unk').allInnerTexts();
    assert.equal(unkText.length, 7);
    assert.ok(unkText.every(t => /No fee data for this holding yet\./.test(t) && !/standard form/.test(t)), 'unidentified holdings never say their costs are unpublished');
    const co = COT(0.05);
    for (const c of co) {
      const b = await bar(page, c.years);
      assert.equal(b.paid, Math.round(c.paid)); assert.equal(b.lost, Math.round(c.lost));
      await text(page.locator(`#view-costs .cb[data-y="${c.years}"]`), rx(usd(c.paid)));
      await text(page.locator(`#view-costs .cb[data-y="${c.years}"]`), rx(usd(c.lost)));
      await text(page.locator('#panel'), rx(usd(c.paid + c.lost)));
    }
    const [b10, b20, b30] = [await bar(page, 10), await bar(page, 20), await bar(page, 30)];
    assert.ok(b10.h < b20.h && b20.h < b30.h, 'the bars share one scale');
    assert.ok(Math.abs(b10.h / b30.h - (co[0].paid + co[0].lost) / (co[2].paid + co[2].lost)) < 0.03, 'heights follow the dollars');
    await text(page.locator('#view-costs .gcap'), /An illustration at the growth rate shown, not a forecast\./);
    await text(page.locator('#foot'), /Fees from fund prospectuses/);
    await text(page.locator('#foot'), /Educational illustration · Not tax or investment advice · \d{4}/);
    assert.equal(await page.locator('#tab-costs').getAttribute('aria-current'), 'page');
    assert.equal(await page.locator('#tab-look').getAttribute('aria-current'), null);
  });

  await step('the growth stepper: half points from 0% to 10%, the bars and the panel follow, and it is remembered', async () => {
    assert.equal(await growthText(page), '5.0%');
    const dn = page.locator('#view-costs .gs [data-g="-1"]'), up = page.locator('#view-costs .gs [data-g="1"]');
    assert.match(await dn.getAttribute('aria-label'), /growth/i); assert.match(await up.getAttribute('aria-label'), /growth/i);
    await up.click();
    assert.equal(await growthText(page), '5.5%');
    const co = COT(0.055);
    assert.deepEqual(await bar(page, 30).then(b => [b.paid, b.lost]), [Math.round(co[2].paid), Math.round(co[2].lost)]);
    await text(page.locator('#panel'), rx(usd(co[2].paid + co[2].lost)));
    assert.equal(await stored(page), '0.055');
    for (let i = 0; i < 11; i++) await dn.click();
    assert.equal(await growthText(page), '0.0%');
    assert.equal(await dn.isDisabled(), true);
    assert.equal((await bar(page, 30)).lost, 0, 'no growth, no growth given up');
    assert.equal(await stored(page), '0');
    for (let i = 0; i < 20; i++) await up.click();
    assert.equal(await growthText(page), '10.0%');
    assert.equal(await up.isDisabled(), true);
    for (let i = 0; i < 10; i++) await dn.click();
    assert.equal(await growthText(page), '5.0%');
    assert.deepEqual(await bar(page, 30).then(b => [b.paid, b.lost]), [Math.round(COT(0.05)[2].paid), Math.round(COT(0.05)[2].lost)]);
  });

  await step('Present on the Costs tab: four steps, the table quiet at first, the bars draw on Over time, three rows marked at the end', async () => {
    await page.locator('#present').click();
    assert.deepEqual(await page.locator('#rail button').allInnerTexts(), RAIL);
    assert.equal(await current(page), 0);
    await text(page.locator('#notes'), rx(`${usd(COSTS.yearly)} a year`));
    assert.equal(await page.locator('#view-costs .cst-table').evaluate(e => getComputedStyle(e).opacity), '0', 'the table is quiet on step one');
    assert.equal(await barsDrawn(page), false);
    await page.keyboard.press('PageDown');
    await until(() => settled(page), 'the step to settle');
    assert.equal(await current(page), 1);
    await until(async () => (await page.locator('#view-costs .cst-table').evaluate(e => getComputedStyle(e).opacity)) === '1', 'the table to show');
    assert.equal(await barsDrawn(page), false);
    await page.keyboard.press('PageDown');
    assert.equal(await current(page), 2);
    await until(async () => (await barsDrawn(page)) && (await settled(page)), 'the bars to draw');
    await text(page.locator('#notes'), /Over 30 years/);
    assert.equal(await page.locator('#view-costs tr.cr.hi').count(), 0, 'nothing marked yet');
    await page.keyboard.press('PageDown');
    await until(() => settled(page), 'the step to settle');
    assert.equal(await current(page), 3);
    assert.deepEqual((await page.locator('#view-costs tr.cr.hi').evaluateAll(rs => rs.map(r => r.dataset.id))).sort(), TOP3.slice().sort());
    assert.equal(await page.locator('#view-costs tr.cr.mute').count(), SAMPLE.holdings.length - 3);
    const quiet = await page.locator('#view-costs tr.cr.mute .cy').first().evaluate(e => getComputedStyle(e).color);
    assert.equal(quiet, 'rgb(207, 201, 189)', 'greyed rows use the neutral grey, not lower opacity');
    assert.equal(await page.locator('#view-costs tr.cr.mute').first().evaluate(e => getComputedStyle(e).opacity), '1');
    await text(page.locator('#panel'), /What the funds cost each year/);
    await page.keyboard.press('PageDown');
    assert.equal(await current(page), 3, 'the last step stays');
    await page.keyboard.press('PageUp'); await until(() => settled(page), 'settle');
    await page.keyboard.press('PageUp'); await until(() => settled(page), 'settle');
    assert.equal(await current(page), 1);
    await until(async () => !(await barsDrawn(page)), 'the bars to be put away');
    await page.keyboard.press('F');
    assert.equal(await current(page), 3, 'Full view is the last step');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.body.classList.contains('presenting')), false);
    assert.equal(await page.locator('#present').innerText(), 'Present');
    assert.equal(await page.locator('#view-costs tr.cr.hi').count() + await page.locator('#view-costs tr.cr.mute').count(), 0, 'whole again: nothing marked or greyed');
    assert.equal(await barsDrawn(page), true);
    assert.equal(await page.locator('#view-costs .cst-table').evaluate(e => getComputedStyle(e).opacity), '1');
  });

  await step('switching tabs stops Present, and each tab presents its own steps', async () => {
    await page.locator('#present').click();
    assert.equal(await page.evaluate(() => document.body.classList.contains('presenting')), true);
    await page.locator('#tab-look').click();
    await until(async () => (await page.locator('#tab-look').getAttribute('aria-current')) === 'page', 'the Look-through tab');
    assert.equal(await page.evaluate(() => document.body.classList.contains('presenting')), false);
    assert.equal(await page.locator('#rail').isVisible(), false);
    assert.equal(await page.locator('#parts').isVisible(), true);
    await page.locator('#present').click();
    const names = await page.locator('#rail button').allInnerTexts();
    assert.ok(names.length > 4 && !names.includes('Over time'), `Look-through steps: ${names}`);
    await page.keyboard.press('Escape');
    await page.locator('#tab-costs').click();
    await costsUp(page);
    await page.locator('#present').click();
    assert.deepEqual(await page.locator('#rail button').allInnerTexts(), RAIL);
    await page.keyboard.press('Escape');
    await page.locator('#tab-look').click();
    await until(async () => (await page.locator('#tab-look').getAttribute('aria-current')) === 'page', 'the Look-through tab');
    assert.deepEqual(A.log.errors, []);
  });

  await step('Costs: no outside requests, no errors', async () => {
    assert.deepEqual(A.log.outside, []); assert.deepEqual(A.log.errors, []);
    assert.deepEqual(A.log.lookupBad || [], []);
  });

  await step('#costs: one tab, All tabs brings the other back without a reload, the holdings button says See the costs', async () => {
    const K = await open({ query: '?lib=/tests/fixtures/lib/&sample=1#costs' });
    await costsUp(K.page);
    assert.equal(await K.page.locator('#tab-look').isVisible(), false);
    assert.equal(await K.page.locator('#tab-mix').isVisible(), false);
    assert.equal(await K.page.locator('.tabs button:visible').count(), 1);
    assert.equal(await K.page.locator('#alltabs').isVisible(), true);
    await text(K.page.locator('#panel .big'), rx(usd(COSTS.yearly)));
    await K.page.locator('#present').click();
    assert.deepEqual(await K.page.locator('#rail button').allInnerTexts(), RAIL);
    await K.page.keyboard.press('Escape');
    await K.page.evaluate(() => { window.__kept = 1; });
    await K.page.locator('#alltabs').click();
    assert.equal(await K.page.evaluate(() => location.hash), '');
    assert.equal(await K.page.evaluate(() => window.__kept), 1, 'no reload');
    assert.equal(await K.page.locator('#tab-look').isVisible(), true);
    assert.equal(await K.page.locator('#tab-mix').isVisible(), true);
    assert.equal(await K.page.locator('#alltabs').isVisible(), false);
    assert.equal(await K.page.locator('#view-costs table.ct').count(), 1, 'the household stays');
    await K.page.locator('#tab-look').click();
    await looked(K.page);
    await K.page.locator('#holdings').click();
    assert.equal(await K.page.locator('[data-act="look"]').innerText(), 'Look through');
    assert.deepEqual(K.log.errors, []); assert.deepEqual(K.log.outside, []);
    await K.ctx.close();

    const L = await open({ query: '?lib=/tests/fixtures/lib/#costs' });
    await L.page.locator('[data-act="sample"]').click();
    await until(async () => (await L.page.locator('[data-act="look"]').innerText()) === 'See the costs', 'the button');
    await until(async () => await L.page.locator('[data-act="look"]').isEnabled(), 'the button to be ready');
    await L.page.locator('[data-act="look"]').click();
    await costsUp(L.page);
    assert.equal(await L.page.locator('#tab-look').isVisible(), false);
    assert.deepEqual(L.log.errors, []); assert.deepEqual(L.log.outside, []);
    await L.ctx.close();
  });

  await step('the growth rate is remembered across a reload, rides in the saved client file, and the stepper works with storage blocked', async () => {
    const R = await open();
    await looked(R.page);
    await R.page.locator('#tab-costs').click();
    await costsUp(R.page);
    await R.page.locator('#view-costs .gs [data-g="1"]').click();
    await R.page.locator('#view-costs .gs [data-g="1"]').click();
    assert.equal(await growthText(R.page), '6.0%');
    await R.page.locator('#holdings').click();
    const [dl] = await Promise.all([R.page.waitForEvent('download'), R.page.locator('[data-act="save"]').click()]);
    assert.equal(JSON.parse(await readFile(await dl.path(), 'utf8')).settings.growth, 0.06);
    await R.page.reload();
    await looked(R.page);
    await R.page.locator('#tab-costs').click();
    await costsUp(R.page);
    assert.equal(await growthText(R.page), '6.0%');
    assert.deepEqual(await bar(R.page, 10).then(b => b.paid), Math.round(COT(0.06)[0].paid));
    assert.deepEqual(R.log.errors, []);
    await R.ctx.close();

    const B = await open({ init: () => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); } });
    await looked(B.page);
    await B.page.locator('#tab-costs').click();
    await costsUp(B.page);
    assert.equal(await growthText(B.page), '5.0%');
    await B.page.locator('#view-costs .gs [data-g="1"]').click();
    assert.equal(await growthText(B.page), '5.5%');
    assert.deepEqual(await bar(B.page, 30).then(b => b.paid), Math.round(COT(0.055)[2].paid));
    assert.deepEqual(B.log.errors, []);
    await B.ctx.close();
  });

  await step('Start over clears the Costs tab too', async () => {
    const S = await open();
    await looked(S.page);
    await S.page.locator('#tab-costs').click();
    await costsUp(S.page);
    await S.page.locator('#holdings').click();
    await S.page.locator('[data-act="restart"]').click();
    assert.equal(await S.page.locator('#view-costs').evaluate(e => e.innerHTML.trim()), '');
    assert.equal(await S.page.locator('#tab-costs').isDisabled(), true);
    assert.equal(await S.page.locator('#tab-look').isDisabled(), true);
    await S.page.locator('[data-act="sample"]').click();
    await until(async () => await S.page.locator('[data-act="look"]').isEnabled(), 'the button');
    await S.page.locator('[data-act="look"]').click();
    await looked(S.page);
    await S.page.locator('#tab-costs').click();
    await costsUp(S.page);
    assert.equal(await S.page.locator('#view-costs tr.cr').count(), SAMPLE.holdings.length);
    assert.deepEqual(S.log.errors, []);
    await S.ctx.close();
  });

  await step('a household with no fee data says so plainly: no $0, no bars', async () => {
    const N = await open({ query: '?lib=/tests/fixtures/lib/' });
    await N.page.locator('input[data-in="saved"]').setInputFiles(nofeePath);
    await until(async () => (await N.page.locator('#view-holdings tr.hrow').count()) === 1, 'one row');
    await N.page.locator('[data-act="look"]').click();
    await looked(N.page);
    await N.page.locator('#tab-costs').click();
    await costsUp(N.page);
    await text(N.page.locator('#panel'), /There is no fee data for these holdings yet/);
    assert.ok(!/\$0\b/.test(await N.page.locator('#panel').innerText()), 'the panel never says $0');
    await text(N.page.locator('#view-costs .cst-bars'), /no fee data for these holdings yet/);
    assert.equal(await N.page.locator('#view-costs .cb').count(), 0);
    assert.equal(await N.page.locator('#view-costs .gs').count(), 0);
    await text(N.page.locator('#view-costs tr.cr.unk'), /aren.t published in a standard form/);
    await N.page.locator('#present').click();
    assert.deepEqual(await N.page.locator('#rail button').allInnerTexts(), RAIL.slice(0, 2));
    await N.page.keyboard.press('Escape');
    assert.deepEqual(N.log.errors, []);
    await N.ctx.close();
  });

  await step('notes under a holding: waiver, sales charge, borrowing interest, held-fund costs, a source link; a bad link is dropped; a negative balance is not counted', async () => {
    const fees = JSON.parse(await readFile(join(root, 'tests/fixtures/lib/fees.json'), 'utf8'));
    fees.C1 = { ...fees.C1, g: 0.006, we: '2027-04-30', fl: 0.0575, dl: 0.01, ib: 0.0021, af: 0.0008 };
    fees.C2 = { ...fees.C2, url: 'javascript:alert(1)' };
    const F = await open({ query: '?lib=/tests/fixtures/lib/', routes: [['**/tests/fixtures/lib/fees.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(fees) })]] });
    await F.page.locator('input[data-in="saved"]').setInputFiles(marginPath);
    await until(async () => (await F.page.locator('#view-holdings tr.hrow').count()) === 2, 'two rows');
    await F.page.locator('[data-act="look"]').click();
    await looked(F.page);
    await F.page.locator('#tab-costs').click();
    await costsUp(F.page);
    const voo = F.page.locator('#view-costs tr.cr[data-id="h1"]');
    await text(voo, /Waiver ends Apr 30, 2027 \(gross 0\.60%\)/);
    await text(voo, /One-time sales charge up to 5\.75%/);
    await text(voo, /Sales charge on an early sale up to 1\.00%/);
    await text(voo, /Includes 0\.21% interest on borrowings/);
    await text(voo, /Includes 0\.08% from the funds it holds/);
    assert.equal(await voo.locator('a[href="https://example.org/prospectus"]').count(), 1);
    await text(voo.locator('a'), /Apr 28, 2026/);
    assert.equal(await F.page.locator('#view-costs a[href^="javascript"]').count(), 0);
    const debit = F.page.locator('#view-costs tr.cr[data-id="h2"]');
    await text(debit, /Not counted: a negative balance/);
    assert.equal(await debit.locator('.cy').innerText(), '—');
    await text(debit.locator('.cv'), /^-\$2,000,000$/);
    assert.deepEqual(F.log.errors, []); assert.deepEqual(F.log.outside, []);
    await F.ctx.close();
  });

  await step('the Costs tab with reduced motion: the bars are simply there, every step instant', async () => {
    const R = await open({ reducedMotion: 'reduce', viewport: { width: 1366, height: 768 } });
    await looked(R.page);
    await R.page.locator('#tab-costs').click();
    await costsUp(R.page);
    assert.equal(await barsDrawn(R.page), true);
    await R.page.locator('#present').click();
    for (let i = 1; i < 4; i++) { await R.page.keyboard.press('PageDown'); assert.equal(await current(R.page), i); }
    assert.equal(await barsDrawn(R.page), true);
    assert.equal(await settled(R.page), true);
    assert.deepEqual(R.log.errors, []); assert.deepEqual(R.log.outside, []);
    await R.ctx.close();
  });

  await step('the Costs tab at every window size: table and bars inside the sheet, nothing wider than the window', async () => {
    for (const [width, height] of [[1920, 1080], [1366, 768], [1147, 960], [911, 512]]) {
      const W = await open({ viewport: { width, height } });
      await looked(W.page);
      await W.page.locator('#tab-costs').click();
      await costsUp(W.page);
      const bad = await W.page.evaluate(() => {
        const s = document.getElementById('sheet').getBoundingClientRect(), out = [];
        if (document.documentElement.scrollWidth > innerWidth + 0.5) out.push('page wider than the window');
        for (const e of document.querySelectorAll('#view-costs table, #view-costs .cbars, #view-costs .gs')) {
          const r = e.getBoundingClientRect();
          if (r.left < s.left - 0.5 || r.right > s.right + 0.5) out.push(`${e.className} leaves the sheet sideways`);
        }
        return out;
      });
      assert.deepEqual(bad, [], `${width}x${height}`);
      assert.deepEqual(W.log.errors, []);
      await W.ctx.close();
    }
  });

  await step('Holdings goes back to the review, and Present hides there', async () => {
    await page.locator('#holdings').click();
    await page.locator('#view-holdings').waitFor();
    assert.equal(await page.locator('#present').isVisible(), false);
    assert.equal(await page.locator('#view-holdings tr.hrow').count(), SAMPLE.holdings.length);
    await page.locator('#tab-look').click();
    await looked(page);
    assert.equal(await page.locator('#present').isVisible(), true);
  });

  await step('no outside requests, no errors', async () => {
    assert.deepEqual(A.log.outside, []); assert.deepEqual(A.log.errors, []); assert.deepEqual(A.log.bad, []);
  });

  // ----- print -----
  const SHOTS = join(root, '.superpowers/sdd/2026-12-20-portfolio-look-through-site-plan/shots');
  const stubPrint = () => {
    window.__printed = 0; window.print = () => { window.__printed++; };
    // part 2's copper and the dollar labels on it, inside root: each taxable copper strip with its tax, side and label (if
    // any), and any label that sits on another holding's copper
    window.__copperLabels = root => {
      const sideOf = e => (e.closest('g.ill') ? 'ill' : 'today');
      const labels = [...root.querySelectorAll('.pic text.ab-tv')].map(t => ({ id: t.dataset.id, side: sideOf(t), t: t.textContent, r: t.getBoundingClientRect() }));
      const cu = [...root.querySelectorAll('.pic rect.ab-tax')].map(c => ({ id: c.dataset.id, side: sideOf(c), tax: +c.dataset.tax, taxable: c.classList.contains('ab-tax'), r: c.getBoundingClientRect() }));
      const over = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
      return {
        coppers: cu.filter(c => c.taxable).map(c => ({ id: c.id, side: c.side, tax: c.tax, label: labels.find(l => l.id === c.id && l.side === c.side)?.t ?? null })),
        onOther: labels.flatMap(l => cu.filter(c => c.id !== l.id && over(l.r, c.r)).map(c => `${l.t} on ${c.id}`)),
      };
    };
  };
  // Every taxable copper strip whose tax is at least a fifth of the largest carries its dollars, the largest always;
  // no label sits on another holding's copper.
  const copperLabelled = ({ coppers, onOther }, where) => {
    assert.ok(coppers.length > 0, `${where}: copper drawn`);
    const max = Math.max(...coppers.map(c => c.tax));
    for (const c of coppers.filter(c => c.tax >= 0.2 * max)) {
      assert.ok(c.label, `${where}: ${c.id} (${c.side}, $${c.tax}) carries its dollars`);
      assert.equal(c.label.replace(/[$,]/g, ''), String(c.tax), `${where}: ${c.id}'s label is its own tax`);
    }
    assert.deepEqual(onOther, [], `${where}: no label on another holding's copper`);
  };
  const pdfPages = buf => (buf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
  // What the part and the panel show on screen, to see they come back unchanged after printing.
  const liveState = page => page.evaluate(() => ({
    part: document.querySelector('#parts [aria-current="true"]')?.dataset.part, tab: document.querySelector('.tabs [aria-current]')?.id,
    panel: document.getElementById('panel').innerHTML, view: document.querySelector('#view-main .pv:not([hidden])').innerHTML.length,
    scroll: document.documentElement.scrollWidth <= innerWidth, present: document.body.classList.contains('presenting') }));

  await step('Print: a button on the tabs only; it builds one light page for each part and for Costs, and the screen stays as it was', async () => {
    const P = await open({ query: '?lib=/tests/fixtures/lib/', init: stubPrint });
    const page = P.page;
    await page.locator('[data-act="sample"]').click();
    assert.equal(await page.locator('#print').isVisible(), false, 'no Print before a look-through');
    await until(async () => await page.locator('[data-act="look"]').isEnabled(), 'the button');
    await page.locator('[data-act="look"]').click();
    await looked(page);
    assert.equal(await page.locator('#print').isVisible(), true);
    const box = await page.locator('#print').boundingBox();
    assert.equal(await page.locator('#print').evaluate(b => getComputedStyle(b).borderRadius), '0px');
    assert.ok(box.x < (await page.locator('#present').boundingBox()).x, 'Print sits beside Present');
    await goPart(page, 'b');
    await page.waitForTimeout(500);   // the panel's fade ends
    const before = await liveState(page);
    const printed = n => until(async () => (await page.evaluate(() => window.__printed)) === n, `print number ${n}`);
    await page.locator('#print').click();
    await printed(1);   // once the Taxes & location figures, read on Look through, are in
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => window.__printed), 1, 'the browser print dialog is asked for once');
    assert.deepEqual(await page.locator('#pp > section').evaluateAll(ss => ss.map(s => s.dataset.sec)), PAGES,
      'the parts of Look-through and Mix, Costs, and the Taxes & location parts, though only the first tab was ever opened');
    assert.deepEqual(await liveState(page), before, 'the screen is exactly as it was');
    assert.equal(await page.locator('#pp').isVisible(), false, 'nothing of the print pages shows on screen');
    await page.locator('#print').click();   // a second Print rebuilds, it does not add
    await printed(2);
    assert.equal(await page.locator('#pp > section').count(), 10);
    assert.deepEqual(await liveState(page), before);

    await page.emulateMedia({ media: 'print' });
    await page.waitForTimeout(150);
    const info = await page.evaluate(() => {
      // the Look-through and Costs pages; the Taxes & location pages have steps of their own further on, and the Mix pages
      // in browser-mix.mjs
      const secs = [...document.querySelectorAll('#pp > section')].filter(s => !/^[mt]\d/.test(s.dataset.sec)), onyx = 'rgb(23, 23, 23)', bad = [];
      for (const el of [document.documentElement, document.body, document.getElementById('pp'), ...document.querySelectorAll('#pp *')]) {
        const cs = getComputedStyle(el);
        // ink-colored marks: dollars paid (a bar and its key), on the Taxes & location pages the solid mark for figures from
        // a fund's distributions, and on the Sectors page the comparison's marks and their key
        if (cs.backgroundColor === onyx && !el.matches('.seg-p, dt > i, .sr.d > i, .mk, i.tick')) bad.push(el.className || el.tagName);
        if (el.closest('#pp') && (cs.animationName !== 'none' || parseFloat(cs.transitionDuration) > 0)) bad.push(`motion on ${el.className || el.tagName}`);
      }
      const year = new Date().getFullYear();
      return {
        shown: secs.map(s => { const r = s.getBoundingClientRect(); return r.width > 300 && r.height > 300 && getComputedStyle(s).visibility === 'visible'; }),
        bad, bg: [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.querySelector('#pp .panel')).backgroundColor],
        running: document.getAnimations().filter(a => a.playState === 'running').length,
        chrome: ['.top', '.tabs', 'main', 'footer'].map(q => getComputedStyle(document.querySelector(q)).display),
        heads: secs.map(s => s.querySelector('thead').innerText), foots: secs.map(s => s.querySelector('tfoot').innerText),
        year, panels: secs.map(s => s.querySelector('.panel').innerText.length),
        parts: secs.map(s => s.dataset.sec), hasTiles: secs[2].querySelectorAll('rect.tile').length, grid: secs[1].querySelectorAll('.own tbody tr').length,
        lines: secs[0].querySelectorAll('path.th').length, ct: secs[3].querySelectorAll('tr.cr').length, bars: secs[3].querySelectorAll('.cbar i').length,
        buttons: secs.flatMap(s => [...s.querySelectorAll('button')]).filter(b => !b.classList.contains('pk') && getComputedStyle(b).display !== 'none').length,
      };
    });
    assert.deepEqual(info.shown, [true, true, true, true], 'four sections visible');
    // nothing of a page reaches over its top edge, where it would print at the foot of the page before
    const over = await page.locator('#pp > section').evaluateAll(ss => ss.map(s => { const top = s.getBoundingClientRect().top, up = Math.min(...[...s.querySelectorAll('.pp-head *')].map(e => e.getBoundingClientRect().top - (e.matches('path') ? parseFloat(getComputedStyle(e).strokeWidth) / 2 : 0))); return [s.dataset.sec, Math.round((up - top) * 100) / 100]; }).filter(([, by]) => by < 0));
    assert.deepEqual(over, [], 'the seal stays on its own page');
    assert.deepEqual(info.bad, [], 'no onyx and no motion');
    assert.ok(info.bg.every(c => c !== 'rgb(23, 23, 23)'), `light paper ${info.bg}`);
    assert.equal(info.running, 0, 'no animation running');
    assert.deepEqual(info.chrome, ['none', 'none', 'none', 'none'], 'the screen chrome is not printed');
    assert.deepEqual(info.parts, ['a', 'b', 'c', 'costs']);
    info.heads.forEach(h => assert.match(h, /A\.A\.I\.\s*Research Intelligence/i));
    info.heads.forEach(h => assert.match(h, /Every dollar, traced/));
    info.foots.forEach(f => assert.ok(f.includes(`Educational illustration · Not tax or investment advice · ${info.year}`), f));
    assert.match(info.foots[0], /Holdings from each fund's latest filing/);
    assert.match(info.foots[3], /Fees from fund prospectuses/);
    info.panels.forEach(l => assert.ok(l > 40, 'each page carries its figures'));
    assert.ok(info.lines > 100 && info.hasTiles > 0 && info.grid >= 1 && info.ct === SAMPLE.holdings.length && info.bars > 0, JSON.stringify(info));
    assert.equal(info.buttons, 0, 'no controls print (the growth stepper prints as its value)');
    const sec3 = await page.locator('#pp section[data-sec="c"]').evaluate(s => ({
      fills: [...s.querySelectorAll('rect.tile')].map(r => getComputedStyle(r).fill), picked: [...s.querySelectorAll('.pk[aria-pressed="true"]')].length }));
    assert.ok(sec3.fills.every(f => MOS.map(rgbOf).includes(f)), 'the mosaic keeps its overlap colors');
    assert.ok(sec3.picked >= 1, 'the funds picked are listed');
    assert.match(await page.locator('#pp section[data-sec="costs"] .gs').innerText(), /5\.0%/, 'the growth rate prints as its value');

    const pdf = await page.pdf({ landscape: true, preferCSSPageSize: true });
    const { mkdir, writeFile: wf } = await import('node:fs/promises');
    await mkdir(SHOTS, { recursive: true });
    await wf(join(SHOTS, 'task15-print.pdf'), pdf);
    assert.ok(pdfPages(pdf) >= 10, `${pdfPages(pdf)} pages`);
    await page.emulateMedia({ media: null });
    assert.deepEqual(await liveState(page), before, 'back on screen, nothing changed');
    assert.equal(await page.locator('#pp').isVisible(), false);
    assert.deepEqual(P.log.errors, []); assert.deepEqual(P.log.outside, []);

    // Start over takes the pages and the button away.
    await page.locator('#holdings').click();
    assert.equal(await page.locator('#print').isVisible(), false, 'no Print on the holdings screen');
    await page.locator('[data-act="restart"]').click();
    assert.equal(await page.locator('#print').isVisible(), false);
    assert.equal(await page.locator('#pp').evaluate(e => e.innerHTML.trim()), '');
    assert.equal(await page.evaluate(() => document.body.classList.contains('report')), false);
    await P.ctx.close();
  });

  await step('Print on #costs: only the Costs page; Print from the browser menu builds the same pages', async () => {
    const K = await open({ query: '?lib=/tests/fixtures/lib/&sample=1#costs', init: stubPrint });
    await costsUp(K.page);
    await K.page.locator('#print').click();
    assert.equal(await K.page.locator('#pp > section').count(), 1);
    assert.equal(await K.page.locator('#pp section[data-sec="costs"] table.ct').count(), 1);
    assert.equal(K.log.figures, undefined, '#costs asks for no tax figures');
    await K.page.emulateMedia({ media: 'print' });
    const pdf = await K.page.pdf({ landscape: true, preferCSSPageSize: true });
    assert.ok(pdfPages(pdf) >= 1);
    await K.page.emulateMedia({ media: null });
    await K.page.locator('#alltabs').click();
    // Ctrl+P and the browser menu fire beforeprint; with all tabs back, every page prints once the Taxes & location
    // figures (asked for now) are in
    await until(async () => { await K.page.evaluate(() => dispatchEvent(new Event('beforeprint')));
      return (await K.page.locator('#pp > section').count()) === 10; }, 'every page from the menu');
    assert.deepEqual(await K.page.locator('#pp > section').evaluateAll(ss => ss.map(s => s.dataset.sec)), PAGES);
    assert.deepEqual(K.log.figures?.length, 1, 'the figures file is asked for only once all tabs are back');
    assert.deepEqual(K.log.errors, []); assert.deepEqual(K.log.outside, []);
    await K.ctx.close();
  });

  await step('Start over lets go of every view: the live observers do not grow across Look through, Print x3, Start over, Look through', async () => {
    const counting = () => {
      window.__printed = 0; window.print = () => { window.__printed++; };
      const live = new Set();
      for (const C of [MutationObserver, ResizeObserver]) {   // part 2 watches its grid with a ResizeObserver
        const obs = C.prototype.observe, dis = C.prototype.disconnect;
        C.prototype.observe = function (...a) { live.add(this); return obs.apply(this, a); };
        C.prototype.disconnect = function () { live.delete(this); return dis.call(this); };
      }
      window.__observers = () => live.size;
    };
    const O = await open({ query: '?lib=/tests/fixtures/lib/', init: counting });
    const pg = O.page, count = () => pg.evaluate(() => window.__observers());
    const lookAgain = async () => {
      await pg.locator('[data-act="sample"]').click();
      await until(async () => await pg.locator('[data-act="look"]').isEnabled(), 'the button');
      await pg.locator('[data-act="look"]').click();
      await looked(pg);
    };
    const idle = await count();   // the page's own standing observers, before any household
    await lookAgain();
    const base = await count();
    assert.ok(base > idle, 'the live views watch something (part 2 holds a ResizeObserver)');
    await printOut(pg);
    const one = await count();   // the print pages now exist: one set
    for (let i = 0; i < 3; i++) await printOut(pg);
    await pg.evaluate(() => dispatchEvent(new Event('beforeprint')));
    assert.equal(await count(), one, 'rebuilding the print pages never adds observers: each rebuild lets go of the last set');
    await pg.locator('#holdings').click();
    await pg.locator('[data-act="restart"]').click();
    assert.equal(await count(), idle, 'Start over lets go of the live views and the print pages');
    await lookAgain();
    assert.equal(await count(), base, 'back to one household\'s level');
    assert.deepEqual(O.log.errors, []);
    await O.ctx.close();
  });

  await step('names with markup and quotes show as plain text', async () => {
    await page.locator('#holdings').click();
    await page.locator('[data-act="restart"]').click();
    await page.locator('input[data-in="saved"]').setInputFiles(oddPath);
    await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 2, 'two rows');
    await page.locator('[data-act="look"]').click();
    await looked(page);
    await page.locator('#view-a [data-r="h2"] .row-hit').click();
    await text(page.locator('#panel'), /O'Neil "fund"/);
    await page.locator('#sources').click();
    await text(page.locator('#drawer'), /<b>Joint<\/b> & co/);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.__pwned), undefined);
    assert.equal(await page.locator('main img, main script, #drawer img, #drawer script').count(), 0);
    assert.deepEqual(A.log.errors, []);
  });

  await step('a tiny bonds-only household still draws, and Present skips what does not apply', async () => {
    await page.locator('#holdings').click();
    await page.locator('[data-act="restart"]').click();
    await page.locator('input[data-in="saved"]').setInputFiles(tinyPath);
    await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 1, 'one row');
    await page.locator('[data-act="look"]').click();
    await looked(page);
    assert.ok(await page.locator('#view-a path.th').count() > 500, 'lines from lineUnit, not a fixed size');
    await text(page.locator('#panel'), /^[\s\S]*0\s*companies/);
    await page.locator('#present').click();
    assert.deepEqual(await page.locator('#rail button').allInnerTexts(), ['The fund', 'The whole picture']);
    await page.keyboard.press('Escape');
    await onSheet(page);
    assert.deepEqual(A.log.errors, []);
  });
  await step('no stock funds: part 2 keeps its place and says so; Present skips it', async () => {
    assert.equal(await page.locator('#parts button').count(), 3);
    await goPart(page, 'b');
    await text(page.locator('#view-b h2'), /No stock funds, so nothing overlaps/);
    assert.equal(await page.locator('#view-b .ovc').count(), 0);
    assert.equal(await page.locator('#view-b table').count(), 0);
    await goPart(page, 'c');
    await text(page.locator('#view-c h2'), /No stocks underneath to map/);
    assert.equal(await page.locator('#view-c rect.tile').count(), 0);
    assert.equal(await page.locator('#view-c .pk').count(), 0);
    await page.locator('#present').click();
    assert.deepEqual(await page.locator('#rail button').allInnerTexts(), ['The fund', 'The whole picture']);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#parts button[data-part="c"]').count(), 1, 'part 3 keeps its place in the list');
    assert.deepEqual(A.log.errors, []);
  });
  await step('one stock fund: the empty state names it', async () => {
    await page.locator('#holdings').click();
    await page.locator('[data-act="restart"]').click();
    await page.locator('input[data-in="saved"]').setInputFiles(onePath);
    await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 1, 'one row');
    await page.locator('[data-act="look"]').click();
    await looked(page);
    await goPart(page, 'b');
    await text(page.locator('#view-b h2'), /One stock fund, so nothing overlaps/);
    await text(page.locator('#view-b .lead'), /VOO/);
    await page.locator('#present').click();
    assert.ok(!(await page.locator('#rail button').allInnerTexts()).some(t => /Overlap|Fund by fund/.test(t)), 'Present skips part 2');
    assert.deepEqual((await page.locator('#rail button').allInnerTexts()).slice(-3), ['Everything', largestName(5), 'VOO'], 'one fund: three steps in part 3');
    await page.keyboard.press('Escape');
    await goPart(page, 'c');
    await until(async () => (await page.locator('#view-c rect.tile').count()) > 0, 'tiles');
    assert.deepEqual(await pressed(page), [(await page.locator('#view-c .pk').first().getAttribute('data-s'))], 'the only fund is picked in the whole view');
    assert.deepEqual((await labelFit(page)).bad, []);
    assert.deepEqual(A.log.errors, []);
  });
  await step('VTSAX and VTI held together show one column, VTSAX · VTI', async () => {
    await page.locator('#holdings').click();
    await page.locator('[data-act="restart"]').click();
    await page.locator('input[data-in="saved"]').setInputFiles(twinPath);
    await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 3, 'three rows');
    await page.locator('[data-act="look"]').click();
    await looked(page);
    await goPart(page, 'b');
    const g = await gridInfo(page);
    assert.deepEqual(g.heads.slice().sort(), ['VOO', 'VTSAX · VTI']);
    assert.equal(await page.locator('#view-b .ovc').count(), 1);
    assert.match(await page.locator('#view-b .ovc span').innerText(), /VTSAX · VTI/);
    assert.deepEqual(A.log.errors, []);
  });
  await step('a margin debit does not shrink the lines, and a total below zero still draws', async () => {
    for (const [path, unit] of [[marginPath, 2500], [underPath, 1000]]) {
      await page.locator('#holdings').click();
      await page.locator('[data-act="restart"]').click();
      await page.locator('input[data-in="saved"]').setInputFiles(path);
      await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 2, 'two rows');
      await page.locator('[data-act="look"]').click();
      await looked(page);
      await text(page.locator('#view-a .key'), new RegExp(`\\${usd(unit)} in one of these five companies`));
      const lines = await page.locator('#view-a path.th').count();
      assert.ok(lines > 0 && lines <= 1200, `${lines} lines`);
    }
    assert.deepEqual(A.log.errors, []);
  });
  await A.ctx.close();

  await step('the part of a fund its asset mix leaves out lands in Not yet sorted, matching the panel', async () => {
    const G = await open({ query: '?lib=/tests/fixtures/lib/', routes: [['**/tests/fixtures/lib/h/S1.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(S1gap) })]] });
    await G.page.locator('input[data-in="saved"]').setInputFiles(gapPath);
    await until(async () => (await G.page.locator('#view-holdings tr.hrow').count()) === 1, 'one row');
    await G.page.locator('[data-act="look"]').click();
    await looked(G.page);
    assert.equal(await G.page.locator('#view-a [data-d="unsorted"] .cbig').textContent(), kd(20000));
    assert.equal(await G.page.locator('#view-a [data-d="other"] .cbig').textContent(), kd(20000));
    await text(G.page.locator('#panel'), new RegExp(`Not yet sorted\\s*${pct(0.2).replace('.', '\\.')}`));
    const lines = await G.page.locator('#view-a path.th').count();   // $100 a line: about 1,000, with 200 to each of the two
    assert.ok(lines > 980 && lines < 1020, `${lines} lines`);
    assert.deepEqual(G.log.errors, []); assert.deepEqual(G.log.outside, []);
    await G.ctx.close();
  });

  // ----- the final review's fixes: captions that must be true -----
  const APART = '?lib=/tests/fixtures/lib-apart/';
  const loadHouse = async (O, path, rows) => {
    await O.page.locator('input[data-in="saved"]').setInputFiles(path);
    await until(async () => (await O.page.locator('#view-holdings tr.hrow').count()) === rows, `${rows} rows`);
    await O.page.locator('[data-act="look"]').click();
    await looked(O.page);
  };
  await step('two stock funds that share no companies: no overlap claimed in Part 1 Present, Part 2 or the panel', async () => {
    const O = await open({ query: APART });
    await loadHouse(O, apartPath, 3);
    const p = O.page;
    await text(p.locator('#panel'), /companies, opened up|companies/);
    assert.doesNotMatch(await p.locator('#panel').innerText(), /hold the same/, 'no pair row in the home panel');
    await goPart(p, 'b');
    await text(p.locator('#view-b h2'), /different companies/);
    assert.doesNotMatch(await p.locator('#view-b').innerText(), /much of the same stock/);
    await text(p.locator('#panel'), /different companies/);
    assert.doesNotMatch(await p.locator('#panel').innerText(), /same companies for/);
    assert.doesNotMatch(await p.locator('#view-b').innerText(), /Funds that hold the same companies/, 'the card label is neutral');
    assert.doesNotMatch(await p.locator('#panel').innerText(), /overlap most/, 'the panel label is neutral');
    await text(p.locator('#panel'), /The two funds with the most in common/);
    assert.match(await p.locator('#view-b .ovc').first().innerText(), /^0%/, 'the cards still show the true 0%');
    await p.locator('#present').click();
    await until(async () => (await p.locator('#rail button').count()) > 0, 'rail');
    const names = await p.locator('#rail button').allInnerTexts();
    assert.ok(!names.some(t => /BIGX and INTLX/.test(t)), `Part 1 has no pair step: ${names}`);
    await text(p.locator('#notes'), /hold different companies: none of what they hold is the same/);
    assert.doesNotMatch(await p.locator('#notes').innerText(), /0% of/);
    await p.keyboard.press('Escape');
    await p.setViewportSize({ width: 1720, height: 1440 });
    await p.screenshot({ path: join(SHOTS_DIR, 'final-fix-part2-near-zero.png') });
    await p.locator('#present').click();
    await until(async () => (await current(p)) === (await p.locator('#rail button').allInnerTexts()).indexOf('Overlap'), 'part 2 first step');
    await until(() => settled(p), 'settled');
    await p.waitForTimeout(900);
    await p.screenshot({ path: join(SHOTS_DIR, 'final-fix-present-near-zero.png') });
    await p.keyboard.press('Escape');
    assert.deepEqual(O.log.errors, []); assert.deepEqual(O.log.outside, []);
    await O.ctx.close();
  });

  const swapStep = async (path, re, shot) => {
    const O = await open({ query: APART });
    await loadHouse(O, path, 3);
    const p = O.page;
    await goPart(p, 'c');
    await until(async () => (await p.locator('#view-c rect.tile').count()) > 0, 'tiles');
    await p.locator('#present').click();
    await until(async () => (await p.locator('#rail button').count()) > 0, 'rail');
    const names = await p.locator('#rail button').allInnerTexts();
    assert.equal(names.length - names.indexOf('Everything'), 5, `Part 3 has all five steps: ${names}`);
    const first = names.indexOf('Everything');
    await until(async () => (await current(p)) === first, 'its first step');
    for (let i = 1; i < 5; i++) { await until(() => settled(p), 'settled'); await p.keyboard.press('PageDown'); }
    assert.equal(await current(p), first + 4);
    await text(p.locator('#notes'), re);
    await until(() => settled(p), 'settled');
    await p.waitForTimeout(700);
    if (shot) await p.screenshot({ path: join(SHOTS_DIR, shot) });
    const note = await p.locator('#notes').innerText();
    await p.keyboard.press('Escape');
    assert.deepEqual(O.log.errors, []); assert.deepEqual(O.log.outside, []);
    await O.ctx.close();
    return note;
  };
  await step('the mosaic contrast step runs in the browser: a sector fund inside the big fund is not said to go elsewhere', async () => {
    const note = await swapStep(sectPath, /^Swap in SECTX: only 20% of their weight is in common, though most of SECTX's stock is in companies BIGX also holds, in different amounts\.$/, 'final-fix-mosaic-contrast.png');
    assert.doesNotMatch(note, /does not hold/);
  });
  await step('the mosaic contrast step: a partner mostly outside the big fund says so', async () => {
    await swapStep(splitPath, /^Swap in SPLTX: only 12% of their weight is in common, and most of SPLTX's stock is in companies BIGX does not hold\.$/);
  });

  await step('the header carries the tool name in Newsreader 300, sentence case, behind a thin gold rule', async () => {
    const H = await open({ viewport: { width: 1720, height: 1440 } });
    const p = H.page;
    await p.locator('#tool-name').waitFor();
    const info = await p.evaluate(() => {
      // the shared A.A.I. header sizes the top row from its own unit (--hu), the hub's, not this page's rem
      const e = document.getElementById('tool-name'), c = getComputedStyle(e), b = document.querySelector('.brand'), hu = Math.min(24, Math.max(13, Math.min(innerWidth / 100, innerHeight * 1.36 / 100)));
      const order = [...document.querySelector('.top').children].map(x => x.id || x.className.split(' ')[0]).join(' ');
      return { order, text: e.textContent, family: c.fontFamily, weight: c.fontWeight, style: c.fontStyle, size: parseFloat(c.fontSize) / hu,
        tt: c.textTransform, rule: c.borderLeftWidth, ruleStyle: c.borderLeftStyle, ruleColor: c.borderLeftColor, gold: getComputedStyle(b).color, title: document.title };
    });
    assert.equal(info.text, 'Every dollar, traced');
    assert.match(info.family, /Newsreader/);
    assert.equal(info.weight, '300'); assert.equal(info.style, 'normal'); assert.equal(info.tt, 'none');
    assert.ok(Math.abs(info.size - 1.25) < 0.01, `1.25 of the header unit: ${info.size}`);
    assert.match(info.order, /^brand alltools tool-name/, 'seal and name, then All tools, then the tool name');
    assert.equal(info.ruleStyle, 'solid'); assert.ok(parseFloat(info.rule) <= 1.5, `thin: ${info.rule}`);
    assert.match(info.ruleColor, /^rgba\(220, 188, 124, 0\.45\)$/, 'the rule is the wordmark gold, softened as on the hub');
    assert.equal(info.title, 'Every dollar, traced · A.A.I. Research Intelligence');
    await p.locator('.top').screenshot({ path: join(SHOTS_DIR, 'final-fix-header.png') });
    assert.deepEqual(H.log.errors, []);
    await H.ctx.close();
  });

  await step('the figures panel scrolls at 911x512 so its last rows and source line can be read, on Part 1 and Costs', async () => {
    const S = await open({ viewport: { width: 911, height: 512 } });
    const p = S.page;
    await looked(p);
    const check = async (name, shot) => {
      await p.waitForTimeout(600);
      const r = await p.evaluate(async () => {
        const el = document.getElementById('panel'), kids = [...el.children].filter(k => k.getBoundingClientRect().height > 0);
        const oy = getComputedStyle(el).overflowY, over = el.scrollHeight > el.clientHeight + 1;
        el.scrollTop = el.scrollHeight;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const box = el.getBoundingClientRect(), last = kids[kids.length - 1]?.getBoundingClientRect();
        return { oy, over, lastBottom: last ? last.bottom : 0, panelBottom: box.bottom, n: kids.length };
      });
      assert.ok(r.n > 0, `${name}: panel has content`);
      if (r.over) {
        assert.ok(['auto', 'scroll'].includes(r.oy), `${name}: overflowing panel must scroll (${r.oy})`);
      }
      assert.ok(r.lastBottom <= r.panelBottom + 1, `${name}: the last row ends inside the panel (${r.lastBottom} vs ${r.panelBottom})`);
      await p.screenshot({ path: join(SHOTS_DIR, shot) });
      await p.evaluate(() => { document.getElementById('panel').scrollTop = 0; });
    };
    await goPart(p, 'a');
    await check('Part 1', 'final-fix-panel-part1-911x512.png');
    await p.locator('#tab-costs').click();
    await costsUp(p);
    await check('Costs', 'final-fix-panel-costs-911x512.png');
    assert.deepEqual(S.log.errors, []);
    await S.ctx.close();
  });

  await step('with reduced motion every step is instant', async () => {
    const R = await open({ reducedMotion: 'reduce', viewport: { width: 1366, height: 768 } });
    await looked(R.page);
    await R.page.locator('#present').click();
    for (let i = 1; i < 5; i++) { await R.page.keyboard.press('PageDown'); assert.equal(await current(R.page), i); }
    assert.deepEqual(R.log.errors, []); assert.deepEqual(R.log.outside, []);
    await R.ctx.close();
  });

  // The A.A.I. headline rule: a gold kicker over a plain Newsreader 300 statement; no italic or gold word inside a headline.
  await step('every headline is a kicker over a plain statement: no italic, em or gold word in any h2 or h3, the kicker gold at .15em tracking, Newsreader 300 below', async () => {
    const info = page => page.evaluate(() => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize), out = [];
      for (const h of document.querySelectorAll('h2, h3#drawer-h')) {
        if (!h.getClientRects().length || h.closest('.panel') || h.closest('[hidden]')) continue;
        const k = h.previousElementSibling, hc = getComputedStyle(h), kc = k && getComputedStyle(k), kb = k && getComputedStyle(k, '::before');
        out.push({ h: h.textContent, inner: h.querySelectorAll('i, em, b, strong, span').length, hStyle: hc.fontStyle, hFam: hc.fontFamily, hW: hc.fontWeight, hColor: hc.color, hSize: parseFloat(hc.fontSize) / rem,
          kicker: k && k.classList.contains('kicker') ? k.textContent : null, kFam: kc && kc.fontFamily, kW: kc && kc.fontWeight, kTT: kc && kc.textTransform, kStyle: kc && kc.fontStyle,
          kColor: kc && kc.color, kLS: kc && parseFloat(kc.letterSpacing) / parseFloat(kc.fontSize), kSize: kc && parseFloat(kc.fontSize) / rem, kStretch: kc && kc.fontStretch,
          rule: kb && parseFloat(kb.height), ruleBg: kb && kb.backgroundColor, ruleW: kb && parseFloat(kb.width) / rem, gold: getComputedStyle(h.closest('.sheet, .drawer') || document.body).getPropertyValue('--gold').trim(),
          after: !!k && k.nextElementSibling === h });
      }
      return out;
    });
    const rgb = hex => { const n = parseInt(hex.replace('#', ''), 16); return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`; };
    const check = (list, want) => {
      assert.ok(list.length >= 1, `a headline on ${want}`);
      for (const x of list) {
        assert.equal(x.inner, 0, `no emphasis element inside "${x.h}"`);
        assert.equal(x.hStyle, 'normal', `"${x.h}" not italic`);
        assert.match(x.hFam, /Newsreader/); assert.equal(x.hW, '300');
        assert.notEqual(x.hColor, rgb(x.gold), `"${x.h}" is not gold`);
        assert.ok(x.kicker && x.after, `"${x.h}" has its kicker right above it`);
        assert.match(x.kFam, /Archivo/); assert.equal(x.kW, '500'); assert.equal(x.kTT, 'uppercase'); assert.equal(x.kStyle, 'normal');
        assert.equal(x.kColor, rgb(x.gold), `the kicker for "${x.h}" is gold`);
        assert.ok(Math.abs(x.kLS - 0.15) < 0.005, `kicker tracking .15em: ${x.kLS}`);
        assert.equal(x.rule, 1.5, 'the short line is 1.5px'); assert.equal(x.ruleBg, rgb(x.gold), 'and gold');
      }
    };
    const H = await open({ viewport: { width: 1720, height: 1440 } });
    const hp = H.page;
    await looked(hp);
    const seen = [];
    for (const [id, kick, h2] of [['a', 'Follow the money', 'Every dollar, down to the companies underneath.'], ['b', 'Where funds overlap', 'The same companies, held through different funds.'], ['c', 'Pick and compare', 'Everything the household owns, one tile per company.']]) {
      if (id !== 'a') await goPart(hp, id);
      await hp.waitForTimeout(300);
      const list = await info(hp); check(list, `part ${id}`);
      assert.equal(list[0].kicker, kick); assert.equal(list[0].h, h2);
      assert.ok(list[0].hSize >= 3.4 && list[0].hSize <= 3.51, `statement about 3.5rem at 1720x1440: ${list[0].hSize}`);
      assert.ok(list[0].kSize >= 1.25 && list[0].kSize <= 1.31, `kicker about 1.3rem: ${list[0].kSize}`);
      assert.ok(Math.abs(list[0].ruleW - 3) < 0.05, `the line is about 3rem: ${list[0].ruleW}`);
      seen.push(id);
    }
    await hp.locator('#tab-costs').click(); await hp.waitForTimeout(400);
    { const list = await info(hp); check(list, 'Costs'); assert.equal(list[0].kicker, 'Costs'); assert.equal(list[0].h, 'What the funds cost each year.'); }
    await hp.locator('#tab-look').click();
    await hp.locator('#sources').click(); await hp.waitForTimeout(700);
    { const list = await info(hp); const d = list.find(x => /figures come from/.test(x.h)); assert.ok(d, 'the drawer headline'); check([d], 'the drawer'); assert.equal(d.kicker, 'Sources'); assert.equal(d.h, "Where each holding's figures come from."); }
    await hp.mouse.click(300, 700); await hp.waitForTimeout(500);
    // the figures panel: no gold word in the sentence, only numbers
    await goPart(hp, 'b');
    await text(hp.locator('#panel'), /The two funds that overlap most/);
    const gold = await hp.evaluate(() => [...document.querySelectorAll('#panel .say *')].map(e => ({ t: e.textContent, c: getComputedStyle(e).color, tag: e.tagName, cls: e.className, w: getComputedStyle(e).fontWeight })));
    assert.ok(gold.some(g => /^\d+%$/.test(g.t) && g.cls === 'n' && g.c === 'rgb(220, 188, 124)'), `the share is a gold number: ${JSON.stringify(gold)}`);
    assert.ok(!gold.some(g => g.tag === 'B' && g.c === 'rgb(220, 188, 124)'), 'no bold word in the panel is gold');
    await hp.locator('#holdings').click(); await hp.waitForTimeout(500);
    { const list = await info(hp); check(list, 'the holdings screen'); assert.equal(list[0].kicker, 'Holdings'); assert.equal(list[0].h, 'Check each holding, then look through.'); }
    await hp.screenshot({ path: join(SHOTS_DIR, 'headline-holdings.png') });
    assert.deepEqual(H.log.errors, []); assert.deepEqual(H.log.outside, []);
    await H.ctx.close();
  });
  await step('the headline kicker fits at 1366x768 and 911x512: nothing wider than the sheet, no headline pushed off it', async () => {
    for (const [w, h] of [[1366, 768], [911, 512]]) {
      const S = await open({ viewport: { width: w, height: h } });
      const sp = S.page; await looked(sp);
      for (const id of ['a', 'b', 'c']) {
        if (id !== 'a') await goPart(sp, id);
        await sp.waitForTimeout(350);
        const r = await sp.evaluate(() => { const sh = document.getElementById('sheet').getBoundingClientRect(), k = [...document.querySelectorAll('.sheet .kicker')].find(e => e.getClientRects().length), h = k.nextElementSibling, kb = k.getBoundingClientRect(), hb = h.getBoundingClientRect();
          return { kTop: kb.top - sh.top, hBottom: sh.bottom - hb.bottom, right: Math.max(kb.right, hb.right) - sh.right, ks: parseFloat(getComputedStyle(k).fontSize) / parseFloat(getComputedStyle(document.documentElement).fontSize) }; });
        assert.ok(r.kTop >= 0 && r.hBottom >= 0 && r.right <= 1, `${w}x${h} part ${id}: ${JSON.stringify(r)}`);
        assert.ok(r.ks >= 0.79, `${w}x${h}: kicker never below .8rem: ${r.ks}`);
      }
      assert.deepEqual(S.log.errors, []);
      await S.ctx.close();
    }
  });
  // ----- the Taxes & location tab -----
  const TAX_SHOTS = join(root, '.superpowers/sdd/2026-12-22-portfolio-taxes-location-plan/shots');
  const figHits = [];
  const figRoute = ['https://devanaire02.github.io/**', route => { figHits.push(route.request().url());
    return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(FIG) }); }];
  const taxesUp = page => until(async () => (await page.locator('#tab-taxes').getAttribute('aria-current')) === 'page'
    && (await page.locator('#view-t1 table.dragt').count()) > 0, 'the Taxes & location tab', 10000);
  const order = page => page.locator('#view-t1 tbody tr[data-id]').evaluateAll(rs => rs.map(r => r.dataset.id));
  const bigText = page => page.locator('#panel .big').innerText();
  const saved = page => page.evaluate(() => { try { return JSON.parse(localStorage.getItem('lt:bracket')); } catch { return null; } });
  const pressedSeg = page => page.locator('#view-t1 .ctl button[aria-pressed="true"]').evaluateAll(bs => bs.map(b => `${b.dataset.br ?? ''}${b.dataset.q ?? ''}${b.dataset.n ?? ''}`));
  const T = await open({ routes: [figRoute] });

  await step('Taxes & location: the tab opens with the sample household, the figures file\'s rates and the engine\'s figures', async () => {
    const page = T.page;
    await looked(page);
    assert.equal(await page.locator('#tab-taxes').isEnabled(), true);
    await page.locator('#tab-taxes').click();
    await taxesUp(page);
    const TOPX = TAX(BR.top);
    await until(async () => (await bigText(page)) === usd(TOPX.taxableUsd), `the big number ${usd(TOPX.taxableUsd)}`);
    assert.equal(await page.locator('#view-t1 .ratesline').innerText(), 'Federal rates for 2026, last verified Dec 19, 2026');
    assert.deepEqual(await order(page), ranked(TOPX.rows).map(r => r.id), 'ranked by tax drag, the holdings with no figure last');
    assert.deepEqual(await page.locator('#parts button').evaluateAll(bs => bs.map(b => b.dataset.part)), ['t1', 't2', 't3']);
    assert.deepEqual(await page.locator('#parts button span').allInnerTexts(), ['1', '2', '3'], 'parts are numbered as shown');
    assert.deepEqual(await page.locator('#parts button').evaluateAll(bs => bs.map(b => b.textContent)), ['1What taxes take', '2Same holdings, placed differently', '3If sold today']);
    assert.equal(await page.locator('#view-t1 tr.sh td.ty').first().innerText(), 'sheltered');
    assert.equal(await page.locator('#view-t1 tr.unk').count(), TOPX.rows.filter(r => r.drag == null).length);
    await text(page.locator('#foot'), /^Federal rates for 2026, last verified Dec 19, 2026\. Trailing yields from Tiingo/);
    await text(page.locator('#panel'), /The same drag, if taxed each year/);
    assert.match(await page.locator('#panel').innerText(), rx(usd(TOPX.sheltered.usd)));
    // what is left out is counted where it sits: the taxable total reconciles to the taxable value
    const L = leftOut(TOPX), taxableValue = sum(TAXABLE_HELD, x => x.value);
    assert.ok(L.taxable.unknown.count > 0 && L.taxable.unknown.count < TOPX.unknown.count, 'the fixture has holdings with no figure on both sides');
    assert.equal(TOPX.taxableBase + L.taxable.unknown.usd - L.taxable.debits.usd, taxableValue);
    assert.equal(await page.locator('#view-t1 tr.tot td.nt').innerText(), `${L.taxable.unknown.count} holdings, ${usd(L.taxable.unknown.usd)}, left out: no tax figures yet`);
    const notes = await page.locator('#panel .pnote').allInnerTexts();
    assert.deepEqual(notes, [...leftNotes(L.taxable, true), 'Nothing is owed on it each year inside them.', ...leftNotes(L.sheltered, true)]);
    assert.match(await page.locator('#panel .say').innerText(), rx(`of the ${usd(TOPX.taxableBase)} with tax figures in the Joint brokerage`));
    assert.deepEqual(await saved(page), null, 'nothing is saved until a switch is pressed');
  });

  await step('the bracket switches: 24% changes the big number and brings 15% and no 3.8% along, the order stays ranked, focus stays, the choice is remembered', async () => {
    const page = T.page;
    const before = await bigText(page);
    await page.locator('#view-t1 button[data-br="24"]').click();
    const X24 = TAX(BR[24]);
    await until(async () => (await bigText(page)) === usd(X24.taxableUsd), 'the big number at 24%');
    assert.notEqual(before, usd(X24.taxableUsd));
    assert.deepEqual(await pressedSeg(page), ['24', '0.15', '0']);
    assert.deepEqual(await order(page), ranked(X24.rows).map(r => r.id));
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.br), '24', 'the pressed switch keeps focus');
    assert.deepEqual(await saved(page), { br: '24', qual: 0.15, niit: false });
    // the 3.8% set by hand stays through other brackets
    await page.locator('#view-t1 button[data-n="1"]').click();
    await page.locator('#view-t1 button[data-br="35"]').click();
    await page.locator('#view-t1 button[data-br="24"]').click();
    await until(async () => (await bigText(page)) === usd(TAX(BR['24n']).taxableUsd), 'the big number at 24% with the 3.8%');
    assert.deepEqual(await pressedSeg(page), ['24', '0.15', '1']);
    // a pressed switch pressed again does nothing; a keyboard press works like a click
    await page.locator('#view-t1 button[data-br="top"]').focus();
    await page.keyboard.press('Enter');
    await until(async () => (await bigText(page)) === usd(TAX(BR.top).taxableUsd), 'back to the top bracket');
    await page.reload();
    await looked(page);
    await page.locator('#tab-taxes').click();
    await taxesUp(page);
    assert.deepEqual(await pressedSeg(page), ['top', '0.2', '1'], 'remembered across a reload');
    assert.deepEqual(T.log.errors, []);
  });

  await step('Present on Taxes & location: part 1\'s two steps, part 2\'s five, If sold today last; PageDown advances, the table quiet on step one', async () => {
    const page = T.page;
    await page.locator('#present').click();
    assert.deepEqual(await page.locator('#rail button').allInnerTexts(), ['What taxes take a year', 'Holding by holding', ...P2_BEATS, 'If sold today']);
    assert.equal(await current(page), 0);
    await text(page.locator('#notes'), rx(`about ${usd(TAX(BR.top).taxableUsd)} a year in federal tax`));
    { const L = leftOut(TAX(BR.top)); await text(page.locator('#notes'), rx(`of the ${usd(TAX(BR.top).taxableBase)} with tax figures. ${leftNotes(L.taxable, true).join(' ')}`)); }
    await until(async () => (await page.locator('#view-t1 .tx-table').evaluate(e => getComputedStyle(e).opacity)) === '0', 'the table to be quiet');
    await page.keyboard.press('PageDown');
    await until(() => settled(page), 'the step to settle');
    assert.equal(await current(page), 1);
    await until(async () => (await page.locator('#view-t1 .tx-table').evaluate(e => getComputedStyle(e).opacity)) === '1', 'the table to show');
    assert.equal(await page.locator('#view-t1 .tx-table').evaluate(e => e.classList.contains('drawn')), true, 'the bars drew');
    await text(page.locator('#notes'), /^Ranked by tax drag/);
    // clicks on the switches change nothing while presenting
    await page.locator('#view-t1 button[data-br="32"]').click();
    assert.deepEqual(await pressedSeg(page), ['top', '0.2', '1']);
    for (let i = 2; i <= 6; i++) { await page.keyboard.press('PageDown'); await until(() => settled(page), 'the step to settle'); assert.equal(await current(page), i); }
    assert.equal(await page.locator('#view-t2').isVisible(), true);
    await page.keyboard.press('PageDown');
    await until(() => settled(page), 'the step to settle');
    assert.equal(await current(page), 7);
    assert.equal(await page.locator('#view-t3').isVisible(), true);
    assert.equal(await page.locator('#parts button[data-part="t3"]').getAttribute('aria-current'), 'true');
    await text(page.locator('#panel'), /Illustrated federal tax on a sale today/);
    await page.keyboard.press('PageDown');
    assert.equal(await current(page), 7, 'the last step stays');
    // a step back from part 3 lands on part 2's last step, with part 2's whole panel
    await page.keyboard.press('PageUp'); await until(() => settled(page), 'settle');
    assert.equal(await current(page), 6);
    assert.equal(await page.locator('#view-t2').isVisible(), true);
    await text(page.locator('#panel .k'), /^Illustrated, a year$/);
    assert.equal(await page.locator('#panel .big').innerText().then(t => t.split('\n')[0].replace(/less.*/, '').trim()), usd(PLACE(BR.top).saved));
    assert.doesNotMatch(await page.locator('#panel').innerText(), /sale today/);
    assert.equal(await page.locator('#view-t2 .txp').getAttribute('class'), 'txp t2 k1 k2 k3 k4', 'the whole picture');
    for (let i = 5; i >= 1; i--) { await page.keyboard.press('PageUp'); await until(() => settled(page), 'settle'); }
    assert.equal(await page.locator('#view-t1').isVisible(), true);
    await text(page.locator('#panel .k'), /^Federal tax a year, taxable account$/);   // part 1's panel comes back with its table
    await page.keyboard.press('PageUp'); await until(() => settled(page), 'settle');
    assert.equal(await current(page), 0);
    await page.keyboard.press('F');
    assert.equal(await current(page), 1, 'Full view is the last step of the part shown');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.body.classList.contains('presenting')), false);
    // started from part 3, a step back brings part 2's panel
    await goPart(page, 't3');
    await page.locator('#present').click();
    assert.equal(await current(page), 7);
    await text(page.locator('#panel .k'), /sale today/);
    await page.keyboard.press('ArrowLeft'); await until(() => settled(page), 'settle');
    assert.equal(await current(page), 6);
    await text(page.locator('#panel .k'), /^Illustrated, a year$/);
    await page.keyboard.press('Escape');
    await goPart(page, 't1');
  });

  await step('part 2: the engine\'s figures in the panel; today\'s bar and the illustrated one keep each account\'s size; a split holding draws two threads', async () => {
    const page = T.page;
    await goPart(page, 't2');
    const P = PLACE(BR.top);
    assert.equal(P.nothing, null, 'the fixture household has something to place');
    await text(page.locator('#panel .k'), /^Illustrated, a year$/);
    assert.match(await page.locator('#panel .big').innerText(), rx(usd(P.saved)));
    assert.match(await page.locator('#panel .say').innerText(), rx(`${bpsText(P.savedBps)} basis points of the household’s ${usd(2300000)}`));
    assert.match(await page.locator('#panel .range').innerText(), /^That is below the range published research finds, about 0\.05% to 0\.30% a year \(5 to 30 basis points\)\.$/);
    assert.deepEqual(await page.locator('#panel .pair b').allInnerTexts(), [usd(P.today), usd(P.illustrated)]);
    await text(page.locator('#panel .src'), /^Each account keeps its size\. An illustration at the rates shown, not a forecast; a conversation for your advisor team and CPA\.$/);
    await text(page.locator('#view-t2 h2'), /^Where a holding sits changes the tax it carries\.$/);
    assert.equal(await page.locator('#view-t2 .kicker').innerText().then(t => t.toLowerCase()), 'same holdings, placed differently');
    // the bars: each account's outline is the same width above and below, and the blocks inside it fill it
    const bars = await page.evaluate(() => {
      const g = s => [...document.querySelectorAll(`#view-t2 .pic ${s} rect.ab-acct`)].map(r => +r.getAttribute('width'));
      const fill = s => [...document.querySelectorAll(`#view-t2 .pic ${s} rect.ab-acct`)].map(o => {
        const x0 = +o.getAttribute('x'), x1 = x0 + +o.getAttribute('width');
        return [...document.querySelectorAll(`#view-t2 .pic ${s} rect.ab-blk`)].filter(b => +b.getAttribute('x') >= x0 - 0.01 && +b.getAttribute('x') < x1 - 0.01)
          .reduce((t, b) => t + +b.getAttribute('width') + 1, 0) / (x1 - x0);
      });
      return { top: g('.bar-t'), bottom: g('g.ill'), fillT: fill('.bar-t'), fillB: fill('g.ill'),
        names: [...document.querySelectorAll('#view-t2 .pic .nm-t .ab-an')].map(t => t.textContent),
        mv: document.querySelector('#view-t2 .silk.mv').getAttribute('d').split('M').length - 1 };
    });
    assert.deepEqual(bars.top.map(Math.round), bars.bottom.map(Math.round), 'each account keeps its size');
    for (const f of [...bars.fillT, ...bars.fillB]) assert.ok(Math.abs(f - 1) < 0.01, `the blocks fill their account: ${f}`);
    assert.deepEqual(bars.names, ['Joint brokerage', 'Rollover IRA', 'Roth IRA', 'HSA']);
    assert.ok(bars.mv > 0, 'some dollars are placed in another account');
    const qqq = P.moves.find(m => m.id === 'h4');
    assert.deepEqual(qqq?.to.map(x => x.type), ['taxable', 'hsa'], 'QQQ is split between the brokerage and the HSA');
    const blocks = await page.locator('#view-t2 .pic g.ill rect.ab-blk title').allTextContents();
    assert.equal(blocks.filter(t => t.startsWith('QQQ ·')).length, 2, 'QQQ shows in two accounts, illustrated');
    assert.ok(blocks.some(t => /^VTI · \$40,000 in the Joint brokerage/.test(t)));
    const notes = await page.locator('#view-t2 .p2notes').innerText();
    // the holdings with no tax figures: counted with their dollars and named, as part 1 counts them
    const LA = leftAll(TAX(BR.top));
    assert.equal(LA.unknown.count, 7);
    assert.match(notes, rx(`Left out of the totals. ${leftNotes(LA, true).join(' ')} AGTHX, VXUS, VWIUX, DODGX, CHAT, VGT and AVUV stay where they are.`));
    assert.doesNotMatch(notes, /No tax figures for these holdings yet/, 'said once, with the dollars');
    assert.deepEqual(await page.locator('#panel .pnote').allInnerTexts(), leftNotes(LA, true), 'the panel says what its totals leave out');
    assert.match(notes, /At the top 37% bracket, 20% on qualified dividends and long-term gains, with the 3\.8% tax \(set in part 1\)\. Federal rates for 2026, last verified Dec 19, 2026\./);
    assert.equal(await page.locator('#view-t2 .gauge').evaluate(e => getComputedStyle(e).opacity), '1');
    await text(page.locator('#view-t2 .gauge'), /Published research: about 0\.05% to 0\.30% a year/);
    // the bracket chosen in part 1 carries to part 2
    await goPart(page, 't1');
    await page.locator('#view-t1 button[data-br="24"]').click();
    await goPart(page, 't2');
    const P24 = PLACE(BR[24]);
    await until(async () => (await page.locator('#panel .pair b').allInnerTexts()).join('|') === `${usd(P24.today)}|${usd(P24.illustrated)}`, 'part 2 at 24%');
    await goPart(page, 't1');
    await page.locator('#view-t1 button[data-br="top"]').click();
    assert.deepEqual(T.log.errors, []);
  });

  await step('part 2 in Present: five steps, each settling before the next; today\'s copper, then the threads, the illustration, the saving and the gauge', async () => {
    const page = T.page;
    await goPart(page, 't2');
    await page.locator('#present').click();
    assert.equal(await current(page), 2, 'Present starts at part 2\'s first step');
    const cls = () => page.locator('#view-t2 .txp').getAttribute('class');
    const op = sel => page.locator(sel).first().evaluate(e => getComputedStyle(e).opacity);
    assert.equal(await cls(), 'txp t2');
    await text(page.locator('#panel .k'), /^Today’s accounts$/);
    await text(page.locator('#notes'), /^Today’s accounts, each drawn at its size: the Joint brokerage, \$1,180,000, taxed each year/);
    assert.equal(await op('#view-t2 .pic g.ill'), '0', 'no illustrated bar yet');
    assert.equal(await op('#view-t2 .gauge'), '0', 'no gauge yet');
    assert.equal(await op('#view-t2 .p2notes .n-left'), '0', 'what the totals leave out waits for today\'s total');
    const P = PLACE(BR.top);
    const want = [
      ['txp t2 k1', /^Federal tax a year, today$/, rx(`The copper above each holding is its federal tax a year where it sits today: ${usd(P.today)} in all at the rates shown. ${leftNotes(leftAll(TAX(BR.top)), true).join(' ')}`)],
      ['txp t2 k1 k2', /^Federal tax a year, today$/, /^With the same holdings placed differently, the threads carry each holding’s dollars/],
      ['txp t2 k1 k2 k3', /^Federal tax a year, today$/, rx(`Illustrated, the same holdings carry ${usd(P.illustrated)} a year`)],
      ['txp t2 k1 k2 k3 k4', /^Illustrated, a year$/, rx(`That is ${usd(P.saved)} less a year`)],
    ];
    for (const [i, [c, k, say]] of want.entries()) {
      await page.keyboard.press('PageDown');
      assert.equal(await page.evaluate(() => document.body.classList.contains('busy')), true, 'the step is moving');
      await page.keyboard.press('PageDown');   // pressed again while it moves: waits, not skipped ahead
      assert.equal(await current(page), 3 + i, 'a key while a step moves is not taken');
      await until(() => settled(page), 'the step to settle', 8000);
      assert.equal(await cls(), c);
      await text(page.locator('#panel .k'), k);
      await text(page.locator('#notes'), say);
      if (i === 0) assert.equal(await op('#view-t2 .p2notes .n-left'), '1', 'with today\'s total, what it leaves out');
      if (i === 1) {   // the threads drew themselves
        const t = await page.evaluate(() => [...document.querySelectorAll('#view-t2 .cl rect')].map(r => getComputedStyle(r).transform));
        assert.ok(t.every(x => x === 'none' || x === 'matrix(1, 0, 0, 1, 0, 0)'), `the threads are drawn: ${t}`);
      }
      if (i < want.length - 1) { await page.keyboard.press('PageUp'); await until(() => settled(page), 'back'); await page.keyboard.press('PageDown'); await until(() => settled(page), 'forward again', 8000); assert.equal(await cls(), c); }
    }
    assert.equal(await op('#view-t2 .gauge'), '1');
    assert.equal(await op('#view-t2 .pic g.ill'), '1');
    // clicking the sheet changes nothing while presenting
    await page.locator('#view-t2 .pic').click({ position: { x: 20, y: 20 } });
    assert.equal(await current(page), 6);
    await page.keyboard.press('Escape');
    assert.equal(await cls(), 'txp t2 k1 k2 k3 k4', 'shown outside Present, the whole picture');
    await text(page.locator('#panel .k'), /^Illustrated, a year$/);
    await goPart(page, 't1');
  });

  await step('part 3: each taxable holding\'s gain, the tax on a sale at the rates shown, the years of drag; Short-term rides in the saved client file', async () => {
    const page = T.page;
    await goPart(page, 't3');
    const o = { ...BR.top }, G = GAINS(o);
    const gains = sum(G, g => Math.max(0, g.gain));
    assert.equal(G.length, TAXABLE_HELD.length, 'every taxable holding in the sample has a basis');
    await text(page.locator('#view-t3 h2'), rx(`The taxable holdings carry ${usd(gains)} of gains.`));
    await until(async () => (await bigText(page)) === usd(sum(G, g => g.taxIfSold)), 'the sale tax in the panel');
    assert.deepEqual(await page.locator('#view-t3 tbody tr[data-id]').evaluateAll(rs => rs.map(r => r.dataset.id)), [...G].sort((a, b) => b.gain - a.gain).map(g => g.id));
    const voo = G.find(g => g.id === 'h1');
    assert.match(await page.locator('#view-t3 tr[data-id="h1"] td.tx').innerText(), rx(usd(voo.taxIfSold)));
    if (voo.years) assert.match(await page.locator('#view-t3 tr[data-id="h1"] td.yy').innerText(), rx(String(Math.round(voo.years))));
    await page.locator('#view-t3 tr[data-id="h1"] button[data-term="short"]').click();
    const h2 = structuredClone(SAMPLE); h2.holdings.find(x => x.id === 'h1').term = 'short';
    const G2 = GAINS(o, h2);
    await until(async () => (await bigText(page)) === usd(sum(G2, g => g.taxIfSold)), 'the sale tax with VOO short-term');
    assert.match(await page.locator('#view-t3 tr[data-id="h1"] td.tx').innerText(), /at 40\.8%/);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.term), 'short');
    await page.locator('#holdings').click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-act="save"]').click()]);
    const file = JSON.parse(await readFile(await dl.path(), 'utf8'));
    const h1 = file.holdings.find(x => x.id === 'h1');
    assert.equal(h1.term, 'short'); assert.equal(h1.basis, 182000);
    assert.equal(file.holdings.find(x => x.id === 'h2').basis, 151000);
  });

  await step('the cost basis field: taxable accounts only, an edit shows on the Taxes tab, a bad entry is not read', async () => {
    const page = T.page;
    assert.equal(await page.locator('#view-holdings label.bas:not([hidden])').count(), TAXABLE_HELD.length);
    const field = id => page.locator(`#view-holdings tr[data-id="${id}"] input[data-act="basis"]`);
    assert.equal(await field('h1').inputValue(), '182,000');
    await field('h1').fill('$250k'); await field('h1').press('Tab');
    assert.equal(await field('h1').inputValue(), '250,000');
    await field('h2').fill('lots'); await field('h2').press('Tab');
    assert.equal(await field('h2').getAttribute('aria-invalid'), 'true');
    // an account switched away from taxable hides its fields, and back again shows them
    const type = page.locator('#view-holdings select[data-act="type"][data-acct="a1"]');
    await type.selectOption('roth');
    assert.equal(await page.locator('#view-holdings label.bas:not([hidden])').count(), 0);
    await type.selectOption('taxable');
    assert.equal(await page.locator('#view-holdings label.bas:not([hidden])').count(), TAXABLE_HELD.length);
    await page.locator('#tab-taxes').click();
    await taxesUp(page);
    await goPart(page, 't3');
    await text(page.locator('#view-t3 tr[data-id="h1"] td.gn'), rx(usd(310000 - 250000)));
    await text(page.locator('#view-t3 tr[data-id="h1"] td.tx'), /at 40\.8%/);   // still short-term: the switch stayed with the holding
    await text(page.locator('#view-t3 tr[data-id="h2"] td.gn'), rx(usd(240000 - 151000)));   // the bad entry kept the basis it had
    assert.deepEqual(T.log.errors, []);
  });

  await step('the figures request goes only to devanaire02.github.io, for the figures file, once per visit; no other outside request, no errors', async () => {
    assert.ok(figHits.length >= 1, 'the figures file was asked for');
    for (const u of figHits) { const x = new URL(u); assert.equal(x.hostname, 'devanaire02.github.io'); assert.equal(x.pathname, '/figures/limits.json'); }
    assert.equal(figHits.length, 2, 'once before the reload and once after it');
    assert.deepEqual(T.log.outside, []); assert.deepEqual(T.log.errors, []); assert.deepEqual(T.log.bad, []);
    await T.ctx.close();
  });

  await step('a debit is counted on its own, and the left-out notes sit with their accounts', async () => {
    const dPath = await file('debit-tax.json', { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }, { id: 'a2', name: 'Roth', type: 'roth' }],
      holdings: [holdRow('h1', 'VOO', 300000), holdRow('h2', 'AGTHX', 100000), cashRow('h3', -50000), { ...holdRow('h4', 'AVUV', 80000), acct: 'a2' }, { ...holdRow('h5', 'BND', 200000), acct: 'a2' }] });
    const D = await open({ query: '?lib=/tests/fixtures/lib/', routes: [figRoute] });
    const dp = D.page;
    await dp.locator('input[data-in="saved"]').setInputFiles(dPath);
    await until(async () => (await dp.locator('#view-holdings tr.hrow').count()) === 5, 'five rows');
    await until(async () => await dp.locator('[data-act="look"]').isEnabled(), 'the button');
    await dp.locator('[data-act="look"]').click();
    await looked(dp);
    await dp.locator('#tab-taxes').click();
    await taxesUp(dp);
    assert.equal(await dp.locator('#view-t1 tr.tot td.nt').innerText(), '1 holding, $100,000, left out: no tax figures yet; 1 debit or pending amount, $50,000, left out: no tax on it');
    await until(async () => (await dp.locator('#panel .pnote').count()) > 0, 'the panel notes');
    assert.deepEqual(await dp.locator('#panel .pnote').allInnerTexts(), ['1 holding, $100,000, has no tax figures yet and is left out.',
      '1 debit or pending amount, $50,000, is left out: no tax on it.', 'Nothing is owed on it each year inside them.', '1 holding, $80,000, has no tax figures yet and is left out.']);
    assert.match(await dp.locator('#view-t1 tr[data-id="h3"]').innerText(), /A debit or pending amount; no tax on it\./);
    assert.match(await dp.locator('#panel .say').innerText(), /of the \$300,000 with tax figures in the Joint/);
    assert.deepEqual(D.log.errors, []);
    await D.ctx.close();
  });

  await step('with the figures request aborted, the page shows the built-in year and date, and the same figures', async () => {
    const asked = [];
    const A2 = await open({ routes: [['https://devanaire02.github.io/**', r => { asked.push(r.request().url()); return r.abort(); }]] });
    await looked(A2.page);
    await A2.page.locator('#tab-taxes').click();
    await taxesUp(A2.page);
    assert.equal(RATES_OWN.from, 'builtin');
    const line = `Federal rates for ${RATES_OWN.year}, last verified Dec 22, 2026`;
    assert.equal(await A2.page.locator('#view-t1 .ratesline').innerText(), line);
    await text(A2.page.locator('#foot'), rx(line));
    await text(A2.page.locator('#panel .src'), /IRC §1\(j\)/);
    await until(async () => (await bigText(A2.page)) === usd(TAX(BR.top, SAMPLE, RATES_OWN).taxableUsd), 'the big number with the built-in rates');
    assert.equal(asked.length, 1);
    assert.deepEqual(A2.log.errors, []); assert.deepEqual(A2.log.outside, []);
    await A2.ctx.close();
  });

  await step('Taxes & location headlines: a gold kicker over a plain statement; no i or em in any h2 or h3, bold only in Newsreader 500', async () => {
    const H = await open({ routes: [figRoute] });
    await looked(H.page);
    await H.page.locator('#tab-taxes').click();
    await taxesUp(H.page);
    for (const id of ['t1', 't2', 't3']) {
      if (id !== 't1') await goPart(H.page, id);
      await H.page.waitForTimeout(300);
      const r = await H.page.evaluate(() => [...document.querySelectorAll('h2, h3')].filter(h => h.getClientRects().length).map(h => ({
        t: h.textContent, ie: h.querySelectorAll('i, em').length, italic: [h, ...h.querySelectorAll('*')].some(e => getComputedStyle(e).fontStyle === 'italic'),
        b: [...h.querySelectorAll('b')].map(b => getComputedStyle(b).fontWeight), color: [...h.querySelectorAll('b')].map(b => getComputedStyle(b).color),
        ink: getComputedStyle(h).color, k: h.previousElementSibling?.className })));
      assert.ok(r.length >= 2, `${id}: headings found`);
      for (const x of r) {
        assert.equal(x.ie, 0, `${id}: no i or em in "${x.t}"`); assert.equal(x.italic, false, `${id}: no italic in "${x.t}"`);
        for (const [i, w] of x.b.entries()) { assert.equal(w, '500', `${id}: bold is Newsreader 500 in "${x.t}"`); assert.equal(x.color[i], x.ink, 'a bold word is never gold'); }
      }
      const h2 = r.find(x => x.k === 'kicker');
      assert.ok(h2, `${id}: the statement has its kicker right above it`);
    }
    assert.deepEqual(H.log.errors, []);
    await H.ctx.close();
  });

  await step('Print after the tab is opened: Taxes & location pages follow Costs, bars drawn, no switch that looks pressable', async () => {
    const P = await open({ routes: [figRoute], init: stubPrint });
    await looked(P.page);
    await P.page.locator('#tab-taxes').click();
    await taxesUp(P.page);
    await printOut(P.page);
    assert.deepEqual(await P.page.locator('#pp > section').evaluateAll(ss => ss.map(s => s.dataset.sec)), PAGES);
    await P.page.emulateMedia({ media: 'print' });
    await P.page.waitForTimeout(150);
    const info = await P.page.evaluate(() => {
      const s1 = document.querySelector('#pp > section[data-sec="t1"]'), s3 = document.querySelector('#pp > section[data-sec="t3"]');
      const shown = b => [...b.querySelectorAll('.ctl button, .term button')].filter(x => getComputedStyle(x).display !== 'none').map(x => x.getAttribute('aria-pressed'));
      return { rows: s1.querySelectorAll('.dragt tbody tr[data-id]').length, bar: getComputedStyle(s1.querySelector('.dgb i')).transform, vbar: getComputedStyle(s3.querySelector('.vbar')).transform,
        shown: [...shown(s1), ...shown(s3)], heads: [s1, s3].map(s => s.querySelector('thead').innerText), foot: s1.querySelector('tfoot').innerText };
    });
    assert.equal(info.rows, SAMPLE.holdings.length);
    assert.equal(info.bar, 'none'); assert.equal(info.vbar, 'none');
    assert.ok(info.shown.every(p => p === 'true'), `only the chosen switches print: ${info.shown}`);
    assert.ok(info.heads.every(h => /Taxes & location/.test(h)), info.heads.join(' | '));
    assert.match(info.foot, /Federal rates for 2026/);
    // part 2's page: its own page (not one that runs on), the whole picture drawn inside it, gauge and all
    const p2 = await P.page.evaluate(() => {
      const s2 = document.querySelector('#pp > section[data-sec="t2"]'), pic = s2.querySelector('.pic').getBoundingClientRect(), body = s2.querySelector('.pp-pic').getBoundingClientRect();
      return { flow: s2.classList.contains('flow'), cls: s2.querySelector('.txp').className, paths: s2.querySelectorAll('.silk').length, blocks: s2.querySelectorAll('.ab-blk').length,
        gauge: getComputedStyle(s2.querySelector('.gauge')).opacity, ill: getComputedStyle(s2.querySelector('.pic g.ill')).opacity,
        inside: pic.width > 100 && pic.height > 100 && pic.right <= body.right + 1 && pic.bottom <= body.bottom + 1, head: s2.querySelector('thead').innerText };
    });
    assert.equal(p2.flow, false); assert.equal(p2.cls, 'txp t2 k1 k2 k3 k4');
    assert.equal(p2.paths, 2); assert.ok(p2.blocks > SAMPLE.holdings.length, 'both bars drawn');
    assert.equal(p2.gauge, '1'); assert.equal(p2.ill, '1'); assert.ok(p2.inside, 'the picture sits inside its page');
    assert.match(p2.head, /Taxes & location · Same holdings, placed differently/);
    await P.page.emulateMedia({ media: 'screen' });
    assert.deepEqual(P.log.errors, []); assert.deepEqual(P.log.outside, []);
    await P.ctx.close();
  });

  // The figures file answered only once a test lets it go, so the page is caught while its tax figures are on their way.
  const heldFig = () => {
    let release;
    const gate = new Promise(r => { release = r; });
    return { release, route: ['https://devanaire02.github.io/**', async route => { await gate;
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(FIG) }); }] };
  };
  const secs = page => page.locator('#pp > section').evaluateAll(ss => ss.map(s => s.dataset.sec));

  await step('Print pressed before Taxes & location was ever opened waits for its figures, then prints every page', async () => {
    const hold = heldFig();
    const P = await open({ routes: [hold.route], init: stubPrint });
    const page = P.page;
    await looked(page);
    assert.equal(await page.locator('#tab-taxes').getAttribute('aria-current'), null, 'the Taxes & location tab was never opened');
    await page.locator('#print').click();
    await until(async () => (await page.locator('#print').getAttribute('aria-busy')) === 'true', 'Print waiting for the tax figures');
    assert.equal(await page.locator('#print').isDisabled(), true);
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.__printed), 0, 'nothing printed while the figures are on their way');
    hold.release();
    await until(async () => (await page.evaluate(() => window.__printed)) === 1, 'the print, once they are in');
    assert.deepEqual(await secs(page), PAGES);
    assert.equal(await page.locator('#print').isEnabled(), true);
    assert.equal(await page.locator('#print').getAttribute('aria-busy'), null);
    assert.equal(await page.locator('#tab-look').getAttribute('aria-current'), 'page', 'the screen stays on the Look-through tab');
    // the pages are drawn whole, from the same figures the tab would show
    const info = await page.evaluate(() => {
      const s1 = document.querySelector('#pp > section[data-sec="t1"]'), s2 = document.querySelector('#pp > section[data-sec="t2"]');
      return { rows: s1.querySelectorAll('.dragt tbody tr[data-id]').length, big: s1.querySelector('.pp-panel .big')?.textContent ?? '', blocks: s2.querySelectorAll('.ab-blk').length,
        cls: s2.querySelector('.txp').className, foot: s1.querySelector('tfoot .srcline').textContent };
    });
    assert.equal(info.rows, SAMPLE.holdings.length);
    assert.match(info.big, rx(usd(TAX(BR.top).taxableUsd)));
    assert.ok(info.blocks > SAMPLE.holdings.length, 'part 2\'s bars drawn');
    assert.equal(info.cls, 'txp t2 k1 k2 k3 k4');
    assert.match(info.foot, /^Federal rates for 2026, last verified Dec 19, 2026\./);
    assert.deepEqual(P.log.errors, []); assert.deepEqual(P.log.outside, []);
    await P.ctx.close();
  });

  await step('Taxes & location while its figures are on their way: the tab, its footer and its Sources drawer say so; the browser\'s own Print puts one line in place of its pages; then all of it fills in', async () => {
    const hold = heldFig();
    const P = await open({ routes: [hold.route], init: stubPrint });
    const page = P.page;
    await looked(page);
    // the browser's own Print command cannot wait: one line stands in for the Taxes & location pages
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    assert.deepEqual(await secs(page), [...PAGES.slice(0, 7), 'tx']);
    assert.equal(await page.locator('#pp > section[data-sec="tx"] .pp-note').textContent(), taxLeftOut(false));
    assert.match(await page.locator('#pp > section[data-sec="tx"] thead').textContent(), /Taxes & location/);
    // the tab, waiting
    await page.locator('#tab-taxes').click();
    await text(page.locator('#view-taxes .tx-wait'), /^The tax figures are still being read\.$/);
    await text(page.locator('#panel'), /The tax figures are still being read\./);
    await text(page.locator('#foot .srcline'), /^The tax figures are still being read\./);
    assert.equal(await page.locator('#parts').isHidden(), true);
    assert.equal(await page.locator('#present').isHidden(), true);
    // its Sources drawer is the Taxes & location one, saying so: never the Look-through drawer
    await page.locator('#sources').click();
    const d = page.locator('#drawer');
    await d.waitFor({ state: 'visible' });
    await text(d.locator('#drawer-h'), /^Where each holding's tax figures come from\.$/);
    assert.equal((await d.locator('.dr-body').innerText()).trim(), 'The tax figures are still being read.');
    assert.equal(await d.locator('table').count(), 0);
    // the figures come in: the tab draws, and the drawer left open shows each holding's tax source
    hold.release();
    await taxesUp(page);
    await until(async () => (await d.locator('table.srcs.tx tbody tr.hold').count()) === SAMPLE.holdings.length, 'the drawer filled in');
    assert.deepEqual(await d.locator('.dr-note').allInnerTexts().then(n => n.slice(0, 3)), taxNotes({ sale: true }).slice(0, 3));
    await text(page.locator('#foot'), /^Federal rates for 2026, last verified Dec 19, 2026\./);
    await page.keyboard.press('Escape');
    await d.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'sources', 'focus goes back to the Sources button drawn since');
    // and the browser's own Print now has every page
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    assert.deepEqual(await secs(page), PAGES);
    assert.deepEqual(P.log.errors, []); assert.deepEqual(P.log.outside, []);
    await P.ctx.close();
  });

  await step('part 2 on paper: the sentence under the headline stays, every Roth IRA and HSA block carries its ticker, nothing overlaps, the figures fit their column', async () => {
    const P = await open({ routes: [figRoute], init: stubPrint });
    await looked(P.page);
    await P.page.locator('#tab-taxes').click();
    await taxesUp(P.page);
    await printOut(P.page);
    await P.page.emulateMedia({ media: 'print' });
    await P.page.waitForTimeout(150);
    const r = await P.page.evaluate(() => {
      const s2 = document.querySelector('#pp > section[data-sec="t2"]'), lead = s2.querySelector('.t2 > header .lead');
      const pic = s2.querySelector('.pic').getBoundingClientRect(), lr = lead.getBoundingClientRect(), body = s2.querySelector('.pp-body').getBoundingClientRect();
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const sheltered = [...s2.querySelectorAll('.pic g.bar-t rect.ab-blk')].map(b => b.querySelector('title').textContent)
        .filter(t => / in the (Roth IRA|HSA) · /.test(t)).map(t => t.split(' · ')[0]);
      const widths = Object.fromEntries([...s2.querySelectorAll('.pic g.bar-t rect.ab-blk')].map(b => [b.querySelector('title').textContent.split(' · ')[0], b.getBoundingClientRect().width]));
      const tickers = [...s2.querySelectorAll('.pic g.bar-t text.ab-tk')].map(t => t.textContent);
      const boxes = [...s2.querySelectorAll('.pic text')].filter(t => t.textContent).map(t => ({ t: t.textContent, r: t.getBoundingClientRect() })), overlaps = [];
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i].r, b = boxes[j].r;
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlaps.push(`${boxes[i].t} / ${boxes[j].t}`);
      }
      const panel = s2.querySelector('.pp-panel');
      const spill = [...panel.querySelectorAll('*')].filter(e => e.getBoundingClientRect().right > panel.getBoundingClientRect().right + 1).map(e => e.textContent.slice(0, 30));
      return { lead: getComputedStyle(lead).display, leadText: lead.textContent, leadSize: parseFloat(getComputedStyle(lead).fontSize) / rem, above: lr.bottom <= pic.top,
        inPage: pic.bottom <= body.bottom + 1, rem, sheltered, widths, tickers, overlaps, spill, tall: panel.scrollHeight - panel.clientHeight, labels: window.__copperLabels(s2) };
    });
    assert.equal(r.rem, 13);
    assert.equal(r.lead, 'block', 'the sentence under the headline prints');
    assert.match(r.leadText, /^With the same holdings placed differently, each account keeps its size/);
    assert.ok(r.above && r.inPage && r.leadSize >= 0.95, `the sentence above the picture, the picture inside its page: ${JSON.stringify({ above: r.above, inPage: r.inPage, leadSize: r.leadSize })}`);
    const want = SAMPLE.holdings.filter(x => ['roth', 'hsa'].includes(SAMPLE.accounts.find(a => a.id === x.acct).type)).map(x => x.sym);
    assert.deepEqual([...r.sheltered].sort(), [...want].sort(), 'each Roth IRA and HSA holding is a block of today\'s bar');
    for (const t of want) {
      assert.ok(r.tickers.includes(t), `${t} carries its ticker on paper: ${r.tickers.join(', ')}`);
      assert.ok(r.widths[t] + 1 >= 0.8 * r.rem, `${t}'s block is at least .8rem wide: ${r.widths[t]}px`);
    }
    assert.deepEqual(r.overlaps, [], 'no labels on top of each other');
    copperLabelled(r.labels, 'on paper');
    assert.ok(r.labels.coppers.some(c => c.id === SAMPLE.holdings.find(x => x.sym === 'QQQ').id && c.side === 'today' && c.label),
      'QQQ, a block narrower than its dollars, carries them on paper');
    assert.deepEqual(r.spill, [], 'nothing in the figures column runs past it');
    assert.ok(r.tall <= 1, `the figures fit their column: ${r.tall}px over`);
    await P.page.emulateMedia({ media: 'screen' });
    assert.deepEqual(P.log.errors, []); assert.deepEqual(P.log.outside, []);
    await P.ctx.close();
  });

  await step('print never shows a control that does nothing on paper: in the Taxes pages only the chosen switches, as a summary', async () => {
    const P = await open({ routes: [figRoute], init: stubPrint });
    await looked(P.page);
    await P.page.locator('#tab-taxes').click();
    await taxesUp(P.page);
    await printOut(P.page);
    await P.page.emulateMedia({ media: 'print' });
    await P.page.waitForTimeout(150);
    const shown = await P.page.evaluate(() => [...document.querySelectorAll('#pp > section[data-sec^="t"]')].flatMap(s => [...s.querySelectorAll('button, input, select, textarea, [role="button"], a[href]')]
      .filter(x => getComputedStyle(x).display !== 'none' && x.getClientRects().length).map(x => `${s.dataset.sec}:${x.closest('.ctl, .term') ? 'switch' : x.tagName}:${x.getAttribute('aria-pressed')}`)));
    assert.ok(shown.length > 0 && shown.every(x => /:switch:true$/.test(x)), shown.join(', '));
    assert.equal(shown.filter(x => x.startsWith('t2:')).length, 0, 'part 2\'s page has no controls at all');
    await P.page.emulateMedia({ media: 'screen' });
    await P.ctx.close();
  });

  await step('with no cost basis, print has no If sold today page, and the Sources drawer leaves out the holding-period note', async () => {
    const nb = { accounts: SAMPLE.accounts, holdings: SAMPLE.holdings.map(x => ({ ...x, basis: null })) };
    const nbPath = await file('no-basis.json', nb);
    const N = await open({ query: '?lib=/tests/fixtures/lib/', routes: [figRoute], init: stubPrint });
    const np = N.page;
    await np.locator('input[data-in="saved"]').setInputFiles(nbPath);
    await until(async () => (await np.locator('#view-holdings tr.hrow').count()) === SAMPLE.holdings.length, 'every row');
    await until(async () => await np.locator('[data-act="look"]').isEnabled(), 'the button');
    await np.locator('[data-act="look"]').click();
    await looked(np);
    await np.locator('#tab-taxes').click();
    await taxesUp(np);
    assert.deepEqual(await np.locator('#parts button').evaluateAll(bs => bs.map(b => b.dataset.part)), ['t1', 't2']);
    await printOut(np);
    assert.deepEqual(await np.locator('#pp > section').evaluateAll(ss => ss.map(s => s.dataset.sec)), PAGES.slice(0, -1));
    await np.locator('#sources').click();
    const d = np.locator('#drawer');
    await d.waitFor({ state: 'visible' });
    const notes = await d.locator('.dr-note').allInnerTexts();
    assert.equal(notes.some(n => /purchase dates/.test(n)), false, notes.join(' | '));
    assert.ok(taxNotes().every(n => notes.includes(n)), 'the other notes are all there');
    await np.keyboard.press('Escape');
    await d.waitFor({ state: 'hidden' });
    assert.deepEqual(N.log.errors, []);
    await N.ctx.close();
  });

  await step('the Sources drawer on the Taxes tab: each holding\'s tax source and date, the notes, the rates file; it closes on a click outside it', async () => {
    const D = await open({ routes: [figRoute] });
    const dp = D.page;
    await looked(dp);
    await dp.locator('#tab-taxes').click();
    await taxesUp(dp);
    await text(dp.locator('#foot'), /^Federal rates for 2026, last verified Dec 19, 2026\. Trailing yields from Tiingo/);
    await dp.locator('#sources').click();
    const d = dp.locator('#drawer');
    await d.waitFor({ state: 'visible' });
    await text(d.locator('#drawer-h'), /^Where each holding's tax figures come from\.$/);
    assert.deepEqual(await d.locator('thead th').allInnerTexts(), ['Holding', 'Account', 'Figures', 'Tax source and date']);
    const X = TAX(BR.top), rows = await d.locator('tbody tr.hold').evaluateAll(rs => rs.map(r => ({ id: r.dataset.id, cells: [...r.cells].map(c => c.innerText.trim()),
      src: r.querySelector('.so').firstChild?.textContent ?? '', small: r.querySelector('.so small')?.textContent ?? '', href: r.querySelector('.so a')?.getAttribute('href') ?? null })));
    assert.deepEqual(rows.map(r => r.id), X.rows.map(r => r.id), 'every holding, in the household\'s order');
    const label = { distributions: 'Distributions', reported: 'Reported', estimate: 'Estimate' };
    for (const [i, row] of X.rows.entries()) {
      const want = taxSource(row, TIN.tax.get(res.get(row.id)?.cls) ?? null, TIN.stand), got = rows[i];
      assert.equal(got.src, want.what, `${row.sym}: its source`);
      assert.equal(got.small, want.detail, `${row.sym}: its date line`);
      assert.equal(got.href, want.link, `${row.sym}: its link`);
      assert.equal(got.cells[2], want.src ? label[want.src] : '—', `${row.sym}: the figures it rests on`);
      assert.equal(got.cells[1], row.acct, `${row.sym}: its account`);
      if (row.drag == null) assert.equal(got.src, row.note || 'No tax figures for this holding yet.', `${row.sym}: no figure says so`);
    }
    // the kinds there are in the sample, each worded as it should read
    const by = id => rows.find(r => r.id === id), sym = s => SAMPLE.holdings.find(x => x.sym === s).id;
    assert.equal(by(sym('VOO')).src, 'Vanguard’s 2025 tax figures');
    assert.equal(by(sym('VOO')).href, 'https://advisors.vanguard.com/content/dam/fas/pdfs/sample-2025.pdf');
    assert.equal(by(sym('VOO')).small, 'Trailing yield as of Dec 18, 2026');
    assert.ok(rows.some(r => /^The fund company’s 2025 tax figures$/.test(r.src)), 'a family not named on the page reads as the fund company');
    assert.equal(by(sym('QQQ')).src, 'Prospectus filed Jan 30, 2026');
    assert.equal(by(sym('QQQ')).small, 'Its 10-year tax cost, adjusted to the rates shown');
    assert.ok(rows.some(r => /^Stand-in funds?: /.test(r.src)), 'an estimate names its stand-in funds');
    assert.ok(rows.some(r => r.src === 'No tax figures for this holding yet.' && r.cells[2] === '—'), 'a holding with no figure says so');
    const hrefs = await d.locator('a').evaluateAll(as => as.map(a => a.getAttribute('href')));
    assert.ok(hrefs.every(h => h.startsWith('https://')), hrefs.join(', '));
    // the notes, the rates file and its date, the footer line without its rates sentence
    const notes = await d.locator('.dr-note').allInnerTexts();
    assert.deepEqual(notes.slice(0, taxNotes({ sale: true }).length), taxNotes({ sale: true }));
    const rates = notes.find(n => n.startsWith('Federal rates for 2026 from the shared figures file'));
    assert.match(rates, /last verified Dec 19, 2026: IRC sections as filed \(test figures\)\.$/);
    assert.equal(await d.locator(`.dr-note a[href="${FIGURES}"]`).count(), 1, 'the figures file is linked');
    assert.match(notes.at(-1), /^Trailing yields from Tiingo \(Dec 17, 2026 to Dec 18, 2026\);/);
    assert.doesNotMatch(await d.innerText(), /\b(sell|should|need)\b/i);
    // a click outside it closes it, with a real mouse; Esc too; another tab too
    const box = await d.boundingBox();
    await dp.mouse.click(Math.max(20, box.x - 300), box.y + 200);
    await d.waitFor({ state: 'hidden' });
    await dp.locator('#sources').click();
    await d.waitFor({ state: 'visible' });
    await dp.keyboard.press('Escape');
    await d.waitFor({ state: 'hidden' });
    await dp.locator('#sources').click();
    await d.waitFor({ state: 'visible' });
    await dp.locator('#tab-look').click();
    await d.waitFor({ state: 'hidden' });
    // the Look-through tab's drawer is the same as before
    await dp.locator('#sources').click();
    await d.waitFor({ state: 'visible' });
    await text(d.locator('#drawer-h'), /^Where each holding's figures come from\.$/);
    assert.equal(await d.locator('thead th').first().innerText(), 'Holding');
    assert.equal(await d.locator('table.srcs.tx').count(), 0);
    await dp.keyboard.press('Escape');
    await d.waitFor({ state: 'hidden' });
    assert.deepEqual(D.log.errors, []); assert.deepEqual(D.log.outside, []);
    await D.ctx.close();
  });

  await step('Taxes & location at every window size: tables and part 2\'s picture inside the sheet, threads on it, no labels on top of each other, nothing wider than the window', async () => {
    for (const [w, h] of [[1720, 1440], [1920, 1080], [1366, 768], [1147, 960], [1280, 720], [911, 512]]) {
      const S = await open({ viewport: { width: w, height: h }, routes: [figRoute] });
      await looked(S.page);
      await S.page.locator('#tab-taxes').click();
      await taxesUp(S.page);
      for (const id of ['t1', 't2', 't3']) {
        if (id !== 't1') await goPart(S.page, id);
        await S.page.waitForTimeout(400);
        const r = await S.page.evaluate(id => {
          const sh = document.getElementById('sheet').getBoundingClientRect(), blk = document.querySelector(`#view-${id} .tx-table, #view-${id} .p3, #view-${id} .pic`);
          const t = (blk.querySelector('table') || blk).getBoundingClientRect(), top = document.querySelector('.top').getBoundingClientRect();
          return { over: t.right - sh.right, left: sh.left - t.left, side: blk.scrollWidth - blk.clientWidth, page: document.documentElement.scrollWidth - innerWidth, top: top.right - innerWidth };
        }, id);
        assert.ok(r.over <= 1 && r.left <= 1 && r.side <= 1, `${w}x${h} ${id}: the table or picture fits on the sheet, with no sideways scroll ${JSON.stringify(r)}`);
        assert.ok(r.page <= 0 && r.top <= 1, `${w}x${h} ${id}: nothing wider than the window ${JSON.stringify(r)}`);
        if (id === 't2') {
          const bad = await S.page.evaluate(() => {
            const v = document.getElementById('view-t2'), sh = document.getElementById('sheet').getBoundingClientRect(), out = [];
            const fits = v.scrollHeight <= v.clientHeight + 1;   // a picture taller than the sheet scrolls inside it: then only the sides
            const inside = (q, what) => { if (q.left < sh.left - 0.5 || q.right > sh.right + 0.5 || (fits && (q.top < sh.top - 0.5 || q.bottom > sh.bottom + 0.5))) out.push(what); };
            const silks = document.querySelector('#view-t2 .pic g.silks');
            if (!silks || silks.getBBox().height < 20) out.push('no threads drawn');
            else inside(silks.getBoundingClientRect(), 'the threads leave the sheet');
            for (const el of document.querySelectorAll('#view-t2 .pic text, #view-t2 .gauge, #view-t2 .gauge text, #view-t2 .gauge .g-h, #view-t2 .p2notes, #view-t2 .pkey')) if (el.textContent) inside(el.getBoundingClientRect(), `off the sheet: ${el.textContent.slice(0, 40)}`);
            const boxes = [...document.querySelectorAll('#view-t2 .pic text')].filter(t => t.textContent).map(t => ({ t: t.textContent, r: t.getBoundingClientRect() }));
            for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
              const a = boxes[i].r, b = boxes[j].r;
              if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) out.push(`overlap: ${boxes[i].t} / ${boxes[j].t}`);
            }
            const sv = document.querySelector('#view-t2 .pic .sv text').getBoundingClientRect(), ill = document.querySelector('#view-t2 .pic g.ill .ab-row').getBoundingClientRect();
            if (sv.bottom > ill.top + 1) out.push('the saving runs into the illustrated row');
            return out;
          });
          assert.deepEqual(bad, [], `${w}x${h} part 2`);
        }
        if ((w === 1720 && h === 1440) || (w === 1366 && h === 768) || (w === 911)) await S.page.screenshot({ path: join(TAX_SHOTS, `taxes-${w}x${h}-${id}.png`) });
      }
      assert.deepEqual(S.log.errors, []);
      await S.ctx.close();
    }
  });

  await step('part 2 with only taxable accounts: the plain sentence in the picture\'s place, no saving claimed, one Present step', async () => {
    const tx = { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }, { id: 'a2', name: 'Trust', type: 'taxable' }],
      holdings: [holdRow('h1', 'VOO', 300000), { ...holdRow('h2', 'BND', 200000), acct: 'a2' }] };
    const txPath = await file('taxable-only.json', tx);
    const N = await open({ query: '?lib=/tests/fixtures/lib/', routes: [figRoute] });
    const np = N.page;
    await np.locator('input[data-in="saved"]').setInputFiles(txPath);
    await until(async () => (await np.locator('#view-holdings tr.hrow').count()) === 2, 'two rows');
    await until(async () => await np.locator('[data-act="look"]').isEnabled(), 'the button');
    await np.locator('[data-act="look"]').click();
    await looked(np);
    await np.locator('#tab-taxes').click();
    await taxesUp(np);
    const r2 = await resolveAll(structuredClone(tx), fixLib, { lookups: '', storage: memory(), fetchImpl: async () => new Response('{}', { status: 404 }) });
    const ti = await taxInputs(fixLib, r2);
    const P = place(taxEngine(tx, r2, await collectDocs(r2, x => fixLib.doc(x)), ti.tax, ti.stand, RATES_FIG, BR.top).rows, tx.accounts);
    assert.equal(P.nothing, 'no-sheltered');
    await goPart(np, 't2');
    await text(np.locator('#view-t2 .nothing'), rx(NOTHING['no-sheltered']));
    await text(np.locator('#view-t2 .nothing'), /No saving is shown: the illustration is today’s picture\./);
    assert.equal(await np.locator('#view-t2 .pic, #view-t2 .gauge, #view-t2 .pkey').count(), 0, 'no picture, gauge or legend');
    await text(np.locator('#panel .say'), rx(NOTHING['no-sheltered']));
    const sheet = await np.locator('#view-t2').innerText(), panel = await np.locator('#panel').innerText();
    assert.doesNotMatch(sheet + panel, /\$0\b|saved|less a year/, 'no saving is claimed');
    assert.match(panel.replace(/\s+/g, ' '), rx(`Federal tax a year, today ${usd(P.today)}`));
    await np.locator('#present').click();
    // no cost basis entered, so If sold today is left out
    assert.deepEqual(await np.locator('#rail button').allInnerTexts(), ['What taxes take a year', 'Holding by holding', 'Same holdings, placed differently']);
    assert.equal(await current(np), 2);
    await text(np.locator('#notes'), rx(`${NOTHING['no-sheltered']} Today the holdings carry ${usd(P.today)} a year in federal tax at the rates shown. No saving is shown.`));
    await np.keyboard.press('Escape');
    assert.deepEqual(N.log.errors, []);
    await N.ctx.close();
  });

  // A saved household, opened on part 2 of the Taxes & location tab.
  const openOnPart2 = async (h, name, { viewport, routes = [figRoute], init = null } = {}) => {
    const path = await file(name, h);
    const O = await open({ query: '?lib=/tests/fixtures/lib/', routes, viewport, init });
    const pg = O.page;
    await pg.locator('input[data-in="saved"]').setInputFiles(path);
    await until(async () => (await pg.locator('#view-holdings tr.hrow').count()) === h.holdings.length, 'the rows');
    await until(async () => await pg.locator('[data-act="look"]').isEnabled(), 'the button');
    await pg.locator('[data-act="look"]').click();
    await looked(pg);
    await pg.locator('#tab-taxes').click();
    await taxesUp(pg);
    await goPart(pg, 't2');
    return O;
  };
  const engineOf = async (h, lib = fixLib) => {
    const r = await resolveAll(structuredClone(h), lib, { lookups: '', storage: memory(), fetchImpl: async () => new Response('{}', { status: 404 }) });
    const ti = await taxInputs(lib, r);
    const t = taxEngine(h, r, await collectDocs(r, x => lib.doc(x)), ti.tax, ti.stand, RATES_FIG, BR.top);
    return { t, P: place(t.rows, h.accounts) };
  };
  const overlaps = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

  await step('part 2 with a saving above the research range: the household\'s label stays inside the gauge and clear of the notes, at 1366x768 and 1720x1440', async () => {
    const hi = { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }, { id: 'a2', name: 'Rollover IRA', type: 'traditional' }],
      holdings: [holdRow('h1', 'BND', 500000), { ...holdRow('h2', 'VOO', 500000), acct: 'a2' }] };
    const { P } = await engineOf(hi);
    const f = P.saved / 1000000;
    assert.ok(P.nothing === null && f > RESEARCH_RANGE.hi, `the saving is above the range: ${f}`);
    for (const viewport of [{ width: 1366, height: 768 }, { width: 1720, height: 1440 }]) {
      const H = await openOnPart2(hi, `high-${viewport.width}.json`, { viewport });
      const pg = H.page;
      await text(pg.locator('#view-t2 .gauge .g-h'), rx(`This household, illustrated: ${pct(f, 3)} a year`));
      await text(pg.locator('#panel .range'), /^That is above the range published research finds/);
      await pg.locator('#view-t2 .p2foot').scrollIntoViewIfNeeded();
      const box = await pg.evaluate(() => {
        const r = e => { const b = e.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
        const g = document.querySelector('#view-t2 .gauge');
        return { gauge: r(g), label: r(g.querySelector('.g-h')), texts: [...g.querySelectorAll('svg text, .g-l')].map(t => ({ t: t.textContent, ...r(t) })),
          notes: [...document.querySelectorAll('#view-t2 .p2notes p')].map(r) };
      });
      const within = (b, what) => assert.ok(b.left >= box.gauge.left - 0.5 && b.right <= box.gauge.right + 0.5, `${viewport.width}: ${what} leaves the gauge (${b.left}-${b.right} in ${box.gauge.left}-${box.gauge.right})`);
      within(box.label, 'the household\'s label');
      for (const t of box.texts) within(t, t.t);
      for (const n of box.notes) assert.ok(!overlaps(box.label, n), `${viewport.width}: the label runs into the notes`);
      await pg.screenshot({ path: join(TAX_SHOTS, `taxes-high-${viewport.width}x${viewport.height}-t2.png`) });
      assert.deepEqual(H.log.errors, []);
      await H.ctx.close();
    }
  });

  await step('part 2 with foreign tax credit on the funds: counted once, in the drag, so today is part 1\'s taxable total; no credit marks, rows or figures, one plain note', async () => {
    const raw = JSON.parse(await readFile(join(root, 'tests/fixtures/lib/tax.json'), 'utf8'));
    for (const [k, v] of Object.entries(raw)) if (v.mix && k !== 'C4') v.mix.ftc_pct = 0.07;
    const body = JSON.stringify(raw);
    const ftcLib = new Library({ base: 'fixture:', cacheStore: null,
      fetchImpl: async url => { const f = url.slice(8); if (f === 'tax.json') return new Response(body);
        try { return new Response(await readFile(join(root, 'tests/fixtures/lib', f), 'utf8')); } catch { return new Response('', { status: 404 }); } } });
    await ftcLib.load();
    const { t, P } = await engineOf(SAMPLE, ftcLib);
    assert.ok(Math.abs(P.today - t.taxableUsd) < 1e-6, `part 2's today ${P.today} is part 1's taxable total ${t.taxableUsd}`);
    assert.equal(P.nothing, null);
    assert.notDeepEqual(t.taxableUsd, TAX(BR.top).taxableUsd, 'the credit changes the drag');
    const taxRoute = ['**/tests/fixtures/lib/tax.json*', route => route.fulfill({ status: 200, contentType: 'application/json', body })];
    const F = await open({ routes: [figRoute, taxRoute] });
    const pg = F.page;
    await looked(pg);
    await pg.locator('#tab-taxes').click();
    await taxesUp(pg);
    // part 1's big number, then part 2's today: the same dollars
    await until(async () => (await pg.locator('#panel .big').innerText()) === usd(t.taxableUsd), `part 1's big number ${usd(t.taxableUsd)}`);
    await goPart(pg, 't2');
    await text(pg.locator('#panel .k'), /^Illustrated, a year$/);
    const panel = (await pg.locator('#panel').innerText()).replace(/\s+/g, ' ');
    assert.match(panel, rx(`Today ${usd(t.taxableUsd)}`), panel);
    assert.match(panel, rx(`Illustrated ${usd(P.illustrated)}`), panel);
    assert.doesNotMatch(panel, /credit/i, 'no credit rows in the panel');
    // no credit marks or legend item; one note, without a figure
    assert.equal(await pg.locator('#view-t2 .pic rect.ab-ftc').count(), 0, 'no hatched marks');
    assert.equal(await pg.locator('#view-t2 .pic pattern').count(), 0, 'no hatch pattern');
    assert.equal(await pg.locator('#view-t2 .pkey i.cuo').count(), 0);
    assert.doesNotMatch(await pg.locator('#view-t2 .pkey').innerText(), /credit/i);
    await text(pg.locator('#view-t2 .p2notes .n-ftc'), rx(`Foreign tax credit. ${FTC_NOTE}`));
    assert.doesNotMatch(await pg.locator('#view-t2 .p2notes .n-ftc').innerText(), /\$|\d/, 'the note names no figure');
    assert.equal(await pg.locator('#view-t2 .p2notes p').filter({ hasText: /credit/i }).count(), 1, 'the credit is named once');
    // copper only on the taxable account's blocks
    const cu = await pg.locator('#view-t2 .pic rect.ab-tax').evaluateAll(rs => rs.map(r => r.closest('svg') && r.dataset.id));
    assert.ok(cu.length > 0);
    const titles = await pg.locator('#view-t2 .pic rect.ab-blk title').allTextContents();
    const shel = titles.filter(x => / in the (Rollover IRA|Roth IRA|HSA) · /.test(x) && !/no tax figures/.test(x));
    const taxd = titles.filter(x => / in the Joint brokerage · /.test(x) && !/no tax figures/.test(x));
    assert.ok(shel.length > 0 && taxd.length > 0);
    for (const x of shel) { assert.match(x, /nothing owed on it each year$/); assert.doesNotMatch(x, /credit|federal tax/, x); }
    for (const x of taxd) assert.match(x, /federal tax a year$/);
    assert.doesNotMatch(await pg.locator('#view-t2 .pic').getAttribute('aria-label') ?? '', /credit/i);
    // Present: five beats, none naming the credit; beat 2 is today's federal tax, beat 4 the illustration's
    await pg.locator('#present').click();
    for (let i = 0; i < 5; i++) {
      if (i > 0) { await pg.keyboard.press('PageDown'); await until(() => settled(pg), 'the step to settle', 8000); }
      const say = await pg.locator('#notes').innerText();
      assert.doesNotMatch(say, /credit|hatched/i, `beat ${i + 1}: ${say}`);
      if (i === 1) assert.match(say, rx(`The copper above each holding is its federal tax a year where it sits today: ${usd(P.today)} in all at the rates shown.`));
      if (i === 3) assert.match(say, rx(`Illustrated, the same holdings carry ${usd(P.illustrated)} a year in federal tax at the rates shown.`));
      if (i === 4) assert.match(say, rx(`That is ${usd(P.saved)} less a year`));
      assert.equal(await pg.locator('#view-t2 .p2notes .n-ftc').evaluate(e => getComputedStyle(e).opacity), '1', `beat ${i + 1}: the note has no figure to wait for`);
    }
    await pg.keyboard.press('Escape');
    assert.deepEqual(F.log.errors, []);
    await F.ctx.close();
  });

  await step('part 2 nothing cases with holdings left out: all sheltered, and no tax figures at all; never a bare $0, and the left-out note where a total shows', async () => {
    // all sheltered, one holding with no figures
    const sh = { accounts: [{ id: 'a1', name: 'Rollover IRA', type: 'traditional' }, { id: 'a2', name: 'Roth IRA', type: 'roth' }],
      holdings: [holdRow('h1', 'VOO', 300000), { ...holdRow('h2', 'BND', 200000), acct: 'a2' }, holdRow('h3', 'VXUS', 100000)] };
    const A = await engineOf(sh);
    assert.equal(A.P.nothing, 'no-taxable');
    const S1 = await openOnPart2(sh, 'sheltered-only.json');
    let pg = S1.page;
    await text(pg.locator('#view-t2 .nothing'), rx(NOTHING['no-taxable']));
    await text(pg.locator('#panel .say'), rx(NOTHING['no-taxable']));
    const left = leftNotes(leftAll(A.t), true);
    assert.deepEqual(left, ['1 holding, $100,000, has no tax figures yet and is left out.']);
    assert.deepEqual(await pg.locator('#panel .pnote').allInnerTexts(), left);
    await text(pg.locator('#view-t2 .p2notes'), rx(`Left out of the totals. ${left[0]} VXUS stays where it is.`));
    let all = (await pg.locator('#view-t2').innerText()) + (await pg.locator('#panel').innerText());
    assert.doesNotMatch(all, /\$0\b/, 'no bare $0');
    await pg.locator('#present').click();
    await text(pg.locator('#notes'), rx(`${NOTHING['no-taxable']} ${left[0]} No saving is shown.`));
    await pg.keyboard.press('Escape');
    assert.deepEqual(S1.log.errors, []);
    await S1.ctx.close();
    // taxable only, and nothing held has tax figures: the no-figures sentence, no total, nothing counted as left out
    const nf = { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }], holdings: [holdRow('h1', 'VXUS', 300000), holdRow('h2', 'AGTHX', 200000)] };
    const B = await engineOf(nf);
    assert.equal(B.P.nothing, 'no-sheltered');
    const S2 = await openOnPart2(nf, 'no-figures.json');
    pg = S2.page;
    await text(pg.locator('#view-t2 .nothing'), rx(NOTHING['no-figures']));
    await text(pg.locator('#panel .say'), rx(NOTHING['no-figures']));
    assert.equal(await pg.locator('#panel .rows, #panel .pnote').count(), 0, 'no row, no note');
    await text(pg.locator('#view-t2 .p2notes'), /^Stay where they are\. VXUS and AGTHX: No tax figures for these holdings yet\./);
    assert.doesNotMatch(await pg.locator('#view-t2 .p2notes').innerText(), /Left out of the totals/);
    all = (await pg.locator('#view-t2').innerText()) + (await pg.locator('#panel').innerText());
    assert.doesNotMatch(all, /\$0\b/, 'no bare $0');
    await pg.locator('#present').click();
    await text(pg.locator('#notes'), rx(`${NOTHING['no-figures']} No saving is shown.`));
    await pg.keyboard.press('Escape');
    assert.deepEqual(S2.log.errors, []);
    await S2.ctx.close();
  });

  await step('part 2: the largest tax on a block narrower than its dollars still carries them, on paper and on screen, covering nothing', async () => {
    // a bond fund held in a sliver of the household pays the most tax; a large Roth makes its block narrow
    const nh = { accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }, { id: 'a2', name: 'Roth IRA', type: 'roth' }],
      holdings: [holdRow('h1', 'VOO', 600000), holdRow('h2', 'BND', 150000), { ...holdRow('h3', 'VTSAX', 2500000), acct: 'a2' }] };
    const { t } = await engineOf(nh);
    const bnd = t.rows.find(r => r.id === 'h2'), voo = t.rows.find(r => r.id === 'h1');
    assert.ok(bnd.usd > voo.usd, `the bond fund pays the most tax: ${bnd.usd} vs ${voo.usd}`);
    for (const viewport of [{ width: 1366, height: 768 }, { width: 1720, height: 1440 }]) {
      const O = await openOnPart2(nh, 'narrow-tax.json', { viewport, init: stubPrint });
      const pg = O.page;
      const label = () => pg.locator('#view-t2 .pic g.bar-t text.ab-tv[data-id="h2"]');
      await until(async () => (await label().count()) === 1, `${viewport.width}: the bond fund's dollars on screen`);
      const scr = await pg.evaluate(() => {
        const blk = [...document.querySelectorAll('#view-t2 .pic g.bar-t rect.ab-blk')].find(b => b.querySelector('title').textContent.startsWith('BND ·'));
        const t = document.querySelector('#view-t2 .pic g.bar-t text.ab-tv[data-id="h2"]');
        return { blk: blk.getBoundingClientRect().width, label: t.getBoundingClientRect().width, labels: window.__copperLabels(document.getElementById('view-t2')) };
      });
      assert.equal(await label().textContent(), usd(bnd.usd));
      copperLabelled(scr.labels, `${viewport.width}x${viewport.height}`);
      if (viewport.width === 1366) { await pg.waitForTimeout(500); await pg.screenshot({ path: join(TAX_SHOTS, 'taxes-narrow-largest-1366x768-t2.png') }); }
      // on paper, where the block is narrower than its label
      await printOut(pg);
      await pg.emulateMedia({ media: 'print' });
      await pg.waitForTimeout(150);
      const pap = await pg.evaluate(() => {
        const s2 = document.querySelector('#pp > section[data-sec="t2"]');
        const blk = [...s2.querySelectorAll('.pic g.bar-t rect.ab-blk')].find(b => b.querySelector('title').textContent.startsWith('BND ·'));
        const t = s2.querySelector('.pic g.bar-t text.ab-tv[data-id="h2"]');
        const boxes = [...s2.querySelectorAll('.pic text')].filter(x => x.textContent).map(x => ({ t: x.textContent, r: x.getBoundingClientRect() })), overlaps = [];
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i].r, b = boxes[j].r;
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlaps.push(`${boxes[i].t} / ${boxes[j].t}`);
        }
        return { blk: blk.getBoundingClientRect().width, label: t?.getBoundingClientRect().width ?? 0, text: t?.textContent ?? null, labels: window.__copperLabels(s2), overlaps };
      });
      assert.ok(pap.blk < pap.label, `on paper the bond fund's block (${pap.blk}px) is narrower than its dollars (${pap.label}px)`);
      assert.equal(pap.text, usd(bnd.usd), 'and still carries them');
      copperLabelled(pap.labels, `on paper from ${viewport.width}x${viewport.height}`);
      assert.deepEqual(pap.overlaps, [], 'no labels on top of each other on paper');
      await pg.emulateMedia({ media: 'screen' });
      assert.deepEqual(O.log.errors, []); assert.deepEqual(O.log.outside, []);
      await O.ctx.close();
    }
  });

  await step('part 2 with reduced motion: every step is instant, nothing waits', async () => {
    const R = await open({ routes: [figRoute], reducedMotion: 'reduce' });
    await looked(R.page);
    await R.page.locator('#tab-taxes').click();
    await taxesUp(R.page);
    await goPart(R.page, 't2');
    await R.page.locator('#present').click();
    for (let i = 3; i <= 6; i++) {
      await R.page.keyboard.press('PageDown');
      assert.equal(await settled(R.page), true, 'no step keeps the presenter busy');
      assert.equal(await current(R.page), i);
    }
    assert.equal(await R.page.locator('#view-t2 .txp').getAttribute('class'), 'txp t2 k1 k2 k3 k4');
    assert.deepEqual(R.log.errors, []);
    await R.ctx.close();
  });
} catch { /* reported by step() */ }
finally {
  await browser.close();
  server.kill();
}
console.log(failed ? `\n${failed} failed (of ${n} run)` : `\nall ${n} passed`);
process.exit(failed ? 1 : 0);
