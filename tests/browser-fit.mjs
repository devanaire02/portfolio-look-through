// Nothing is cut off in Present. Every step of every tab is walked at five window sizes, with a small household and one
// of thirty holdings and tens of millions of dollars, and every piece of text on the page must be whole: inside the
// window, and inside every box that clips or scrolls (nobody scrolls in Present). Only names shortened with an ellipsis
// are allowed, never a figure. Run: PW=<Playwright package folder> node tests/browser-fit.mjs
import assert from 'node:assert/strict';
import { open, step, finish, look, save, row, until, current, settled, clean } from './mix-setup.mjs';

const LIB = '/tests/fixtures/lib/';
const SIZES = [[1720, 1440], [1366, 768], [1280, 720], [1147, 960], [911, 512]];   // the last two are the small laptop and 1720x1440 zoomed to 150%
const TABS = ['look', 'mix', 'costs', 'taxes'];

const SYMS = ['VOO', 'VTSAX', 'QQQ', 'BND', 'VFIFX', 'AAPL', 'VTI', 'SPAXX'];
const ACCTS = [['a1', 'Joint brokerage', 'taxable'], ['a2', 'Family trust account', 'taxable'], ['a3', 'Rollover IRA', 'traditional'], ['a4', 'Inherited IRA', 'traditional'], ['a5', 'Roth IRA', 'roth'], ['a6', 'HSA', 'hsa']];
const make = (accts, holdings) => ({ v: 1, label: '', accounts: accts.map(([id, name, type]) => ({ id, name, type })), holdings, settings: { growth: 0.05 } });
const small = make(ACCTS.slice(0, 1).concat(ACCTS.slice(2, 3)), ['VOO', 'VTSAX', 'QQQ', 'BND', 'VFIFX'].map((s, i) => row(`h${i}`, s, 90000 - i * 9000, { acct: i < 3 ? 'a1' : 'a3', basis: i < 3 ? 41000 : null })));
const large = make(ACCTS, Array.from({ length: 30 }, (_, i) => {
  const acct = ACCTS[Math.floor(i / 5)][0], value = 11250000 - i * 340000;
  return row(`h${i}`, SYMS[i % SYMS.length], value, { acct, basis: i < 10 ? Math.round(value * 0.31) : null });
}));

// The text that is not whole, as "where: words".
const cut = page => page.evaluate(() => {
  const out = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const t = walk.currentNode, e = t.parentElement, words = t.data.trim();
    if (!words || !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || e.closest('.vh, title')) continue;
    const g = document.createRange(); g.selectNodeContents(t);
    const r = g.getBoundingClientRect(), slack = r.height * 0.2;   // a line box is taller than its letters
    if (r.width < 1 || r.height < 1) continue;
    const say = (where, by) => out.push(`${where} by ${Math.round(by)}px: ${words.slice(0, 40)}`);
    if (r.right > innerWidth + 1) say('past the window', r.right - innerWidth);
    if (r.bottom - slack > innerHeight + 1) say('below the window', r.bottom - innerHeight);
    for (let a = e; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a), b = a.getBoundingClientRect();
      if (a instanceof SVGElement) continue;
      if (s.overflowY !== 'visible') {
        if (r.bottom - slack > b.bottom + 1) say(`cut at the foot of ${a.id || a.className}`, r.bottom - b.bottom);
        if (r.top + slack < b.top - 1) say(`cut at the top of ${a.id || a.className}`, b.top - r.top);
      }
      if (s.overflowX !== 'visible') {
        const shortened = s.textOverflow === 'ellipsis' && !/^[$\d.,%KMB–-]+$/.test(words);
        if (shortened) break;   // a name with an ellipsis; its box is inside the ones around it
        if (r.right > b.right + 1.5 || r.left < b.left - 1.5) say(`cut at the side of ${a.id || a.className}`, Math.max(r.right - b.right, b.left - r.left));
      }
    }
  }
  return [...new Set(out)];
});

try {
  for (const [name, h] of [['a small household', small], ['thirty holdings', large]]) {
    await step(`${name}: every step of every tab in Present is whole at five window sizes`, async () => {
      const file = await save(`${h.holdings.length}.json`, h), bad = [];
      await Promise.all(SIZES.map(async ([width, height]) => {
        const X = await open({ viewport: { width, height }, reducedMotion: 'reduce', lib: LIB }), p = X.page;
        await look(p, file);
        await until(() => p.locator('#tab-taxes').isEnabled(), 'the Taxes tab');
        for (const tab of TABS) {
          await p.locator(`#tab-${tab}`).click();
          await until(() => p.locator('#present').isVisible(), `${tab}: Present`);
          await p.locator('#present').click();
          await until(async () => (await current(p)) >= 0, `${tab}: step 1`);
          const steps = await p.locator('#rail button').count();
          for (let i = 0; i < steps; i++) {
            await until(() => settled(p), 'settled');
            await p.waitForTimeout(220);   // a changed sheet is laid out again after 120 ms
            for (const c of await cut(p)) bad.push(`${width}x${height} ${tab} step ${await current(p) + 1}, ${c}`);
            await p.keyboard.press('PageDown');
          }
          assert.equal(await current(p), steps - 1, `${width}x${height} ${tab}: every step was reached`);
          await p.keyboard.press('Escape');
          // out of Present every row is back, in every part of the tab
          const parts = p.locator('#parts button:visible'), n = await parts.count();
          for (let k = 0; k < Math.max(1, n); k++) {
            if (n) await parts.nth(k).click();
            await p.waitForTimeout(220);
            const left = await p.evaluate(() => [...document.querySelectorAll('.sheet tr[data-id][hidden], .sheet .ovg tr[hidden], .sheet .pk[hidden], .sheet tr.more:not([hidden]), .sheet .snug')]
              .filter(e => e.closest('section, .view').checkVisibility()).map(e => `${e.closest('[id]').id} ${e.tagName}.${e.className}`));
            assert.deepEqual(left, [], `${width}x${height} ${tab} part ${k + 1}: every row is back after Present`);
          }
        }
        await clean(X);
      }));
      assert.deepEqual(bad, []);
    });
  }

  await step('rows that give way are counted, with their dollars, and the total stays the whole household’s', async () => {
    const X = await open({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce', lib: LIB }), p = X.page;
    await look(p, await save('count.json', large));
    await p.locator('#tab-costs').click();
    await p.locator('#present').click();
    await p.keyboard.press('PageDown');
    await until(() => settled(p), 'settled');
    const r = await p.evaluate(() => { const all = [...document.querySelectorAll('.ct tr.cr')]; return { gone: all.filter(t => t.hidden).length, all: all.length, more: document.querySelector('.ct tr.more').textContent, accts: document.querySelectorAll('.ct tr.acct').length }; });
    assert.equal(r.all, 30);
    assert.ok(r.gone > 0, 'thirty holdings do not all fit at 1366x768');
    assert.match(r.more, new RegExp(`^${r.gone} more holdings, \\$[\\d,]+ a year together, counted in the totals$`));
    assert.equal(r.accts, 6, 'every account keeps its row');
    await clean(X);
  });

  // Four kinds of account, one a sliver: a name that has no room must not leave its neighbour's name over its block.
  await step('the accounts picture names every account, or the largest ones when there is no room for all', async () => {
    const h = make(ACCTS, [row('h0', 'VOO', 37000000), row('h1', 'BND', 9000000, { acct: 'a2' }), row('h2', 'VTSAX', 12300000, { acct: 'a3' }), row('h3', 'VFIFX', 1700000, { acct: 'a4' }), row('h4', 'QQQ', 4245000, { acct: 'a5' }), row('h5', 'VTI', 140000, { acct: 'a6' })]);
    const file = await save('names.json', h);
    await Promise.all([[1918, 1430], [1720, 1440], [1366, 768], [911, 512]].map(async ([width, height]) => {
      const X = await open({ viewport: { width, height }, reducedMotion: 'reduce', lib: LIB }), p = X.page;
      await look(p, file);
      await until(() => p.locator('#tab-taxes').isEnabled(), 'the Taxes tab');
      await p.locator('#tab-taxes').click();
      await p.locator('#parts button:visible').nth(1).click();
      await p.waitForTimeout(400);
      const r = await p.evaluate(() => {
        const box = e => { const b = e.getBoundingClientRect(); return [b.left, b.right]; };
        const top = [...document.querySelectorAll('#view-t2 .pic rect.ab-acct')].slice(0, 4).map(e => ({ t: e.dataset.t, at: box(e) }));
        const names = [...document.querySelectorAll('#view-t2 .pic .nm-t .ab-an')].map(e => ({ t: e.dataset.t, says: e.textContent, at: box(e) }));
        return { top, names, right: document.querySelector('#view-t2 .pic svg').getBoundingClientRect().right };
      });
      const where = `${width}x${height}: ${JSON.stringify(r)}`;
      assert.equal(r.top.length, 4, where);
      if (width >= 1366) assert.equal(r.names.length, 4, `every account is named, ${where}`);
      const size = Object.fromEntries(r.top.map(b => [b.t, b.at[1] - b.at[0]])), named = new Set(r.names.map(n => n.t));
      for (const b of r.top) if (!named.has(b.t)) assert.ok(r.names.every(n => size[n.t] > size[b.t]), `only the smallest go unnamed, ${where}`);
      r.names.forEach((n, i) => {
        const own = r.top.find(b => b.t === n.t).at;
        assert.ok(n.at[1] >= own[0] && n.at[0] <= own[1], `${n.says} is at its own block, ${where}`);
        assert.ok(n.at[1] <= r.right + 1.5 && (!i || n.at[0] > r.names[i - 1].at[1]), `${n.says} is whole and clear of the one before, ${where}`);
      });
      await clean(X);
    }));
  });
} catch { /* said by step */ }
await finish();
