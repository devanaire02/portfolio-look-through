import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usd, kd, pct, date, esc, fit } from '../js/format.js';
import { LIB, libBase } from '../js/config.js';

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
