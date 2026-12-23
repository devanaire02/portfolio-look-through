// Words the site never uses. Scans index.html, js/** and the stylesheets (not css/fonts.css: embedded font data).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const text = f => readFileSync(join(root, f), 'utf8');
const walk = d => existsSync(join(root, d)) ? readdirSync(join(root, d)).flatMap(f => statSync(join(root, d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]) : [];
const files = ['index.html', ...walk('js'), 'css/site.css', 'css/mix.css', ...(existsSync(join(root, 'css/print.css')) ? ['css/print.css'] : [])];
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

// The Taxes & location tab: its three parts, its engines and its sources drawer.
const TAX_FILES = ['js/views/taxes.js', 'js/views/location.js', 'js/views/sale.js', 'js/views/sources.js', 'js/engine/taxes.js', 'js/engine/location.js'];
const ADVICE = /\b(sell|sells|selling|should|need|needs)\b/i;

test('Taxes & location never sells or advises: no sell, should or need in its views, engines or sources drawer', () => {
  const bad = [];
  for (const f of TAX_FILES) text(f).split('\n').forEach((l, i) => { const m = l.match(ADVICE); if (m) bad.push(`${f}:${i + 1} "${m[0]}"`); });
  assert.deepEqual(bad, []);
});

test('the sources drawer’s notes and lines carry no advice and no name on the private list', async () => {
  const { taxNotes, ratesSource, taxSource, taxWait, taxLeftOut } = await import('../js/views/sources.js');
  const stand = new Map([['us_stock', { sym: 'VTI', yld_asof: '2026-12-18' }]]);
  const row = o => ({ id: 'h', sym: 'F', value: 1, kind: 'fund', drag: 0.01, src: 'estimate', note: '', how: null, ...o });
  const said = [
    ...taxNotes({ sale: true }),
    taxWait(false), taxWait(true), taxLeftOut(false), taxLeftOut(true),
    ratesSource({ year: 2026, src: 'IRC', lastVerified: '2026-12-19', from: 'figures' }),
    ratesSource({ year: 2026, src: 'IRC', lastVerified: '2026-12-19', from: 'builtin' }),
    ...[row({ src: 'distributions' }), row({ src: 'reported', how: { years: '10', adjusted: true } }), row({ how: { stands: ['us_stock'] } }), row({ drag: null, src: null })]
      .flatMap(r => { const s = taxSource(r, { mix: { year: 2025, src: 'https://institutional.example.com/x.pdf' }, d: '2026-04-28' }, stand); return [s.what, s.detail]; }),
  ].join(' ').replace(/<[^>]+>/g, ' ');
  assert.doesNotMatch(said, ADVICE);
  for (const [re] of names) assert.doesNotMatch(said, re);
});

// The Mix tab: its parts, its engine and its notes in the sources drawer. A difference is stated as a fact, never judged.
const MIX_FILES = ['js/engine/mix.js', 'js/pack.js', 'js/views/mix.js', 'js/views/sectors.js', 'js/views/regions.js', 'js/views/sizestyle.js', 'css/mix.css'];
const JUDGED = /\b(over-?weight\w*|under-?weight\w*|should|needs?|risk\w*|recommend\w*|morningstar|style box|stock intersection)\b/i;

test('Mix never judges a difference, and names no firm: nothing in its files or its notes', async () => {
  const bad = [];
  for (const f of MIX_FILES) text(f).split('\n').forEach((l, i) => { const m = l.match(JUDGED); if (m) bad.push(`${f}:${i + 1} "${m[0]}"`); });
  assert.deepEqual(bad, []);
  const { mixNotes } = await import('../js/views/sources.js');
  const VT = { ticker: 'VT', name: 'Vanguard Total World Stock ETF', asof: '2026-07-31' };
  const said = [{ VT, VTI: null }, null].flatMap(cmp => mixNotes({ mix: { stock: 1 }, choice: { key: 'VT' }, cmp })).join(' ');
  for (const [re] of [[JUDGED], ...never]) assert.doesNotMatch(said, re);
});
