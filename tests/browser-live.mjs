// Live checks against the published site. Run on its own:
//   PW=<playwright package folder> node tests/browser-live.mjs
// BASE (optional) points the same checks at another address, e.g. BASE=http://127.0.0.1:8137/ with tools/serve.mjs
// running (a fix only reaches the live site after a push, so this confirms it locally first).
// SHOTS (optional) is the folder for screenshots; the default is "Portfolio Look-Through - checks" beside the
// site folder (local only, never committed).
//
// For each viewport: the sample household, then tests/fixtures/positions.csv, each looked through; every Present
// step of parts 1 to 3, of Mix, of Costs and of Taxes & location; Sources on each tab; Print (window.print is
// stubbed, the print pages are built); a screenshot of each part. Asserted: no console or page errors; every request
// goes to the site, the fund library, the shared rates file, TickerInside or (once LOOKUPS is set in the live
// js/config.js) the lookup host; no text overflows its box in the panel, the Mix views, the Costs table, the Taxes
// views or the Sources drawer; no holding's amount or cost basis, account name, account number or household label is
// ever in a request.
// Then the two blocked-library cases: a saved copy after one good load, and a fresh profile with every library
// request aborted. Clicks are real mouse clicks; keys are real key presses.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { SAMPLE } from '../js/sample.js';
import { FIGURES } from '../js/rates.js';

const PW = process.env.PW;
if (!PW) { console.error('Set PW to a Playwright package folder.'); process.exit(2); }
const { chromium } = await import(pathToFileURL(join(PW, 'index.mjs')).href);
const root = fileURLToPath(new URL('..', import.meta.url));
const BASE = (process.env.BASE || 'https://devanaire02.github.io/portfolio-look-through/').replace(/\/?$/, '/');
const SHOTS = process.env.SHOTS || join(root, '..', 'Portfolio Look-Through - checks');
mkdirSync(SHOTS, { recursive: true });
const CSV = join(root, 'tests', 'fixtures', 'positions.csv');
const GONE = "The fund library couldn't be reached, and no saved copy is here yet.";

const VIEWPORTS = [
  ['1720x1440', 1720, 1440], ['1920x1080', 1920, 1080], ['1366x768', 1366, 768],
  ['1147x960 (1720 at 150%)', 1147, 960], ['1280x720 (1920 at 150%)', 1280, 720], ['911x512 (1366 at 150%)', 911, 512],
];

// Hosts a request may go to (devanaire02.github.io serves both the fund library and the shared figures file).
// The lookup host counts only once LOOKUPS is set in the config the site serves.
const cfg = await (await fetch(BASE + 'js/config.js')).text();
const LOOKUPS = (cfg.match(/export const LOOKUPS\s*=\s*'([^']*)'/) || [, ''])[1];
const ALLOWED = new Set([new URL(BASE).hostname, 'devanaire02.github.io', 'tickerinside.com']);
if (LOOKUPS) ALLOWED.add(new URL(LOOKUPS).hostname);
const hostOk = h => ALLOWED.has(h) || h.endsWith('.tickerinside.com');
console.log(`Checking ${BASE}\nLOOKUPS: ${LOOKUPS || '(not set: bond lookups and the wanted list are off)'}\n`);

function need(cond, msg) { if (!cond) throw new Error(msg); }

// What must never appear in a request: every holding's amount and cost basis (both households), in plain digits and
// with commas, the totals, the account names and numbers, and the household's label. Matched in the URL (as sent and
// decoded) and the body, as whole tokens, so a figure inside a longer id or number isn't a match.
const amounts = new Set(), names = new Set();
const amount = v => { const n = Math.abs(Number(v)); if (n) amounts.add(n); };
for (const h of SAMPLE.holdings) { amount(h.value); amount(h.basis); }
for (const a of SAMPLE.accounts) names.add(a.name);
names.add(SAMPLE.label);
amount(SAMPLE.holdings.reduce((t, h) => t + h.value, 0));
const cells = line => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)].map(m => m[1].replace(/^"|"$/g, ''));
const rows = readFileSync(CSV, 'utf8').split(/\r?\n/).map(cells);
const head = rows.findIndex(r => r.includes('Account Number'));
const col = name => rows[head].indexOf(name);
for (const r of rows.slice(head + 1)) {
  if (!/^Z\d+$/.test(r[col('Account Number')] || '')) { if (/total/i.test(r[0] || '')) amount((r[col('Current Value')] || '').replace(/[$,]/g, '')); continue; }
  for (const c of ['Current Value', 'Cost Basis Total']) amount((r[col(c)] || '').replace(/[^0-9.]/g, ''));
  names.add(r[col('Account Number')]);
  names.add(r[col('Account Name')]);
  names.add(r[col('Account Name')].replace(/\s+X\d{4}$/, ''));
}
need(amounts.size > 20 && names.size > 8, `private values read from the fixtures (${amounts.size} amounts, ${names.size} names)`);
const escRe = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PRIVATE = [
  ...[...amounts].flatMap(n => [...new Set([String(n), n.toLocaleString('en-US')])])
    .map(t => [t, new RegExp(`(?<![0-9A-Za-z]|\\d[.,])${escRe(t)}(?![0-9A-Za-z]|,\\d)`)]),
  ...[...names].map(t => [t, new RegExp(`(?<![0-9A-Za-z])${escRe(t)}(?![0-9A-Za-z])`, 'i')]),
];
const decoded = t => { try { return decodeURIComponent(t.replace(/\+/g, ' ')); } catch { return t; } };
const privateHits = requests => requests.flatMap(r => {
  const seen = [r.url, decoded(r.url), r.body, decoded(r.body)];
  return PRIVATE.filter(([, re]) => seen.some(t => re.test(t))).map(([p]) => `${p} in ${r.url.slice(0, 100)}`);
});
// Against a local BASE the lookup host turns this origin away (CORS): that one message, and the failed load the
// browser logs with it, are expected there and nowhere else.
const LOCAL = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(BASE).hostname);
const tolerated = [];
function unexpected(errors) {
  if (!LOCAL || !LOOKUPS) return errors;
  const refused = e => e.startsWith(`Access to fetch at '${new URL(LOOKUPS).origin}/`)
    && e.includes(`from origin '${new URL(BASE).origin}' has been blocked by CORS policy`);
  let paired = errors.filter(refused).length;
  return errors.filter(e => {
    if (refused(e)) { tolerated.push(e); return false; }
    if (paired && e === 'Failed to load resource: net::ERR_FAILED') { paired--; return false; }
    return true;
  });
}

const results = [];   // { viewport, name, ok, detail }
const until = async (fn, what, timeout = 30000) => {
  const end = Date.now() + timeout;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise(r => setTimeout(r, 80));
  }
};
const text = async (loc, re, timeout = 30000) => {
  let last = '';
  await until(async () => { try { last = await loc.first().innerText({ timeout: 500 }); return re.test(last); } catch { return false; } }, `${re} (saw ${JSON.stringify(last.slice(0, 160))})`, timeout);
};

const browser = await chromium.launch();

// A fresh profile (a new context), with every request, error and page error logged.
async function open(viewport, { routes = [] } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
  const log = { requests: [], outside: [], errors: [], bad: [] };
  await ctx.addInitScript(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  for (const [glob, fn] of routes) await ctx.route(glob, fn);
  const page = await ctx.newPage();
  page.on('request', r => {
    const u = new URL(r.url());
    if (u.protocol === 'data:' || u.protocol === 'blob:') return;
    log.requests.push({ url: r.url(), body: r.postData() || '' });
    if (!hostOk(u.hostname)) log.outside.push(r.url());
  });
  page.on('pageerror', e => log.errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') log.errors.push(m.text()); });
  page.on('response', r => { const u = new URL(r.url()); if (hostOk(u.hostname) && u.hostname !== 'tickerinside.com' && r.status() >= 400) log.bad.push(`${r.status()} ${u.hostname}${u.pathname}`); });
  await page.goto(BASE);
  return { ctx, page, log };
}

// Text that spills out of its box: wider than the box it sits in, or past the side of the area it belongs to.
const overflow = (page, rootSel) => page.evaluate(sel => {
  const box = document.querySelector(sel);
  if (!box) return [];
  const R = box.getBoundingClientRect(), bad = [];
  for (const el of box.querySelectorAll('*')) {
    if (el.closest('svg') && el.tagName !== 'svg') continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    const scroller = el.closest('[style*="overflow"], .scroll');
    // a long name cut short with an ellipsis is the design, not a spill
    const cut = cs.textOverflow === 'ellipsis' && cs.overflowX === 'hidden';
    if (!cut && cs.display !== 'inline' && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && !['auto', 'scroll'].includes(cs.overflowX))
      bad.push(`${el.tagName.toLowerCase()}.${el.className}: text wider than its box (${el.scrollWidth} > ${el.clientWidth}) "${el.textContent.trim().slice(0, 40)}"`);
    else if (r.right > R.right + 1.5 || r.left < R.left - 1.5) {
      // a row of a table that scrolls sideways on its own is allowed
      let p = el.parentElement, scrolls = false;
      while (p && p !== box.parentElement) { const o = getComputedStyle(p).overflowX; if ((o === 'auto' || o === 'scroll') && p.scrollWidth > p.clientWidth) { scrolls = true; break; } p = p.parentElement; }
      if (!scrolls && !scroller) bad.push(`${el.tagName.toLowerCase()}.${el.className}: past the side of ${sel} "${el.textContent.trim().slice(0, 40)}"`);
    }
  }
  return bad.slice(0, 8);
}, rootSel);

const pageFits = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 0.5);

// The look-through tab is open with its lines drawn.
const looked = page => until(async () => (await page.locator('#tab-look').getAttribute('aria-current')) === 'page'
  && (await page.locator('#view-a path.th').count()) > 0, 'the Look-through tab with its lines');
const costsOpen = page => until(async () => (await page.locator('#tab-costs').getAttribute('aria-current')) === 'page'
  && (await page.locator('#view-costs').isVisible()), 'the Costs tab');
const settled = page => page.evaluate(() => !document.body.classList.contains('busy'));
const beatNow = page => page.locator('#rail button').evaluateAll(bs => ({ at: bs.findIndex(b => b.getAttribute('aria-current') === 'step'), n: bs.length }));

// Steps through every Present step on the tab that is open, with the three step keys in turn, one key back and F.
async function stepThrough(page, tab, problems) {
  const box = { mix: '#view-mix', costs: '#view-costs', taxes: '#view-taxes' }[tab] || '#view-main';
  await page.locator('#present').click();
  await until(async () => (await page.locator('#rail button').count()) > 0, 'the Present rail');
  let { at, n } = await beatNow(page);
  need(n > 1, `Present has steps on ${tab}`);
  const keys = ['ArrowRight', ' ', 'PageDown'];
  let k = 0, steps = 0;
  const check = async where => {
    const o = [...await overflow(page, '#panel'), ...await overflow(page, box)];
    if (o.length) problems.push(`${where}: ${o.slice(0, 3).join(' | ')}`);
    if (!(await pageFits(page))) problems.push(`${where}: the page is wider than the window`);
  };
  await until(() => settled(page), 'the first step to settle');
  await check(`${tab} step 1`);
  // F from the first step shows the first part whole: its last step. (At the end, a last part of one step, as on
  // Taxes & location, would leave F nothing to do.) Then a rail click jumps back to the first step.
  const start = at;
  const endOfFirst = await page.locator('#rail button').evaluateAll((bs, from) => {
    const next = bs.findIndex((b, i) => i > from && b.classList.contains('part'));
    return next < 0 ? bs.length - 1 : next - 1;
  }, start);
  if (tab === 'taxes') need(endOfFirst > start, `the first part on ${tab} has more than one step`);
  await page.keyboard.press('f');
  await until(async () => (await beatNow(page)).at === endOfFirst, `Full view (F) from the first step to step ${endOfFirst + 1}`);
  await until(() => settled(page), 'Full view to settle');
  await check(`${tab} full view of the first part`);
  await page.locator('#rail button').nth(start).click();
  await until(async () => (await beatNow(page)).at === start, 'back to the first step');
  await until(() => settled(page), 'the first step to settle again');
  while (at < n - 1) {
    const before = at;
    await page.keyboard.press(keys[k++ % 3]);
    await until(async () => (await beatNow(page)).at === before + 1, `step ${before + 2}`);
    await until(() => settled(page), `step ${before + 2} to settle`);
    at = before + 1; steps++;
    await check(`${tab} step ${at + 1} of ${n}`);
    if (steps === 2) {   // one key back, then forward again
      await page.keyboard.press('ArrowLeft');
      await until(async () => (await beatNow(page)).at === at - 1, 'one step back');
      await until(() => settled(page), 'the step back to settle');
      await page.keyboard.press('ArrowRight');
      await until(async () => (await beatNow(page)).at === at, 'forward again');
      await until(() => settled(page), 'forward again to settle');
    }
  }
  await page.keyboard.press('ArrowLeft');
  await until(async () => (await beatNow(page)).at === n - 2, 'back from the last step');
  await until(() => settled(page), 'the last step back to settle');
  // F shows the last step of the part on screen; a part of one step (If sold today) leaves n - 2 in the part before
  const nextPart = await page.locator('#rail button').evaluateAll((bs, from) => bs.findIndex((b, i) => i > from && b.classList.contains('part')), n - 2);
  const full = nextPart < 0 ? n - 1 : nextPart - 1;
  await page.keyboard.press('f');
  await until(async () => (await beatNow(page)).at === full, 'Full view (F)');
  await page.keyboard.press('Escape');
  await until(async () => (await page.locator('#rail').isHidden()), 'Present to stop');
  return n;
}

// Print from whichever tab is open: the pages for the look-through, Mix, Costs and Taxes & location are all built. It
// may wait for the comparison funds and the tax figures first.
async function printPages(page) {
  const before = await page.evaluate(() => window.__printed);
  await page.locator('#print').click();
  await until(async () => (await page.evaluate(() => window.__printed)) === before + 1, 'Print to ask for the dialog');
  const keys = await page.locator('#pp > section').evaluateAll(ss => ss.map(s => s.dataset.sec));
  need(keys.join() === 'a,b,c,m1,m2,m3,costs,t1,t2,t3', `Print builds three parts, m1 to m3, Costs and t1 to t3 (built ${keys.join()})`);
  need((await page.locator('#pp > section.note').count()) === 0, 'no Taxes page is left out of print');
}

// A tab of three parts, Mix or Taxes & location: each part whole, every Present step of the three, its Sources drawer
// and Print. ready is on the first part once all its figures are in.
const MIX = { tab: 'mix', name: 'Mix', ids: 'm1,m2,m3', ready: '#view-m1 .mxv.in' };
const TAXES = { tab: 'taxes', name: 'Taxes & location', ids: 't1,t2,t3', ready: '#view-t1 .txp' };
async function threeParts(page, which, shotName, problems, { tab, name, ids, ready }) {
  await page.locator(`#tab-${tab}`).click();
  await until(async () => (await page.locator(`#tab-${tab}`).getAttribute('aria-current')) === 'page'
    && (await page.locator(ready).isVisible()), `the ${name} tab`);
  const parts = await page.locator('#parts button').evaluateAll(bs => bs.map(b => b.dataset.part));
  need(parts.join() === ids, `${name} has its three parts (saw ${parts.join()})`);
  for (const id of parts) {
    await page.locator(`#parts button[data-part="${id}"]`).click();
    await until(async () => (await page.locator(`#view-${id}`).getAttribute('hidden')) === null, `part ${id}`);
    await page.waitForTimeout(900);
    const o = [...await overflow(page, '#panel'), ...await overflow(page, `#view-${id}`)];
    if (o.length) problems.push(`${which} ${id} whole: ${o.slice(0, 3).join(' | ')}`);
    if (!(await pageFits(page))) problems.push(`${which} ${id}: the page is wider than the window`);
    await page.screenshot({ path: join(SHOTS, `${shotName}-${which}-${tab}-${id}.png`) });
  }
  await page.locator(`#parts button[data-part="${parts[0]}"]`).click();
  await page.waitForTimeout(400);
  const n = await stepThrough(page, tab, problems);

  await page.locator('#sources').click();
  await page.locator(`#drawer.open[data-kind="${tab === 'taxes' ? 'tax' : tab}"]`).waitFor();
  await page.waitForTimeout(600);
  const so = await overflow(page, '#drawer');
  if (so.length) problems.push(`${which} ${name} Sources: ${so.slice(0, 3).join(' | ')}`);
  need((await page.locator('#drawer tr.hold').count()) > 0, `${name} Sources lists the holdings`);
  await page.screenshot({ path: join(SHOTS, `${shotName}-${which}-${tab}-sources.png`) });
  await page.locator('#drawer [data-close]').click();
  await until(async () => (await page.locator('#drawer').count()) === 0, `Sources to close on ${name}`, 5000);

  await printPages(page);
  return `${tab} ${n} steps, sources, print`;
}

// One household, from the empty holdings screen to every check.
async function household(page, log, vp, which, shotName, problems) {
  const done = [];
  if (which === 'sample') await page.locator('[data-act="sample"]').click();
  else await page.locator('input[data-in="positions"]').setInputFiles(CSV);
  await until(async () => (await page.locator('[data-act="look"]').count()) > 0 && !(await page.locator('[data-act="look"]').isDisabled()), 'Look through to be ready');
  await page.locator('[data-act="look"]').click();
  await looked(page);
  need(await pageFits(page), `${which}: the page is wider than the window`);

  // each part whole: a screenshot, and the panel and picture checked
  for (const [id, name] of [['a', 'part1'], ['b', 'part2'], ['c', 'part3']]) {
    await page.locator(`#parts button[data-part="${id}"]`).click();
    await until(async () => (await page.locator(`#view-${id}`).getAttribute('hidden')) === null, `part ${id}`);
    await page.waitForTimeout(700);
    const o = [...await overflow(page, '#panel'), ...await overflow(page, `#view-${id}`)];
    if (o.length) problems.push(`${which} ${name} whole: ${o.slice(0, 3).join(' | ')}`);
    await page.screenshot({ path: join(SHOTS, `${shotName}-${which}-${name}.png`) });
  }
  await page.locator('#parts button[data-part="a"]').click();
  await page.waitForTimeout(400);
  const nLook = await stepThrough(page, 'look', problems);
  done.push(`look-through ${nLook} steps`);

  // Sources, from the footer, on the Look-through tab
  await page.locator('#sources').click();
  await page.locator('#drawer.open').waitFor();
  await page.waitForTimeout(600);
  const so = await overflow(page, '#drawer');
  if (so.length) problems.push(`${which} Sources: ${so.slice(0, 3).join(' | ')}`);
  need((await page.locator('#drawer tr.hold').count()) > 0, 'Sources lists the holdings');
  await page.screenshot({ path: join(SHOTS, `${shotName}-${which}-sources.png`) });
  await page.locator('#drawer [data-close]').click();
  await until(async () => (await page.locator('#drawer').count()) === 0, 'Sources to close', 5000);
  done.push('sources');

  // Print: the pages are built; the browser's own dialog is stubbed
  await printPages(page);
  done.push('print');

  done.push(await threeParts(page, which, shotName, problems, MIX));

  // Costs
  await page.locator('#tab-costs').click();
  await costsOpen(page);
  await page.waitForTimeout(700);
  const co = [...await overflow(page, '#panel'), ...await overflow(page, '#view-costs')];
  if (co.length) problems.push(`${which} Costs whole: ${co.slice(0, 3).join(' | ')}`);
  await page.screenshot({ path: join(SHOTS, `${shotName}-${which}-costs.png`) });
  const nCosts = await stepThrough(page, 'costs', problems);
  done.push(`costs ${nCosts} steps`);
  await page.locator('#sources').click();
  await page.locator('#drawer.open').waitFor();
  await page.locator('#drawer [data-close]').click();
  await until(async () => (await page.locator('#drawer').count()) === 0, 'Sources to close on Costs', 5000);
  done.push(await threeParts(page, which, shotName, problems, TAXES));
  await page.locator('#tab-look').click();
  await looked(page);
  return done;
}

async function run(vp, w, h) {
  const shotName = vp.split(' ')[0];
  const { ctx, page, log } = await open({ width: w, height: h });
  const problems = [], did = [];
  const one = async (name, fn) => {
    try { did.push(`${name}: ${(await fn()).join(', ')}`); }
    catch (e) { problems.push(`${name}: ${String(e.message || e).split('\n')[0]}`); }
  };
  await page.locator('[data-act="sample"]').waitFor({ timeout: 30000 }).catch(e => problems.push(`the holdings screen did not open: ${e.message.split('\n')[0]}`));
  await one('sample household', () => household(page, log, vp, 'sample', shotName, problems));
  // back to the holdings screen, start over, and bring the positions download in
  await one('positions download', async () => {
    await page.locator('#holdings').click();
    await page.locator('[data-act="restart"]').click();
    await page.locator('[data-door="positions"]').waitFor();
    return household(page, log, vp, 'positions', shotName, problems);
  });

  // privacy and network
  const hits = privateHits(log.requests);
  if (hits.length) problems.push(`the household appears in a request: ${hits.slice(0, 3).join(' | ')}`);
  // the shared rates file: asked for, and only from devanaire02.github.io
  const figures = log.requests.filter(r => /\/figures\/|limits\.json/.test(new URL(r.url).pathname));
  if (!figures.some(r => r.url === FIGURES)) problems.push('the shared rates file was never asked for');
  if (figures.some(r => new URL(r.url).hostname !== 'devanaire02.github.io')) problems.push(`the rates were asked of another host: ${figures.map(r => r.url).join(', ')}`);
  if (log.outside.length) problems.push(`requests to hosts not allowed: ${[...new Set(log.outside.map(u => new URL(u).hostname))].join(', ')}`);
  const errors = unexpected(log.errors);
  if (errors.length) problems.push(`console or page errors: ${errors.slice(0, 3).join(' | ')}`);
  if (log.bad.length) problems.push(`failed responses: ${log.bad.slice(0, 4).join(', ')}`);
  const hosts = {};
  for (const r of log.requests) { const hs = new URL(r.url).hostname; hosts[hs] = (hosts[hs] || 0) + 1; }
  results.push({ viewport: vp, ok: !problems.length, problems, did, requests: log.requests.length, hosts });
  console.log(`${problems.length ? '✘' : '✔'} ${vp}: ${log.requests.length} requests (${Object.entries(hosts).map(([k, v]) => `${k} ${v}`).join(', ')})`);
  for (const d of did) console.log(`    ${d}`);
  for (const p of problems) console.log(`    PROBLEM ${p}`);
  await ctx.close();
}

async function blocked() {
  const problems = [];
  // 1. a saved copy after one good load
  {
    const lib = new RegExp('^https://devanaire02\\.github\\.io/fund-library/');
    const state = { block: false };
    const { ctx, page, log } = await open({ width: 1720, height: 1440 }, { routes: [[u => lib.test(u.href), r => (state.block ? r.abort() : r.continue())]] });
    try {
      await text(page.locator('#panel'), /Fund data from /);
      need(!/saved copy/.test(await page.locator('#panel').innerText()), 'a good first load does not say saved copy');
      await page.locator('[data-act="sample"]').click();
      await until(async () => !(await page.locator('[data-act="look"]').isDisabled()), 'Look through to be ready');
      await page.locator('[data-act="look"]').click();
      await looked(page);
      state.block = true;
      await page.reload();
      await text(page.locator('#panel'), /Fund data from .*\(saved copy\)/);
      await page.locator('[data-act="sample"]').click();
      await until(async () => !(await page.locator('[data-act="look"]').isDisabled()), 'Look through to be ready from the saved copy');
      await page.locator('[data-act="look"]').click();
      await looked(page);
      await page.screenshot({ path: join(SHOTS, 'saved-copy-look.png') });
      const real = log.errors.filter(e => !/Failed to load resource|net::ERR_FAILED/.test(e));
      if (real.length) problems.push(`saved copy: errors ${real.slice(0, 2).join(' | ')}`);
    } catch (e) { problems.push(`saved copy: ${String(e.message || e).split('\n')[0]}`); }
    await ctx.close();
  }
  // 2. a fresh profile with every library request aborted
  {
    const lib = new RegExp('^https://devanaire02\\.github\\.io/fund-library/');
    const { ctx, page, log } = await open({ width: 1366, height: 768 }, { routes: [[u => lib.test(u.href), r => r.abort()]] });
    try {
      await text(page.locator('#view-holdings'), new RegExp(GONE.replace(/[.?']/g, '\\$&')));
      need(await page.locator('#tab-look').isDisabled(), 'no Look-through tab without the library');
      const box = page.locator('textarea[data-in="typed"]');
      await box.click(); await box.fill('VOO 310,000\nBND 90,000');
      await page.locator('[data-act="typed"]').click();
      await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 2, 'two typed rows', 8000);
      need(await page.locator('[data-act="look"]').isDisabled(), 'Look through stays off without the library');
      await page.screenshot({ path: join(SHOTS, 'no-library.png') });
      const real = log.errors.filter(e => !/Failed to load resource|net::ERR_FAILED/.test(e));
      if (real.length) problems.push(`no library: errors ${real.slice(0, 2).join(' | ')}`);
    } catch (e) { problems.push(`no library: ${String(e.message || e).split('\n')[0]}`); }
    await ctx.close();
  }
  results.push({ viewport: 'blocked library', ok: !problems.length, problems, did: ['saved copy after one good load', 'fresh profile with every library request aborted'] });
  console.log(`${problems.length ? '✘' : '✔'} blocked library: saved copy, then the plain message`);
  for (const p of problems) console.log(`    PROBLEM ${p}`);
}

try {
  for (const [vp, w, h] of VIEWPORTS) await run(vp, w, h);
  await blocked();
} finally {
  await browser.close();
}
writeFileSync(join(SHOTS, 'live-results.json'), JSON.stringify({ base: BASE, lookups: LOOKUPS, when: new Date().toISOString(), results }, null, 2));
if (tolerated.length) console.log(`\nexpected on a local BASE, ${tolerated.length} times: ${tolerated[0]}`);
const failed = results.filter(r => !r.ok).length;
console.log(failed ? `\n${failed} of ${results.length} failed` : `\nall ${results.length} passed`);
process.exit(failed ? 1 : 0);
