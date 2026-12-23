// Present, without a page: the presenter sets the pace, and a step settles before the next is taken.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPresenter, keyAction } from '../js/present.js';

const BEATS = [
  { part: 'a', i: 0, name: 'The funds', say: 'a0' },
  { part: 'a', i: 1, name: 'Opened up', say: 'a1' },
  { part: 'b', i: 0, name: 'Overlap', say: 'b0' },
  { part: 'c', i: 0, name: 'Everything', say: 'c0' },
];

// A fake rail and notes (plain objects) and a record of every beat shown. With hold, each animated step
// returns a promise that stays open until released (the latest by default, or any earlier one by number).
function rig({ hold = false } = {}) {
  const rail = { innerHTML: '', hidden: true }, notes = { textContent: '', hidden: true };
  const shown = [], stops = [], pending = [];
  const p = createPresenter({
    rail, notes,
    onShow: (b, instant) => { shown.push({ ...b, instant }); if (hold && !instant) return new Promise(r => { pending.push(r); }); },
    onStop: part => stops.push(part),
  });
  p.setBeats(BEATS);
  const release = async (k = pending.length - 1) => { pending[k]?.(); await new Promise(r => setTimeout(r, 0)); };
  return { p, rail, notes, shown, stops, pending, release };
}

test('keys step forward and back across parts', () => {
  const { p, rail, notes, shown } = rig();
  assert.equal(p.presenting, false);
  assert.equal(p.go(1), false, 'no stepping before Present starts');
  p.start('a');
  assert.equal(p.presenting, true); assert.equal(p.index, 0);
  assert.equal(shown.at(-1).instant, true, 'the first step shows at once');
  assert.equal(rail.hidden, false); assert.equal(notes.hidden, false); assert.equal(notes.textContent, 'a0');
  assert.equal((rail.innerHTML.match(/<button/g) || []).length, 4);
  assert.match(rail.innerHTML, /data-i="0"[^>]*aria-current="step"/);
  p.go(1); assert.equal(p.index, 1); assert.equal(notes.textContent, 'a1');
  p.go(2); assert.equal(p.index, 2); assert.equal(p.part, 'b'); assert.deepEqual([shown.at(-1).part, shown.at(-1).i], ['b', 0]);
  assert.match(rail.innerHTML, /data-i="2" class="[^"]*part/);   // the first step of a later part starts a new group
  p.go(-1); assert.equal(p.index, 0, 'clamps at the first step');
  p.go(99); assert.equal(p.index, 3, 'clamps at the last step');
  const n = shown.length; p.go(3); assert.equal(shown.length, n, 'going to the step already shown does nothing');
});

test('start opens on the first step of the part asked for', () => {
  const { p } = rig();
  p.start('b'); assert.equal(p.index, 2);
  p.stop(); p.start('z'); assert.equal(p.index, 0, 'a part with no steps starts at the first step');
});

test('no new step while one is settling', async () => {
  const { p, release } = rig({ hold: true });
  p.start('a');
  assert.equal(p.busy, false, 'the instant first step is settled');
  assert.equal(p.go(1), true); assert.equal(p.busy, true);
  assert.equal(p.go(2), false); assert.equal(p.index, 1, 'ignored while the step settles');
  assert.equal(p.key('PageDown'), true, 'the key is still taken (no scrolling), but nothing moves');
  assert.equal(p.index, 1);
  await release();
  assert.equal(p.busy, false);
  p.go(2); assert.equal(p.index, 2);
  p.settle(); assert.equal(p.busy, false, 'settle() clears it too');
  assert.equal(p.go(0, true), true, 'an instant jump is always taken');
});

test('full view jumps to the last beat at once, even while a step settles', async () => {
  const { p, shown, release } = rig({ hold: true });
  p.start('a');
  p.full(); assert.equal(p.index, 1, 'the last step of the part on screen');
  assert.equal(shown.at(-1).instant, true, 'a jump, not an animated step'); assert.equal(p.busy, false);
  p.go(3); assert.equal(p.part, 'c'); assert.equal(p.busy, true);
  p.full('a'); assert.equal(p.index, 1, 'taken while a step settles'); assert.equal(p.busy, false);
  assert.equal(shown.at(-1).instant, true);
  await release(); assert.equal(p.busy, false);
  p.go(0); assert.equal(p.busy, true);
  assert.equal(p.key('F'), true); assert.equal(p.index, 1, 'F during a settle lands on the last step at once');
  assert.equal(p.busy, false);
  p.go(2); assert.equal(p.busy, true);
  const n = shown.length;
  p.full(); assert.equal(p.index, 2, 'part b has one step, the one settling');
  assert.equal(shown.length, n + 1, 'it is shown again, whole'); assert.equal(shown.at(-1).instant, true);
  assert.equal(p.busy, false);
});

test('a rail click is a jump: taken while a step settles, and the old step cannot touch busy after', async () => {
  const { p, release, pending } = rig({ hold: true });
  p.start('a');
  p.go(1); assert.equal(p.busy, true);
  assert.equal(p.go(3, true), true); assert.equal(p.index, 3); assert.equal(p.busy, false);
  p.go(2); assert.equal(p.busy, true, 'a new step, settling');
  await release(0);   // the step the jump cut short settles late
  assert.equal(p.busy, true, 'the stale step leaves the new one settling');
  assert.equal(p.go(3), false, 'keys still wait');
  await release(pending.length - 1);
  assert.equal(p.busy, false);
});

test('Esc stops, and the view is told which part to show whole', () => {
  const { p, rail, notes, stops } = rig();
  p.start('a'); p.go(2);
  assert.equal(p.key('Escape'), true);
  assert.equal(p.presenting, false); assert.equal(rail.hidden, true); assert.equal(notes.hidden, true);
  assert.deepEqual(stops, ['b']);
  assert.equal(p.key('PageDown'), false, 'keys do nothing when not presenting');
});

test('the presenter keys', () => {
  for (const k of ['ArrowRight', ' ', 'PageDown']) assert.equal(keyAction(k), 'next');
  for (const k of ['ArrowLeft', 'PageUp']) assert.equal(keyAction(k), 'back');
  assert.equal(keyAction('f'), 'full'); assert.equal(keyAction('F'), 'full'); assert.equal(keyAction('Escape'), 'stop');
  assert.equal(keyAction('Enter'), null); assert.equal(keyAction('ArrowDown'), null);
  const { p } = rig(); p.start('a');
  p.key('ArrowRight'); assert.equal(p.index, 1);
  p.key('PageUp'); assert.equal(p.index, 0);
  p.key(' '); p.key('ArrowLeft'); assert.equal(p.index, 0);
  p.key('F'); assert.equal(p.index, 1);
});

test('new beats while presenting stop the old run', () => {
  const { p, stops } = rig();
  p.start('a'); p.go(1);
  p.setBeats(BEATS.slice(0, 2));
  assert.equal(p.presenting, false); assert.equal(stops.length, 1);
  assert.equal(p.beats.length, 2);
});

test('steps drawn up again while presenting: the step on screen stays, and nothing is shown again', () => {
  const { p, rail, notes, shown, stops } = rig();
  p.start('b');
  const more = [...BEATS.slice(0, 2), { part: 'a', i: 2, name: 'Beside', say: 'a2' }, BEATS[2], { part: 'b', i: 1, name: 'Beside', say: 'b1' }, BEATS[3]], n = shown.length;
  p.renew(more);
  assert.equal(p.presenting, true); assert.deepEqual(stops, []);
  assert.equal(p.index, 3); assert.equal(p.part, 'b'); assert.equal(notes.textContent, 'b0');
  assert.equal(shown.length, n, 'the view is not asked to draw it again');
  assert.equal((rail.innerHTML.match(/<button/g) || []).length, 6);
  assert.match(rail.innerHTML, /data-i="3"[^>]*aria-current="step"/);
  p.go(4); assert.deepEqual([shown.at(-1).part, shown.at(-1).i], ['b', 1], 'and the next key brings the new step');
  p.stop(); p.renew(BEATS);
  assert.equal(p.presenting, false); assert.equal(rail.innerHTML, '', 'out of Present it only takes the list');
  assert.equal(p.beats.length, 4);
});

test('steps drawn up again while one settles: it still settles before the next', async () => {
  const { p, release } = rig({ hold: true });
  p.start('a'); p.go(1);
  p.renew([...BEATS.slice(0, 2), { part: 'a', i: 2, name: 'Beside', say: 'a2' }, ...BEATS.slice(2)]);
  assert.equal(p.busy, true); assert.equal(p.go(2), false);
  await release();
  assert.equal(p.busy, false); assert.equal(p.go(2), true); assert.equal(p.part, 'a');
});

test('step names are escaped in the rail', () => {
  const { p, rail } = rig();
  p.setBeats([{ part: 'a', i: 0, name: '<b>A & B</b>', say: 'x' }]);
  p.start('a');
  assert.ok(rail.innerHTML.includes('&lt;b&gt;A &amp; B&lt;/b&gt;'));
});
