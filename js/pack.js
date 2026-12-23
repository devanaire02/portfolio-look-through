// Circles in a box, one for each item, area by dollars: the largest goes in the middle and each one after it
// takes the free spot nearest the middle. Nothing is random, so the same items always make the same picture.
const EDGE = 2;      // px kept clear inside the box
const GAP = 0.8;     // px between two circles
const SPOTS = 9000;  // places tried over the box, before the ones outside it are dropped
const TURN = Math.PI * (3 - Math.sqrt(5));
const TIGHTER = 0.97, TRIES = 400;

const total = items => items.reduce((t, x) => t + x.usd, 0);

// The places a circle can go, nearest the middle first, each with the room it has before it meets the edge.
// They lie on an even spiral wide enough to reach the corners.
let kept = null;
function spots(w, h) {
  if (kept?.w === w && kept.h === h) return kept;
  const reach = Math.hypot(w, h) / 2, all = Math.ceil(SPOTS * Math.PI * reach * reach / (w * h));
  const x = new Float64Array(all), y = new Float64Array(all), room = new Float64Array(all);
  let n = 0;
  for (let i = 0; i < all; i++) {
    const d = reach * Math.sqrt(i / all), px = w / 2 + d * Math.cos(i * TURN), py = h / 2 + d * Math.sin(i * TURN);
    const r = Math.min(px, w - px, py, h - py) - EDGE;
    if (r > 0) { x[n] = px; y[n] = py; room[n++] = r; }
  }
  kept = { w, h, n, x, y, room };
  return kept;
}

// items are [{ usd }], largest first; scale is px of area for each dollar. Gives [{ x, y, r, item }] in the
// items' order, or null when they do not all fit.
export function pack(items, w, h, scale) {
  if (!items.length) return [];
  if (!(w > 2 * EDGE && h > 2 * EDGE && scale > 0)) return null;
  const radius = it => Math.sqrt(it.usd * scale / Math.PI), least = radius(items.at(-1));
  const s = spots(w, h), x = s.x.slice(), y = s.y.slice(), room = s.room.slice(), out = [];
  let n = s.n;
  for (const item of items) {
    const r = radius(item);
    let i = 0;
    while (i < n && room[i] < r) i++;
    if (i === n) return null;
    const cx = x[i], cy = y[i];
    out.push({ x: cx, y: cy, r, item });
    // Each spot loses the room this circle took; one too tight for the smallest circle left is dropped.
    let k = 0;
    for (let j = 0; j < n; j++) {
      const dx = x[j] - cx, dy = y[j] - cy;   // a plain square root: Math.hypot is several times slower here
      const left = Math.min(room[j], Math.sqrt(dx * dx + dy * dy) - r - GAP);
      if (left >= least) { x[k] = x[j]; y[k] = y[j]; room[k++] = left; }
    }
    n = k;
  }
  return out;
}

// Several lists, each in its own box of the same size and all at one scale: the largest, within a few percent,
// at which every list fits. Gives one list of circles for each; all are empty when the box has no room.
export function packAll(lists, w, h) {
  const none = () => lists.map(() => []), side = Math.min(w, h) / 2 - EDGE;
  const order = lists.filter(l => l.length).sort((a, b) => total(b) - total(a));
  if (!order.length || !(side > 0)) return none();
  const largest = Math.max(...order.map(l => l[0].usd));
  let scale = Math.min(w * h * 0.9 / total(order[0]), Math.PI * side * side / largest);
  for (let i = 0; i < TRIES; i++, scale *= TIGHTER) {
    const done = new Map();
    // The fullest box first: it is nearly always the one that does not fit.
    if (order.every(l => { const got = pack(l, w, h, scale); done.set(l, got); return got; })) return lists.map(l => done.get(l) ?? []);
  }
  return none();
}
