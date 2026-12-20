import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usd, kd, pct, date, esc, fit, safeUrl } from '../js/format.js';
import { LIB, libBase, sampleWanted } from '../js/config.js';

test('money and percent formats', () => {
  assert.equal(usd(2300000), '$2,300,000'); assert.equal(usd(-1200), '-$1,200');
  assert.equal(kd(2300000), '$2.3M'); assert.equal(kd(1135934), '$1.14M'); assert.equal(kd(310000), '$310K');
  assert.equal(kd(85432), '$85K'); assert.equal(kd(950), '$950');
  assert.equal(pct(0.6187), '61.9%'); assert.equal(pct(0.88, 0), '88%');
  assert.equal(date('2026-06-30'), 'Jun 30, 2026'); assert.equal(esc('<b>&'), '&lt;b&gt;&amp;');
  assert.equal(fit('Vanguard Total Stock Market Index Fund', 20), 'Vanguard Total Stoc…');
});

test('a library override only on this machine', () => {
  assert.equal(libBase({ hostname: 'devanaire02.github.io', search: '?lib=/x/' }), LIB);
  assert.equal(libBase({ hostname: 'localhost', search: '?lib=/tests/fixtures/lib/' }), '/tests/fixtures/lib/');
  assert.equal(libBase({ hostname: '127.0.0.1', search: '?lib=/y/' }), '/y/');
  assert.equal(libBase({ hostname: 'localhost', search: '' }), LIB);
});

test('amounts round into the next unit and never show a minus zero', () => {
  assert.equal(kd(999999), '$1M'); assert.equal(kd(999999), kd(1e6));
  assert.equal(kd(999.6), '$1K'); assert.equal(kd(-0.4), '$0'); assert.equal(kd(-1500), '-$2K');
  assert.equal(usd(-0.4), '$0'); assert.equal(usd(-0.6), '-$1'); assert.equal(usd(0), '$0');
});

test('an unknown amount is never shown as $0', () => {
  for (const v of [null, undefined, NaN, Infinity, 'x']) { assert.equal(usd(v), 'unknown'); assert.equal(kd(v), 'unknown'); }
});

test('a date that is not a date gives an empty string', () => {
  for (const v of [null, undefined, '', 'soon', '2026-13-01', '2026-02-40', 'abcd-ef-gh']) assert.equal(date(v), '');
  assert.equal(date('2026-08-31T12:00:00Z'), 'Aug 31, 2026');
});

test('esc covers single quotes and empty values', () => {
  assert.equal(esc(`<a href='x' title="y">`), '&lt;a href=&#39;x&#39; title=&quot;y&quot;&gt;');
  assert.equal(esc(null), ''); assert.equal(esc(undefined), ''); assert.equal(esc(0), '0');
});

test('only https links are kept', () => {
  assert.equal(safeUrl('https://example.org/a?b=1'), 'https://example.org/a?b=1');
  for (const u of ['javascript:alert(1)', 'http://example.org', 'data:text/html,x', '//example.org', '', null, ' https://x.org', 'https://']) assert.equal(safeUrl(u), null);
});

test('the sample household opens straight away only on this machine', () => {
  assert.equal(sampleWanted({ hostname: '127.0.0.1', search: '?lib=/x/&sample=1' }), true);
  assert.equal(sampleWanted({ hostname: 'localhost', search: '?sample=1' }), true);
  assert.equal(sampleWanted({ hostname: 'localhost', search: '?sample=0' }), false);
  assert.equal(sampleWanted({ hostname: 'devanaire02.github.io', search: '?sample=1' }), false);
  assert.equal(sampleWanted(undefined), false);
});
