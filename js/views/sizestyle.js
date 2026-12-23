// The Mix tab, part 3, Size & style: the household's companies as circles on a size and style grid, one circle for
// each, area by dollars, with the companies based abroad that have no style beside it, by size alone. It follows the
// contract in js/views/threads.js and js/views/mix.js.
//
// Every cell is the same size and every circle on the same scale, so the picture is the household's own shape. The
// circles are laid out once for a cell size (js/pack.js): a pick, the comparison and Present's steps only change what
// is marked, written or faded. Most circles are too small to hit, so the pointer takes the nearest one in its cell;
// the ten largest are buttons for the keyboard. In Present the grid comes first, with the strip's room empty; a
// row's total takes in the strip, so it comes with it.
import { usd, esc } from '../format.js';
import { CELLS, share } from '../engine/mix.js';
import { packAll } from '../pack.js';
import { nice } from './panel.js';
import { wait, rem, svgEl, bringUp, presenting, cmpOf, cmpName, cmpControl, cmpMissing, missNote, onCompare, syncCompare, shr, headShr, frame, farRows, sourceRows, unreadNote, smallNote, moneyTop, noStock } from './mix.js';

const LEAST = 1 / 12000, MOST = 1500;   // what is drawn: companies worth this much of the stock money, this many at most
const KEYS = 10;                // circles the keyboard can reach
const NOSIZE = 0.02;            // international money with no size is said in the panel from this much of the stock money
const EDGE = 0.08;              // of a circle's width: what its ticker keeps clear on each side
const NEAR = 6;                 // px: how far from a circle's edge the pointer still means it
const FADE = 460, STRIP = 960;  // a little longer than the comparison's fade, and the strip's (css: .strip)
const SIZES = { L: 'Large', M: 'Mid-size', S: 'Small' }, STYLES = { V: 'Value', B: 'Blend', G: 'Growth' };
const ABROAD = ['IL', 'IM', 'IS'], ALL = [...CELLS, ...ABROAD];
const nameOf = k => (k[0] === 'I' ? `International, ${SIZES[k[1]].toLowerCase()}` : `${SIZES[k[0]]} ${STYLES[k[1]].toLowerCase()}`);
const lower = k => nameOf(k).toLowerCase();
const of = (m, k) => (k[0] === 'I' ? m.intl[k[1]] / m.stock : share(m, 'grid', k));
const sum = (m, keys) => keys.reduce((t, k) => t + of(m, k), 0);
// Where a company goes: a cell of the grid if it has a style, else the strip if it is based abroad and has a size.
const cellOf = c => (CELLS.includes(c.ss) ? c.ss : c.c && c.c !== 'US' && Object.hasOwn(SIZES, c.sz) ? `I${c.sz}` : null);
const list = parts => (parts.length < 3 ? parts.join(' and ') : `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}`);

// How wide a ticker is for each px of its type size.
let ruler = null;
function inked(text) {
  ruler ||= document.createElement('canvas').getContext('2d');
  ruler.font = '600 100px Archivo, sans-serif';
  return ruler.measureText(text).width / 100;
}

export function create(el, ctx) {
  const m = ctx.mix, KICKER = 'Size & style';
  if (!m.stock) return noStock(el, ctx, KICKER);

  // ----- the household's companies, and what the picture leaves out -----
  const placed = m.companies.filter(cellOf), shown = placed.filter(c => c.usd >= m.stock * LEAST).slice(0, MOST), top = new Set(shown.slice(0, KEYS));
  const lists = ALL.map(k => shown.filter(c => cellOf(c) === k));
  const abroad = sum(m, ABROAD), onGrid = sum(m, CELLS);
  const bare = m.intl.N / m.stock >= NOSIZE ? m.intl.N / m.stock : 0;   // international with no size, when it is enough to say
  // A stock whose country isn't known is counted by the engine with the positions too small to list; it isn't one.
  const unknown = Math.min(m.small, m.companies.reduce((t, c) => t + (!cellOf(c) && !c.c ? c.usd : 0), 0));
  const small = m.small - unknown, left = v => v / m.stock > 1e-9;
  const out = [[m.usNoStyle, 'U.S. companies with no style figure yet'], [small, 'positions too small to list one by one'], [m.intl.N, 'international with no size yet'], [unknown, "companies whose size, style and country aren't known yet"]]
    .filter(([v]) => left(v)).map(([v, what]) => `${esc(shr(v / m.stock))} is ${what}`);
  const said = [out.length ? `<b>What the grid leaves out.</b> ${list(out)}.` : '', shown.length < placed.length ? `${shown.length.toLocaleString('en-US')} ${shown.length === 1 ? 'company is' : 'companies are'} drawn; smaller ones are counted in the figures.` : ''].filter(Boolean).join(' ');
  const under = said ? `<p class="under">${said}</p>` : '';

  // Nothing has a style or a size: one line in place of a grid of zeros, and no steps.
  if (!(onGrid + abroad > 0)) {
    el.innerHTML = `<div class="mxv">${frame(KICKER, 'None of the stock money has a size or style yet.')}${under}</div>`;
    const panel = () => moneyTop(ctx) + smallNote(unreadNote(ctx));
    return { render() {}, relayout() {}, beats: () => [], beat() { ctx.setPanel(panel()); }, panel };
  }

  let picked = null, whole = true;   // the company picked, and whether this step shows the strip
  let drawn = null;                  // the comparison on show, or null
  const live = () => cmpOf(ctx);

  el.innerHTML = `<div class="mxv sas">${frame(KICKER, 'Large or small, value or growth.', "The household's companies, placed by size and style. The bigger the circle, the more dollars in it. <span class='ask'>Pick one to see where it comes from.</span>")}
    <div class="ctl"><div class="lg"><span><i></i>One company, sized by dollars</span></div>${cmpControl(ctx)}</div>${cmpMissing}
    <div class="pic"></div>${under}</div>`;
  const root = el.firstElementChild, pic = root.querySelector('.pic');

  // ----- drawing -----
  let svg = null, laid = '', packed = null;      // the picture, and the sizes it and its circles were laid out for
  const cells = new Map(), dots = new Map();     // a cell's { el, title, cf, circles }, and a company's circle { x, y, r, item, el, cell }

  function layout() {
    const W = pic.clientWidth - 1, H = pic.clientHeight, R = rem(), key = [W, H, R, document.fonts?.status].join();
    if (!(W > 0) || !H || key === laid) return;
    laid = key;
    const least = (el.closest('#pp') ? 0.55 : 0.7) * R;   // the smallest a ticker is written
    const tight = H < 22 * R;   // a short sheet in Present: the headings and figures close up, to leave the circles room
    svg = svgEl('svg', { viewBox: `0 0 ${W + 1} ${H}`, class: tight ? 'tight' : null, role: 'group' });
    pic.replaceChildren(svg);
    const put = (g, cls, x, y, anchor, t) => { const e = svgEl('text', { class: cls, x: x.toFixed(1), y: y.toFixed(1), 'text-anchor': anchor, 'aria-hidden': 'true' }, g); e.textContent = t; return e; };

    // the widest of each kind of words, measured, with room for either comparison
    const wide = (cls, texts) => { const es = texts.map(t => put(svg, cls, 0, 0, 'start', t)), w = Math.max(...es.map(e => e.getComputedTextLength())); es.forEach(e => e.remove()); return w; };
    const fig = wide('fig', ALL.map(k => shr(of(m, k)))), cf = wide('cf', ['88.8% in VTI']), head = wide('hd', ['International, by size']);
    const side = Math.max(wide('hd', Object.values(SIZES)), wide('tot', ['88.8%'])) + 1.1 * R;

    // the grid, the strip beside it, and one size for all twelve cells
    const g = 3, L = Math.max(side, Math.min(7.6 * R, W * 0.11)), split = Math.min(3.2 * R, W * 0.045), cw = (W - L - split - 2 * g) / 4;
    // On a short sheet the strip's heading keeps to one line, ending with its column, where Growth's leaves it the room.
    const hang = tight && head > cw && W - head > L + 2 * (cw + g) + (cw + wide('hd', ['Growth'])) / 2 + R, two = head > cw && !hang;
    const T = ((two ? 3.05 : 1.95) - (tight ? 0.35 : 0)) * R, B = (tight ? 1.9 : 2.35) * R, ch = (H - T - B - 2 * g) / 3;
    const X = i => L + i * (cw + g) + (i === 3 ? split - g : 0), Y = i => T + i * (ch + g);
    const pad = 0.6 * R, beside = cw >= fig + cf + 2 * pad + 0.5 * R, over = (beside ? 1.95 : tight ? 2.3 : 2.9) * R;   // the figures keep the top of a cell to themselves

    const names = Object.keys(SIZES);
    names.forEach((z, i) => {
      const row = svgEl('g', { 'data-row': z }, svg), mid = Y(i) + ch / 2;
      put(row, 'hd', 0, mid - 0.25 * R, 'start', SIZES[z]);
      put(row, 'tot strip', 0, mid + 1.25 * R, 'start', shr(sum(m, ALL.filter(k => k === `I${z}` || (k[0] === z)))));
    });
    [...Object.entries(STYLES), ['I', '']].forEach(([s, name], i) => {
      const col = svgEl('g', { 'data-col': s, class: s === 'I' ? 'strip' : null }, svg), mid = X(i) + cw / 2, lines = name ? [name] : two ? ['International,', 'by size'] : ['International, by size'];
      lines.forEach((t, j) => put(col, 'hd', !name && hang ? W : mid, T - ((tight ? 0.5 : 0.75) + (lines.length - 1 - j) * 1.15) * R, !name && hang ? 'end' : 'middle', t));
      put(col, 'tot', mid, H - (tight ? 0.3 : 0.45) * R, 'middle', shr(sum(m, name ? CELLS.filter(k => k[1] === s) : ABROAD)));
    });
    svgEl('path', { class: 'rule strip', d: `M${(X(3) - split / 2).toFixed(1)} ${T.toFixed(1)}V${(H - B).toFixed(1)}` }, svg);

    // the circles: laid out again only when a cell's room for them changes
    const room = [cw, ch - over], same = packed && packed.room.every((v, i) => Math.abs(v - room[i]) < 0.5);
    if (!same) packed = { room, at: packAll(lists, ...room) };
    cells.clear(); dots.clear();
    ALL.forEach((k, n) => {
      const x = X(k[0] === 'I' ? 3 : 'VBG'.indexOf(k[1])), y = Y(names.indexOf(k[0] === 'I' ? k[1] : k[0]));
      const cell = svgEl('g', { 'data-cell': k, class: k[0] === 'I' ? 'strip' : null }, svg), title = svgEl('title', {}, cell);
      svgEl('rect', { x: x.toFixed(1), y: y.toFixed(1), width: cw.toFixed(1), height: ch.toFixed(1) }, cell);
      put(cell, 'fig', x + pad, y + (tight ? 1.2 : 1.45) * R, 'start', shr(of(m, k)));
      const theirs = beside ? put(cell, 'cf cx', x + cw - pad, y + (tight ? 1.15 : 1.38) * R, 'end', '') : put(cell, 'cf cx', x + pad, y + (tight ? 2.05 : 2.45) * R, 'start', '');
      const circles = packed.at[n].map(c => {
        const d = { x: x + c.x, y: y + over + c.y, r: c.r, item: c.item, cell: k };
        d.el = svgEl('circle', { class: 'co', 'data-k': c.item.k, cx: d.x.toFixed(2), cy: d.y.toFixed(2), r: c.r.toFixed(3),
          ...(top.has(c.item) ? { role: 'button', 'aria-pressed': 'false', 'aria-label': `${called(c.item)}, ${usd(c.item.usd)}, ${lower(k)}` } : {}) }, cell);
        dots.set(c.item, d);
        return d;
      });
      // a ticker where it fits its circle at a size that reads: smaller on paper, where no circle can be hovered
      for (const d of circles) {
        const t = d.item.t.replace('/', '.');
        if (!t || d.r < least) continue;
        const f = Math.min(1.1 * R, (1 - 2 * EDGE) * d.r / Math.hypot(inked(t) / 2, 0.35));
        if (f < least) continue;
        const e = put(cell, 'tk', d.x, d.y + 0.35 * f, 'middle', t);
        e.style.fontSize = `${f.toFixed(2)}px`;
        e.dataset.of = d.item.k;
      }
      cells.set(k, { el: cell, title, cf: theirs, circles });
    });
    mark();
  }

  const called = c => nice(c.n, c.t);
  const tell = k => { const c = live(); return `${nameOf(k)}: ${shr(of(m, k))} of the stock money${c ? `, ${shr(of(c, k))} in the ${cmpName(ctx)}` : ''}`; };

  // The picture for a screen reader: every figure on show.
  function aria(c) {
    const keys = whole ? ALL : CELLS, say = x => keys.map(k => `${lower(k)} ${shr(of(x, k))}`).join('; ');
    return `The household's stock money by size and style: ${say(m)}.${c ? ` The ${cmpName(ctx)}: ${say(c)}.` : ''}`;
  }

  // Draws the part as the step and the choice have it: the comparison's figures come in from nothing, and the strip.
  function paint(instant) {
    const now = live();
    syncCompare(root, ctx);
    root.classList.add('still');
    if (now !== drawn) root.classList.remove('in');
    layout();
    svg?.setAttribute('aria-label', aria(now));
    for (const [k, c] of cells) { c.cf.textContent = now ? `${shr(of(now, k))} in ${ctx.choice.key}` : ''; c.title.textContent = tell(k); }
    void root.offsetWidth;
    if (!instant) root.classList.remove('still');
    root.classList.toggle('in', !!now);
    root.classList.toggle('whole', whole);
    void root.offsetWidth;
    root.classList.remove('still');
    // the ten largest take the keyboard's focus, except while presenting
    for (const c of top) {
      const e = dots.get(c)?.el;
      if (presenting()) e?.removeAttribute('tabindex'); else e?.setAttribute('tabindex', 0);
    }
    drawn = now;
  }
  document.fonts?.ready.then(() => { if (root.isConnected) paint(true); });

  function panel() {
    const c = live(), note = "Sizes go by each company's place in the total-market funds. Styles are A.A.I.'s own calculation from annual reports filed with the SEC.";
    if (picked) {
      return `<p class="k">${esc(called(picked))}</p><p class="big">${esc(shr(picked.usd / m.stock))}</p><p class="say">${usd(picked.usd)} of the household's stock money. It sits in <b>${lower(cellOf(picked))}</b>.</p>
        ${sourceRows(ctx, picked.via)}<button type="button" class="back">The whole grid</button>${smallNote(note, unreadNote(ctx))}`;
    }
    const big = headShr(onGrid), further = v => ` International is ${onGrid > 0 ? 'another ' : ''}<b>${headShr(v)}</b>`;
    const other = !whole ? '' : bare ? `${further(abroad + bare)}; ${headShr(bare)} of the stock money has no size yet.` : abroad > 0 ? `${further(abroad)}, by size alone.` : '';
    return `<p class="k">On the size &amp; style grid</p><p class="big${big.length > 5 ? ' sm' : ''}">${big}</p><p class="say">of the stock money.${other}</p>
      ${missNote(ctx)}${c ? farRows(ctx, 'size', (whole ? ALL : CELLS).map(k => [nameOf(k), of(m, k), of(c, k)])) : ''}${smallNote(note, unreadNote(ctx))}`;
  }

  // ----- picking (not while presenting) -----
  // Marks what is picked: its cell, and a ring wide enough to find around the smallest circle.
  function mark() {
    for (const e of root.querySelectorAll('.ring')) e.remove();
    for (const [k, c] of cells) c.el.classList.toggle('on', !!picked && k === cellOf(picked));
    for (const [item, d] of dots) {
      if (item !== picked && !d.on) continue;
      d.on = item === picked;
      d.el.classList.toggle('on', d.on);
      if (top.has(item)) d.el.setAttribute('aria-pressed', String(d.on));
      if (d.on) for (const cls of ['ring halo', 'ring']) svgEl('circle', { class: cls, cx: d.x.toFixed(2), cy: d.y.toFixed(2), r: Math.max(d.r + 3, 8).toFixed(2) }, cells.get(d.cell).el);
    }
  }
  function pick(c) { picked = c; mark(); }
  const choose = d => { pick(picked === d.item ? null : d.item); ctx.setPanel(panel()); };

  // The circle the pointer means: the nearest in its cell, if it is near enough.
  function aim(e) {
    const c = cells.get(e.target.closest?.('[data-cell]')?.dataset.cell);
    if (!c) return {};
    const b = svg.getBoundingClientRect(), x = e.clientX - b.x, y = e.clientY - b.y;
    let best = null, gap = NEAR;
    for (const d of c.circles) { const away = Math.hypot(d.x - x, d.y - y) - d.r; if (away < gap) { gap = away; best = d; } }
    return { c, d: best };
  }
  let near = null;   // the circle under the pointer
  function point(e) {
    const { c, d } = e ? aim(e) : {}, hot = presenting() ? null : d;
    if (c) c.title.textContent = d ? `${called(d.item)}, ${usd(d.item.usd)}` : tell(c.el.dataset.cell);
    if (hot === near) return;
    near?.el.classList.remove('near');
    near = hot || null;
    near?.el.classList.add('near');
    pic.classList.toggle('hot', !!near);
  }
  pic.addEventListener('pointermove', point);
  pic.addEventListener('pointerleave', () => point());
  pic.addEventListener('click', e => {
    const { d } = presenting() ? {} : aim(e);
    if (d) choose(d);
  });
  pic.addEventListener('keydown', e => {
    if (presenting() || (e.key !== 'Enter' && e.key !== ' ')) return;
    const d = [...dots.values()].find(x => x.el === e.target);
    if (d) { e.preventDefault(); choose(d); }
  });
  onCompare(el, ctx, () => { paint(false); ctx.setPanel(panel()); });

  // ----- the contract -----
  const steps = () => [
    { name: 'Companies on the grid', say: 'Down the side, how large. Across, whether the price leans toward value or growth.' },
    { name: 'International, by size', say: "Style comes from U.S. annual reports. Most international companies don't file one, so they are shown by size alone" + (bare ? ', where it is known.' : '.') },
  ];
  return {
    render() { paint(true); },
    relayout() { const was = drawn; paint(false); bringUp(el, pic); if (drawn !== was) ctx.setPanel(panel()); },
    beats: steps,
    panel,
    beat(i, instant) {
      const was = whole;
      whole = !presenting() || i >= 1;
      pick(null);
      paint(instant);
      bringUp(el, pic);
      ctx.setPanel(panel());
      return instant ? undefined : wait(whole === was ? FADE : STRIP);
    },
    back() {
      const from = dots.get(picked);
      pick(null);
      from?.el.focus({ preventScroll: true });   // only the ten largest take it
      ctx.setPanel(panel());
    },
  };
}
