// Browser test for the Mix tab. Run on its own: PW=<playwright package folder> node tests/browser-mix.mjs
// Serves the repo with tools/serve.mjs on a free port and opens saved client files with the small fixture library
// lib-mix (?lib=…, honoured only on this machine). TickerInside answers 404 from a stub; any other outside request is
// refused and fails the test. Clicks are real mouse clicks at coordinates; keys are real key presses.
import { spawn } from 'node:child_process';
import { readFile, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { stubLookup } from './lookup-stub.mjs';
import { Library } from '../js/library.js';
import { resolveAll } from '../js/resolve.js';
import { collectDocs } from '../js/views/holdings.js';
import { mix, mixOf, share, furthest, SECTORS, REGIONS, GROUPS } from '../js/engine/mix.js';
import { usd, pct } from '../js/format.js';

const PW = process.env.PW;
if (!PW) { console.error('Set PW to a Playwright package folder.'); process.exit(2); }
const { chromium } = await import(pathToFileURL(join(PW, 'index.mjs')).href);
const root = fileURLToPath(new URL('..', import.meta.url));
const tmp = await mkdtemp(join(tmpdir(), 'lt-mix-'));
const LIB = '/tests/fixtures/lib-mix/';

// ----- the households, and what the engine makes of them: the page has to show the same -----
const row = (id, sym, value, o = {}) => ({ id, acct: 'a1', sym, cusip: null, desc: sym || 'Cash', value, qty: null, basis: null, cash: false, kind: null, bond: null, ...o });
const household = holdings => ({ v: 1, label: '', accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }, { id: 'a2', name: 'IRA', type: 'traditional' }], holdings, settings: { growth: 0.05 } });
const save = async (name, h) => { const p = join(tmp, name); await writeFile(p, JSON.stringify(h)); return p; };
const H = household([row('h1', 'USF', 100000), row('h2', 'VT', 30000), row('h3', 'VT', 20000, { acct: 'a2' }), row('h4', 'VTI', 20000), row('h5', 'BND', 40000, { acct: 'a2' }),
  row('h6', 'AAPL', 5000), row('h7', 'TSM', 10000), row('h8', null, 3000, { cash: true })]);
const main = await save('main.json', H);
const plain = await save('plain.json', household([row('h1', 'USF', 100000), row('h2', 'AAPL', 5000)]));   // holds neither comparison fund
const bonds = await save('bonds.json', household([row('h1', 'BND', 40000), row('h2', null, 3000, { cash: true })]));
const annuity = await save('annuity.json', household([row('h1', 'USF', 100000), row('h2', null, 250000, { desc: 'Deferred annuity', kind: 'other' })]));
const unknown = await save('unknown.json', household([row('h1', null, 250000, { desc: 'Deferred annuity', kind: 'other' })]));
const even = await save('even.json', household([row('h1', 'USF', 40000), row('h2', 'VT', 60000)]));   // no sector above 40%
const spread = await save('spread.json', household([row('h1', 'USF', 100000), row('h2', 'INT', 14000)]));   // a little of every region
const few = await save('few.json', household([row('h1', 'USF', 15000), row('h2', 'TSM', 85000)]));   // two regions, so every other label joins with the comparison
const speck = await save('speck.json', household([row('h1', 'USF', 99800), row('h2', 'TSM', 200)]));   // a little outside the U.S.
const allUs = await save('all-us.json', household([row('h1', 'USF', 100000)]));
const abroad = await save('abroad.json', household([row('h1', 'TSM', 10000), row('h2', null, -2000, { cash: true })]));   // a margin balance adds nothing
const mystery = await save('mystery.json', household([row('h1', 'AAPL', 6000), row('h2', 'ZZZQ', 4000, { kind: 'stock' })]));   // a stock with no known country
const lost = await save('lost.json', household([row('h1', 'ZZZQ', 4000, { kind: 'stock' })]));
const single = await save('single.json', household([row('h1', 'AAPL', 5000)]));

const fixLib = new Library({
  base: 'fixture:', cacheStore: null,
  fetchImpl: async url => { try { return new Response(await readFile(join(root, LIB, url.slice(8)), 'utf8')); } catch { return new Response('', { status: 404 }); } },
});
await fixLib.load();
const res = await resolveAll(structuredClone(H), fixLib, { lookups: '', storage: { getItem: () => null, setItem: () => {} }, fetchImpl: async () => new Response('{}', { status: 404 }) });
const M = mix(H, res, await collectDocs(res, s => fixLib.doc(s)), fixLib);
const CMP = { VT: mixOf(await fixLib.doc('M2'), fixLib), VTI: mixOf(await fixLib.doc('M3'), fixLib) };
const UN = 'not_classified';
const ORDER = [...Object.keys(SECTORS).sort((a, b) => share(M, 'sector', b) - share(M, 'sector', a)), UN];
const GOF = Object.fromEntries(GROUPS.map(g => [g.key, g.of]));
const inGroup = (m, g) => GOF[g].reduce((t, k) => t + share(m, 'region', k), 0);
const RORDER = ['developed', 'emerging', 'us'].flatMap(g => [...GOF[g]].sort((a, b) => share(M, 'region', b) - share(M, 'region', a)));
const held = (...ms) => RORDER.filter(k => ms.some(m => share(m, 'region', k) > 0));   // what these columns hold, in the page's order
// The total-world fund as it really is: something in every region, three of them small.
const WORLD = JSON.parse(await readFile(join(root, LIB, 'h/M2.json'), 'utf8'));
WORLD.x.region = { north_america: 0.631, europe_developed: 0.122, asia_developed: 0.068, japan: 0.058, united_kingdom: 0.034, australasia: 0.017, asia_emerging: 0.038, africa_middle_east: 0.013, latin_america: 0.007, europe_emerging: 0.003, not_classified: 0.009 };
const TOTAL = H.holdings.reduce((t, x) => t + x.value, 0);
const rx = s => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
const MISSING = "The comparison fund couldn't be read just now, so only the household is shown.";
const NONE = 'This household holds no stock, so there is nothing to sort here.';

const server = spawn(process.execPath, ['tools/serve.mjs'], { cwd: root, env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((ok, no) => {
  server.stdout.on('data', d => { const m = String(d).match(/http:\/\/127\.0\.0\.1:\d+\//); if (m) ok(m[0]); });
  server.on('exit', c => no(new Error(`server exited (${c})`)));
  setTimeout(() => no(new Error('server did not start')), 5000);
});
const browser = await chromium.launch();

async function open({ viewport = { width: 1720, height: 1440 }, hash = '', reducedMotion = 'no-preference', routes = [], init = null } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion });
  const log = { outside: [], bad: [], errors: [], asked: [] };
  await ctx.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.hostname === '127.0.0.1') { log.asked.push(u.pathname + u.search); return route.continue(); }
    if (u.hostname === 'tickerinside.com' || u.hostname.endsWith('.tickerinside.com')) {
      return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{}' });
    }
    if (stubLookup(route, log)) return;
    if (u.hostname === 'devanaire02.github.io' && u.pathname === '/figures/limits.json') return route.abort();   // the page has its own copy of the rates
    log.outside.push(u.href);
    return route.abort();
  });
  for (const [glob, fn] of routes) await ctx.route(glob, fn);   // registered last, so they answer first
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.on('pageerror', e => log.errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) log.errors.push(m.text()); });
  page.on('response', r => { const u = new URL(r.url()); if (u.hostname === '127.0.0.1' && r.status() >= 400) log.bad.push(`${r.status()} ${u.pathname}`); });
  await page.goto(`${base}?lib=${LIB}${hash}`);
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
async function until(fn, what, timeout = 6000) {
  const end = Date.now() + timeout;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise(r => setTimeout(r, 40));
  }
}
let failed = 0, n = 0;
async function step(name, fn) {
  n++;
  try { await fn(); console.log(`✔ ${name}`); }
  catch (e) { failed++; console.log(`✘ ${name}\n  ${String(e.stack || e).split('\n').slice(0, 10).join('\n  ')}`); throw e; }
}

// ----- what the page shows -----
// A saved client file, looked through (the page lands on the first tab), then the Mix tab.
async function look(page, path, tab = '#tab-look') {
  await page.locator('input[data-in="saved"]').setInputFiles(path);
  await until(async () => (await page.locator('[data-act="look"]').count()) === 1 && await page.locator('[data-act="look"]').isEnabled(), 'the household to be ready');
  await page.locator('[data-act="look"]').click();
  await until(async () => (await page.locator(tab).getAttribute('aria-current')) === 'page', 'the household to be looked through', 10000);
}
const toMix = async page => {
  await page.locator('#tab-mix').click();
  await until(async () => (await page.locator('#tab-mix').getAttribute('aria-current')) === 'page' && await page.locator('#view-m1').isVisible(), 'the Mix tab');
};
// Every sector row as drawn: its name, figures, bar and mark (as shares of the track), and its segments.
const rows = page => page.evaluate(() => [...document.querySelectorAll('#view-m1 [data-sec]')].map(r => {
  const box = q => r.querySelector(q).getBoundingClientRect(), t = box('.trk'), m = box('.mk'), cs = getComputedStyle(r.querySelector('.mk'));
  const ink = [...r.querySelectorAll('.sb i')].map(i => i.getBoundingClientRect());   // the pieces drawn, not the box around them
  return { k: r.dataset.sec, name: r.querySelector('.nm').innerText, hh: r.querySelector('.hh').innerText, cc: r.querySelector('.cc').innerText,
    bar: ink.length ? (ink.at(-1).right - t.left) / t.width : 0, mark: cs.visibility === 'visible' && cs.opacity === '1' ? (m.left + m.width / 2 - t.left) / t.width : null, segs: r.querySelectorAll('.sb i').length };
}));
const marksIn = page => until(async () => (await rows(page)).every(r => r.mark !== null), 'the marks');
const picked = page => page.evaluate(() => [...document.querySelectorAll('#view-m1 [data-sec][aria-pressed="true"]')].map(r => r.dataset.sec));
const pick = (page, k) => page.locator(`#view-m1 [data-sec="${k}"]`).click();
// A real click at the middle of something, whether or not it answers to one.
const clickAt = async (page, q) => { const b = await page.locator(q).boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
const current = page => page.locator('#rail button').evaluateAll(bs => bs.findIndex(b => b.getAttribute('aria-current') === 'step'));
const settled = page => page.evaluate(() => !document.body.classList.contains('busy'));
const panelRows = page => page.locator('#panel dl.rows > div').evaluateAll(ds => ds.map(d => [d.querySelector('dt').firstChild.textContent, d.querySelector('dd').textContent]));
// How many of the panel's furthest rows show, and whether the panel runs past its foot.
const farShown = page => page.evaluate(() => { const p = document.getElementById('panel'); return { rows: [...p.querySelectorAll('.rows.far > div')].filter(d => d.offsetHeight).length, scrolls: p.scrollHeight > p.clientHeight + 1 }; });
// ----- the Regions part as drawn -----
const toRegions = async page => { await toMix(page); await page.locator('#parts [data-part="m2"]').click(); await until(() => page.locator('#view-m2').isVisible(), 'the Regions part'); };
// Each column on show: its blocks, top to bottom, and its labels, as text. Something still fading isn't on show.
const columns = page => page.evaluate(() => {
  const shown = e => { for (let x = e; x && x.id !== 'view-m2'; x = x.parentElement) { const c = getComputedStyle(x); if (c.display === 'none' || c.visibility !== 'visible' || c.opacity !== '1') return false; } return true; };
  const box = e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
  const out = { top: document.querySelector('#view-m2 .pic svg')?.getBoundingClientRect().y };   // read with the rest: a redraw replaces the picture
  for (const c of document.querySelectorAll('#view-m2 [data-col]')) {
    const blocks = [...c.querySelectorAll('[data-region]')].map(g => ({ k: g.dataset.region, ...box(g.querySelector('rect')) }));
    if (!shown(c)) continue;
    out[c.dataset.col] = { head: c.querySelector('.hd').textContent, blocks,
      labels: [...c.querySelectorAll('[data-label]')].filter(shown).map(g => ({ k: g.dataset.label, name: g.querySelector('.rname').textContent, fig: g.querySelector('.rfig').textContent, ...box(g.querySelector('.rfig')) })) };
  }
  out.lines = Object.fromEntries([...document.querySelectorAll('#view-m2 [data-line]')].filter(shown).map(p => [p.dataset.line, p.getAttribute('d').split('M').slice(1).map(t => t.match(/-?[\d.]+/g).map(Number))]));
  return out;
});
const both = page => until(async () => { const c = await columns(page); return !!c.theirs && Object.keys(c.lines).length > 0; }, 'the comparison\'s column and its lines');
const trio = page => page.locator('#view-m2 [data-group]').evaluateAll(ds => Object.fromEntries(ds.map(d => [d.dataset.group, [d.querySelector('strong').textContent, getComputedStyle(d.querySelector('small')).opacity === '1' ? d.querySelector('small').innerText : '']])));
// Where everything of the household's sits, and the switch: nothing here moves between Present's steps.
const places = page => page.locator('#view-m2 h2, #view-m2 .seg, #view-m2 [data-group], #view-m2 [data-group] strong, #view-m2 .under, #view-m2 .pic, #view-m2 [data-col="mine"] rect, #view-m2 [data-col="mine"] text')
  .evaluateAll(es => es.map(e => { const r = e.getBoundingClientRect(); return [e.className.baseVal ?? (e.className || e.tagName), r.x, r.y, r.width, r.height].map(v => (typeof v === 'number' ? Math.round(v * 10) / 10 : v)); }));
// Everything of the comparison's that has a place on the page, by whether any of it can be seen. The lines draw themselves, so they are left out.
const compared = page => page.locator('#view-m2 .cx:not(.lines)').evaluateAll(es => { const on = es.filter(e => e.getClientRects().length); return { count: on.length, seen: on.filter(e => getComputedStyle(e).opacity !== '0').map(e => e.textContent.trim().slice(0, 40)), full: on.every(e => getComputedStyle(e).opacity === '1') }; });
// What a real pointer at the middle of something is told: the title of what lies under it.
const told = async (page, b) => { const at = [b.x + b.w / 2, b.y + b.h / 2]; await page.mouse.move(...at); return page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('g')?.querySelector(':scope > title')?.textContent, at); };
// Every label's own box against the others, the picture and both columns.
const crowded = page => page.evaluate(() => {
  const root = document.getElementById('view-m2'), pic = root.querySelector('.pic').getBoundingClientRect(), s = document.getElementById('sheet').getBoundingClientRect(), out = [];
  const seen = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const box = e => ({ t: e.textContent, ...(({ left, right, top, bottom }) => ({ left, right, top, bottom }))(e.getBoundingClientRect()) });
  const hit = (a, b, by = 0.5) => a.left < b.right - by && b.left < a.right - by && a.top < b.bottom - by && b.top < a.bottom - by;
  const labels = [...root.querySelectorAll('.pic svg text')].filter(seen).map(box), cols = [...root.querySelectorAll('[data-region] rect')].filter(seen).map(box);
  labels.forEach((a, i) => {
    if (a.left < pic.left - 0.5 || a.right > pic.right + 0.5 || a.top < pic.top - 0.5 || a.bottom > pic.bottom + 0.5) out.push(`${a.t} leaves the picture`);
    for (const b of labels.slice(i + 1)) if (hit(a, b)) out.push(`${a.t} over ${b.t}`);
    if (cols.some(c => hit(a, c, 0))) out.push(`${a.t} touches a column`);
  });
  if (document.documentElement.scrollWidth > innerWidth + 0.5) out.push('the page is wider than the window');
  for (const e of root.querySelectorAll('h2, .seg, [data-group], [data-group] *, .under')) { const r = e.getBoundingClientRect(); if (r.width && (r.left < s.left - 0.5 || r.right > s.right + 0.5)) out.push(`${e.textContent} leaves the sheet`); }
  const g = [...root.querySelectorAll('[data-group] strong, [data-group] small, [data-group] p, .cmp')].filter(seen).map(box);
  g.forEach((a, i) => { for (const b of g.slice(i + 1)) if (hit(a, b)) out.push(`${a.t} over ${b.t}`); });
  if (!labels.length) out.push('no labels');
  return out;
});
const near = (a, b, what, by = 0.004) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);
const clean = async X => { assert.deepEqual(X.log.errors, []); assert.deepEqual(X.log.outside, []); assert.deepEqual(X.log.bad, []); await X.ctx.close(); };

try {
  const A = await open();
  const { page } = A;

  await step('the Mix tab opens on Sectors, beside Look-through', async () => {
    assert.deepEqual(await page.locator('.tabs button').allInnerTexts(), ['Look-through', 'Mix', 'Costs', 'Taxes & location']);
    assert.equal(await page.locator('#tab-mix').isDisabled(), true, 'nothing to show before a household');
    await look(page, main);
    const foot = await page.locator('#foot .srcline').innerText();
    await toMix(page);
    assert.deepEqual(await page.locator('#parts button').allInnerTexts().then(t => t.map(x => x.replace(/\s+/g, ' ').trim())), ['1 Sectors', '2 Regions']);
    assert.equal(await page.locator('#parts button[data-part="m1"]').getAttribute('aria-current'), 'true');
    assert.equal(await page.locator('#view-m1 h2').innerText(), `Technology is ${pct(share(M, 'sector', 'technology'), 0)} of the stock money.`);
    assert.equal(await page.locator('#view-m1 h2 b').innerText(), pct(share(M, 'sector', 'technology'), 0));
    assert.equal(await page.locator('#present').isVisible(), true);
    assert.equal(await page.locator('#foot .srcline').innerText(), foot, 'the same sources line as Look-through');
  });

  await step('the rows run largest first with Not yet sorted last, and each figure equals the engine\'s', async () => {
    await marksIn(page);
    const got = await rows(page);
    assert.deepEqual(got.map(r => r.k), ORDER);
    assert.deepEqual(got.map(r => r.name), ORDER.map(k => SECTORS[k] || 'Not yet sorted'));
    assert.deepEqual(got.map(r => r.hh), ORDER.map(k => pct(share(M, 'sector', k))));
    assert.deepEqual(got.map(r => r.cc), ORDER.map(k => pct(share(CMP.VT, 'sector', k))));
    // one scale for every bar and every mark
    const f = got[0].bar / share(M, 'sector', ORDER[0]);
    for (const r of got) { near(r.bar, share(M, 'sector', r.k) * f, `${r.k} bar`); near(r.mark, share(CMP.VT, 'sector', r.k) * f, `${r.k} mark`); assert.ok(r.bar <= 1.001 && r.mark <= 1.001); }
    assert.equal(got[0].segs, 5, 'one piece per fund and per stock: the fund held twice is one');
    const wide = await page.locator('#view-m1 [data-sec="technology"] .sb i').evaluateAll(is => is.map(i => i.getBoundingClientRect().width));
    near(wide[1] / wide[0], 13500 / 50000, 'the pieces are sized by their dollars', 0.02);
    // the headings sit over their figures
    const ends = await page.evaluate(() => ['.hd.r', '.hd.r + .hd.r', '.hh', '.cc'].map(q => { const g = document.createRange(); g.selectNodeContents(document.querySelector(`#view-m1 ${q}`)); return Math.round(g.getBoundingClientRect().right); }));
    near(ends[0], ends[2], 'Household over its figures', 2); near(ends[1], ends[3], 'VT over its figures', 2);
  });

  await step('the panel: the stock money, and the six sectors furthest from the comparison', async () => {
    const p = await text(page.locator('#panel'), /Furthest from the total-world fund/);
    assert.match(p, /Stock money, sorted/); assert.match(p, rx(usd(M.stock)));
    assert.match(p, rx(`of the household's ${usd(TOTAL)}. Bonds and cash are left out.`));
    const far = furthest(Object.keys(SECTORS).map(k => [SECTORS[k], share(M, 'sector', k), share(CMP.VT, 'sector', k)]));
    assert.deepEqual(await panelRows(page), far.map(([l, a]) => [l, pct(a)]));
    assert.match(p, rx(`${pct(share(CMP.VT, 'sector', UN))} of the total-world fund`)); assert.match(p, rx(` and ${pct(share(M, 'sector', UN))} of the household have no sector yet.`));
    assert.doesNotMatch(p, /couldn't be read|international/);
  });

  await step('clicking Financials shows where it comes from; again, or All sectors, goes back', async () => {
    await pick(page, 'financials');
    const e = M.sector.financials, p = await text(page.locator('#panel'), /^Financials/);
    assert.deepEqual(await picked(page), ['financials']);
    assert.match(p, rx(pct(share(M, 'sector', 'financials')))); assert.match(p, rx(usd(e.usd)));
    assert.match(p, /The funds it comes from/);
    const of = ids => usd(e.via.filter(v => ids.includes(v.id)).reduce((t, v) => t + v.usd, 0));
    assert.deepEqual(await panelRows(page), [['VT', of(['h2', 'h3'])], ['VTI', of(['h4'])]], 'one row per fund held, the one in two accounts once');
    assert.match(p, rx(`The total-world fund holds ${pct(share(CMP.VT, 'sector', 'financials'))}.`));
    await pick(page, 'financials');
    await text(page.locator('#panel'), /Stock money, sorted/);
    assert.deepEqual(await picked(page), []);
    await pick(page, 'technology');
    await text(page.locator('#panel'), /^Technology/);
    assert.deepEqual((await panelRows(page)).map(r => r[0]), ['USF', 'VT', 'TSM', 'VTI', 'AAPL']);
    await page.getByRole('button', { name: 'All sectors' }).click();
    await text(page.locator('#panel'), /Stock money, sorted/);
    assert.deepEqual(await picked(page), []);
    await pick(page, UN);
    await text(page.locator('#panel'), /^Not yet sorted/);
    await pick(page, UN);
  });

  await step('the rows work from the keyboard, and going back returns there', async () => {
    await page.locator('#view-m1 [data-sec="healthcare"]').focus();
    await page.keyboard.press('Enter');
    await text(page.locator('#panel'), /^Healthcare/);
    await page.keyboard.press('Space');
    await text(page.locator('#panel'), /Stock money, sorted/);
    await page.keyboard.press('Space');
    await text(page.locator('#panel'), /^Healthcare/);
    await page.getByRole('button', { name: 'All sectors' }).focus();
    await page.keyboard.press('Enter');
    await text(page.locator('#panel'), /Stock money, sorted/);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.sec), 'healthcare');
    assert.match(await page.locator('#view-m1 [data-sec="healthcare"]').getAttribute('aria-label'), /^Healthcare: 11\.1% of the stock money, 40\.0% in the total-world fund$/);
  });

  await step('Present: the household\'s sectors, then beside the comparison; a step settles before the next', async () => {
    await pick(page, 'financials');
    await page.locator('#present').click();
    assert.deepEqual((await page.locator('#rail button').allInnerTexts()).slice(0, 2), ["The household's sectors", 'Beside the total-world fund']);
    assert.equal(await page.locator('#notes').innerText(), 'Each bar is a share of the stock money, split by the fund it comes from.');
    assert.deepEqual(await picked(page), []);
    assert.ok((await rows(page)).every(r => r.mark === null), 'step 1: the household alone');
    await until(async () => !/Furthest/.test(await page.locator('#panel').innerText()), 'the panel without the comparison');
    await clickAt(page, '#view-m1 [data-sec="technology"]');
    await clickAt(page, '#view-m1 [data-cmp="VTI"]');
    assert.deepEqual(await picked(page), [], 'clicking never changes the step');
    assert.equal(await page.locator('#view-m1 [data-cmp="VT"]').getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('PageDown');
    assert.equal(await current(page), 1);
    assert.equal(await settled(page), false, 'the marks are fading in');
    assert.equal(await page.locator('#notes').innerText(), 'The black mark is what the total-world fund holds in the same sector.');
    await page.keyboard.press('PageUp');
    assert.equal(await current(page), 1, 'a key while the step settles is ignored');
    await until(() => settled(page), 'the step to settle');
    assert.ok((await rows(page)).every(r => r.mark !== null), 'settled: every mark is in');
    await text(page.locator('#panel'), /Furthest from the total-world fund/);
    await page.keyboard.press('PageUp');
    await until(() => settled(page), 'the step back to settle');
    assert.ok((await rows(page)).every(r => r.mark === null));
    await page.keyboard.press('Escape');
    await marksIn(page);
  });

  await step('Total U.S. moves every mark and no bar, and is still chosen after a reload', async () => {
    const before = await rows(page);
    await page.locator('#view-m1 [data-cmp="VTI"]').click();
    const want = ORDER.map(k => pct(share(CMP.VTI, 'sector', k)));
    const same = (r, i) => Math.abs(r.mark - share(CMP.VTI, 'sector', r.k) * before[0].bar / share(M, 'sector', ORDER[0])) < 0.004 && r.cc === want[i];
    await until(async () => (await rows(page)).every(same), 'every mark at its new place');
    const after = await rows(page);
    after.forEach((r, i) => { near(r.bar, before[i].bar, `${r.k} bar`, 0.0005); if (Math.abs(share(CMP.VT, 'sector', r.k) - share(CMP.VTI, 'sector', r.k)) > 0.001) assert.ok(Math.abs(r.mark - before[i].mark) > 0.001, `${r.k} mark`); });
    await text(page.locator('#panel'), /Furthest from the total U\.S\. fund/);
    await text(page.locator('#view-m1'), /The total U\.S\. fund/);
    await page.reload();
    await look(page, main);
    await toMix(page);
    assert.equal(await page.locator('#view-m1 [data-cmp="VTI"]').getAttribute('aria-pressed'), 'true');
    await marksIn(page);
    assert.deepEqual((await rows(page)).map(r => r.cc), want);
    await page.locator('#view-m1 [data-cmp="VT"]').click();
    await text(page.locator('#panel'), /Furthest from the total-world fund/);
  });

  await step('a comparison share past 40% moves its mark and no bar; a note about one side alone reads "has"', async () => {
    const doc = JSON.parse(await readFile(join(root, LIB, 'h/M3.json'), 'utf8'));
    doc.x.sector = { technology: 0.44, financials: 0.3, healthcare: 0.26 };
    const X = await open({ routes: [['**/h/M3.json', r => r.fulfill({ json: doc })]] });
    await look(X.page, even);
    await toMix(X.page);
    await marksIn(X.page);
    const before = await rows(X.page);
    await X.page.locator('#view-m1 [data-cmp="VTI"]').click();
    await until(async () => (await rows(X.page))[0].cc === '44.0%' && (await rows(X.page))[0].mark > 0.95, 'the mark at 44%');
    assert.deepEqual((await rows(X.page)).map(r => r.bar), before.map(r => r.bar));
    assert.match(await text(X.page.locator('#panel'), /Furthest from the total U\.S\. fund/), /\n27\.0% of the household has no sector yet\./);
    await clean(X);
  });

  await step('nothing about the household is sent: only plain reads of library files', async () => {
    assert.ok(A.log.asked.every(u => /^\/(\?lib=[^&]*)?$|^\/(css|js)\/|^\/tests\/fixtures\/lib-mix\/[\w./]+$/.test(u)), A.log.asked.join('\n'));
    await clean(A);
  });

  await step('the comparison fund\'s file is blocked: the household draws, with no marks and one line saying why', async () => {
    const X = await open({ routes: [['**/h/M2.json', r => r.abort()]] });
    await look(X.page, plain);
    await toMix(X.page);
    await text(X.page.locator('#view-m1'), rx(MISSING));
    const got = await rows(X.page);
    assert.equal(got.length, 12);
    assert.ok(got.every(r => r.mark === null && r.cc === ''), 'no marks, no figures');
    assert.equal(got[0].hh, pct(55000 / 105000)); assert.ok(got[0].bar > 0.5);
    assert.doesNotMatch(await text(X.page.locator('#panel'), /Stock money, sorted/), /Furthest|total-world|NaN/);
    await pick(X.page, 'technology');
    assert.doesNotMatch(await text(X.page.locator('#panel'), /^Technology/), /total-world|NaN/);
    await X.page.locator('#present').click();
    assert.deepEqual(await X.page.locator('#rail button').allInnerTexts(), ["The household's sectors", 'Where the companies are']);
    await X.page.keyboard.press('Escape');
    // the other fund is there, so the switch still works
    await X.page.locator('#view-m1 [data-cmp="VTI"]').click();
    await marksIn(X.page);
    assert.equal(await X.page.locator('#view-m1').getByText(MISSING).isVisible(), false);
    await text(X.page.locator('#panel'), /Furthest from the total U\.S\. fund/);
    await X.page.locator('#view-m1 [data-cmp="VT"]').click();
    await until(async () => await X.page.locator('#view-m1').getByText(MISSING).isVisible() && (await rows(X.page)).every(r => r.mark === null), 'the line again');
    await clean(X);
  });

  await step('the comparison arrives late: the household first with nothing said, then the marks fade in and nothing else moves', async () => {
    const held = [];
    const X = await open({ routes: [[/\/h\/M[23]\.json$/, r => { held.push(r); }]] });
    await look(X.page, plain);
    await toMix(X.page);
    const before = await rows(X.page), boxes = () => X.page.locator('#view-m1 h2, #view-m1 .seg, #view-m1 [data-sec], #view-m1 .hh').evaluateAll(es => es.map(e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); }));
    const at = await boxes();
    assert.deepEqual(before.map(r => [r.mark, r.cc]), before.map(() => [null, '']));
    assert.equal(await X.page.locator('#view-m1').getByText(MISSING).isVisible(), false);
    await pick(X.page, 'technology');
    await text(X.page.locator('#panel'), /^Technology/);
    await until(() => held.length === 2, 'both files asked for');
    for (const r of held) await r.continue();
    await marksIn(X.page);
    assert.deepEqual((await rows(X.page)).map(r => r.bar), before.map(r => r.bar));
    assert.deepEqual(await boxes(), at);
    assert.deepEqual(await picked(X.page), ['technology'], 'the sector picked stays picked');
    await text(X.page.locator('#panel'), /^Technology[\s\S]*The total-world fund holds 30\.0%\./);
    await clean(X);
  });

  await step('another household looked through while the comparison is on its way: the earlier answer is dropped', async () => {
    const held = [];
    const X = await open({ routes: [[/\/h\/M[23]\.json$/, r => { held.push(r); }]] });
    await look(X.page, plain);
    await until(() => held.length === 2, 'the first household\'s files asked for');
    await X.page.locator('#holdings').click();
    await X.page.locator('[data-act="restart"]').click();
    assert.equal(await X.page.locator('#view-mix').evaluate(e => e.childElementCount), 0, 'Start over clears the tab');
    assert.equal(await X.page.locator('#tab-mix').isDisabled(), true);
    await look(X.page, single);
    await toMix(X.page);
    await until(() => held.length === 4, 'the second household\'s files asked for');
    for (const r of held.slice(0, 2)) await r.continue();
    await X.page.waitForTimeout(400);
    assert.ok((await rows(X.page)).every(r => r.mark === null && r.cc === ''), 'the first answer draws nothing here');
    for (const r of held.slice(2)) await r.continue();
    await marksIn(X.page);
    assert.equal(await X.page.locator('#view-m1 h2').innerText(), 'Technology is 100% of the stock money.');
    await clean(X);
  });

  await step('bonds and cash only: one line says there is nothing to sort, and there is nothing to present', async () => {
    const X = await open();
    await look(X.page, bonds);
    await toMix(X.page);
    await text(X.page.locator('#view-m1'), rx(NONE));
    assert.equal(await X.page.locator('#view-m1 [data-sec], #view-m1 [data-cmp]').count(), 0, 'no empty frame');
    assert.equal(await X.page.locator('#present').isVisible(), false);
    await text(X.page.locator('#panel'), /Stock money, sorted/);
    await X.page.waitForTimeout(300);   // the comparison has settled: still nothing
    const all = `${await X.page.locator('#view-mix').innerText()} ${await X.page.locator('#panel').innerText()}`;
    assert.doesNotMatch(all, /NaN|Infinity|undefined|Furthest|total-world/);
    assert.match(all, /of the household's \$43,000\. Bonds and cash are left out\./);
    await X.page.keyboard.press('PageDown');
    await X.page.locator('#tab-look').click();
    assert.equal(await X.page.locator('#present').isVisible(), true);
    await clean(X);
  });

  await step('money that couldn\'t be read is named and sized, and never called no stock', async () => {
    const X = await open();
    await look(X.page, annuity);
    await toMix(X.page);
    const said = "$250,000 of this household couldn't be read, so it isn't counted here.";
    await text(X.page.locator('#panel'), rx(said));
    await pick(X.page, 'technology');
    await text(X.page.locator('#panel'), /^Technology/);
    await X.page.locator('#holdings').click();
    await X.page.locator('[data-act="restart"]').click();
    await look(X.page, unknown);
    await toMix(X.page);
    await text(X.page.locator('#panel'), rx(said));
    assert.doesNotMatch(await X.page.locator('#view-m1').innerText(), /holds no stock/);
    assert.equal(await X.page.locator('#present').isVisible(), false);
    await clean(X);
  });

  await step('#costs hides the Mix tab and reads nothing for it; All tabs brings it back', async () => {
    const X = await open({ hash: '#costs' });
    await look(X.page, plain, '#tab-costs');
    assert.equal(await X.page.locator('#tab-mix').isVisible(), false);
    assert.equal(X.log.asked.some(u => /\/h\/M[23]\.json/.test(u)), false);
    await X.page.locator('#alltabs').click();
    assert.equal(await X.page.locator('#tab-mix').isVisible(), true);
    await toMix(X.page);
    await marksIn(X.page);
    await clean(X);
  });

  await step('reduced motion: every step is instant, nothing waits', async () => {
    const X = await open({ reducedMotion: 'reduce' });
    await look(X.page, main);
    await toMix(X.page);
    await marksIn(X.page);
    await X.page.locator('#present').click();
    await X.page.keyboard.press('PageDown');
    assert.equal(await settled(X.page), true);
    assert.equal(await current(X.page), 1);
    assert.ok((await rows(X.page)).every(r => r.mark !== null));
    await clean(X);
  });

  await step('storage blocked: the switch still works for the visit', async () => {
    const X = await open({ init: () => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); } });
    await look(X.page, main);
    await toMix(X.page);
    await X.page.locator('#view-m1 [data-cmp="VTI"]').click();
    await text(X.page.locator('#panel'), /Furthest from the total U\.S\. fund/);
    await clean(X);
  });

  await step('at every size: nothing leaves the sheet, no label is cut or crossed by a mark, and the names are whole', async () => {
    const X = await open();
    await look(X.page, main);
    await toMix(X.page);
    await marksIn(X.page);
    for (const [width, height] of [[1720, 1440], [1920, 1080], [1366, 768], [1280, 720], [911, 512]]) {
      await X.page.setViewportSize({ width, height });
      await X.page.waitForTimeout(700);   // laid out again, and the labels have finished fading
      const bad = await X.page.evaluate(() => {
        const s = document.getElementById('sheet').getBoundingClientRect(), out = [];
        if (document.documentElement.scrollWidth > innerWidth + 0.5) out.push('the page is wider than the window');
        for (const e of document.querySelectorAll('#view-m1 h2, #view-m1 .seg, #view-m1 [data-sec], #view-m1 .hh, #view-m1 .cc')) { const r = e.getBoundingClientRect(); if (r.left < s.left || r.right > s.right) out.push(`${e.className} leaves the sheet`); }
        for (const r of document.querySelectorAll('#view-m1 [data-sec]')) {
          const nm = r.querySelector('.nm'), t = r.querySelector('.trk').getBoundingClientRect(), m = r.querySelector('.mk').getBoundingClientRect();
          if (nm.scrollWidth > nm.clientWidth + 1 || nm.getBoundingClientRect().right > t.left + 0.5) out.push(`${nm.textContent} is cut`);
          for (const i of r.querySelectorAll('.sb i')) {
            const b = i.querySelector('b'), q = b.getBoundingClientRect(), w = i.getBoundingClientRect();
            if (getComputedStyle(b).opacity === '0') continue;
            if (q.width > w.width) out.push(`${b.textContent} is cut in ${r.dataset.sec}`);
            if (m.right > q.left && m.left < q.right) out.push(`a mark crosses ${b.textContent} in ${r.dataset.sec}`);
          }
        }
        return out;
      });
      assert.deepEqual(bad, [], `${width}x${height}`);
      assert.deepEqual(await farShown(X.page), { rows: height > 512 ? 6 : 4, scrolls: false }, `the panel at ${width}x${height}`);
    }
    await clean(X);
  });

  // ----- part 2, Regions -----
  const R = await open();

  await step('Regions: the U.S., Developed and Emerging figures equal the engine\'s and, with "not yet sorted", add to 100%', async () => {
    const { page: p } = R;
    await look(p, main);
    await toRegions(p);
    await both(p);
    const got = await trio(p);
    assert.deepEqual(got, Object.fromEntries(GROUPS.map(g => [g.key, [pct(inGroup(M, g.key)), `${pct(inGroup(CMP.VT, g.key))} in the total-world fund`]])));
    near(inGroup(M, 'us') + inGroup(M, 'developed') + inGroup(M, 'emerging') + share(M, 'region', UN), 1, 'the engine', 1e-9);
    const c = await columns(p), un = c.mine.labels.find(l => l.k === UN);
    assert.equal(un.name, 'Not yet sorted'); assert.equal(un.fig, pct(share(M, 'region', UN)));
    near(Object.values(got).reduce((t, [f]) => t + parseFloat(f), parseFloat(un.fig)), 100, 'the figures shown', 0.21);
    // one scale for both columns: every block is as tall as its share of the stock
    const f = c.mine.blocks.find(b => b.k === 'us').h / share(M, 'region', 'us');
    for (const [col, m] of [['mine', M], ['theirs', CMP.VT]]) {
      assert.deepEqual(c[col].blocks.map(b => b.k), [...held(m), UN]);
      for (const b of c[col].blocks) near(b.h, share(m, 'region', b.k) * f, `${col} ${b.k}`, 2.5);
      assert.ok(c[col].blocks.every((b, i, a) => !i || b.y >= a[i - 1].y + a[i - 1].h - 0.5), `${col}: one above another`);
    }
    assert.equal(await p.locator('#view-m2 h2').innerText(), `${pct(inGroup(M, 'us'), 0)} of the stock money is in U.S. companies.`);
    assert.equal(await p.locator('#view-m2 h2 b').innerText(), pct(inGroup(M, 'us'), 0));
    assert.equal(await p.locator('#view-m2 .lead').innerText(), 'The same regions in both columns, in the same order. Lines that spread apart show where the total-world fund holds more.');
    assert.equal(await p.locator('#view-m2 .under').innerText(), `How the groups are drawn. Developed Asia is Hong Kong, Korea, Macau, Singapore and Taiwan; index providers differ on Korea and Taiwan. Israel is counted in Africa & Middle East. ${pct(share(M, 'region', UN))} of the household's stock money has no country yet.`);
  });

  await step('both columns list the regions in the same order: developed, emerging, then U.S.', async () => {
    const c = await columns(R.page), want = [...held(M, CMP.VT), UN];
    for (const [col, m] of [['mine', M], ['theirs', CMP.VT]]) {
      assert.deepEqual(c[col].labels.map(l => l.k), want, col);
      assert.deepEqual(c[col].labels.map(l => [l.name, l.fig]), want.map(k => [REGIONS[k] || 'Not yet sorted', pct(share(m, 'region', k))]));
      assert.ok(c[col].labels.every((l, i, a) => !i || l.y > a[i - 1].y), `${col}: top to bottom`);
    }
    assert.deepEqual([c.mine.head, c.theirs.head], ['This household', 'Total world']);
    // the lines join each region to itself, and nothing joins what isn't sorted
    assert.deepEqual(Object.keys(c.lines), held(M, CMP.VT));
    for (const [k, ls] of Object.entries(c.lines)) {
      for (const [col, at] of [['mine', l => l[1]], ['theirs', l => l.at(-1)]]) {
        const b = c[col].blocks.find(x => x.k === k);
        if (b) for (const l of ls) assert.ok(at(l) + c.top >= b.y - 1.5 && at(l) + c.top <= b.y + b.h + 1.5, `${k} in ${col}`);
      }
    }
  });

  await step('the panel: the money outside the United States, and the regions furthest from the comparison', async () => {
    const p = await text(R.page.locator('#panel'), /Furthest from the total-world fund/), out = m => inGroup(m, 'developed') + inGroup(m, 'emerging');
    // whole percents, so they aren't read as the sum of the group figures' decimals
    assert.match(p, rx(`Outside the United States\n\n${pct(out(M), 0)}\n`));
    assert.match(p, rx(`${usd(out(M) * M.stock)} of the stock money. The total-world fund holds ${pct(out(CMP.VT), 0)}.`));
    const far = furthest(Object.keys(REGIONS).map(k => [REGIONS[k], share(M, 'region', k), share(CMP.VT, 'region', k)]).filter(([, a, b]) => pct(a) !== pct(b)));
    assert.deepEqual(await panelRows(R.page), far.map(([l, a]) => [l, pct(a)]));
  });

  await step('hovering a region in either column names it and gives its share; clicking one does nothing', async () => {
    const { page: p } = R, c = await columns(p), before = await p.locator('#panel').innerHTML();
    for (const k of ['asia_developed', 'japan', 'us', UN]) {
      const name = REGIONS[k] || 'Not yet sorted', a = c.mine.blocks.find(b => b.k === k), b = c.theirs.blocks.find(x => x.k === k);
      assert.equal(await told(p, a), `${name}: ${pct(share(M, 'region', k))} of the stock money`);
      assert.equal(await told(p, b), `${name}: ${pct(share(CMP.VT, 'region', k))} in the total-world fund`);
      assert.equal(await told(p, c.mine.labels.find(l => l.k === k)), `${name}: ${pct(share(M, 'region', k))} of the stock money`, 'its label says the same');
      await p.mouse.click(a.x + a.w / 2, a.y + a.h / 2);
    }
    assert.equal(await p.locator('#panel').innerHTML(), before);
    const said = await p.locator('#view-m2 .pic svg[role="img"]').getAttribute('aria-label');
    for (const k of [...held(M, CMP.VT), UN]) for (const m of [M, CMP.VT]) assert.ok(said.toLowerCase().includes(`${REGIONS[k] || 'not yet sorted'} ${pct(share(m, 'region', k))}`.toLowerCase()), `${k} in the picture's label`);
  });

  await step('Total U.S. changes the second column and nothing of the household\'s', async () => {
    const { page: p } = R, before = (await columns(p)).mine.blocks;
    await p.locator('#view-m2 [data-cmp="VTI"]').click();
    await until(async () => (await columns(p)).theirs?.head === 'Total U.S.', 'the other fund\'s column');
    const c = await columns(p);
    assert.deepEqual(c.mine.blocks, before);
    assert.deepEqual(c.mine.labels.map(l => l.k), [...held(M, CMP.VTI), UN]);
    assert.deepEqual(c.theirs.labels.map(l => l.k), held(M, CMP.VTI), 'nothing unsorted in this fund, so no label for it');
    assert.ok(c.theirs.labels.some(l => l.fig === '0.0%'), 'a region only the household holds keeps its line in both lists');
    await text(p.locator('#view-m2 .lead'), /where the total U\.S\. fund holds more\./);
    await p.locator('#view-m2 [data-cmp="VT"]').click();
    await until(async () => (await columns(p)).theirs?.head === 'Total world', 'the first fund again');
  });

  await step('Present: the household first; then the lines draw across, then the second column; and on from Sectors', async () => {
    const { page: p } = R;
    await p.locator('#present').click();
    assert.deepEqual(await p.locator('#rail button').allInnerTexts(), ["The household's sectors", 'Beside the total-world fund', 'Where the companies are', 'Beside the total-world fund']);
    assert.equal(await current(p), 2, 'it starts on the part shown');
    assert.equal(await p.locator('#notes').innerText(), 'Each block is a share of the stock money, placed where the company is based.');
    await until(() => settled(p), 'the first step to settle');
    let c = await columns(p);
    const mine = c.mine.blocks;
    assert.equal(c.theirs, undefined); assert.deepEqual(c.lines, {});
    await until(async () => !/Furthest|total-world/.test(await p.locator('#panel').innerText()), 'the panel without the comparison');
    assert.deepEqual((await compared(p)).seen, []);
    const lead = p.locator('#view-m2 .lead'), was = await places(p);
    assert.equal(await lead.evaluate(e => e.getClientRects().length), 0, 'no lead while presenting, and no room kept for it');
    await p.keyboard.press('PageDown');
    assert.equal(await p.locator('#notes').innerText(), 'Follow the lines across: a band that widens is a region the total-world fund holds more of.');
    await p.waitForTimeout(900);
    const wide = () => p.locator('#view-m2 .drawn').evaluate(e => new DOMMatrix(getComputedStyle(e).transform).a);
    const half = await wide();
    assert.ok(half > 0.05 && half < 0.98, `the lines are part way across (${half})`);
    assert.equal((await columns(p)).theirs, undefined, 'the second column waits for them');
    const mid = await compared(p);
    assert.ok(mid.count > 3, 'the group small lines and the second column are there to come'); assert.deepEqual(mid.seen, [], 'nothing of the comparison\'s shows before the lines are across');
    assert.deepEqual(await places(p), was, 'nothing moves while they draw');
    await p.keyboard.press('PageDown'); await p.keyboard.press('PageUp');
    assert.equal(await current(p), 3, 'a key while the step settles is ignored');
    await until(() => settled(p), 'the step to settle');
    c = await columns(p);
    assert.equal(await wide(), 1);
    assert.equal(c.theirs.head, 'Total world'); assert.deepEqual(Object.keys(c.lines), held(M, CMP.VT));
    assert.deepEqual(c.mine.blocks, mine, 'the household\'s column has not moved');
    assert.deepEqual(await places(p), was, 'nor have the headline, the group figures and the switch');
    assert.equal((await compared(p)).full, true); assert.deepEqual(Object.values(await trio(p)).map(x => x[1]), GROUPS.map(g => `${pct(inGroup(CMP.VT, g.key))} in the total-world fund`));
    assert.equal(await lead.evaluate(e => e.getClientRects().length), 0);
    await text(p.locator('#panel'), /Furthest from the total-world fund/);
    await p.keyboard.press('PageUp');
    await until(() => settled(p), 'the step back to settle');
    assert.equal((await columns(p)).theirs, undefined);
    // back into Sectors, and forward again: Regions opens on the household alone
    await p.keyboard.press('PageUp');
    await until(async () => await settled(p) && await p.locator('#view-m1').isVisible(), 'Sectors');
    await p.keyboard.press('PageDown');
    assert.equal(await p.locator('#view-m2').isVisible(), true);
    assert.equal((await columns(p)).theirs, undefined, 'no glimpse of the comparison on the way in');
    await until(() => settled(p), 'the step to settle');
    await p.keyboard.press('Escape');
    await both(p);
    assert.equal(await lead.isVisible(), true, 'the lead is back outside Present');
    await clean(R);
  });

  await step('VT blocked: one column, no lines, no second heading, and one line says why', async () => {
    const X = await open({ routes: [['**/h/M2.json', r => r.abort()]] });
    await look(X.page, spread);
    await toRegions(X.page);
    await text(X.page.locator('#view-m2'), rx(MISSING));
    const c = await columns(X.page);
    assert.equal(c.theirs, undefined); assert.deepEqual(c.lines, {});
    assert.equal(await X.page.locator('#view-m2 [data-col="theirs"], #view-m2 [data-line]').count(), 0);
    assert.equal(c.mine.blocks.length, 12); assert.equal(c.mine.labels.length, 11, 'under 0.5% unsorted has no label of its own');
    const all = `${await X.page.locator('#view-m2').innerText()} ${await X.page.locator('#panel').innerText()} ${await X.page.locator('#view-m2 svg[role="img"]').getAttribute('aria-label')}`;
    assert.doesNotMatch(all, /total-world|Total world\n|both columns|Lines that spread|Furthest|NaN|undefined/);
    assert.match(all, /0\.4% of the household's stock money has no country yet\./);
    assert.deepEqual(await crowded(X.page), []);
    // it stands clear of both edges rather than against one
    const at = await X.page.evaluate(() => { const s = document.querySelector('#view-m2 .pic').getBoundingClientRect(), b = document.querySelector('#view-m2 [data-region] rect').getBoundingClientRect(); return (b.x + b.width / 2 - s.x) / s.width; });
    assert.ok(at > 0.4 && at < 0.75, `the column stands near the middle (${at})`);
    await X.page.locator('#present').click();
    assert.deepEqual(await X.page.locator('#rail button').allInnerTexts(), ["The household's sectors", 'Where the companies are']);
    await X.page.keyboard.press('Escape');
    await X.page.locator('#view-m2 [data-cmp="VTI"]').click();
    await both(X.page);
    assert.equal(await X.page.locator('#view-m2').getByText(MISSING).isVisible(), false);
    await clean(X);
  });

  await step('Regions while the comparison is on its way: the household alone, and nothing of its moves when it arrives', async () => {
    for (const path of [spread, few]) {
      const waiting = [];
      const X = await open({ routes: [['**/h/M3.json', r => { waiting.push(() => r.continue()); }], ['**/h/M2.json', r => { waiting.push(() => r.fulfill({ json: WORLD })); }]] });
      await look(X.page, path);
      await toRegions(X.page);
      const { mine, theirs } = await columns(X.page), at = () => X.page.locator('#view-m2 h2, #view-m2 .lead, #view-m2 .seg, #view-m2 [data-group] strong, #view-m2 .under').evaluateAll(es => es.map(e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); }));
      const was = await at();
      assert.equal(theirs, undefined);
      assert.ok(mine.labels.every(l => l.fig !== '0.0%'), 'nothing is said of a region before it is known to matter');
      assert.equal(await X.page.locator('#view-m2').getByText(MISSING).isVisible(), false);
      await until(() => waiting.length === 2, 'both files asked for');
      for (const go of waiting) await go();
      await both(X.page);
      const now = (await columns(X.page)).mine;
      assert.deepEqual(now.blocks, mine.blocks);
      assert.deepEqual(now.labels.filter(l => mine.labels.some(x => x.k === l.k)), mine.labels, path.split('/').pop());
      assert.equal(now.labels.filter(l => l.k !== UN).length, 11, 'and now every region has its label');
      assert.deepEqual(await at(), was);
      await text(X.page.locator('#panel'), /Furthest from the total-world fund/);
      await clean(X);
    }
  });

  await step('Regions with no stock, all of it in one place, or none of it sorted: each reads sensibly', async () => {
    const seen = async (path, fn) => {
      const X = await open();
      await look(X.page, path);
      await toRegions(X.page);
      await X.page.waitForTimeout(500);
      await fn(X.page, await X.page.locator('#view-m2').innerText(), await columns(X.page));
      assert.doesNotMatch(`${await X.page.locator('#view-m2').innerHTML()} ${await X.page.locator('#panel').innerText()}`, /NaN|Infinity|undefined/);
      if (path !== bonds) assert.deepEqual(await crowded(X.page), [], path);
      await clean(X);
    };
    await seen(bonds, async (p, t) => { assert.match(t, rx(NONE)); assert.equal(await p.locator('#view-m2 svg, #view-m2 [data-cmp]').count(), 0); });
    await seen(allUs, async (p, t, c) => {
      assert.match(t, /100% of the stock money is in U\.S\. companies\./);
      assert.deepEqual(c.mine.blocks.map(b => b.k), ['us']); assert.doesNotMatch(t, /no country yet/);
      assert.deepEqual(c.mine.labels.map(l => l.k), c.theirs.labels.map(l => l.k).filter(k => k !== UN));
      assert.match(await p.locator('#panel').innerText(), /United States\n+0%\n+\$0 of the stock money\./);
    });
    await seen(speck, async (p, t) => {
      assert.match(t, /^[^]*Over 99% of the stock money is in U\.S\. companies\./);
      assert.match(await p.locator('#panel').innerText(), /United States\n+Under 1%\n+\$200 of the stock money\./);
      assert.equal(await p.locator('#panel .big').evaluate(e => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().right <= document.getElementById('panel').getBoundingClientRect().right; }), true, 'it fits the panel');
    });
    await seen(abroad, async (p, t, c) => {
      assert.match(t, /None of the stock money is in U\.S\. companies\./);
      assert.deepEqual(c.mine.blocks.map(b => b.k), ['asia_developed'], 'the margin balance adds nothing');
      assert.equal((await trio(p)).developed[0], '100.0%');
    });
    await seen(mystery, async (p, t, c) => {
      assert.match(t, /60% of the stock money is in U\.S\. companies\./);
      assert.deepEqual(c.mine.labels.filter(l => l.k === UN).map(l => l.fig), ['40.0%']);
      assert.match(t, /40\.0% of the household's stock money has no country yet\./);
      assert.equal(c.lines[UN], undefined);
    });
    await seen(lost, async (p, t, c) => {
      assert.match(t, /None of the stock money could be sorted yet\./);
      assert.deepEqual([c.mine.blocks.map(b => b.k), c.mine.labels.map(l => l.fig), c.theirs], [[UN], ['100.0%'], undefined]);
      assert.doesNotMatch(t, /both columns|placed where|\b0\.0%/);
      assert.match(await p.locator('#panel').innerText(), /Stock money, sorted/);
    });
  });

  await step('Regions at every size, against both funds: no label overlaps another, leaves the picture, or touches a column', async () => {
    for (const path of [main, spread]) {
      const X = await open({ routes: [['**/h/M2.json', r => r.fulfill({ json: WORLD })]] });
      await look(X.page, path);
      await toRegions(X.page);
      for (const cmp of ['VT', 'VTI']) {
        await X.page.locator(`#view-m2 [data-cmp="${cmp}"]`).click();
        for (const [width, height] of [[1720, 1440], [1920, 1080], [1366, 768], [1280, 720], [911, 512]]) {
          await X.page.setViewportSize({ width, height });
          await X.page.waitForTimeout(650);   // laid out again, and settled
          await both(X.page);
          assert.deepEqual(await crowded(X.page), [], `${path.split('/').pop()} beside ${cmp} at ${width}x${height}`);
          const c = await columns(X.page);
          assert.deepEqual(c.mine.labels.map(l => l.k).filter(k => k !== UN), c.theirs.labels.map(l => l.k).filter(k => k !== UN), 'the same list on both sides');
          assert.ok([...c.mine.blocks, ...c.theirs.blocks].every(b => b.h >= 0.7), 'the thinnest block can still be seen');
          assert.equal((await farShown(X.page)).scrolls, false, `the panel at ${width}x${height}`);
        }
      }
      await clean(X);
    }
  });

  await step('at 911x512 the regions under 2% in both columns share a label within their own group', async () => {
    const X = await open({ viewport: { width: 911, height: 512 }, routes: [['**/h/M2.json', r => r.fulfill({ json: WORLD })]] });
    await look(X.page, spread);
    await toRegions(X.page);
    await both(X.page);
    const doc = JSON.parse(await readFile(join(root, LIB, 'h/M5.json'), 'utf8')), usf = JSON.parse(await readFile(join(root, LIB, 'h/M1.json'), 'utf8'));
    const res2 = new Map([['h1', { kind: 'fund', series: 'M1' }], ['h2', { kind: 'fund', series: 'M5' }]]);
    const S = mix(JSON.parse(await readFile(spread, 'utf8')), res2, new Map([['M1', usf], ['M5', doc]]), fixLib), W = mixOf(WORLD, fixLib);
    const small = g => GOF[g].filter(k => share(S, 'region', k) < 0.02 && share(W, 'region', k) < 0.02);
    assert.deepEqual([small('developed').length, small('emerging').length], [1, 3], 'one small region in one group, three in the other');
    await X.page.locator('#view-m2 .under').scrollIntoViewIfNeeded();   // the foot of the picture is below the fold here
    const c = await columns(X.page), sum = (m, ks) => pct(ks.reduce((t, k) => t + share(m, 'region', k), 0));
    for (const [col, m] of [['mine', S], ['theirs', W]]) {
      const ls = c[col].labels, joined = ls.filter(l => /smaller/.test(l.name));
      assert.deepEqual(joined.map(l => [l.name, l.fig]), [['3 smaller regions', sum(m, small('emerging'))]], col);
      assert.ok(ls.some(l => l.name === REGIONS[small('developed')[0]]), 'a group with only one keeps its name');
      assert.ok(small('emerging').every(k => !ls.some(l => l.name === REGIONS[k])));
      assert.equal(await told(X.page, joined[0]), `3 smaller regions: ${small('emerging').sort((a, b) => share(S, 'region', b) - share(S, 'region', a)).map(k => `${REGIONS[k]} ${pct(share(m, 'region', k))}`).join(', ')}`);
    }
    // in Present the picture is brought up into view, where its lines draw
    await X.page.locator('#present').click();
    await X.page.keyboard.press('PageDown');
    await X.page.waitForTimeout(2600);
    const seen = await X.page.evaluate(() => { const a = document.querySelector('#view-m2 .pic').getBoundingClientRect(), b = document.getElementById('view-m2').getBoundingClientRect(); return a.top >= b.top - 1 && a.bottom <= b.bottom + 1; });
    assert.equal(seen, true, 'the whole picture is on the sheet');
    await X.page.keyboard.press('Escape');
    // with room, every region has its own name again
    await X.page.setViewportSize({ width: 1366, height: 768 });
    await until(async () => (await columns(X.page)).mine.labels.length >= 11, 'every name');
    assert.ok((await columns(X.page)).mine.labels.every(l => !/smaller/.test(l.name)));
    await clean(X);
  });

  await step('Regions with reduced motion: both steps are instant and nothing draws itself', async () => {
    const X = await open({ reducedMotion: 'reduce' });
    await look(X.page, main);
    await toRegions(X.page);
    await both(X.page);
    await X.page.locator('#present').click();
    assert.equal((await columns(X.page)).theirs, undefined);
    await X.page.keyboard.press('PageDown');
    assert.equal(await settled(X.page), true);
    const c = await columns(X.page);
    assert.match(await X.page.locator('#view-m2 .lead').innerText(), /^The same regions in both columns/);
    assert.equal(c.theirs?.head, 'Total world'); assert.deepEqual(Object.keys(c.lines), held(M, CMP.VT));
    await clean(X);
  });
} catch { /* reported by step() */ }
finally {
  await browser.close();
  server.kill();
}
console.log(failed ? `\n${failed} failed (of ${n} run)` : `\nall ${n} passed`);
process.exit(failed ? 1 : 0);
