// What the Mix tab's browser tests share: the repo served with tools/serve.mjs on a free port, a browser, pages opened
// on the small fixture library lib-mix (?lib=…, honoured only on this machine), and the steps' names and results.
// TickerInside answers 404 from a stub; any other outside request is refused, and clean() fails the test on it.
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
import { mix } from '../js/engine/mix.js';

const PW = process.env.PW;
if (!PW) { console.error('Set PW to a Playwright package folder.'); process.exit(2); }
const { chromium } = await import(pathToFileURL(join(PW, 'index.mjs')).href);
export const root = fileURLToPath(new URL('..', import.meta.url));
const tmp = await mkdtemp(join(tmpdir(), 'lt-mix-'));
export const LIB = '/tests/fixtures/lib-mix/';

// ----- households, and what the engine makes of one -----
export const row = (id, sym, value, o = {}) => ({ id, acct: 'a1', sym, cusip: null, desc: sym || 'Cash', value, qty: null, basis: null, cash: false, kind: null, bond: null, ...o });
export const household = holdings => ({ v: 1, label: '', accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }, { id: 'a2', name: 'IRA', type: 'traditional' }], holdings, settings: { growth: 0.05 } });
export const save = async (name, h) => { const p = join(tmp, name); await writeFile(p, JSON.stringify(h)); return p; };
export const fixLib = new Library({
  base: 'fixture:', cacheStore: null,
  fetchImpl: async url => { try { return new Response(await readFile(join(root, LIB, url.slice(8)), 'utf8')); } catch { return new Response('', { status: 404 }); } },
});
await fixLib.load();
// A household's mix, worked out here from the same library. docOf stands in for some of its files.
export async function engine(h, docOf = s => fixLib.doc(s)) {
  const res = await resolveAll(structuredClone(h), fixLib, { lookups: '', storage: { getItem: () => null, setItem: () => {} }, fetchImpl: async () => new Response('{}', { status: 404 }) });
  return mix(h, res, await collectDocs(res, docOf), fixLib);
}
export const MISSING = "The comparison fund couldn't be read just now, so only the household is shown.";
export const LATE = 'The comparison fund was still being read when this was printed.';
export const NONE = 'This household holds no stock, so there is nothing to sort here.';
export const rx = s => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

// ----- the page -----
const server = spawn(process.execPath, ['tools/serve.mjs'], { cwd: root, env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((ok, no) => {
  server.stdout.on('data', d => { const m = String(d).match(/http:\/\/127\.0\.0\.1:\d+\//); if (m) ok(m[0]); });
  server.on('exit', c => no(new Error(`server exited (${c})`)));
  setTimeout(() => no(new Error('server did not start')), 5000);
});
const browser = await chromium.launch();

export async function open({ viewport = { width: 1720, height: 1440 }, hash = '', reducedMotion = 'no-preference', routes = [], init = null } = {}) {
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

export async function text(loc, re, timeout = 6000) {
  const end = Date.now() + timeout;
  let last = '';
  for (;;) {
    try { last = await loc.first().innerText({ timeout: 500 }); if (re.test(last)) return last; } catch { /* not there yet */ }
    if (Date.now() > end) throw new Error(`expected ${re} but saw ${JSON.stringify(last.slice(0, 400))}`);
    await new Promise(r => setTimeout(r, 80));
  }
}
export async function until(fn, what, timeout = 6000) {
  const end = Date.now() + timeout;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise(r => setTimeout(r, 40));
  }
}
let failed = 0, n = 0;
export async function step(name, fn) {
  n++;
  try { await fn(); console.log(`✔ ${name}`); }
  catch (e) { failed++; console.log(`✘ ${name}\n  ${String(e.stack || e).split('\n').slice(0, 10).join('\n  ')}`); throw e; }
}
// Every step has run, or one has failed: closes the browser and the server, and says so.
export async function finish() {
  await browser.close();
  server.kill();
  console.log(failed ? `\n${failed} failed (of ${n} run)` : `\nall ${n} passed`);
  process.exit(failed ? 1 : 0);
}

// A saved client file, looked through (the page lands on the first tab), then the Mix tab.
export async function look(page, path, tab = '#tab-look') {
  await page.locator('input[data-in="saved"]').setInputFiles(path);
  await until(async () => (await page.locator('[data-act="look"]').count()) === 1 && await page.locator('[data-act="look"]').isEnabled(), 'the household to be ready');
  await page.locator('[data-act="look"]').click();
  await until(async () => (await page.locator(tab).getAttribute('aria-current')) === 'page', 'the household to be looked through', 10000);
}
export const toMix = async page => {
  await page.locator('#tab-mix').click();
  await until(async () => (await page.locator('#tab-mix').getAttribute('aria-current')) === 'page' && await page.locator('#view-m1').isVisible(), 'the Mix tab');
};
// A real click at the middle of something, whether or not it answers to one.
export const clickAt = async (page, q) => { const b = await page.locator(q).boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
export const current = page => page.locator('#rail button').evaluateAll(bs => bs.findIndex(b => b.getAttribute('aria-current') === 'step'));
export const settled = page => page.evaluate(() => !document.body.classList.contains('busy'));
export const panelRows = page => page.locator('#panel dl.rows > div').evaluateAll(ds => ds.map(d => [d.querySelector('dt').firstChild.textContent, d.querySelector('dd').textContent]));
// How many of the panel's furthest rows show, and whether the panel runs past its foot.
export const farShown = page => page.evaluate(() => { const p = document.getElementById('panel'); const list = p.querySelector('.rows.far')?.getBoundingClientRect(); return { rows: [...p.querySelectorAll('.rows.far > div')].filter(d => { const r = d.getBoundingClientRect(); return r.height && r.left < list.right && r.bottom <= list.bottom + 1; }).length, scrolls: p.scrollHeight > p.clientHeight + 1 }; });
// The parts of the page's text where "total-world" could break at its hyphen, by the words around it.
export const broken = (page, within) => page.evaluate(within => [...document.querySelectorAll(within)].flatMap(root => {
  const out = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) { const t = walk.currentNode; if (t.data.includes('total-world') && getComputedStyle(t.parentElement).whiteSpace !== 'nowrap') out.push(t.parentElement.textContent.trim().slice(0, 60)); }
  return out;
}), within);
// Stands in for the browser's print dialog, and counts how often it is asked for.
export const stubPrint = () => { window.__printed = 0; window.print = () => { window.__printed++; }; };
export const near = (a, b, what, by = 0.004) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);
export const clean = async X => { assert.deepEqual(X.log.errors, []); assert.deepEqual(X.log.outside, []); assert.deepEqual(X.log.bad, []); await X.ctx.close(); };
