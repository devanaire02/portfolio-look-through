// The A.A.I. headline rule, checked in the source: every h2 and h3 is a plain statement with its kicker in a separate
// element above it, and none holds an italic or em. (browser-look.mjs checks the rendered styles.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { overlapWords } from '../js/views/overlap.js';

const dir = new URL('../js/views/', import.meta.url);
const files = (await readdir(dir)).filter(f => f.endsWith('.js'));

test('no h2 or h3 in any view holds an i or em', async () => {
  for (const f of files) {
    const src = await readFile(new URL(f, dir), 'utf8');
    for (const m of src.matchAll(/<(h[23])\b[^>]*>([\s\S]*?)<\/\1>/g)) {
      assert.doesNotMatch(m[2], /<(i|em)\b/, `${f}: ${m[0]}`);
    }
  }
});

test('each statement h2 and the drawer h3 has its kicker right above it', async () => {
  let seen = 0;
  for (const f of ['threads.js', 'overlap.js', 'mosaic.js', 'costs.js', 'holdings.js', 'sources.js', 'taxes.js', 'location.js', 'sale.js']) {
    const src = await readFile(new URL(f, dir), 'utf8');
    for (const m of src.matchAll(/<(h2|h3 id="drawer-h")>/g)) {
      const before = src.slice(Math.max(0, m.index - 140), m.index);
      assert.match(before, /<p class="kicker">[^<]*<\/p>\s*$/, `${f}: kicker above ${m[0]}`);
      seen++;
    }
  }
  assert.ok(seen >= 10, `the headlines found: ${seen}`);
});

test('the overlap headings are kicker and statement, plain text, one sentence each', () => {
  const g = (id, k) => ({ id, label: id, pos: new Map(k), usd: 1 });
  const apart = overlapWords({ a: g('A', []), b: g('B', []), v: 0.004 });
  const same = overlapWords({ a: g('A', []), b: g('B', []), v: 0.5 });
  for (const w of [apart, same]) {
    assert.equal(w.kicker, 'Where funds overlap');
    assert.doesNotMatch(w.heading, /[<>]/);
    assert.doesNotMatch(w.panel, /<b>/, 'the panel sentence has no emphasised word');
  }
  assert.equal(apart.heading, 'The funds hold different companies.');
  assert.equal(same.heading, 'The same companies, held through different funds.');
  assert.match(same.panel, /<span class="n">50%<\/span>/, 'the share is the only gold in it');
});
