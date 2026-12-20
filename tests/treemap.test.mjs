import { test } from 'node:test';
import assert from 'node:assert/strict';
import { squarify } from '../js/treemap.js';

const close = (a, b, e = 1e-9) => Math.abs(a - b) < e;
const inside = (b, r) => b.x >= r.x - 1e-9 && b.y >= r.y - 1e-9 && b.x + b.w <= r.x + r.w + 1e-9 && b.y + b.h <= r.y + r.h + 1e-9;

test('areas match the values and fill the box', () => {
  const r = squarify([6, 6, 4, 3, 2, 2, 1], { x: 0, y: 0, w: 6, h: 4 });
  const area = r.reduce((s, b) => s + b.w * b.h, 0);
  assert.ok(Math.abs(area - 24) < 1e-9);
  r.forEach((b, i) => assert.ok(Math.abs(b.w * b.h - [6, 6, 4, 3, 2, 2, 1][i]) < 1e-9));
  r.forEach(b => assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 6 + 1e-9 && b.y + b.h <= 4 + 1e-9));
});

test('boxes do not overlap each other', () => {
  const r = squarify([9, 7, 6, 5, 5, 3, 2, 2, 1, 1], { x: 10, y: 20, w: 300, h: 180 });
  for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) {
    const ox = Math.min(r[i].x + r[i].w, r[j].x + r[j].w) - Math.max(r[i].x, r[j].x);
    const oy = Math.min(r[i].y + r[i].h, r[j].y + r[j].h) - Math.max(r[i].y, r[j].y);
    assert.ok(ox <= 1e-9 || oy <= 1e-9, `${i} and ${j} overlap`);
  }
});

test('a rectangle that does not start at the origin, and values that do not add up to its area', () => {
  const rect = { x: 5, y: 7, w: 200, h: 100 };
  const v = [50, 30, 20, 10, 5];
  const r = squarify(v, rect), total = v.reduce((s, x) => s + x, 0);
  r.forEach((b, i) => { assert.ok(close(b.w * b.h, v[i] / total * 20000, 1e-6)); assert.ok(inside(b, rect)); });
  assert.ok(close(r.reduce((s, b) => s + b.w * b.h, 0), 20000, 1e-6));
});

test('a single value takes the whole box', () => {
  assert.deepEqual(squarify([42], { x: 1, y: 2, w: 30, h: 10 }), [{ x: 1, y: 2, w: 30, h: 10 }]);
});

test('zero, negative and non-numeric values get zero-size boxes, in order, and the rest fill the box', () => {
  const rect = { x: 0, y: 0, w: 4, h: 2 };
  const r = squarify([4, 0, -1, NaN, 4], rect);
  assert.equal(r.length, 5);
  for (const i of [1, 2, 3]) { assert.equal(r[i].w, 0); assert.equal(r[i].h, 0); assert.ok(Number.isFinite(r[i].x) && Number.isFinite(r[i].y)); }
  assert.ok(close(r[0].w * r[0].h, 4) && close(r[4].w * r[4].h, 4));
  assert.ok(r[0].x !== r[4].x || r[0].y !== r[4].y);
});

test('nothing to draw: an empty list, all zeros, or a box with no size', () => {
  assert.deepEqual(squarify([], { x: 0, y: 0, w: 5, h: 5 }), []);
  assert.deepEqual(squarify([0, 0], { x: 0, y: 0, w: 5, h: 5 }).map(b => [b.w, b.h]), [[0, 0], [0, 0]]);
  assert.deepEqual(squarify([3, 2], { x: 0, y: 0, w: 0, h: 5 }).map(b => [b.w, b.h]), [[0, 0], [0, 0]]);
  assert.deepEqual(squarify([3, 2], { x: 0, y: 0, w: 5, h: -1 }).map(b => [b.w, b.h]), [[0, 0], [0, 0]]);
});

test('the squarified layout keeps boxes close to square', () => {
  const r = squarify([6, 6, 4, 3, 2, 2, 1], { x: 0, y: 0, w: 6, h: 4 });
  for (const b of r) assert.ok(Math.max(b.w / b.h, b.h / b.w) < 4, `aspect ${b.w}x${b.h}`);
});
