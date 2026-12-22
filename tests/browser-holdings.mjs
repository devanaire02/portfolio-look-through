// Browser test for the holdings screen. Run on its own: PW=<playwright package folder> node tests/browser-holdings.mjs
// Serves the repo with tools/serve.mjs on a free port and opens it with the fixture library.
// TickerInside answers 404 from a stub; any other outside request is refused and fails the test.
// Clicks are real mouse clicks (locator.click), never element.click() in page script.
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { stubLookup } from './lookup-stub.mjs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { parseCsv } from '../js/import/csv.js';

const PW = process.env.PW;
if (!PW) { console.error('Set PW to a Playwright package folder.'); process.exit(2); }
const { chromium } = await import(pathToFileURL(join(PW, 'index.mjs')).href);
const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = f => join(root, 'tests', 'fixtures', f);
const tmp = mkdtempSync(join(tmpdir(), 'lt-holdings-'));
const GONE = "The fund library couldn't be reached, and no saved copy is here yet.";

// SheetJS writes a real .xlsx for the Excel path (the site itself only reads).
const XLSX = (() => { const exports = {}; new Function('exports', readFileSync(join(root, 'vendor/xlsx.mini.min.js'), 'utf8'))(exports); return exports; })();
const xlsxPath = join(tmp, 'positions.xlsx');
{
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(parseCsv(readFileSync(fixture('positions.csv'), 'utf8'))), 'Positions');
  writeFileSync(xlsxPath, Buffer.from(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })));
}
const oddCsv = 'Holder,Code,What it is,Amount\nJoint,VOO,Sample 500 ETF,"$310,000.00"\nJoint,BND,Sample bond ETF,"$90,000.00"\n';
const noValueCsv = 'Account Name,Symbol,Description,Current Value\nJoint,VOO,Sample 500 ETF,"$310,000.00"\nJoint,ABCD,Sample fund with no price,--\n';
writeFileSync(join(tmp, 'novalue.csv'), noValueCsv);

// The static server, on a free port.
const server = spawn(process.execPath, ['tools/serve.mjs'], { cwd: root, env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((ok, no) => {
  server.stdout.on('data', d => { const m = String(d).match(/http:\/\/127\.0\.0\.1:\d+\//); if (m) ok(m[0]); });
  server.on('exit', c => no(new Error(`server exited (${c})`)));
  setTimeout(() => no(new Error('server did not start')), 5000);
});
const browser = await chromium.launch();

async function open({ viewport = { width: 1720, height: 1440 } } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, acceptDownloads: true });
  const block = { lib: false, xlsx: false, once: new Set() };   // once: fund files to refuse the first time they are asked for
  const log = { outside: [], ti: [], docs: [], bad: [], errors: [] };
  await ctx.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.hostname === '127.0.0.1') {
      if (block.lib && u.pathname.startsWith('/tests/fixtures/lib/')) return route.abort();
      if (block.xlsx && u.pathname.endsWith('/vendor/xlsx.mini.min.js')) return route.fulfill({ status: 200, contentType: 'text/javascript', body: '/* not the reader */' });
      if (u.pathname.startsWith('/tests/fixtures/lib/h/')) {
        const f = u.pathname.split('/').pop();
        log.docs.push(f);
        if (block.once.delete(f)) return route.abort();
      }
      return route.continue();
    }
    if (u.hostname === 'tickerinside.com' || u.hostname.endsWith('.tickerinside.com')) {
      log.ti.push(u.pathname);
      return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{}' });
    }
    if (stubLookup(route, log)) return;
    // the shared rates file, read once a household is looked through: not served here, so the page's own copy is used
    if (u.hostname === 'devanaire02.github.io' && u.pathname === '/figures/limits.json') {
      (log.figures ||= []).push(u.href);
      return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{}' });
    }
    log.outside.push(u.href);
    return route.abort();
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => log.errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) log.errors.push(m.text()); });
  page.on('response', r => { const u = new URL(r.url()); if (u.hostname === '127.0.0.1' && r.status() >= 400) log.bad.push(`${r.status()} ${u.pathname}`); });
  await page.goto(base + '?lib=/tests/fixtures/lib/');
  return { ctx, page, log, block };
}

// Polls until the text of the first match fits re.
async function text(loc, re, timeout = 6000) {
  const end = Date.now() + timeout;
  let last = '';
  for (;;) {
    try { last = await loc.first().innerText({ timeout: 500 }); if (re.test(last)) return last; } catch { /* not there yet */ }
    if (Date.now() > end) throw new Error(`expected ${re} but saw ${JSON.stringify(last.slice(0, 300))}`);
    await new Promise(r => setTimeout(r, 80));
  }
}
async function until(fn, what, timeout = 6000) {
  const end = Date.now() + timeout;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise(r => setTimeout(r, 80));
  }
}

let failed = 0, n = 0;
async function step(name, fn) {
  n++;
  try { await fn(); console.log(`✔ ${name}`); }
  catch (e) { failed++; console.log(`✘ ${name}\n  ${String(e.stack || e).split('\n').slice(0, 4).join('\n  ')}`); throw e; }
}

const rowOf = (page, s) => page.locator('#view-holdings tr.hrow', { hasText: s });
const restart = async page => { await page.locator('[data-act="restart"]').click(); await page.locator('[data-door="positions"]').waitFor(); };

try {
  // ---------- A: the fixture library ----------
  const A = await open();
  const { page } = A;
  const hv = page.locator('#view-holdings');

  await step('opens on the holdings screen, with no controls that do nothing', async () => {
    await hv.waitFor();
    assert.equal(await page.locator('#view-holdings [data-door]').count(), 4);
    assert.equal(await page.locator('#present').isVisible(), false);
    assert.equal(await page.locator('#print').isVisible(), false);
    assert.equal(await page.locator('#tab-look').isDisabled(), true);
    assert.equal(await page.locator('#tab-costs').isDisabled(), true);
    await text(page.locator('#panel'), /Fund data from Dec 20, 2026/);
    const [v, s] = [await hv.boundingBox(), await page.locator('#sheet').boundingBox()];
    assert.ok(Math.abs(v.y - s.y) < 1, `the view starts at the top of the sheet (no empty band): ${v.y} vs ${s.y}`);
  });

  await step('a positions download fills the review table, with no account numbers', async () => {
    await page.locator('input[data-in="positions"]').setInputFiles(fixture('positions.csv'));
    await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 13, '13 holding rows');
    const body = await page.locator('body').innerText();
    assert.ok(!/Z0000000/.test(body), 'no account number on screen');
    assert.equal(await page.locator('#view-holdings select[data-act="type"]').count(), 6);
    const names = await page.locator('#view-holdings input[data-act="name"]').evaluateAll(els => els.map(e => e.value));
    assert.deepEqual(names, ['Joint WROS - TOD', 'ROLLOVER IRA', 'ROTH IRA', 'Health Savings Account', 'Individual - TOD', 'ROTH IRA (2)']);
    assert.ok(names.every(x => !/[*#]/.test(x)));
  });

  await step('each row says what the holding is', async () => {
    await text(rowOf(page, 'VOO').locator('.st'), /^In the fund library · Jun 30, 2026/);
    await text(rowOf(page, '64971XAB4').locator('.st'), /Municipal bonds/);
    await text(rowOf(page, '912828ZQ6').locator('.st'), /Treasuries, sorted by its number/);
    await text(rowOf(page, '14042RAA9').locator('.st'), /CDs, from its description/);
    await text(rowOf(page, 'GLD').locator('.st'), /In the fund library/);
    await text(rowOf(page, 'AAPL').locator('.st'), /Stock/);
    await text(rowOf(page, 'VXUS').locator('.st'), /^Not yet sorted: /);
    assert.equal(await page.locator('#view-holdings select[data-act="bond"]').count(), 3);
    assert.equal(await page.locator('#view-holdings select[data-act="kind"]').count(), 1);
    assert.equal(await rowOf(page, 'VXUS').locator('select[data-act="kind"]').count(), 1);
    await text(rowOf(page, '64971XAB4').locator('.st'), /5% coupon · due Aug 1, 2034/);
    const p = await text(page.locator('#panel'), /Not yet sorted\s*1/);
    assert.match(p, /\$896,486/); assert.match(p, /13 holdings/); assert.match(p, /6 accounts/);
    assert.equal(await page.locator('#tab-look').isDisabled(), false);
  });

  await step('picking a kind on an unsorted row sets it by you', async () => {
    const sel = rowOf(page, 'VXUS').locator('select[data-act="kind"]');
    await sel.click();
    await sel.selectOption('other');
    await page.keyboard.press('Escape');
    await text(rowOf(page, 'VXUS').locator('.st'), /^Set by you/);
    await text(page.locator('#panel'), /Not yet sorted\s*0/);
  });

  let savedPath;
  await step('saves a client file, and says plainly when it cannot', async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-act="save"]').click()]);
    savedPath = join(tmp, dl.suggestedFilename());
    await dl.saveAs(savedPath);
    const raw = readFileSync(savedPath, 'utf8');
    assert.ok(!/Z0000000/.test(raw));
    assert.equal(JSON.parse(raw).holdings.find(x => x.sym === 'VXUS').kind, 'other');
    const label = page.locator('input[data-act="label"]');
    await label.click(); await label.fill('Client 12345678');
    await page.locator('[data-act="save"]').click();
    await text(page.locator('[data-msg="save"]'), /long run of digits/);
    await label.fill('Sample family');
    await text(page.locator('#label'), /Sample family/);
    const [dl2] = await Promise.all([page.waitForEvent('download'), page.locator('[data-act="save"]').click()]);
    await until(async () => !(await page.locator('[data-msg="save"]').innerText()).includes('digits'), 'the save message to clear');
    savedPath = join(tmp, 'labelled-' + dl2.suggestedFilename());
    await dl2.saveAs(savedPath);
    assert.equal(dl2.suggestedFilename(), 'Sample family.lookthrough.json');
    assert.equal(JSON.parse(readFileSync(savedPath, 'utf8')).label, 'Sample family');
  });

  await step('Look through fetches each fund file once, then shows the Look-through tab', async () => {
    await page.locator('[data-act="look"]').click();
    await until(async () => (await page.locator('#tab-look').getAttribute('aria-current')) === 'page', 'the Look-through tab');
    assert.equal(await hv.isVisible(), false);
    assert.equal(await page.locator('#view-main').isVisible(), true);
    assert.deepEqual([...A.log.docs].sort(), ['S1.json', 'S2.json', 'S3.json', 'S4.json']);
  });

  await step('Holdings goes back to the same review', async () => {
    await page.locator('#holdings').click();
    await hv.waitFor();
    assert.equal(await page.locator('#tab-look').getAttribute('aria-current'), null);
    assert.equal(await page.locator('#view-holdings tr.hrow').count(), 13);
    await text(rowOf(page, 'VXUS').locator('.st'), /^Set by you/);
  });

  await step('a saved client file opens with its choices', async () => {
    await restart(page);
    await page.locator('input[data-in="saved"]').setInputFiles(savedPath);
    await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 13, '13 rows from the saved file');
    await text(rowOf(page, 'VXUS').locator('.st'), /^Set by you/);
    assert.equal(await page.locator('input[data-act="label"]').inputValue(), 'Sample family');
    await restart(page);
    await page.locator('input[data-in="saved"]').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
    await text(page.locator('[data-msg="saved"]'), /isn't a saved client file/);
  });

  await step('typed percentages that miss 100% say so; the total shows only for percentages', async () => {
    const box = page.locator('textarea[data-in="typed"]'), total = page.locator('input[data-in="total"]');
    await box.click(); await box.fill('VOO 310,000');
    assert.equal(await total.isVisible(), false);
    await box.fill('VOO 60%\nBND 30%');
    assert.equal(await total.isVisible(), true);
    await page.locator('[data-act="typed"]').click();
    await text(page.locator('[data-msg="typed"]'), /add up to 90%/);
    await box.fill('VOO 60%\nBND 40%');
    await page.locator('[data-act="typed"]').click();
    await text(page.locator('[data-msg="typed"]'), /total/i);
    await total.click(); await total.fill('500,000');
    await page.locator('[data-act="typed"]').click();
    await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 2, '2 typed rows');
    await text(page.locator('#panel'), /\$500,000/);
  });

  await step('Start over leaves nothing of the household behind', async () => {
    // Picks up the typed household from the step before: VOO 60% and BND 40% of $500,000.
    const label = page.locator('input[data-act="label"]');
    await label.click(); await label.fill('Sample family');
    await page.locator('[data-act="look"]').click();
    await until(async () => (await page.locator('#tab-look').getAttribute('aria-current')) === 'page', 'the Look-through tab');
    await page.locator('#holdings').click();
    await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 2, 'the review again');
    await restart(page);
    const box = page.locator('textarea[data-in="typed"]'), total = page.locator('input[data-in="total"]');
    assert.equal(await box.inputValue(), '');
    assert.equal(await total.inputValue(), '');
    assert.equal(await total.isVisible(), false);
    assert.equal(await page.locator('#view-holdings tr.hrow').count(), 0);
    assert.equal(await page.locator('#tab-look').isDisabled(), true);
    assert.equal(await page.locator('#tab-look').getAttribute('aria-current'), null);
    assert.equal(await page.locator('#label').isVisible(), false);
    assert.equal(await page.locator('#label').textContent(), '');
    assert.equal(await page.locator('#view-main').innerHTML(), '');
    await text(page.locator('#panel'), /The household/);
    const seen = await page.locator('main').innerText() + await page.locator('header').first().innerText();
    assert.ok(!/500,000|Sample family|VOO|BND/.test(seen), 'no trace of the typed household');
    // A left-out note goes too, and the same file can be picked again straight after.
    const pick = page.locator('input[data-in="positions"]');
    await pick.setInputFiles(join(tmp, 'novalue.csv'));
    await text(page.locator('.hv-left'), /Left out/);
    await restart(page);
    assert.equal(await page.locator('.hv-left').count(), 0);
    assert.equal(await page.locator('input[data-in="positions"]').inputValue(), '');
    await page.locator('input[data-in="positions"]').setInputFiles(join(tmp, 'novalue.csv'));
    await text(page.locator('.hv-left'), /Left out/);
  });

  await step('a file with unknown columns asks which is which, and remembers', async () => {
    await restart(page);
    const drop = async () => {
      const dt = await page.evaluateHandle(t => { const d = new DataTransfer(); d.items.add(new File([t], 'odd.csv', { type: 'text/csv' })); return d; }, oddCsv);
      await page.locator('#view-holdings .drop').dispatchEvent('drop', { dataTransfer: dt });
    };
    await drop();
    const selects = page.locator('#view-holdings select[data-field]');
    await until(async () => (await selects.count()) === 7, '7 column selects');
    assert.ok((await selects.first().innerText()).includes('Code'));
    await page.locator('select[data-field="acct"]').selectOption('0');
    await page.locator('select[data-field="sym"]').selectOption('1');
    await page.locator('select[data-field="desc"]').selectOption('2');
    await page.locator('select[data-field="value"]').selectOption('3');
    await page.locator('[data-act="use-map"]').click();
    await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 2, '2 rows after matching');
    const saved = await page.evaluate(() => localStorage.getItem('lt:map:Holder|Code|What it is|Amount'));
    assert.deepEqual(JSON.parse(saved), { acct: 0, sym: 1, desc: 2, value: 3 });
    await restart(page);
    await drop();
    await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 2, 'the remembered columns used');
  });

  await step('a file with no column names: every holding is kept, and nothing about it is saved under a key', async () => {
    await restart(page);
    const headerless = 'Z12345678,Joint,VOO,Sample 500 ETF,"$310,000.00"\nZ12345678,Joint,BND,Sample bond ETF,"$90,000.00"\nZ12345678,IRA,QQQ,Sample Nasdaq trust,"$50,000.00"\n';
    const dt = await page.evaluateHandle(t => { const d = new DataTransfer(); d.items.add(new File([t], 'plain.csv', { type: 'text/csv' })); return d; }, headerless);
    await page.locator('#view-holdings .drop').dispatchEvent('drop', { dataTransfer: dt });
    const selects = page.locator('#view-holdings select[data-field]');
    await until(async () => (await selects.count()) === 7, 'the column match screen');
    assert.ok(!/12345678/.test(await page.locator('#view-holdings .peek').innerText()), 'the preview hides the account number');
    await page.locator('select[data-field="acctNo"]').selectOption('0');
    await page.locator('select[data-field="acct"]').selectOption('1');
    await page.locator('select[data-field="sym"]').selectOption('2');
    await page.locator('select[data-field="desc"]').selectOption('3');
    await page.locator('select[data-field="value"]').selectOption('4');
    await page.locator('[data-act="use-map"]').click();
    await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 3, 'all three holdings, the first one too');
    assert.equal(await rowOf(page, 'VOO').count(), 1);
    const keys = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('lt:map:')));
    assert.deepEqual(keys, ['lt:map:Holder|Code|What it is|Amount'], 'only the earlier file\'s column names, nothing from this one');
    assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).match(/Z12345678|310,?000|Sample 500/), 'no account number, amount or name in the page store');
  });

  await step('rows with no value are listed as left out, never as $0', async () => {
    await restart(page);
    await page.locator('input[data-in="positions"]').setInputFiles(join(tmp, 'novalue.csv'));
    await text(page.locator('#view-holdings .hv-left'), /Left out: no value in the download.*ABCD/s);
    assert.equal(await page.locator('#view-holdings tr.hrow').count(), 1);
    assert.equal(await rowOf(page, 'ABCD').count(), 0);
  });

  await step('an Excel positions download reads the same', async () => {
    await restart(page);
    await page.locator('input[data-in="positions"]').setInputFiles(xlsxPath);
    await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 13, '13 rows from the xlsx');
  });

  await step('a standard positions download (BOM, 16 columns, footer) lists accounts and holdings and nothing from the footer', async () => {
    await restart(page);
    await page.locator('input[data-in="positions"]').setInputFiles(fixture('positions-standard.csv'));
    await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 13, '13 holding rows');
    const names = await page.locator('#view-holdings input[data-act="name"]').evaluateAll(els => els.map(e => e.value));
    assert.deepEqual(names, ['Individual - TOD', 'ROTH IRA', 'Brokeragelink - His 401K', 'Health Savings Account']);
    const body = await page.locator('body').innerText();
    assert.ok(!/Z0000000|900000004/.test(body), 'no account number on screen');
    assert.ok(!/Brokerage services|Date downloaded|informational purposes|Left out/.test(body), 'nothing from the footer, nothing left out');
    await text(rowOf(page, '912810FS2').locator('.st'), /Treasuries/);
    await text(rowOf(page, '31657FAF4').locator('.st'), /CDs/);
    await text(rowOf(page, 'AAPL250117C150').locator('.st'), /Not yet sorted/);
    assert.equal(await rowOf(page, 'VOO').count(), 2);
  });

  await step('the sample household asks for each shared fund file once', async () => {
    // A fresh page: fund files already fetched are kept for the rest of a visit, so the count only means something from a clean start.
    await page.reload();
    await page.locator('[data-door="positions"]').waitFor();
    A.log.docs.length = 0;
    await page.locator('[data-act="sample"]').click();
    await until(async () => (await page.locator('#view-holdings tr.hrow').count()) === 13, '13 sample rows');
    await text(rowOf(page, 'VTSAX').locator('.st'), /In the fund library · Jun 30, 2026/);
    await text(rowOf(page, 'VTI').locator('.st'), /In the fund library · Jun 30, 2026/);
    await page.locator('[data-act="look"]').click();
    await until(async () => (await page.locator('#tab-look').getAttribute('aria-current')) === 'page', 'the Look-through tab');
    assert.deepEqual([...A.log.docs].sort(), ['S1.json', 'S2.json', 'S3.json', 'S4.json', 'S5.json']);
  });

  await step('nothing about the household is kept in the page store', async () => {
    const kept = await page.evaluate(async () => ({
      keys: Object.keys(localStorage),
      dbs: indexedDB.databases ? (await indexedDB.databases()).map(d => d.name) : [],
      caches: await caches.keys(),
      cached: await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).map(r => new URL(r.url).pathname))),
    }));
    assert.ok(kept.keys.every(k => /^lt:(map|ti|figi):/.test(k)), kept.keys.join(', '));
    // what follows lt:map: is column names only: no run of 4 digits, no amount, nothing from a row
    const maps = kept.keys.filter(k => k.startsWith('lt:map:'));
    assert.deepEqual(maps, ['lt:map:Holder|Code|What it is|Amount']);
    for (const cell of maps[0].slice('lt:map:'.length).split('|')) assert.match(cell, /^[A-Za-z][A-Za-z ]*$/, cell);
    assert.deepEqual(kept.dbs, []);
    assert.deepEqual(kept.caches, ['lt-lib-v1']);
    assert.ok(kept.cached.flat().every(p => p.startsWith('/tests/fixtures/lib/')), kept.cached.flat().join(', '));
  });

  await step('a fund file that fails once is asked for again on the next Look through', async () => {
    const B = await open();
    const p = B.page;
    const one = join(tmp, 'one.json');
    writeFileSync(one, JSON.stringify({ v: 1, label: '', settings: { growth: 0.05 }, accounts: [{ id: 'a1', name: 'Joint', type: 'taxable' }],
      holdings: [{ id: 'h1', acct: 'a1', sym: 'VOO', cusip: null, desc: 'VOO', value: 100000, qty: null, basis: null, cash: false, kind: null, bond: null }] }));
    B.block.once.add('S1.json');
    await p.locator('input[data-in="saved"]').setInputFiles(one);
    await until(async () => (await p.locator('#view-holdings tr.hrow').count()) === 1, 'one row');
    await text(rowOf(p, 'VOO').locator('.st'), /holdings file not available/);
    await p.locator('[data-act="look"]').click();
    await until(async () => (await p.locator('#tab-look').getAttribute('aria-current')) === 'page' && (await p.locator('#view-a path.th').count()) > 0, 'the Look-through tab');
    assert.equal(B.log.docs.filter(f => f === 'S1.json').length, 2, 'the failed file was asked for again');
    await text(p.locator('#view-a .va-head .lead'), /open up into 5 companies/, 3000);   // its companies are there: the file arrived the second time
    assert.deepEqual(B.log.errors, []); assert.deepEqual(B.log.outside, []);
    await B.ctx.close();
  });

  await step('opened from a saved copy, the panel says so', async () => {
    A.block.lib = true;
    await page.reload();
    await text(page.locator('#panel'), /Fund data from Dec 20, 2026 \(saved copy\)/);
    A.block.lib = false;
  });

  await step('no outside requests, no errors', async () => {
    assert.deepEqual(A.log.outside, []);
    assert.deepEqual(A.log.lookupBad || [], []);
    assert.deepEqual(A.log.errors, []);
    assert.deepEqual(A.log.bad, []);
    assert.ok(A.log.ti.every(p => /^\/api\/v1\/fund\/[a-z0-9.\-]+\.json$/.test(p)), A.log.ti.join(', '));
  });
  await A.ctx.close();

  // ---------- B: no library and no saved copy ----------
  await step('with no library, the plain message shows and typed holdings still open', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    await ctx.route('**/*', r => { const u = new URL(r.request().url()); return u.hostname === '127.0.0.1' && !u.pathname.startsWith('/tests/fixtures/lib/') ? r.continue() : r.abort(); });
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', e => errors.push(String(e)));
    await p.goto(base + '?lib=/tests/fixtures/lib/');
    await text(p.locator('#view-holdings'), new RegExp(GONE.replace(/[.?]/g, '\\$&')));
    const box = p.locator('textarea[data-in="typed"]');
    await box.click(); await box.fill('VOO 310,000\nBND 90,000');
    await p.locator('[data-act="typed"]').click();
    await until(async () => (await p.locator('#view-holdings tr.hrow').count()) === 2, '2 typed rows');
    assert.equal(await p.locator('[data-act="look"]').isDisabled(), true);
    assert.equal(await p.locator('#tab-look').isDisabled(), true);
    assert.equal(await p.locator('[data-act="save"]').isDisabled(), false);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  // ---------- C: the Excel reader doesn't load ----------
  await step('an Excel reader that does not load gives a plain message', async () => {
    const C = await open({ viewport: { width: 1366, height: 768 } });
    C.block.xlsx = true;
    await C.page.locator('input[data-in="positions"]').setInputFiles(xlsxPath);
    await text(C.page.locator('[data-msg="positions"]'), /Couldn't open that spreadsheet here\. Save it as \.csv and try again\./);
    assert.deepEqual(C.log.errors, []);
    await C.ctx.close();
  });
} catch { /* reported by step() */ }
finally {
  await browser.close();
  server.kill();
}
console.log(failed ? `\n${failed} failed (of ${n} run)` : `\nall ${n} passed`);
process.exit(failed ? 1 : 0);
