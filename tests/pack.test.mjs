// The circle packing behind Size & style (js/pack.js). No page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pack, packAll } from '../js/pack.js';

// 400 amounts, largest first, from a few big ones to many small ones, as a household's companies run.
const MANY = Array.from({ length: 400 }, (_, i) => ({ k: `c${i}`, usd: 90000 / (i + 2) ** 1.1 }));
const total = items => items.reduce((t, x) => t + x.usd, 0);
const scaleFor = (items, w, h, fill) => w * h * fill / total(items);
const overlaps = cs => cs.flatMap((a, i) => cs.slice(i + 1).filter(b => Math.hypot(a.x - b.x, a.y - b.y) <= a.r + b.r));
const outside = (cs, w, h) => cs.filter(c => c.x - c.r < 0 || c.y - c.r < 0 || c.x + c.r > w || c.y + c.r > h);

test('no two circles touch and none leaves the box', () => {
  const got = pack(MANY, 300, 220, scaleFor(MANY, 300, 220, 0.6));
  assert.equal(got.length, 400);
  assert.deepEqual(got.map(c => c.item), MANY, 'one circle for each item, in their order');
  assert.deepEqual(overlaps(got), []);
  assert.deepEqual(outside(got, 300, 220), []);
  assert.ok(got.every(c => [c.x, c.y, c.r].every(Number.isFinite)));
});

test('area follows dollars', () => {
  const [a, b] = pack([{ usd: 4000 }, { usd: 1000 }], 300, 220, 0.5);
  assert.ok(Math.abs(a.r / b.r - 2) < 1e-9, '$4,000 has twice the radius of $1,000');
  assert.ok(Math.abs(Math.PI * a.r ** 2 - 4000 * 0.5) < 1e-6, 'its area is its dollars times the scale');
});

test('returns null when the box is too small', () => {
  assert.equal(pack(MANY, 300, 220, scaleFor(MANY, 300, 220, 1.05)), null, 'more circle than box');
  assert.equal(pack([{ usd: 1000 }], 30, 200, 1), null, 'one circle wider than the box');
  assert.equal(pack([{ usd: 1000 }], 0, 0, 1), null);
  assert.deepEqual(pack([], 300, 220, 1), [], 'nothing always fits');
});

test('the same input gives the same picture', () => {
  const s = scaleFor(MANY, 300, 220, 0.6), first = pack(MANY, 300, 220, s);
  pack(MANY, 120, 90, scaleFor(MANY, 120, 90, 0.4));   // another box in between
  assert.deepEqual(pack(MANY, 300, 220, s), first);
});

test('the largest circle is in the middle, and a few small ones gather round it', () => {
  const got = pack(MANY, 300, 220, scaleFor(MANY, 300, 220, 0.05));
  assert.deepEqual([got[0].x, got[0].y], [150, 110]);
  assert.ok(got.every(c => Math.hypot(c.x - 150, c.y - 110) < 60), 'in a cluster, not spread over the box');
});

test('several lists share one scale, the largest at which every one of them fits', () => {
  const lists = [MANY.slice(0, 40), MANY.slice(40, 90), [], MANY.slice(90)], all = packAll(lists, 240, 200);
  assert.deepEqual(all.map(l => l.length), [40, 50, 0, 310]);
  const scales = all.flat().map(c => Math.PI * c.r ** 2 / c.item.usd);
  assert.ok(Math.max(...scales) / Math.min(...scales) - 1 < 1e-9);
  for (const l of all) { assert.deepEqual(overlaps(l), []); assert.deepEqual(outside(l, 240, 200), []); }
  const fill = all[0].reduce((t, c) => t + Math.PI * c.r ** 2, 0) / (240 * 200);
  assert.ok(fill > 0.55, `the fullest box is well used (${fill.toFixed(2)})`);
});

test('one item alone fills its box; many equal ones fit; and a box with no room has no circles', () => {
  const [[one]] = packAll([[{ usd: 5000 }]], 240, 200);
  assert.ok(one.r > 90 && one.r <= 100, `${one.r}`);
  assert.equal(packAll([Array.from({ length: 1500 }, () => ({ usd: 1 }))], 84, 55)[0].length, 1500);
  assert.deepEqual(packAll([MANY, []], 3, 3), [[], []]);
  assert.deepEqual(packAll([MANY], NaN, 200), [[]]);
  assert.deepEqual(packAll([[], []], 240, 200), [[], []]);
});
