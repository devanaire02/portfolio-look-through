import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyHousehold, validate, toFile, fromFile, fileName } from '../js/household.js';
import { SAMPLE } from '../js/sample.js';
import { parseTyped } from '../js/import/typed.js';

const small = () => parseTyped('Joint:\nVOO 310,000, VTSAX 240000').household;

test('an empty household has the same shape the importers make', () => {
  const e = emptyHousehold(), t = small();
  assert.deepEqual(Object.keys(e), Object.keys(t));
  assert.deepEqual(e, { v: 1, label: '', accounts: [], holdings: [], settings: { growth: 0.05 } });
  assert.deepEqual(validate(e), []); assert.deepEqual(validate(t), []);
});

test('a saved file round-trips and never holds an account number', async () => {
  const h = { ...small(), label: 'Sample client' };
  const back = await fromFile(toFile(h));
  assert.deepEqual(back, h);
  assert.equal(fileName(h), 'Sample client.lookthrough.json'); assert.equal(fileName(emptyHousehold()), 'client.lookthrough.json');
  assert.equal(fileName({ label: 'a/b: c' }), 'a b c.lookthrough.json');
  const bad = small(); bad.accounts[0].name = 'IRA 123456789';
  assert.ok(validate(bad).some(p => /digits/.test(p)));
  assert.throws(() => toFile(bad), /digits/);
  const desc = small(); desc.holdings[0].desc = 'VOO acct 12345678';
  assert.ok(validate(desc).length);
  // seven digits is fine; eight is not
  const ok = small(); ok.accounts[0].name = 'Account 1234567'; assert.deepEqual(validate(ok), []);
  // a file that carries one is refused on the way in
  await assert.rejects(fromFile(new Blob([JSON.stringify(bad)])), /digits/);
});

test('a file from something else is refused plainly', async () => {
  for (const text of ['{"foo":1}', 'not json', '[]', 'null', '{"v":1,"accounts":{},"holdings":[]}'])
    await assert.rejects(fromFile(new Blob([text])), /isn.t a saved client file/);
  await assert.rejects(fromFile(new Blob([JSON.stringify({ ...small(), v: 2 })])), /different version/);
});

test('validate names real problems', () => {
  const h = small();
  h.holdings[0].acct = 'zz'; h.holdings[1].value = 'lots'; h.holdings[1].kind = 'weird';
  const p = validate(h);
  assert.ok(p.some(x => /not in any account/.test(x)) && p.some(x => /no amount/.test(x)) && p.some(x => /unknown kind/.test(x)));
  assert.ok(validate(null).length && validate({ v: 1 }).length);
});

test('the sample household is the made-up one: 13 holdings, 4 accounts, $2,300,000', () => {
  assert.deepEqual(validate(SAMPLE), []);
  assert.equal(SAMPLE.holdings.length, 13); assert.equal(SAMPLE.accounts.length, 4);
  assert.equal(SAMPLE.holdings.reduce((s, x) => s + x.value, 0), 2300000);
  assert.deepEqual(SAMPLE.accounts.map(a => a.type).sort(), ['hsa', 'roth', 'taxable', 'traditional']);
  assert.ok(SAMPLE.holdings.every(x => SAMPLE.accounts.some(a => a.id === x.acct) && x.sym && !x.cash && x.kind === null));
  assert.equal(new Set(SAMPLE.holdings.map(x => x.id)).size, 13);
});
