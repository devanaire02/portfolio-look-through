// Words the site never uses. Scans index.html, js/**, css/site.css and css/print.css (not css/fonts.css: embedded font data).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const text = f => readFileSync(join(root, f), 'utf8');
const walk = d => existsSync(join(root, d)) ? readdirSync(join(root, d)).flatMap(f => statSync(join(root, d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]) : [];
const files = ['index.html', ...walk('js'), 'css/site.css', ...(existsSync(join(root, 'css/print.css')) ? ['css/print.css'] : [])];
const names = existsSync(join(root, 'tests/names.local.txt'))
  ? text('tests/names.local.txt').split('\n').map(w => w.trim()).filter(Boolean).map(w => [new RegExp(`\\b${w}\\b`, 'i'), 'name on the private list', false]) : [];
// [pattern, why, exemptFiles]
const never = [
  ...names,
  [/this browser|your (fmp|api)? ?key|\brelay\b|localhost/i, 'builder talk', ['js/config.js']],
  [/\b(need|needs|don.t need|doesn.t need)\b/i, 'need framing'],
  [/\bshould\b|\bhire\b|adds? value/i, 'selling or advice'],
  [/\blorem\b|\bTODO\b|\bTBD\b/, 'unfinished'],
  [/x-ray|style box|stock intersection/i, 'firm or product name'],
];

test('banned words appear nowhere in the site files', () => {
  const bad = [];
  for (const f of files) text(f).split('\n').forEach((l, i) => {
    for (const [re, why, exempt] of never) {
      if (exempt && exempt.includes(f)) continue;
      const m = l.match(re);
      if (m) bad.push(`${f}:${i + 1} ${why} "${m[0]}"`);
    }
  });
  assert.deepEqual(bad, []);
});

test('part 2 of Taxes & location never sells or advises: no sell, should or need in its view', () => {
  const bad = text('js/views/location.js').split('\n').map((l, i) => [i + 1, l.match(/\b(sell|should|need)\b/i)]).filter(([, m]) => m);
  assert.deepEqual(bad.map(([i, m]) => `js/views/location.js:${i} "${m[0]}"`), []);
});
