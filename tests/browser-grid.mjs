// Browser test for the Mix tab's third part, Size & style. Run on its own:
// PW=<playwright package folder> node tests/browser-grid.mjs
// Opens saved client files with the fixture library lib-mix (tests/mix-setup.mjs); the fund INT is served here as one
// with a few hundred companies. Clicks and hovers are a real mouse at coordinates; keys are real key presses.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { mixOf, share, furthest, CELLS } from '../js/engine/mix.js';
import { usd, pct } from '../js/format.js';
import { root, LIB, row, household, save, fixLib, engine, MISSING, NONE, rx, open, text, until, broken, stubPrint, step, finish, look, toMix, current, settled, panelRows, clean } from './mix-setup.mjs';

// ----- the fund: named companies, fillers in every cell and in the strip, and some too small to draw -----
const pos = (t, n, c, sz, ss, p) => ({ k: `K-${t}`, n, t, a: 'stock', p, c, sec: 'technology', sz, ss });
const fill = (key, n, top, c, sz, ss) => Array.from({ length: n }, (_, i) => pos(`${key}${i + 1}`, `${key} Company ${i + 1} Inc`, c, sz, ss, top / (1 + i * 0.35)));
const FUND = [
  pos('NVDA', 'NVIDIA Corp', 'US', 'L', 'LG', 0.08), pos('MSFT', 'Microsoft Corp', 'US', 'L', 'LG', 0.06), pos('GOOGL', 'Alphabet Inc', 'US', 'L', 'LG', 0.05),
  pos('AAPL', 'Apple Inc', 'US', 'L', 'LB', 0.05), pos('JPM', 'JPMorgan Chase & Co', 'US', 'L', 'LV', 0.02), pos('BRK/B', 'Berkshire Hathaway Inc', 'US', 'L', null, 0.01),
  pos('MDT', 'Medtronic PLC', 'IE', 'L', 'LB', 0.012),   // based abroad, with a style of its own
  pos('TSM', 'Taiwan Semiconductor', 'TW', 'L', null, 0.03), pos('NSZ', 'Nosize PLC', 'GB', null, null, 0.004), pos('ODD', 'Oddsize PLC', 'GB', 'constructor', null, 0.003),   // no size, and one that isn't a size
  ...CELLS.flatMap(k => fill(k, 24, 0.006, 'US', k[0], k)), ...fill('IL', 70, 0.006, 'JP', 'L', null), ...fill('IM', 9, 0.003, 'GB', 'M', null), ...fill('IS', 7, 0.002, 'GB', 'S', null), ...fill('Speck', 6, 0.0002, 'GB', 'S', null),
  ...Array.from({ length: 12 }, (_, i) => pos(`DUST${i}`, `Dust ${i} Inc`, 'US', 'L', 'LG', 0.00002)),
];
const DOC = JSON.parse(await readFile(join(root, LIB, 'h/M5.json'), 'utf8'));
DOC.pos = FUND;
DOC.x.alloc.long = DOC.x.alloc.net = { cash: 0, us_stock: 0.8, intl_stock: 0.2, bond: 0, other: 0, not_classified: 0 };
DOC.x.sector = { technology: 1 };
DOC.x.region = { north_america: 0.8, japan: 0.12, united_kingdom: 0.05, asia_developed: 0.03 };
// the fund's own totals run a little past its listed companies, so little enough is unsorted to rank against either fund
DOC.x.ss = Object.fromEntries(CELLS.map((k, i) => [k, FUND.filter(p => p.ss === k).reduce((t, p) => t + p.p, 0) + 0.002 * (i + 1)]));
const docOf = s => (s === 'M5' ? DOC : fixLib.doc(s));
const served = ['**/h/M5.json', r => r.fulfill({ json: DOC })];

const H = household([row('h1', 'INT', 160000), row('h2', 'INT', 20000, { acct: 'a2' }), row('h3', 'VTI', 30000), row('h4', 'AAPL', 5000), row('h5', 'BND', 20000, { acct: 'a2' })]);
const main = await save('grid.json', H), M = await engine(H, docOf);
const CMP = { VT: mixOf(await fixLib.doc('M2'), fixLib), VTI: mixOf(await fixLib.doc('M3'), fixLib) };
const save1 = async (name, ...rows) => { const h = household(rows); return { path: await save(name, h), m: await engine(h, docOf) }; };
const bonds = await save1('bonds.json', row('h1', 'BND', 40000));
const lost = await save1('lost.json', row('h1', 'ZZZQ', 4000, { kind: 'stock' }));   // a stock with no known country, size or style
const single = await save1('single.json', row('h1', 'AAPL', 5000));
const abroad = await save1('abroad.json', row('h1', 'TSM', 10000));
const mystery = await save1('mystery.json', row('h1', 'AAPL', 6000), row('h2', 'ZZZQ', 4000, { kind: 'stock' }));

// ----- what the engine makes of it -----
const shr = f => (f > 0 && f < 0.0005 ? '<0.1%' : pct(f));
const STRIP = ['L', 'M', 'S'];
const styled = c => CELLS.includes(c.ss), placed = c => (styled(c) ? c.ss : c.c && c.c !== 'US' && STRIP.includes(c.sz) ? `I${c.sz}` : null);
const of = (m, k) => (k[0] === 'I' ? m.intl[k[1]] / m.stock : share(m, 'grid', k));
const sum = (m, ks) => ks.reduce((t, k) => t + of(m, k), 0);
const ALL = [...CELLS, 'IL', 'IM', 'IS'];
const NAMES = { LV: 'Large value', LB: 'Large blend', LG: 'Large growth', MV: 'Mid-size value', MB: 'Mid-size blend', MG: 'Mid-size growth', SV: 'Small value', SB: 'Small blend', SG: 'Small growth', IL: 'International, large', IM: 'International, mid-size', IS: 'International, small' };
const far = (c, keys) => furthest(keys.map(k => [NAMES[k], of(M, k), of(c, k)]).filter(([, a, b]) => shr(a) !== shr(b))).map(([n, a]) => [n, shr(a)]);
const drawn = m => m.companies.filter(c => placed(c) && c.usd >= m.stock / 12000);
const company = k => M.companies.find(c => c.k === k);

// ----- what the page shows -----
const V = '#view-m3';
const toGrid = async page => { await toMix(page); await page.locator('#parts [data-part="m3"]').click(); await until(() => page.locator(V).isVisible(), 'the Size & style part'); };
const start = async (path = main, o = {}) => { const X = await open({ ...o, routes: [served, ...(o.routes || [])] }); await look(X.page, path); await toGrid(X.page); return X; };
// Every cell on show with its figures and circles; totals; and whatever of it can be seen.
const grid = page => page.evaluate(V => {
  const seen = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const box = e => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
  const one = e => (e && seen(e) ? e.textContent : '');
  const fig = (at, q) => { const e = document.querySelector(`${V} .pic [data-${at}] ${q}`) && [...document.querySelectorAll(`${V} .pic [data-${at}]`)]; return Object.fromEntries((e || []).map(g => [g.dataset[at], one(g.querySelector(q))])); };
  const cells = Object.fromEntries([...document.querySelectorAll(`${V} [data-cell]`)].filter(seen).map(g => [g.dataset.cell, {
    mine: one(g.querySelector('.fig')), theirs: one(g.querySelector('.cf')), box: box(g.querySelector('rect')),
    circles: [...g.querySelectorAll('circle[data-k]')].map(c => { const b = c.getBoundingClientRect(); return { k: c.dataset.k, r: +c.getAttribute('r'), x: b.x + b.width / 2, y: b.y + b.height / 2 }; }),
  }]));
  return { cells, rows: fig('row', '.tot'), cols: fig('col', '.tot') };
}, V);
const theirsIn = page => until(async () => Object.values((await grid(page)).cells).every(c => c.theirs), 'the comparison\'s figures');
const circle = async (page, k) => { for (const c of Object.values((await grid(page)).cells)) { const got = c.circles.find(x => x.k === k); if (got) return got; } throw new Error(`no circle for ${k}`); };
const title = (page, x, y) => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('g[data-cell]')?.querySelector(':scope > title')?.textContent, [x, y]);
const picked = page => page.locator(`${V} circle.on`).evaluateAll(cs => cs.map(c => c.dataset.k));
// Where everything of the household's sits: nothing here moves between steps, or when a comparison comes in.
const places = page => page.locator(`${V} h2, ${V} .under, ${V} .pic, ${V} .pic rect, ${V} .pic circle[data-k], ${V} .pic .fig, ${V} .pic .tot, ${V} .pic .hd`)
  .evaluateAll(es => es.map(e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(v => Math.round(v * 10) / 10).join(' '); }));
// The picture itself: marked, so a redraw (which replaces it) shows.
const mark = page => page.evaluate(V => { document.querySelector(`${V} .pic svg`).marked = true; }, V);
const kept = page => page.evaluate(V => document.querySelector(`${V} .pic svg`).marked === true, V);
// The panel fades out and in when it changes: these wait for it.
const calm = page => until(() => page.evaluate(() => !document.getElementById('panel').classList.contains('out')), 'the panel');
const panel = async (page, q = '') => { await calm(page); return page.locator(`#panel ${q}`.trim()).first().innerText(); };
const listed = async page => { await calm(page); return panelRows(page); };

try {
  let A, page;
  await step('Size & style is the third part, and says what it shows', async () => {
    A = await start(); page = A.page;
    assert.deepEqual(await page.locator('#parts button').allInnerTexts().then(t => t.map(x => x.replace(/\s+/g, ' ').trim())), ['1 Sectors', '2 Regions', '3 Size & style']);
    assert.equal(await page.locator(`${V} .kicker`).textContent(), 'Size & style');
    assert.equal(await page.locator(`${V} h2`).innerText(), 'Large or small, value or growth.');
    assert.equal(await page.locator(`${V} .lead`).innerText(), "The household's companies, placed by size and style. The bigger the circle, the more dollars in it. Pick one to see where it comes from.");
    await theirsIn(page);
  });

  await step("each cell's figures equal the engine's, and the rows and columns add up", async () => {
    const g = await grid(page);
    assert.deepEqual(Object.keys(g.cells).sort(), [...ALL].sort());
    for (const k of ALL) assert.deepEqual([g.cells[k].mine, g.cells[k].theirs], [shr(of(M, k)), `${shr(of(CMP.VT, k))} in VT`], k);
    assert.deepEqual(g.rows, Object.fromEntries(STRIP.map(z => [z, shr(sum(M, ALL.filter(k => k.endsWith(z) && k[0] === 'I' || k[0] === z)))])));
    assert.deepEqual(g.cols, { ...Object.fromEntries(['V', 'B', 'G'].map(s => [s, shr(sum(M, CELLS.filter(k => k[1] === s)))])), I: shr(sum(M, ['IL', 'IM', 'IS'])) });
    const said = await page.locator(`${V} .pic svg`).getAttribute('aria-label');
    for (const k of ALL) assert.match(said, rx(`${NAMES[k].toLowerCase()} ${shr(of(M, k))}`));
  });

  await step('a company with a style is on the grid wherever it is based; the strip holds the rest from abroad', async () => {
    const g = await grid(page), by = new Map(M.companies.map(c => [c.k, c]));
    for (const [cell, { circles }] of Object.entries(g.cells)) for (const { k } of circles) {
      const c = by.get(k);
      if (cell[0] === 'I') assert.ok(c.c !== 'US' && !c.ss && c.sz === cell[1], `${k} in ${cell}`);
      else assert.equal(c.ss, cell, k);
    }
    assert.ok(g.cells.LB.circles.some(c => c.k === 'K-MDT'), 'Medtronic files a U.S. annual report, so it has a style');
    const all = Object.values(g.cells).flatMap(c => c.circles.map(x => x.k)), want = drawn(M);
    assert.deepEqual([...all].sort(), want.map(c => c.k).sort(), 'everything worth 1/12,000 of the stock money, once each');
    assert.ok(!['K-BRK/B', 'K-NSZ', 'K-ODD', 'K-DUST0'].some(k => all.includes(k)));
    assert.equal(await page.locator(`${V} .under`).innerText(), `What the grid leaves out. ${shr(M.usNoStyle / M.stock)} is U.S. companies with no style figure yet, ${shr(M.small / M.stock)} is positions too small to list one by one, and ${shr(M.intl.N / M.stock)} is international with no size yet. ${want.length} companies are drawn; smaller ones are counted in the figures.`);
  });

  await step('one scale for every cell: area follows dollars, no circle touches another or leaves its cell', async () => {
    const g = await grid(page), scale = [];
    for (const { circles, box } of Object.values(g.cells)) {
      circles.forEach((a, i) => {
        scale.push(a.r ** 2 / company(a.k).usd);
        assert.ok(a.x - a.r >= box.left && a.x + a.r <= box.right && a.y - a.r >= box.top && a.y + a.r <= box.bottom, `${a.k} leaves its cell`);
        for (const b of circles.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > a.r + b.r - 0.05, `${a.k} touches ${b.k}`);
      });
    }
    assert.ok(Math.max(...scale) / Math.min(...scale) < 1.01);
  });

  await step('the panel: the share on the grid, the share abroad, and the boxes furthest from the comparison', async () => {
    const t = await panel(page);
    assert.match(t, /^On the size & style grid/);
    assert.equal(await panel(page, '.big'), pct(sum(M, CELLS), 0));
    assert.match(t, rx(`of the stock money. International is another ${pct(sum(M, ['IL', 'IM', 'IS']), 0)}, by size alone.`));
    assert.match(t, /Furthest from the total-world fund/);
    assert.deepEqual(await broken(page, '#panel, .lead, .lg'), [], 'total-world never breaks at its hyphen');
    assert.deepEqual(await listed(page), far(CMP.VT, ALL));
    assert.match(t, /Sizes go by each company's place in the total-market funds\. Styles are A\.A\.I\.'s own calculation from annual reports filed with the SEC\./);
  });

  await step("clicking NVIDIA's circle shows its dollars, cell and funds, and marks it; The whole grid goes back", async () => {
    await mark(page);
    const at = await circle(page, 'K-NVDA'), c = company('K-NVDA');
    await page.mouse.click(at.x, at.y);
    assert.equal(await panel(page, '.k'), 'NVIDIA');
    assert.equal(await panel(page, '.big'), shr(c.usd / M.stock));
    assert.match(await panel(page), rx(`${usd(c.usd)} of the household's stock money. It sits in large growth.`));
    assert.match(await panel(page), /The funds it comes from/);
    assert.deepEqual(await listed(page), [['INT', usd(c.usd)]], 'held in two accounts, one fund');
    assert.deepEqual(await picked(page), ['K-NVDA']);
    assert.equal(await page.locator(`${V} .ring`).count() > 0, true);
    assert.equal(await page.locator(`${V} [data-cell].on`).getAttribute('data-cell'), 'LG');
    await page.locator('#panel .back').click();
    assert.match(await panel(page), /^On the size & style grid/);
    assert.deepEqual(await picked(page), []);
    assert.equal(await page.locator(`${V} .ring`).count(), 0);
    // again, on a company held three ways; a second click on it goes back too
    const b = await circle(page, 'K-AAPL');
    await page.mouse.click(b.x, b.y);
    assert.match(await panel(page), /It sits in large blend\.\s+The holdings it comes from/);
    const from = { h1: 'INT', h2: 'INT', h3: 'VTI', h4: 'AAPL' }, by = {};
    for (const v of company('K-AAPL').via) by[from[v.id]] = (by[from[v.id]] || 0) + v.usd;
    assert.deepEqual(Object.keys(by).sort(), ['AAPL', 'INT', 'VTI']);
    assert.deepEqual(await listed(page), Object.entries(by).sort((x, y) => y[1] - x[1]).map(([sym, v]) => [sym, usd(v)]));
    await page.mouse.click(b.x, b.y);
    assert.match(await panel(page), /^On the size & style grid/);
    assert.equal(await kept(page), true, 'a pick draws nothing again');
  });

  await step('a tiny circle: pointing near it names it, and a click there picks it', async () => {
    const g = await grid(page), all = Object.values(g.cells).flatMap(c => c.circles), mates = g.cells.IS.circles;
    // a point 3 px outside a speck, with every other circle further away
    let tiny, x, y;
    for (const c of mates.filter(q => q.r < 3)) for (let a = 0; a < 2 * Math.PI && !tiny; a += 0.1) {
      const px = c.x + Math.cos(a) * (c.r + 3), py = c.y + Math.sin(a) * (c.r + 3);
      if (mates.every(q => q === c || Math.hypot(q.x - px, q.y - py) - q.r > 4)) { tiny = c; x = px; y = py; }
    }
    assert.ok(tiny, 'a speck with a side of its own');
    const c = company(tiny.k), name = c.n.replace(' Inc', '');
    await page.mouse.move(x, y);
    assert.equal(await title(page, x, y), `${name}, ${usd(c.usd)}`);
    assert.equal(await page.locator(`${V} circle.near`).getAttribute('data-k'), tiny.k);
    await page.mouse.click(x, y);
    assert.equal(await panel(page, '.k'), name);
    assert.match(await panel(page), /It sits in international, small\./);
    const ring = await page.locator(`${V} .ring`).last().boundingBox();
    assert.ok(ring.width >= 14, 'a mark that can be found');
    // over a big one, and over none: the cell's own figures
    const n = all.find(q => q.k === 'K-NVDA');
    await page.mouse.move(n.x, n.y);
    assert.equal(await title(page, n.x, n.y), `NVIDIA, ${usd(company('K-NVDA').usd)}`);
    const { box, circles: small } = (await grid(page)).cells.SG;
    // 12 px clear of the whole cluster is too far to mean any of it
    const edge = small.reduce((m, q) => (q.x + q.r > m.x + m.r ? q : m)), off = edge.x + edge.r + 12;
    assert.ok(off < box.right, 'still in the cell');
    await page.mouse.move(off, edge.y);
    assert.match(await title(page, off, edge.y), /^Small growth: /);
    assert.equal(await page.locator(`${V} circle.near`).count(), 0);
    await page.mouse.move(box.right - 5, box.bottom - 5);
    assert.equal(await title(page, box.right - 5, box.bottom - 5), `Small growth: ${shr(of(M, 'SG'))} of the stock money, ${shr(of(CMP.VT, 'SG'))} in the total-world fund`);
    await page.mouse.click(box.right - 5, box.bottom - 5);
    assert.deepEqual(await picked(page), [tiny.k], 'a click on nothing changes nothing');
    await page.locator('#panel .back').click();
  });

  await step('the ten largest circles work from the keyboard, and going back returns there', async () => {
    const ten = drawn(M).slice(0, 10);
    const got = await page.locator(`${V} circle[tabindex="0"]`).evaluateAll(cs => cs.map(c => [c.dataset.k, c.getAttribute('role'), c.getAttribute('aria-label')]));
    assert.deepEqual(got.map(g => g[0]).sort(), ten.map(c => c.k).sort());
    assert.ok(got.every(g => g[1] === 'button'));
    assert.equal(got.find(g => g[0] === 'K-NVDA')[2], `NVIDIA, ${usd(company('K-NVDA').usd)}, large growth`);
    await page.locator(`${V} [data-cmp="VTI"]`).focus();
    await page.keyboard.press('Tab');
    const on = () => page.evaluate(() => document.activeElement?.dataset?.k), first = await on();
    assert.ok(ten.some(c => c.k === first), 'the first circle is next after the switch');
    const w = () => page.evaluate(() => getComputedStyle(document.activeElement).strokeWidth);
    assert.ok(parseFloat(await w()) >= 2, 'the focus is visible');
    await page.keyboard.press('Enter');
    assert.deepEqual(await picked(page), [first]);
    await page.locator('#panel .back').focus();
    await page.keyboard.press('Enter');
    assert.equal(await on(), first);
    const top = await page.locator(V).evaluate(e => e.scrollTop);
    await page.keyboard.press('Space');
    assert.deepEqual(await picked(page), [first]);
    assert.equal(await page.locator(V).evaluate(e => e.scrollTop), top, 'Space does not scroll');
    await page.keyboard.press('Space');
    assert.deepEqual(await picked(page), []);
  });

  await step("Total U.S. changes the comparison's figures and nothing of the household's", async () => {
    const was = await places(page);
    await page.locator(`${V} [data-cmp="VTI"]`).click();
    await until(async () => (await grid(page)).cells.LG.theirs === `${shr(of(CMP.VTI, 'LG'))} in VTI`, 'the total U.S. fund\'s figures');
    await until(async () => (await listed(page)).length > 0 && JSON.stringify(await listed(page)) === JSON.stringify(far(CMP.VTI, ALL)), 'the panel\'s rows');
    assert.deepEqual(await places(page), was);
    assert.equal(await kept(page), true, 'the switch draws nothing again');
    await page.locator(`${V} [data-cmp="VT"]`).click();
    await theirsIn(page);
  });

  await step('Present: the grid first, then the strip fades in, and nothing moves', async () => {
    await page.locator('#present').click();
    assert.deepEqual(await page.locator('#rail button').allInnerTexts(), ["The household's sectors", 'Beside the total-world fund', 'Where the companies are', 'Beside the total-world fund', 'Companies on the grid', 'International, by size']);
    await page.locator('#rail button').nth(4).click();
    await until(() => settled(page), 'the step to settle');
    assert.match(await page.locator('#notes').innerText(), /Down the side, how large\. Across, whether the price leans toward value or growth\./);
    let g = await grid(page);
    assert.deepEqual(Object.keys(g.cells).sort(), [...CELLS].sort(), 'the strip waits');
    assert.ok(Object.values(g.cells).every(c => c.theirs), 'with the comparison');
    assert.deepEqual([g.rows, g.cols.I], [{ L: '', M: '', S: '' }, ''], 'a row\'s total takes in the strip, so it waits too');
    assert.doesNotMatch(await panel(page), /International/);
    assert.deepEqual(await listed(page), far(CMP.VT, CELLS));
    assert.equal(await page.locator(`${V} circle[tabindex]`).count(), 0, 'no circle takes the focus while presenting');
    const n = await circle(page, 'K-NVDA');
    await page.mouse.click(n.x, n.y);
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'BODY');
    await mark(page);
    const was = await places(page), t = Date.now();
    await page.keyboard.press('PageDown');
    assert.equal(await settled(page), false, 'the next step waits for this one');
    const o = await page.locator(`${V} .strip`).first().evaluate(e => +getComputedStyle(e).opacity);
    assert.ok(o < 0.9, `it fades: ${o}`);
    await until(() => settled(page), 'the strip');
    const took = Date.now() - t;
    assert.ok(took > 800 && took < 2500, `${took} ms`);
    assert.match(await page.locator('#notes').innerText(), /Style comes from U\.S\. annual reports\. Most international companies don't file one, so they are shown by size alone\./);
    g = await grid(page);
    assert.equal(Object.keys(g.cells).length, 12);
    assert.equal(g.cells.IL.theirs, `${shr(of(CMP.VT, 'IL'))} in VT`);
    assert.ok(g.rows.L && g.cols.I);
    await page.waitForTimeout(250);   // a sheet that changed size would have been laid out again by now
    assert.deepEqual(await places(page), was);
    assert.equal(await kept(page), true, 'a step draws nothing again');
    assert.deepEqual(await listed(page), far(CMP.VT, ALL));
    const at = await circle(page, 'K-NVDA');
    await page.mouse.click(at.x, at.y);
    assert.deepEqual(await picked(page), [], 'no picking while presenting');
    await page.keyboard.press('PageUp');
    await until(async () => await settled(page) && Object.keys((await grid(page)).cells).length === 9, 'the grid alone');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator(V).isVisible(), true);
    assert.equal(Object.keys((await grid(page)).cells).length, 12, 'whole again');
    assert.equal(await page.locator(`${V} circle[tabindex="0"]`).count(), 10, 'and the ten largest take the focus again');
    await clean(A);
  });

  await step('reduced motion: the strip is there at once', async () => {
    const X = await start(main, { reducedMotion: 'reduce' });
    await theirsIn(X.page);
    await X.page.locator('#present').click();
    await X.page.locator('#rail button').nth(4).click();
    await X.page.keyboard.press('PageDown');
    assert.equal(await settled(X.page), true);
    assert.equal(Object.keys((await grid(X.page)).cells).length, 12);
    assert.equal(await current(X.page), 5);
    await clean(X);
  });

  await step("VT can't be read: the household alone, no comparison figure, and one line says why", async () => {
    const X = await start(main, { routes: [['**/h/M2.json', r => r.fulfill({ status: 200, contentType: 'application/json', body: 'x' })]] });
    await text(X.page.locator(V), rx(MISSING));
    const g = await grid(X.page);
    assert.ok(Object.values(g.cells).every(c => c.mine && !c.theirs));
    assert.doesNotMatch(await panel(X.page), /Furthest|total-world/);
    assert.doesNotMatch(await X.page.locator(`${V} .pic svg`).evaluate(e => `${e.textContent} ${e.getAttribute('aria-label')}`), /in VT|total-world|NaN|undefined/);
    await X.page.locator(`${V} [data-cmp="VTI"]`).click();
    await theirsIn(X.page);
    assert.equal((await grid(X.page)).cells.LG.theirs, `${shr(of(CMP.VTI, 'LG'))} in VTI`, 'the other fund can still be read');
    assert.equal(await X.page.locator(V).getByText(MISSING).isVisible(), false);
    await clean(X);
  });

  await step('while the comparison is on its way the household shows alone, and nothing of its moves when it arrives', async () => {
    let go; const held = new Promise(r => { go = r; });
    const X = await start(main, { routes: [['**/h/M2.json', async r => { await held; await r.continue(); }]] });
    await until(async () => Object.keys((await grid(X.page)).cells).length === 12, 'the grid');
    assert.ok(Object.values((await grid(X.page)).cells).every(c => !c.theirs));
    assert.equal(await X.page.locator(V).getByText(MISSING).isVisible(), false);
    await X.page.evaluate(() => document.fonts.ready);
    await mark(X.page);
    const was = await places(X.page), at = await circle(X.page, 'K-MSFT');
    await X.page.mouse.click(at.x, at.y);
    go();
    await theirsIn(X.page);
    assert.deepEqual(await places(X.page), was);
    assert.equal(await kept(X.page), true);
    assert.deepEqual(await picked(X.page), ['K-MSFT'], 'what is picked stays picked');
    await clean(X);
  });

  await step('on paper, where nothing can be hovered, a ticker may be smaller than on screen, so the largest circles are named', async () => {
    const X = await start(main, { init: stubPrint });
    await theirsIn(X.page);
    const named = q => X.page.evaluate(q => {
      const R = q.startsWith('#pp') ? 13 : parseFloat(getComputedStyle(document.documentElement).fontSize), root = document.querySelector(q);
      return [...root.querySelectorAll('.tk')].map(t => {
        const r = +root.querySelector(`circle[data-k="${CSS.escape(t.dataset.of)}"]`).getAttribute('r'), f = parseFloat(t.style.fontSize);
        return { t: t.textContent, rem: f / R, clear: (Math.sqrt(r * r - (f * 0.35) ** 2) - t.getComputedTextLength() / 2) / (2 * r) };
      });
    }, q);
    await X.page.locator('#print').click();
    await until(async () => (await X.page.evaluate(() => window.__printed)) === 1, 'the print');
    const screen = await named(V), paper = await named('#pp [data-sec="m3"]');
    assert.ok(screen.every(t => t.rem >= 0.699), 'on screen none is under 0.7rem');
    assert.ok(paper.every(t => t.rem >= 0.549 && t.clear >= 0.0795), 'on paper none is under 0.55rem, or nearer its circle\'s edge than 8% of its width');
    assert.deepEqual(paper.filter(t => t.rem < 0.7).map(t => t.t), ['MDT', 'IL1'], 'the ones that fit only at the smaller size');
    await clean(X);
  });

  await step('no stock, nothing placed, one company, all of it abroad, and a stock nobody knows: each reads sensibly', async () => {
    const seen = async ({ path, m }, fn) => {
      const X = await start(path);
      await fn(X.page, await X.page.locator(V).innerText(), m);
      assert.doesNotMatch(`${await X.page.locator(V).innerHTML()} ${await panel(X.page)}`, /NaN|Infinity|undefined/);
      await clean(X);
    };
    await Promise.all([
      seen(bonds, async (p, t) => { assert.match(t, rx(NONE)); assert.equal(await p.locator(`${V} svg, ${V} [data-cmp]`).count(), 0); }),
      seen(lost, async (p, t) => {
        assert.match(t, /None of the stock money has a size or style yet\./);
        assert.match(t, /What the grid leaves out\. 100\.0% is companies whose size, style and country aren't known yet\.$/);
        assert.equal(await p.locator(`${V} svg, ${V} [data-cmp]`).count(), 0, 'no grid of zeros');
        assert.match(await panel(p), /^The stock money/);
        await p.locator('#present').click();
        assert.ok(!(await p.locator('#rail button').allInnerTexts()).includes('Companies on the grid'), 'nothing to present');
      }),
      seen(single, async (p) => {
        const g = await grid(p);
        assert.equal(g.cells.LB.mine, '100.0%');
        assert.equal(g.cells.LB.circles.length, 1);
        const { box, circles: [c] } = g.cells.LB;
        assert.ok(c.r * 2 > (box.bottom - box.top) * 0.6 && c.r * 2 < box.bottom - box.top);
        assert.equal(await p.locator(`${V} .under`).count(), 0, 'nothing is left out');
        assert.equal(await panel(p, '.big'), '100%');
        assert.doesNotMatch(await panel(p), /International is another/);
      }),
      seen(abroad, async (p) => {
        const g = await grid(p);
        assert.equal(g.cells.IL.mine, '100.0%');
        assert.equal(CELLS.reduce((n, k) => n + g.cells[k].circles.length, 0), 0);
        assert.ok(CELLS.every(k => g.cells[k].mine === '0.0%'));
        assert.equal(g.cells.IL.circles.length, 1);
        assert.equal(await panel(p, '.big'), '0%');
        assert.match(await panel(p), /International is 100%, by size alone\./);
      }),
      seen(mystery, async (p, t, m) => {
        assert.match(t, /What the grid leaves out\. 40\.0% is companies whose size, style and country aren't known yet\./);
        assert.doesNotMatch(t, /too small to list/);
        assert.equal((await grid(p)).cells.LB.mine, shr(share(m, 'grid', 'LB')));
      }),
    ]);
  });

  await step('at every size, against both funds: no figure over another or over a circle, nothing leaves its place, and tickers fit', async () => {
    const crowded = page => page.evaluate(V => {
      const root = document.querySelector(V), sheet = document.getElementById('sheet').getBoundingClientRect(), out = [], R = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const seen = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      const box = e => { const { left, right, top, bottom } = e.getBoundingClientRect(); return { e, t: e.textContent, left, right, top, bottom }; };
      const hit = (a, b, by) => a.left < b.right - by && b.left < a.right - by && a.top < b.bottom - by && b.top < a.bottom - by;
      // a figure's ink: its line box without the empty part above and below
      const ink = b => { const h = b.bottom - b.top; return { ...b, top: b.top + h * 0.2, bottom: b.bottom - h * 0.2 }; };
      const words = [...root.querySelectorAll('.pic svg text:not(.tk)')].filter(seen).map(box).map(ink), circles = [...root.querySelectorAll('circle[data-k]')].map(box), pic = root.querySelector('.pic').getBoundingClientRect();
      if (words.length < 20) out.push(`only ${words.length} figures and headings`);
      words.forEach((a, i) => {
        for (const b of words.slice(i + 1)) if (hit(a, b, 0)) out.push(`${a.t} over ${b.t}`);
        if (a.left < pic.left - 0.5 || a.right > pic.right + 0.5 || a.bottom > pic.bottom + 0.5) out.push(`${a.t} leaves the picture`);
        const cell = a.e.closest('[data-cell]')?.querySelector('rect').getBoundingClientRect();
        if (cell && (a.left < cell.left + 2 || a.right > cell.right - 2)) out.push(`${a.t} leaves its cell`);
        for (const c of circles) if (hit(a, c, 0)) out.push(`${a.t} over the circle ${c.e.dataset.k}`);
        if (parseFloat(getComputedStyle(a.e).fontSize) < 0.7 * R) out.push(`${a.t} is too small`);
      });
      for (const t of root.querySelectorAll('.tk')) {
        const c = root.querySelector(`circle[data-k="${CSS.escape(t.dataset.of)}"]`), r = +c.getAttribute('r'), w = t.getComputedTextLength(), f = parseFloat(getComputedStyle(t).fontSize);
        if (Math.sqrt(r * r - (f * 0.35) ** 2) - w / 2 < 0.08 * 2 * r - 0.05) out.push(`${t.textContent} is too close to the edge of its circle`);
        if (f < 0.7 * R - 0.01) out.push(`${t.textContent} is too small`);
      }
      for (const e of root.querySelectorAll('h2, .seg, .lg, .under, .pic')) { const r = e.getBoundingClientRect(); if (r.width && (r.left < sheet.left - 0.5 || r.right > sheet.right + 0.5)) out.push(`${e.className || e.tagName} leaves the sheet`); }
      if (document.documentElement.scrollWidth > innerWidth + 0.5) out.push('the page is wider than the window');
      return out;
    }, V);
    await Promise.all([[1720, 1440], [1920, 1080], [1366, 768], [1280, 720], [911, 512]].map(async ([width, height]) => {
      const X = await start(main, { viewport: { width, height } });
      for (const k of ['VT', 'VTI']) {
        await X.page.locator(`${V} [data-cmp="${k}"]`).click();
        await until(async () => (await grid(X.page)).cells.LG.theirs.endsWith(`in ${k}`), `${k} at ${width}`);
        assert.deepEqual(await crowded(X.page), [], `${width}x${height} ${k}`);
      }
      const heads = await X.page.locator(`${V} .pic [data-col="I"] .hd`).evaluateAll(es => es.map(e => e.textContent).join(' '));
      assert.equal(heads.replace(/\s+/g, ' ').trim(), 'International, by size');
      await X.page.locator('#present').click();
      await X.page.locator('#rail button').nth(3).click();   // in from Regions, whose captions run to other lengths
      await X.page.waitForTimeout(250);
      await X.page.locator('#rail button').nth(4).click();
      await X.page.waitForTimeout(250);
      await mark(X.page);
      const was = await places(X.page);
      await X.page.keyboard.press('PageDown');
      await until(() => settled(X.page), 'the step');
      await X.page.waitForTimeout(250);
      assert.deepEqual([await places(X.page), await kept(X.page)], [was, true], `${width}x${height}: nothing moves from one step to the next, whatever its caption's length`);
      assert.deepEqual(await crowded(X.page), [], `${width}x${height} presenting`);
      const cut = await X.page.evaluate(V => { const a = document.querySelector(`${V} .pic`).getBoundingClientRect(), b = document.querySelector(V).getBoundingClientRect(); return Math.round(a.bottom - b.bottom); }, V);
      assert.ok(cut <= 1, `${width}x${height}: ${cut} px of the picture is cut off in Present`);
      const { box } = (await grid(X.page)).cells.LG, R = await X.page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
      assert.ok(box.bottom - box.top > 4.7 * R, `${width}x${height}: a cell is only ${((box.bottom - box.top) / R).toFixed(2)}rem high in Present`);
      await clean(X);
    }));
  });
} catch { /* reported by step() */ }
finally { await finish(); }
