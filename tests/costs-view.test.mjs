// The Costs tab's wording and growth rules that need no page: the notes under a holding, and the stepper's range.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rowNotes, stepGrowth, readGrowth, GROWTH } from '../js/views/costs.js';

const row = o => ({ net: 0.0003, gross: null, waiverEnd: null, front: null, deferred: null, af: null, ib: null, why: null, value: 1000, ...o });

test('a waiver, a sales charge, borrowing interest and held-fund costs read as plain notes', () => {
  assert.deepEqual(rowNotes(row({ gross: 0.006, waiverEnd: '2027-04-30' })), ['Waiver ends Apr 30, 2027 (gross 0.60%)']);
  assert.deepEqual(rowNotes(row({ front: 0.0575 })), ['One-time sales charge up to 5.75%']);
  assert.deepEqual(rowNotes(row({ deferred: 0.01 })), ['Sales charge on an early sale up to 1.00%']);
  assert.deepEqual(rowNotes(row({ ib: 0.0021 })), ['Includes 0.21% interest on borrowings']);
  assert.deepEqual(rowNotes(row({ af: 0.0008 })), ['Includes 0.08% from the funds it holds']);
  assert.deepEqual(rowNotes(row({ front: 0.0575, ib: 0.0021 })), ['One-time sales charge up to 5.75%', 'Includes 0.21% interest on borrowings']);
});

test('a gross ratio with no end date, or a date that is not a date, adds no waiver note', () => {
  assert.deepEqual(rowNotes(row({ gross: 0.006 })), []);
  assert.deepEqual(rowNotes(row({ gross: 0.006, waiverEnd: 'soon' })), []);
  assert.deepEqual(rowNotes(row()), []);
});

test('a row that is not counted says why, and never reads as a cost', () => {
  assert.deepEqual(rowNotes(row({ net: null, value: -5000 })), ['Not counted: a negative balance']);
  assert.deepEqual(rowNotes(row({ net: null, why: 'No fee data for this fund yet.' })), ['No fee data for this fund yet.']);
});

test('the growth stepper moves in half points between 0% and 10%', () => {
  assert.equal(GROWTH.min, 0); assert.equal(GROWTH.max, 0.1); assert.equal(GROWTH.step, 0.005);
  assert.equal(stepGrowth(0.05, 1), 0.055);
  assert.equal(stepGrowth(0.055, -1), 0.05);
  assert.equal(stepGrowth(0.1, 1), 0.1);
  assert.equal(stepGrowth(0, -1), 0);
  let g = 0; for (let i = 0; i < 20; i++) g = stepGrowth(g, 1);
  assert.equal(g, 0.1);   // no float drift after twenty steps
});

test('a saved growth setting is used only when it is a number in range; otherwise the household\'s', () => {
  assert.equal(readGrowth('0.07', 0.05), 0.07);
  assert.equal(readGrowth('0', 0.05), 0);
  assert.equal(readGrowth('0.074', 0.05), 0.075);   // snaps to the stepper's grid
  for (const bad of [null, '', 'abc', '-0.01', '0.11', 'NaN', 'Infinity']) assert.equal(readGrowth(bad, 0.05), 0.05, String(bad));
  assert.equal(readGrowth(null, undefined), 0.05);
  assert.equal(readGrowth(null, 0.3), 0.05);
});
