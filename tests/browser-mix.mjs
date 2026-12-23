// Browser test for the Mix tab. Run on its own: PW=<playwright package folder> node tests/browser-mix.mjs
// It covers the tab, Sectors and Regions; Size & style has tests/browser-grid.mjs. Opens saved client files with the
// fixture library lib-mix (tests/mix-setup.mjs). Clicks are real mouse clicks at coordinates; keys are real key presses.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { mix, mixOf, share, furthest, SECTORS, REGIONS, GROUPS } from '../js/engine/mix.js';
import { usd, pct } from '../js/format.js';
import { root, LIB, row, household, save, fixLib, engine, MISSING, LATE, NONE, rx, open, text, until, step, finish, look, toMix, clickAt, current, settled, panelRows, farShown, broken, stubPrint, near, clean } from './mix-setup.mjs';

// ----- the households, and what the engine makes of them: the page has to show the same -----
const H = household([row('h1', 'USF', 100000), row('h2', 'VT', 30000), row('h3', 'VT', 20000, { acct: 'a2' }), row('h4', 'VTI', 20000), row('h5', 'BND', 40000, { acct: 'a2' }),
  row('h6', 'AAPL', 5000), row('h7', 'TSM', 10000), row('h8', null, 3000, { cash: true })]);
const main = await save('main.json', H);
const wordy = await save('wordy.json', household([row('h1', 'USF', 100000), row('h2', 'VT', 50000), row('h3', 'DEV', 9000), row('h4', 'TSM', 10000), row('h5', null, 250000, { desc: 'Pooled trust' })]));   // ranked, and every longer sentence of the panel at once
const plain = await save('plain.json', household([row('h1', 'USF', 100000), row('h2', 'AAPL', 5000)]));   // holds neither comparison fund
const bonds = await save('bonds.json', household([row('h1', 'BND', 40000), row('h2', null, 3000, { cash: true })]));
const annuity = await save('annuity.json', household([row('h1', 'USF', 100000), row('h2', null, 250000, { desc: 'Deferred annuity', kind: 'other' })]));
const pooled = await save('pooled.json', household([row('h1', 'USF', 100000), row('h2', null, 250000, { desc: 'Pooled trust' })]));   // nothing to look it up by
const unknown = await save('unknown.json', household([row('h1', null, 250000, { desc: 'Pooled trust' })]));
const HALF = household([row('h1', 'USF', 100000), row('h2', 'DEV', 100000)]), half = await save('half.json', HALF);   // half of it has countries, and no sectors or sizes
const even = await save('even.json', household([row('h1', 'USF', 40000), row('h2', 'VT', 60000)]));   // no sector above 40%
const spread = await save('spread.json', household([row('h1', 'USF', 100000), row('h2', 'INT', 14000)]));   // a little of every region
const few = await save('few.json', household([row('h1', 'USF', 15000), row('h2', 'TSM', 85000)]));   // two regions, so every other label joins with the comparison
const speck = await save('speck.json', household([row('h1', 'USF', 99800), row('h2', 'TSM', 200)]));   // a little outside the U.S.
const allUs = await save('all-us.json', household([row('h1', 'USF', 100000)]));
const abroad = await save('abroad.json', household([row('h1', 'TSM', 10000), row('h2', null, -2000, { cash: true })]));   // a margin balance adds nothing
const mystery = await save('mystery.json', household([row('h1', 'AAPL', 6000), row('h2', 'ZZZQ', 4000, { kind: 'stock' })]));   // a stock with no known country
const lost = await save('lost.json', household([row('h1', 'ZZZQ', 4000, { kind: 'stock' })]));
const single = await save('single.json', household([row('h1', 'AAPL', 5000)]));

const M = await engine(H);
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

// ----- what the page shows -----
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
const sourced = async page => (await page.locator('#foot .srcline').innerText()).replace(/\s*Sources$/, '');   // the line under the page, without its button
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

const WORDS = '#panel, .lead, .lg, #notes';   // where the comparison's name can wrap

try {
  const A = await open();
  const { page } = A;

  await step('the Mix tab opens on Sectors, beside Look-through', async () => {
    assert.deepEqual(await page.locator('.tabs button').allInnerTexts(), ['Look-through', 'Mix', 'Costs', 'Taxes & location']);
    assert.equal(await page.locator('#tab-mix').isDisabled(), true, 'nothing to show before a household');
    await look(page, main);
    const foot = await page.locator('#foot .srcline').innerText();
    await toMix(page);
    assert.deepEqual(await page.locator('#parts button').allInnerTexts().then(t => t.map(x => x.replace(/\s+/g, ' ').trim())), ['1 Sectors', '2 Regions', '3 Size & style']);
    assert.equal(await page.locator('#parts button[data-part="m1"]').getAttribute('aria-current'), 'true');
    assert.equal(await page.locator('#view-m1 h2').innerText(), `Technology is ${pct(share(M, 'sector', 'technology'), 0)} of the stock money.`);
    assert.equal(await page.locator('#view-m1 h2 b').innerText(), pct(share(M, 'sector', 'technology'), 0));
    assert.equal(await page.locator('#view-m1 .lead').innerText(), 'Every company sorted by what it does. Pick a sector to see which holdings it comes from.');
    assert.equal(await page.locator('#view-m1 .lg > span').first().innerText(), 'This household, by holding');
    assert.equal(await page.locator('#present').isVisible(), true);
    await text(page.locator('#foot .srcline'), /Compared/);
    assert.equal(await sourced(page), `${foot.replace(/\s*Sources$/, '')} Compared with VT, holdings as of Sep 30, 2026.`, 'the Look-through line, and the comparison fund');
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
    assert.match(p, /The stock money/); assert.match(p, rx(usd(M.stock)));
    assert.match(p, rx(`of the household's ${usd(TOTAL)}. Bonds, cash and the rest are left out.`));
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
    await text(page.locator('#panel'), /The stock money/);
    assert.deepEqual(await picked(page), []);
    await pick(page, 'technology');
    await text(page.locator('#panel'), /^Technology/);
    assert.deepEqual((await panelRows(page)).map(r => r[0]), ['USF', 'VT', 'TSM', 'VTI', 'AAPL']);
    await page.getByRole('button', { name: 'All sectors' }).click();
    await text(page.locator('#panel'), /The stock money/);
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
    await text(page.locator('#panel'), /The stock money/);
    await page.keyboard.press('Space');
    await text(page.locator('#panel'), /^Healthcare/);
    await page.getByRole('button', { name: 'All sectors' }).focus();
    await page.keyboard.press('Enter');
    await text(page.locator('#panel'), /The stock money/);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.sec), 'healthcare');
    assert.match(await page.locator('#view-m1 [data-sec="healthcare"]').getAttribute('aria-label'), /^Healthcare: 11\.1% of the stock money, 40\.0% in the total-world fund$/);
  });

  await step('Present: the household\'s sectors, then beside the comparison; a step settles before the next', async () => {
    await pick(page, 'financials');
    await page.locator('#present').click();
    assert.deepEqual((await page.locator('#rail button').allInnerTexts()).slice(0, 2), ["The household's sectors", 'Beside the total-world fund']);
    assert.equal(await page.locator('#notes').innerText(), 'Each bar is a share of the stock money, split by the holding it comes from.');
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
    assert.deepEqual(await broken(page, WORDS), [], 'total-world never breaks at its hyphen');
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(350);   // laid out again
    const foot = await page.evaluate(() => { const v = document.getElementById('view-m1'), r = v.querySelector('.srow.un').getBoundingClientRect(); return { past: r.bottom - document.getElementById('sheet').getBoundingClientRect().bottom, scrolls: v.scrollHeight - v.clientHeight }; });
    assert.ok(foot.past <= 0 && foot.scrolls <= 0, `at 1280x720 the last row stays inside the sheet: ${JSON.stringify(foot)}`);
    await page.setViewportSize({ width: 1720, height: 1440 });
    await page.waitForTimeout(350);
    await page.keyboard.press('PageUp');
    await until(() => settled(page), 'the step back to settle');
    assert.ok((await rows(page)).every(r => r.mark === null));
    const kept = () => page.locator('#notes').evaluate(n => n.style.minHeight);
    assert.match(await kept(), /^\d+px$/, 'the caption keeps one height through the part');
    await page.keyboard.press('Escape');
    assert.equal(await kept(), '', 'and gives it back with Escape');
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
    assert.match(await text(X.page.locator('#panel'), /Furthest from the total U\.S\. fund/), /\n10\.0% of the household has no sector yet\./);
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
    assert.doesNotMatch(await text(X.page.locator('#panel'), /The stock money/), /Furthest|total-world|NaN/);
    await pick(X.page, 'technology');
    assert.doesNotMatch(await text(X.page.locator('#panel'), /^Technology/), /total-world|NaN/);
    await X.page.locator('#present').click();
    assert.deepEqual(await X.page.locator('#rail button').allInnerTexts(), ["The household's sectors", 'Where the companies are', 'Companies on the grid', 'International, by size']);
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

  await step('a tab clicked while a household is still being looked through is the one it opens on', async () => {
    for (const [tabs, on] of [[['mix'], 'mix'], [['mix', 'costs'], 'costs']]) {
      const held = [];
      const X = await open({ routes: [[/\/h\/M1\.json$/, r => { held.push(r); }]] });
      await X.page.locator('input[data-in="saved"]').setInputFiles(plain);
      await until(async () => (await X.page.locator('[data-act="look"]').count()) === 1 && await X.page.locator('[data-act="look"]').isEnabled(), 'the household to be ready');
      await clickAt(X.page, '[data-act="look"]');
      await until(() => held.length === 1, 'the fund\'s holdings asked for');
      for (const t of tabs) await clickAt(X.page, `#tab-${t}`);
      await X.page.waitForTimeout(100);
      await held[0].continue();
      await until(async () => (await X.page.locator('.tabs [aria-current="page"]').count()) === 1, 'the household to be looked through');
      assert.equal(await X.page.locator('.tabs [aria-current="page"]').getAttribute('id'), `tab-${on}`);
      // and it is not remembered past that: the next look opens on Look-through
      await X.page.locator('#holdings').click();
      await X.page.locator('[data-act="look"]').click();
      await until(async () => (await X.page.locator('#tab-look').getAttribute('aria-current')) === 'page', 'Look-through');
      await clean(X);
    }
  });

  await step('bonds and cash only: one line says there is nothing to sort, and there is nothing to present', async () => {
    const X = await open();
    await look(X.page, bonds);
    await toMix(X.page);
    await text(X.page.locator('#view-m1'), rx(NONE));
    assert.equal(await X.page.locator('#view-m1 [data-sec], #view-m1 [data-cmp]').count(), 0, 'no empty frame');
    assert.equal(await X.page.locator('#present').isVisible(), false);
    await text(X.page.locator('#panel'), /The stock money/);
    await X.page.waitForTimeout(300);   // the comparison has settled: still nothing
    const all = `${await X.page.locator('#view-mix').innerText()} ${await X.page.locator('#panel').innerText()}`;
    assert.doesNotMatch(all, /NaN|Infinity|undefined|Furthest|total-world/);
    assert.match(all, /of the household's \$43,000\. Bonds, cash and the rest are left out\./);
    await X.page.keyboard.press('PageDown');
    await X.page.locator('#tab-look').click();
    assert.equal(await X.page.locator('#present').isVisible(), true);
    await clean(X);
  });

  await step('money that couldn\'t be read is named and sized, and never called no stock', async () => {
    const X = await open();
    await look(X.page, pooled);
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
    // marked Other by hand, it isn't stock, and nobody failed to read it
    await X.page.locator('#holdings').click();
    await X.page.locator('[data-act="restart"]').click();
    await look(X.page, annuity);
    await toMix(X.page);
    assert.doesNotMatch(await text(X.page.locator('#panel'), /of the household's \$350,000\. Bonds, cash and the rest are left out\./), /couldn't be read/);
    await clean(X);
  });

  await step('a comparison that couldn\'t be read is asked for again when the tab is next opened, and not while presenting', async () => {
    let down = true, asks = 0;
    const X = await open({ routes: [['**/h/M2.json', r => { asks++; return down ? r.abort() : r.continue(); }]] }), p = X.page;
    await look(p, plain);
    await until(() => asks === 1, 'the first read');
    await p.waitForTimeout(300);
    await toMix(p);
    await text(p.locator('#view-m1'), rx(MISSING));
    assert.equal(asks, 2, 'opened: asked for again');
    await p.locator('#present').click();
    for (let i = 1; i < 4; i++) { await p.keyboard.press('PageDown'); await until(async () => await current(p) === i && await settled(p), `step ${i + 1}`); }
    await p.keyboard.press('Escape');
    assert.equal(asks, 2, 'and not while presenting');
    await p.locator('#tab-costs').click();
    down = false;
    await p.locator('#tab-mix').click();   // on the part it was left on
    await p.locator('#parts [data-part="m1"]').click();
    await marksIn(p);
    assert.equal(await p.locator('#view-m1').getByText(MISSING).isVisible(), false);
    assert.match(await sourced(p), /Compared with VT/);
    await p.locator('#parts [data-part="m2"]').click();
    await both(p);
    await p.locator('#parts [data-part="m1"]').click();
    await p.locator('#tab-costs').click();
    await toMix(p);
    await marksIn(p);
    assert.equal(asks, 3, 'once it is in, it is not asked for again');
    assert.equal(X.log.asked.filter(u => /\/h\/M3\.json/.test(u)).length, 1, 'nor was the one that was in');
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
    // on the shortest windows, and not presenting, the list gives up a row before the note under it is cut
    for (const height of [512, 460]) {
      await X.page.setViewportSize({ width: 911, height });
      for (const id of ['m1', 'm2', 'm3']) {
        await X.page.locator(`#parts [data-part="${id}"]`).click();
        await X.page.waitForTimeout(400);   // the panel's fade
        const { rows, scrolls } = await farShown(X.page);
        assert.ok(rows >= 2 && rows <= 4, `${rows} rows in ${id} at 911x${height}`);
        assert.equal(scrolls, false, `${id} at 911x${height}`);
      }
    }
    await X.page.setViewportSize({ width: 1720, height: 1440 });
    await until(async () => (await farShown(X.page)).rows === 6, 'every row back where there is room');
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
    assert.equal(await p.locator('#view-m2 .under').innerText(), `How the groups are drawn. Developed Asia is Hong Kong, Korea, Macau, Singapore and Taiwan; index providers differ on Korea and Taiwan. Israel is counted in Africa & Middle East. ${pct(share(M, 'region', UN))} of the household's stock money couldn't be placed in a region yet.`);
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
    assert.deepEqual(await p.locator('#rail button').allInnerTexts(), ["The household's sectors", 'Beside the total-world fund', 'Where the companies are', 'Beside the total-world fund', 'Companies on the grid', 'International, by size']);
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
    assert.deepEqual(await broken(p, WORDS), [], 'total-world never breaks at its hyphen');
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
    assert.deepEqual(await broken(p, WORDS), []);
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
    assert.match(all, /0\.4% of the household's stock money couldn't be placed in a region yet\./);
    assert.deepEqual(await crowded(X.page), []);
    // it stands clear of both edges rather than against one
    const at = await X.page.evaluate(() => { const s = document.querySelector('#view-m2 .pic').getBoundingClientRect(), b = document.querySelector('#view-m2 [data-region] rect').getBoundingClientRect(); return (b.x + b.width / 2 - s.x) / s.width; });
    assert.ok(at > 0.4 && at < 0.75, `the column stands near the middle (${at})`);
    await X.page.locator('#present').click();
    assert.deepEqual(await X.page.locator('#rail button').allInnerTexts(), ["The household's sectors", 'Where the companies are', 'Companies on the grid', 'International, by size']);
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
      assert.deepEqual(c.mine.blocks.map(b => b.k), ['us']); assert.doesNotMatch(t, /couldn't be placed/);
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
      assert.match(t, /40\.0% of the household's stock money couldn't be placed in a region yet\./);
      assert.equal(c.lines[UN], undefined);
      // far more unsorted than the comparison: nothing says which of them holds more of a region
      assert.equal(await p.locator('#view-m2 .lead').innerText(), 'The same regions in both columns, in the same order, joined by lines. What has no region yet is in grey, without lines.');
      assert.doesNotMatch(await text(p.locator('#panel'), rx("40% of the stock money has no region yet, so its regions aren't ranked against the total-world fund.")), /Furthest/);
      await p.locator('#present').click();
      await p.keyboard.press('PageDown');
      assert.equal(await p.locator('#notes').innerText(), 'The lines join the same regions on both sides. What has no region yet is in grey.');
      await until(() => settled(p), 'the step to settle');
      await text(p.locator('#panel'), /aren't ranked against/);
      await p.keyboard.press('Escape');
      await both(p);
    });
    await seen(lost, async (p, t, c) => {
      assert.match(t, /None of the stock money could be sorted yet\./);
      assert.deepEqual([c.mine.blocks.map(b => b.k), c.mine.labels.map(l => l.fig), c.theirs], [[UN], ['100.0%'], undefined]);
      assert.doesNotMatch(t, /both columns|placed where|\b0\.0%/);
      assert.match(await p.locator('#panel').innerText(), /The stock money/);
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

  // ----- Present across the parts, print, and sources -----
  const RAIL = ["The household's sectors", 'Beside the total-world fund', 'Where the companies are', 'Beside the total-world fund', 'Companies on the grid', 'International, by size'];
  const part = page => page.locator('#parts [aria-current="true"]').getAttribute('data-part');
  const rail = page => page.locator('#rail button').allInnerTexts();

  await step('Present steps through all three parts with → / Space / Page Down and back with ← / Page Up; Full view and Esc work', async () => {
    const X = await open({ viewport: { width: 911, height: 512 } }), p = X.page;   // the shortest sheet, where the panel has least room
    await look(p, wordy);
    await toMix(p);
    await marksIn(p);
    await p.locator('#present').click();
    assert.deepEqual(await rail(p), RAIL);
    const at = async (i, id) => {
      await until(() => settled(p), `step ${i + 1} to settle`);
      assert.deepEqual([await current(p), await part(p)], [i, id]);
      assert.ok((await p.locator('#notes').innerText()).length > 20, 'with its caption');
      await p.waitForTimeout(220);   // the panel's fade
      const { rows, scrolls } = await farShown(p);
      assert.equal(scrolls, false, `the whole panel shows at step ${i + 1}`);
      assert.equal(rows > 0, [1, 3, 4, 5].includes(i), `and what is furthest, at step ${i + 1}`);
    };
    await at(0, 'm1');
    for (const [i, key, id] of [[1, 'ArrowRight', 'm1'], [2, 'Space', 'm2'], [3, 'PageDown', 'm2'], [4, 'ArrowRight', 'm3'], [5, 'Space', 'm3']]) {
      await p.keyboard.press(key);
      if (i === 3) { await p.keyboard.press('PageDown'); await p.keyboard.press('ArrowRight'); }   // while the lines draw, a key skips nothing
      await at(i, id);
    }
    await p.keyboard.press('PageDown');
    await at(5, 'm3');
    for (const [i, key, id] of [[4, 'ArrowLeft', 'm3'], [3, 'PageUp', 'm2'], [2, 'ArrowLeft', 'm2'], [1, 'PageUp', 'm1'], [0, 'ArrowLeft', 'm1']]) { await p.keyboard.press(key); await at(i, id); }
    await p.keyboard.press('f');
    await at(1, 'm1');
    await p.keyboard.press('PageDown');
    await at(2, 'm2');
    await p.locator('#full').click();
    await at(3, 'm2');
    assert.ok((await columns(p)).theirs, 'the part whole');
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#rail').isHidden(), true);
    assert.equal(await part(p), 'm2', 'and Esc stays on the part shown');
    await both(p);
    await clean(X);
  });

  await step('the comparison comes in while presenting: its steps join the rail, and the step showing stays as it is', async () => {
    const frameOf = page => page.evaluate(() => ['sheet', 'notes', 'rail'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return [r.x, r.y, r.width, r.height].join(' '); }));
    await Promise.all([[1720, 1440, plain], [1080, 700, plain], [1080, 700, mystery]].map(async ([width, height, path]) => {
      const wait = [];
      const X = await open({ viewport: { width, height }, routes: [[/\/h\/M[23]\.json$/, r => { wait.push(r); }]] }), p = X.page;
      await look(p, path);
      await toMix(p);
      await p.locator('#present').click();
      assert.deepEqual(await rail(p), [RAIL[0], RAIL[2], RAIL[4], RAIL[5]]);
      await p.keyboard.press('PageDown');
      await until(() => settled(p), 'the Regions step to settle');
      await p.waitForTimeout(250);   // the sheet has its size for this caption
      const was = [await places(p), await frameOf(p), await p.locator('#notes').innerText()];
      for (const r of wait) await r.continue();
      await until(async () => (await rail(p)).length === 6, 'the comparison\'s steps');
      await p.waitForTimeout(400);
      assert.deepEqual(await rail(p), RAIL);
      assert.deepEqual([await current(p), await part(p)], [2, 'm2']);
      assert.deepEqual([await places(p), await frameOf(p), await p.locator('#notes').innerText()], was, `${width}x${height}: nothing on screen moves`);
      assert.deepEqual((await compared(p)).seen, [], 'and nothing of the comparison shows before its step');
      await p.keyboard.press('PageDown');
      assert.equal(await current(p), 3);
      await both(p);
      await clean(X);
    }));
    // Sectors: the tickers its marks will cross stay until their step
    const S = await open({ routes: [[/\/h\/M[23]\.json$/, r => { held.push(r); }]] }), held = [], shown = () => S.page.locator('#view-m1 .sb b:not(.gone)').allInnerTexts();
    await look(S.page, await save('crossed.json', household([row('h1', 'AAPL', 60000), row('h2', 'USF', 40000)])));   // VT's mark crosses AAPL in Technology
    await toMix(S.page);
    await S.page.locator('#present').click();
    await S.page.waitForTimeout(250);
    const tickers = await shown();
    for (const r of held) await r.continue();
    await until(async () => (await rail(S.page)).length === 6, 'the comparison\'s steps');
    await S.page.waitForTimeout(200);
    assert.deepEqual(await shown(), tickers);
    await S.page.keyboard.press('PageDown');
    await until(() => settled(S.page), 'the marks');
    assert.deepEqual(await shown(), tickers.slice(1), 'a mark takes the place of the ticker it crosses');
    await clean(S);
    // while a step runs: it settles first
    const wait = [];
    const X = await open({ routes: [[/\/h\/M[23]\.json$/, r => { wait.push(r); }]] }), p = X.page;
    await look(p, plain);
    await toMix(p);
    await p.locator('#present').click();
    await p.locator('#rail button').nth(2).click();
    await p.evaluate(() => { window.__early = false; new MutationObserver(() => { if (document.body.classList.contains('busy') && document.querySelectorAll('#rail button').length === 6) window.__early = true; }).observe(document.getElementById('rail'), { childList: true }); });
    await p.keyboard.press('PageDown');
    assert.equal(await settled(p), false);
    for (const r of wait) await r.continue();
    await until(async () => (await rail(p)).length === 6, 'the comparison\'s steps');
    assert.equal(await p.evaluate(() => window.__early), false, 'the running step settles before anything changes');
    assert.equal(await current(p), 5);
    await until(() => p.locator('#view-m3 .cf').first().evaluate(e => getComputedStyle(e).opacity === '1' && / in VT$/.test(e.textContent)), 'the comparison\'s figures');
    await clean(X);
  });

  await step('the comparison turns out unreadable while presenting: one line says so, and nothing else on screen moves', async () => {
    // everything in view but the line itself, with its words and its place
    const all = page => page.evaluate(() => [...document.querySelectorAll('.top *, .tabs *, #sheet, #sheet *, #panel *, #notes, #rail *')].filter(e => !e.closest('.miss') && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      .map(e => { const r = e.getBoundingClientRect(); return [e.id || (e.className.baseVal ?? e.className) || e.tagName, e.children.length ? '' : e.textContent, ...[r.x, r.y, r.width, r.height].map(v => Math.round(v * 10) / 10)].join(' '); }));
    const line = page => page.getByText(MISSING).filter({ visible: true });
    await Promise.all([[1720, 1440], [1080, 700], [911, 512]].flatMap(([width, height]) => [0, 1, 3].map(async i => {
      const wait = [], at = `step ${i + 1} at ${width}x${height}`;
      const X = await open({ viewport: { width, height }, routes: [[/\/h\/M[23]\.json$/, r => { wait.push(r); }]] }), p = X.page;
      await look(p, plain);
      await toMix(p);
      await p.locator('#present').click();
      if (i) await p.locator('#rail button').nth(i).click();
      await p.waitForTimeout(500);   // the panel's fade, and the sheet at its size for this caption
      const was = await all(p), steps = await rail(p);
      assert.equal(await line(p).count(), 0);
      for (const r of wait) await r.abort();
      await until(async () => (await line(p).count()) === 1, `the line, ${at}`, 3000);
      await p.waitForTimeout(400);
      assert.deepEqual(await all(p), was, `${at}: nothing else moves`);
      assert.deepEqual([await rail(p), await current(p)], [steps, i]);
      const b = await line(p).boundingBox(), s = await p.evaluate(() => { const r = document.getElementById('panel').getBoundingClientRect(); return [r.top, r.bottom]; });
      assert.ok(b.y >= s[0] && b.y + b.height <= s[1], `${at}: all of the line is in view`);
      // on to the next step: it is still there, once; and Esc puts it on the sheet
      if (i === 0 && width === 1720) {
        await p.keyboard.press('PageDown');
        await until(() => settled(p), 'Regions');
        await p.waitForTimeout(250);
        assert.equal(await line(p).count(), 1);
        await p.keyboard.press('Escape');
        await p.waitForTimeout(250);
        assert.equal(await p.locator('#view-m2').getByText(MISSING).isVisible(), true);
        assert.equal(await line(p).count(), 1);
      }
      await clean(X);
    })));
  });

  // The print pages as built: their order, and what each Mix page says and shows.
  const keys = page => page.locator('#pp > section').evaluateAll(ss => ss.map(s => s.dataset.sec));
  const FULL = ['a', 'b', 'c', 'm1', 'm2', 'm3', 'costs', 't1', 't2', 't3'];
  const onPaper = async page => {
    await page.emulateMedia({ media: 'print' });
    const got = await page.evaluate(() => ['m1', 'm2', 'm3'].map(id => {
      const s = document.querySelector(`#pp > section[data-sec="${id}"]`), seen = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      const body = s.querySelector('.pp-pic').getBoundingClientRect(), cut = [];
      for (const e of s.querySelectorAll('.pp-pic *')) { const r = e.getBoundingClientRect(); if (r.width && seen(e) && !e.closest('clipPath') && (r.right > body.right + 1 || r.bottom > body.bottom + 1 || r.left < body.left - 1 || r.top < body.top - 1)) cut.push(`${e.className.baseVal ?? (e.className || e.tagName)} ${e.textContent.slice(0, 20)}`); }
      const side = s.querySelector('.pp-panel');
      return { high: s.getBoundingClientRect().height, cut, head: s.querySelector('thead').innerText, foot: s.querySelector('tfoot').innerText, body: s.querySelector('.pp-view').innerText, panel: side.innerText,
        over: [side.scrollHeight - side.clientHeight, side.scrollWidth - side.clientWidth],
        lead: s.querySelector('.lead').getClientRects().length > 0, faded: [...s.querySelectorAll('.cx, .strip')].filter(e => !['0', '1'].includes(getComputedStyle(e).opacity)).length,
        theirs: [...s.querySelectorAll('.cx')].filter(seen).length,
        controls: [...s.querySelectorAll('button, input, a[href], [role="button"]')].filter(e => seen(e) && !e.matches('.srow, circle, [data-cmp][aria-pressed="true"]')).map(e => e.textContent), choice: [...s.querySelectorAll('.cmp')].filter(seen).map(e => e.innerText.replace(/\s+/g, ' ')), picked: s.querySelectorAll('[aria-pressed="true"]:not([data-cmp]), .ring').length };
    }));
    const gold = await page.evaluate(() => ['m1 .sb i', 'm2 [data-col=mine] .us rect', 'm3 .co'].map(q => { const [id, ...r] = q.split(' '), c = getComputedStyle(document.querySelector(`#pp > section[data-sec="${id}"] ${r.join(' ')}`)); return r[0] === '.sb' ? c.backgroundColor : c.fill; }));
    await page.emulateMedia({ media: null });
    return { got, gold };
  };
  const whole = ({ got, gold }, tick, line = MISSING) => {
    got.forEach((g, i) => {
      const name = ['Sectors', 'Regions', 'Size & style'][i];
      assert.match(g.head, rx(`Mix · ${name}`));
      assert.ok(g.high <= 676, `${name} fits its page: ${g.high}px of 676`);
      assert.deepEqual([g.cut, g.over, g.faded, g.controls, g.picked, g.lead], [[], [0, 0], 0, [], 0, true], name);
      assert.doesNotMatch(`${g.body} ${g.panel}`, /NaN|undefined|Infinity|Pick (a|one)/);
      assert.deepEqual([MISSING, LATE].filter(l => g.body.includes(l)), tick ? [] : [line], name);
      assert.deepEqual(g.choice, tick ? [`Compare with ${tick === 'VT' ? 'Total world (VT)' : 'Total U.S. (VTI)'}`] : [], 'the comparison chosen, and no switch');
      assert.equal(/Compared with/.test(g.foot), !!tick, name);
      if (tick) { assert.match(g.foot, rx(`Compared with ${tick}, holdings as of Sep 30, 2026.`)); assert.ok(g.theirs > 3); }
      else assert.doesNotMatch(`${g.body} ${g.panel}`, /Furthest|% in (VT|the total)/);
    });
    assert.deepEqual(gold, ['rgb(165, 121, 44)', 'rgb(107, 73, 18)', 'rgb(165, 121, 44)'], 'gold prints as gold');
  };

  await step('Print has three Mix pages between Look-through and Costs, whether or not the tab was opened, and waits for the comparison', async () => {
    const wait = [];
    const X = await open({ init: stubPrint, routes: [['**/h/M2.json', r => { wait.push(r); }]] }), p = X.page;
    await look(p, plain);
    await p.locator('#print').click();
    await until(async () => (await p.locator('#print').getAttribute('aria-busy')) === 'true', 'Print waiting for the comparison');
    await p.waitForTimeout(400);   // the tax figures have long failed over to the page's own copy
    assert.equal(await p.evaluate(() => window.__printed), 0);
    for (const r of wait) await r.continue();
    await until(async () => (await p.evaluate(() => window.__printed)) === 1, 'the print, once it is in');
    assert.equal(await p.locator('#print').getAttribute('aria-busy'), null);
    assert.deepEqual(await keys(p), FULL.filter(k => k !== 't3'), 'no cost basis, so no If sold today');
    assert.equal(await p.locator('#tab-look').getAttribute('aria-current'), 'page', 'the screen stays where it was');
    assert.deepEqual(await p.locator('#pp *').evaluateAll(es => es.filter(e => getComputedStyle(e).visibility === 'visible').map(e => e.className.baseVal ?? e.className)), [], 'nothing of the pages can be seen, or reached with Tab, on screen');
    whole(await onPaper(p), 'VT');
    assert.deepEqual(await broken(p, '#pp .panel, #pp .lead, #pp .lg'), [], 'total-world never breaks at its hyphen');
    // the comparison and the figures are the ones on screen, and a pick on screen is not on paper
    await toMix(p);
    await pick(p, 'technology');
    await p.locator('#view-m1 [data-cmp="VTI"]').click();
    const shown = await rows(p);
    await p.locator('#print').click();
    await until(async () => (await p.evaluate(() => window.__printed)) === 2, 'the second print');
    const paper = await onPaper(p);
    whole(paper, 'VTI');
    assert.deepEqual(await p.locator('#pp .srow').evaluateAll(rs => rs.map(r => ['.nm', '.hh', '.cc'].map(q => r.querySelector(q).textContent))), shown.map(r => [r.name, r.hh, r.cc]));
    assert.match(paper.got[1].body, /Total U\.S\./);
    assert.match(paper.got[0].panel, /Furthest from the total U\.S\. fund/);
    assert.deepEqual(await picked(p), ['technology'], 'and the pick stays on screen');
    await clean(X);
  });

  await step('Print with no comparison, before it is in, with no stock, and from Present: each prints what there is', async () => {
    const printed = async (page, n = 1) => { await page.locator('#print').click(); await until(async () => (await page.evaluate(() => window.__printed)) === n, 'the print'); };
    await Promise.all([
      (async () => {   // it couldn't be read
        const X = await open({ init: stubPrint, routes: [['**/h/M2.json', r => r.abort()]] });
        await look(X.page, main);
        await printed(X.page);
        whole(await onPaper(X.page), null);
        await clean(X);
      })(),
      (async () => {   // the browser's own Print command can't wait
        const wait = [];
        const X = await open({ init: stubPrint, routes: [[/\/h\/M2\.json$/, r => { wait.push(r); }]] });
        await look(X.page, plain);
        await X.page.evaluate(() => dispatchEvent(new Event('beforeprint')));
        assert.deepEqual((await keys(X.page)).slice(0, 7), FULL.slice(0, 7));
        whole(await onPaper(X.page), null, LATE);
        for (const r of wait) await r.continue();
        await toMix(X.page);
        await marksIn(X.page);
        await X.page.evaluate(() => dispatchEvent(new Event('beforeprint')));
        whole(await onPaper(X.page), 'VT');
        await clean(X);
      })(),
      (async () => {   // bonds and cash only
        const X = await open({ init: stubPrint });
        await look(X.page, bonds);
        await printed(X.page);
        assert.deepEqual((await keys(X.page)).slice(0, 5), ['a', 'b', 'c', 'costs', 't1'], 'nothing to sort, no page');
        await clean(X);
      })(),
      (async () => {   // from a step of Present: whole pages, not the step
        const X = await open({ init: stubPrint });
        await look(X.page, main);
        await toMix(X.page);
        await marksIn(X.page);
        await X.page.locator('#present').click();
        await printed(X.page);
        whole(await onPaper(X.page), 'VT');
        await clean(X);
      })(),
    ]);
  });

  await step('half the money in a fund with countries and no sectors or sizes: it is said, and nothing it could make false is ranked', async () => {
    const G = await engine(HALF), X = await open({ init: stubPrint }), p = X.page, panel = p.locator('#panel');
    const none = m => (m.usNoStyle + m.small + m.intl.N) / m.stock, whole = v => pct(v, 0), out = m => (m.intl.L + m.intl.M + m.intl.S + m.intl.N) / m.stock;
    const says = { m1: `${whole(share(G, 'sector', UN))} of the stock money has no sector yet, so its sectors aren't ranked against the total-world fund.`,
      m3: `${whole(none(G))} of the stock money has no size or style yet, so its sizes and styles aren't ranked against the total-world fund.` };
    const further = `International is another ${whole(out(G))}; ${whole(G.intl.N / G.stock)} of the stock money has no size yet.`;
    await look(p, half);
    await toMix(p);
    await marksIn(p);
    assert.equal(await p.locator('#view-m1 h2').innerText(), '53% of the stock money has no sector yet.');
    assert.equal(await p.locator('#view-m1 h2 b').innerText(), '53%');
    const top = await text(panel, rx(says.m1));
    assert.doesNotMatch(top, /Furthest|of the household has/); assert.match(top, /\n10\.0% of the total-world fund has no sector yet\./);
    await p.locator('#view-m1 [data-cmp="VTI"]').click();
    await text(panel, /aren't ranked against the total U\.S\. fund\./);
    await p.locator('#view-m1 [data-cmp="VT"]').click();
    for (const [width, height] of [[1720, 1440], [1920, 1080], [1366, 768], [1280, 720], [911, 512]]) {
      await p.setViewportSize({ width, height });
      for (const [id, said] of [['m1', rx(says.m1)], ['m2', /Furthest from the total-world fund/], ['m3', rx(says.m3)]]) {
        await p.locator(`#parts [data-part="${id}"]`).click();
        await text(panel, said);
        await p.waitForTimeout(250);   // the panel's fade
        assert.equal((await farShown(p)).scrolls, false, `the whole panel shows on ${id} at ${width}x${height}`);
        if (id === 'm3') assert.match(await panel.innerText(), rx(further));
      }
    }
    // the same in Present, on the shortest sheet
    await p.locator('#parts [data-part="m1"]').click();
    await p.locator('#present').click();
    for (let i = 0; i < 6; i++) {
      if (i) await p.keyboard.press('PageDown');
      await until(async () => await current(p) === i && await settled(p), `step ${i + 1}`);
      await p.waitForTimeout(220);
      const t = await panel.innerText();
      assert.equal(/Furthest/.test(t), i === 3, `step ${i + 1}`); assert.equal(/aren't ranked/.test(t), [1, 4, 5].includes(i), `step ${i + 1}`);
      assert.equal((await farShown(p)).scrolls, false, `the whole panel shows at step ${i + 1}`);
    }
    assert.match(await p.locator('#notes').innerText(), /so they are shown by size alone, where it is known\.$/);
    await p.keyboard.press('Escape');
    // and on paper
    await p.locator('#print').click();
    await until(async () => (await p.evaluate(() => window.__printed)) === 1, 'the print');
    const { got } = await onPaper(p);
    assert.match(got[0].panel, rx(says.m1)); assert.match(got[1].panel, /Furthest/); assert.match(got[2].panel, rx(says.m3)); assert.match(got[2].panel, rx(further));
    assert.deepEqual(got.map(g => [g.cut, g.over]), got.map(() => [[], [0, 0]]));
    await clean(X);
  });

  const COVERAGE = /^Coverage: the share of a fund's holdings known to be stock, bonds, cash or another kind of asset\. Partial: /m;
  await step('the Sources drawer on Mix: the comparison fund and its date, how each part is worked out, and what is left unsorted', async () => {
    const wait = [];
    const X = await open({ routes: [['**/h/M2.json', r => { wait.push(r); }]] }), p = X.page, d = p.locator('#drawer');
    await look(p, plain);
    await toMix(p);
    assert.doesNotMatch(await sourced(p), /Compared/, 'nothing to compare with yet');
    await p.locator('#sources').click();
    await d.waitFor({ state: 'visible' });
    const note = d.locator('.dr-note').nth(1);   // under the list's own key
    assert.equal(await note.innerText(), 'The comparison fund is still being read.');
    assert.equal(await d.locator('tr.hold').count(), 2, 'every holding, as on Look-through');
    for (const r of wait) await r.continue();
    await text(note, /^Comparison: Sample Total World Fund \(VT\), holdings as of Sep 30, 2026\./);
    const notes = (await d.locator('.dr-note').allInnerTexts()).join('\n');
    for (const said of [/^Sectors: .*set the sector of about 175 companies by its own judgment \(last reviewed December 2026\)\./m, /^Regions: .*Korea and Taiwan count as developed Asia.*Israel.*Africa & Middle East/m, /^Size & style: .*A\.A\.I\.'s own calculation from annual reports filed with the SEC/m, /^Not yet sorted: /m, COVERAGE, /Compared with VT, holdings as of Sep 30, 2026\.$/m]) assert.match(notes, said);
    await p.keyboard.press('Escape');
    await d.waitFor({ state: 'hidden' });
    assert.equal(await p.evaluate(() => document.activeElement?.id), 'sources');
    await p.locator('#view-m1 [data-cmp="VTI"]').click();
    assert.match(await sourced(p), /Compared with VTI, holdings as of Sep 30, 2026\.$/, 'the line follows the choice');
    await p.locator('#sources').click();
    await text(note, /^Comparison: Sample Total U\.S\. Fund \(VTI\)/);
    await p.keyboard.press('Escape');
    await d.waitFor({ state: 'hidden' });
    await p.locator('#tab-look').click();
    assert.doesNotMatch(await sourced(p), /Compared/, 'and is this tab\'s alone');
    await p.locator('#sources').click();
    assert.doesNotMatch(await d.innerText(), /Size & style|Comparison/);
    assert.match((await d.locator('.dr-note').allInnerTexts()).join('\n'), COVERAGE, 'the same on every tab');
    await clean(X);
    const N = await open();
    await look(N.page, bonds);
    await toMix(N.page);
    await N.page.waitForTimeout(300);
    assert.doesNotMatch(await sourced(N.page), /Compared/, 'no stock, nothing compared');
    await clean(N);
  });
} catch { /* reported by step() */ }
finally { await finish(); }
