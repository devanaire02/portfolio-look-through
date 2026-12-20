// Browser test for the Look-through tab. Run on its own: PW=<playwright package folder> node tests/browser-look.mjs
// Serves the repo with tools/serve.mjs on a free port and opens the sample household with the fixture library
// (?lib=…&sample=1, honoured only on this machine). TickerInside answers 404 from a stub; any other outside
// request is refused and fails the test. Clicks are real mouse clicks; keys are real key presses.
import { spawn } from 'node:child_process';
import { readFile, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { Library } from '../js/library.js';
import { resolveAll } from '../js/resolve.js';
import { collectDocs } from '../js/views/holdings.js';
import { lookThrough, lineUnit } from '../js/engine/lookthrough.js';
import { stockGroups, pairs } from '../js/engine/overlap.js';
import { costs } from '../js/engine/costs.js';
import { SAMPLE } from '../js/sample.js';
import { usd, kd, pct } from '../js/format.js';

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

const server = spawn(process.execPath, ['tools/serve.mjs'], { cwd: root, env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((ok, no) => {
  server.stdout.on('data', d => { const m = String(d).match(/http:\/\/127\.0\.0\.1:\d+\//); if (m) ok(m[0]); });
  server.on('exit', c => no(new Error(`server exited (${c})`)));
  setTimeout(() => no(new Error('server did not start')), 5000);
});
const browser = await chromium.launch();

async function open({ viewport = { width: 1720, height: 1440 }, query = '?lib=/tests/fixtures/lib/&sample=1', reducedMotion = 'no-preference', routes = [] } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion });
  const log = { outside: [], bad: [], errors: [] };
  await ctx.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.hostname === '127.0.0.1') return route.continue();
    if (u.hostname === 'tickerinside.com' || u.hostname.endsWith('.tickerinside.com')) {
      return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{}' });
    }
    log.outside.push(u.href);
    return route.abort();
  });
  for (const [glob, fn] of routes) await ctx.route(glob, fn);   // registered last, so they answer first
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

try {
  const A = await open();
  const { page } = A;

  await step('the sample opens straight into the Look-through tab, and the lines draw', async () => {
    await looked(page);
    assert.equal(await page.locator('#view-holdings').isVisible(), false);
    assert.equal(await page.locator('#present').isVisible(), true);
    assert.equal(await page.locator('#full').isVisible(), false);
    assert.equal(await page.locator('#parts button').count(), 1);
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

  await step('Present: five steps, PageDown and PageUp step, one step settles before the next', async () => {
    await page.locator('#present').click();
    await until(async () => (await page.locator('#rail button').count()) === 5, 'five steps on the rail');
    assert.deepEqual(await page.locator('#rail button').allInnerTexts(),
      ['The funds', 'Opened up', nice(BIG.n), `${TOP.a.label} and ${TOP.b.label}`, 'The whole picture']);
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

  await step('with reduced motion every step is instant', async () => {
    const R = await open({ reducedMotion: 'reduce', viewport: { width: 1366, height: 768 } });
    await looked(R.page);
    await R.page.locator('#present').click();
    for (let i = 1; i < 5; i++) { await R.page.keyboard.press('PageDown'); assert.equal(await current(R.page), i); }
    assert.deepEqual(R.log.errors, []); assert.deepEqual(R.log.outside, []);
    await R.ctx.close();
  });
} catch { /* reported by step() */ }
finally {
  await browser.close();
  server.kill();
}
console.log(failed ? `\n${failed} failed (of ${n} run)` : `\nall ${n} passed`);
process.exit(failed ? 1 : 0);
