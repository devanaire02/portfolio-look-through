// Squarified treemap (Bruls, Huizing and van Wijk): boxes whose areas are proportional to the values,
// filling the rectangle, kept close to square. Pure: no DOM. Boxes come back in the order of the values.
// For the best shapes, pass the values largest first. A value that is zero, negative or not a
// number gets a zero-size box (at the rectangle's corner), so the list keeps its order.

const worst = (sum, big, small, side) => Math.max(side * side * big / (sum * sum), sum * sum / (side * side * small));

export function squarify(values, rect) {
  const { x, y, w, h } = rect;
  const out = values.map(() => ({ x, y, w: 0, h: 0 }));
  const idx = [];
  let total = 0;
  values.forEach((v, i) => { if (typeof v === 'number' && Number.isFinite(v) && v > 0) { idx.push(i); total += v; } });
  if (!idx.length || !(w > 0) || !(h > 0)) return out;

  const scale = w * h / total;   // box area per unit of value
  let rx = x, ry = y, rw = w, rh = h, i = 0;
  while (i < idx.length && rw > 0 && rh > 0) {
    const side = Math.min(rw, rh);
    let sum = values[idx[i]] * scale, big = sum, small = sum, best = worst(sum, big, small, side), j = i + 1;
    while (j < idx.length) {   // add to the row while the worst shape in it does not get worse
      const a = values[idx[j]] * scale, s2 = sum + a, b2 = Math.max(big, a), m2 = Math.min(small, a), ww = worst(s2, b2, m2, side);
      if (ww > best) break;
      sum = s2; big = b2; small = m2; best = ww; j++;
    }
    const row = idx.slice(i, j);
    if (rw >= rh) {   // a column down the left edge
      const cw = sum / rh;
      let yy = ry;
      for (const k of row) { const bh = values[k] * scale / cw; out[k] = { x: rx, y: yy, w: cw, h: bh }; yy += bh; }
      rx += cw; rw -= cw;
    } else {   // a row along the top edge
      const ch = sum / rw;
      let xx = rx;
      for (const k of row) { const bw = values[k] * scale / ch; out[k] = { x: xx, y: ry, w: bw, h: ch }; xx += bw; }
      ry += ch; rh -= ch;
    }
    i = j;
  }
  return out;
}
