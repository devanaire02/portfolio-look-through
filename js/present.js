// Present: the presenter sets the pace. Steps move only on a key or a click, never on a timer, and a step
// settles before the next one is taken. No DOM of its own: the rail and notes are handed in (plain objects
// in tests), and onShow draws each step. onShow returns a promise when the step animates; the presenter
// stays busy until it settles. Only the step keys (→ Space PageDown, ← PageUp) wait for that. Jumps (Full view,
// F, a rail click, a part's first step) are instant and taken at once, cutting a settling step short; each step
// has a ticket, so a step cut short can never touch busy when its promise settles later.
import { esc } from './format.js';

const NEXT = new Set(['ArrowRight', ' ', 'Spacebar', 'PageDown']), BACK = new Set(['ArrowLeft', 'PageUp']);

// What a key does while presenting: 'next', 'back', 'full', 'stop', or null.
export function keyAction(key) {
  if (NEXT.has(key)) return 'next';
  if (BACK.has(key)) return 'back';
  if (key === 'f' || key === 'F') return 'full';
  if (key === 'Escape' || key === 'Esc') return 'stop';
  return null;
}

// list: every part's steps in order, as { part, i, name, say }.
export function createPresenter({ rail, notes, onShow, onStop, onBusy } = {}) {
  let list = [], at = 0, on = false, busy = false, ticket = 0;

  const first = part => Math.max(0, list.findIndex(b => b.part === part));
  const last = part => { const i = list.map(b => b.part).lastIndexOf(part); return i < 0 ? list.length - 1 : i; };
  const setBusy = v => { if (busy !== v) { busy = v; onBusy?.(v); } };

  function draw() {
    if (!rail) return;
    rail.innerHTML = list.map((b, k) => {
      const cls = [k < at ? 'done' : '', k && b.i === 0 ? 'part' : ''].filter(Boolean).join(' ');
      return `<button type="button" data-i="${k}"${cls ? ` class="${cls}"` : ''}${k === at ? ' aria-current="step"' : ''} title="${esc(b.name)}"><span>${esc(b.name).replaceAll(' · ', '\u00a0·\u00a0')}</span></button>`;   // the share classes of one fund stay on one line
    }).join('');
  }

  function show(n, instant) {
    const b = list[n], t = ++ticket;
    at = n;
    if (notes) notes.textContent = b.say;
    draw();
    const r = onShow?.(b, !!instant);
    if (!instant && r && typeof r.then === 'function') {
      setBusy(true);
      const done = () => { if (t === ticket) setBusy(false); };
      r.then(done, done);
    } else setBusy(false);
  }

  // Go to step n (clamped). Ignored when not presenting. An animated step waits for the last one to settle;
  // an instant one (a jump) is always taken, and shows step n whole even when it is the step on screen.
  function go(n, instant = false) {
    if (!on || !list.length || (busy && !instant)) return false;
    n = Math.max(0, Math.min(list.length - 1, Math.round(Number(n) || 0)));
    if (n === at && !instant) return false;
    show(n, instant);
    return true;
  }

  function start(part) {
    if (!list.length) return false;
    on = true;
    if (rail) rail.hidden = false;
    if (notes) notes.hidden = false;
    show(first(part), true);
    return true;
  }

  function stop() {
    if (!on) return false;
    const part = list[at]?.part ?? null;
    on = false; ticket++; setBusy(false);
    if (rail) { rail.hidden = true; rail.innerHTML = ''; }
    if (notes) { notes.hidden = true; notes.textContent = ''; }
    onStop?.(part);
    return true;
  }

  // The last step of a part, at once: the part shown whole. Without a part, the part on screen.
  const full = part => go(last(part ?? list[at]?.part), true);

  function setBeats(next) {
    if (on) stop();
    list = [...(next || [])]; at = 0;
  }

  // The steps drawn up again while presenting, some having joined: the one on screen stays where it is, by its part and
  // its place in it. Nothing is shown again, and a step still settling goes on.
  function renew(next) {
    const now = list[at], k = on ? next.findIndex(b => b.part === now.part && b.i === now.i) : -1;
    if (k < 0) { setBeats(next); return; }
    list = [...next]; at = k;
    draw();
  }

  // A key while presenting: true when it is one of the presenter's keys (the page then keeps it from scrolling).
  function key(k) {
    if (!on) return false;
    const a = keyAction(k);
    if (!a) return false;
    if (a === 'next') go(at + 1);
    else if (a === 'back') go(at - 1);
    else if (a === 'full') full();
    else stop();
    return true;
  }

  return {
    setBeats, renew, start, stop, go, full, key,
    settle: () => setBusy(false),
    get presenting() { return on; },
    get busy() { return busy; },
    get index() { return at; },
    get part() { return list[at]?.part ?? null; },
    get beats() { return list; },
  };
}
