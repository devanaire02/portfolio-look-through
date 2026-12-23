// The Mix tab, part 2, Regions: the household's stock money by region in one column and the comparison fund's in a
// second, joined region by region with fine lines. It follows the contract in js/views/threads.js and
// js/views/mix.js.
//
// A full column is all of the stock money, on one scale in both. The groups run developed, emerging, then the United
// States, and the regions inside a group by the household's share, so nothing of the household's moves when the
// comparison arrives or another is chosen. Money in no region yet is a grey block at the foot, with no lines to
// it. In Present the household comes first; then the lines draw across, and the second column fades in after them.
// There the caption stands in for the lead (css/mix.css).
import { usd, esc } from '../format.js';
import { REGIONS, GROUPS, share } from '../engine/mix.js';
import { UN, wait, rem, svgEl, bringUp, presenting, cmpOf, cmpName, cmpControl, cmpMissing, missNote, onCompare, syncCompare, shr, headShr, cap, unbroken, frame, farRows, unranked, unreadNote, smallNote, moneyTop, noStock } from './mix.js';

const DRAW = 1800, FADE = 460;   // the lines drawing across (css: .seq), and a little longer than the comparison's fade
const NARROW = 46;               // rem: in a narrower picture the small regions of a group share a label
const SMALL = 0.02;              // small: under this in both columns
const NAMED = 0.005;             // unsorted money under this has no label; the sentence under the picture gives it
const HEADS = { VT: 'Total world', VTI: 'Total U.S.' };
const nameOf = k => REGIONS[k] || 'Not yet sorted';
const sum = a => a.reduce((t, v) => t + v, 0);
const group = Object.fromEntries(GROUPS.map(g => [g.key, g]));

// Labels one above another between top and bottom, each as near its block as the others allow. Each is { at, h }:
// the middle of its block, and its height. Sets y, its own middle. They close up before they run out of room.
function stack(labels, top, bottom, gap) {
  const room = bottom - top - sum(labels.map(l => l.h));
  const g = labels.length > 1 ? Math.max(0, Math.min(gap, room / (labels.length - 1))) : 0;
  let edge = top;
  for (const l of labels) { l.y = Math.max(l.at, edge + l.h / 2); edge = l.y + l.h / 2 + g; }
  edge = bottom;
  for (const l of [...labels].reverse()) { l.y = Math.min(l.y, edge - l.h / 2); edge = l.y - l.h / 2 - g; }
}

let uid = 0;
export function create(el, ctx) {
  const m = ctx.mix;
  if (!m.stock) return noStock(el, ctx, 'Regions');

  const of = (x, k) => share(x, 'region', k), mine = k => of(m, k);
  const inGroup = (x, g) => sum(group[g].of.map(k => of(x, k)));
  const abroad = x => inGroup(x, 'developed') + inGroup(x, 'emerging');
  const order = ['developed', 'emerging', 'us'].map(g => ({ g, keys: [...group[g].of].sort((a, b) => mine(b) - mine(a)) }));
  const sorted = Object.keys(REGIONS).some(k => mine(k) > 0);
  const clip = `rgn-draw-${++uid}`;
  let on = true, fresh = true;   // whether this step shows the comparison; whether the part has just been opened
  let drawn = null;              // the comparison on show, or null
  let laid = '';                 // the size the picture was drawn for
  const other = () => (sorted ? cmpOf(ctx) : null), live = () => (on ? other() : null);
  const alone = () => !sorted || ctx.cmpFailed;   // no second column is coming

  const headline = !sorted ? 'None of the stock money could be sorted yet.' : !mine('us') ? 'None of the stock money is in U.S. companies.'
    : `<b>${cap(headShr(mine('us')))}</b> of the stock money is in U.S. companies.`;
  const trio = GROUPS.map(g => `<div data-group="${g.key}"><p>${g.label}</p><strong>${esc(shr(inGroup(m, g.key)))}</strong><small class="cx">&nbsp;</small></div>`).join('');
  el.innerHTML = `<div class="mxv rgn">${frame('Regions', headline, sorted ? '&nbsp;' : '')}
    ${sorted ? `<div class="ctl"><div class="trio">${trio}</div>${cmpControl(ctx)}</div>${cmpMissing}` : ''}
    <div class="pic"></div>
    <p class="under"><b>How the groups are drawn.</b> Developed Asia is Hong Kong, Korea, Macau, Singapore and Taiwan; index providers differ on Korea and Taiwan. Israel is counted in Africa &amp; Middle East.${mine(UN) ? ` ${esc(shr(mine(UN)))} of the household's stock money couldn't be placed in a region yet.` : ''}</p></div>`;
  const root = el.firstElementChild, pic = root.querySelector('.pic');

  // ----- drawing -----
  // The words that follow the comparison. Its own keep their room while it is out of sight.
  function words() {
    if (!sorted) return;
    const c = other(), name = cmpName(ctx);
    root.classList.toggle('alone', alone());
    root.querySelector('.lead').innerHTML = alone() ? 'Each block is a share of the stock money, placed where the company is based.'
      : unbroken(`<span class="cx">The same regions in both columns, in the same order${unranked(ctx, 'region') ? ', joined by lines. What has no region yet is in grey, without lines.' : `. Lines that spread apart show where the ${name} holds more.`}</span>`);
    if (c) for (const d of root.querySelectorAll('[data-group]')) d.querySelector('small').innerHTML = `${esc(shr(inGroup(c, d.dataset.group)))} in <span class="full">the ${name}</span><span class="tick">${ctx.choice.key}</span>`;
  }

  // The picture for a screen reader: every figure in it.
  function aria(keys, c) {
    const say = (x, ks) => ks.map(k => `${k === UN ? 'not yet sorted' : nameOf(k)} ${shr(of(x, k))}`).join(', ');
    const all = keys.concat(mine(UN) || (c && of(c, UN)) ? UN : []);
    return `The household's stock money by region: ${say(m, all)}.${c ? ` The ${cmpName(ctx)}: ${say(c, all)}.` : ''}`;
  }

  function draw() {
    const W = pic.clientWidth, H = pic.clientHeight;
    if (!W || !H) return;
    laid = [W, H].join();
    const c = other(), R = rem(), narrow = W < NARROW * R, tight = narrow || H < 22 * R, single = alone();
    const keys = order.flatMap(o => o.keys).filter(k => mine(k) > 0 || (c && of(c, k) > 0));
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: tight ? 'tight' : null, role: 'img', 'aria-label': aria(keys, live()) });
    pic.replaceChildren(svg);

    // The household's labels hold a place, unseen, for each name the comparison may add, so none of them moves later.
    const coming = k => mine(k) > 0 || (!single && (!ctx.cmp || Object.values(ctx.cmp).some(x => x && of(x, k) > 0)));
    // what each label names: a region, or the small ones of a group together
    const lists = order.map(({ g, keys: ks }) => {
      const shown = ks.filter(k => keys.includes(k) || (!narrow && coming(k))), few = narrow ? shown.filter(k => mine(k) < SMALL && (!c || of(c, k) < SMALL)) : [];
      return few.length < 2 ? shown.map(k => ({ g, k, of: [k] }))
        : [...shown.filter(k => !few.includes(k)).map(k => ({ g, k, of: [k] })), { g, k: `${g}-small`, of: few }];
    }).flat();
    const sides = [{ col: 'mine', x: m, head: 'This household' }, ...(c ? [{ col: 'theirs', x: c, head: HEADS[ctx.choice.key] }] : [])];
    const silk = svgEl('g', { class: 'cx lines', 'clip-path': `url(#${clip})` }, svg);

    // the words first, to be measured
    const say = (s, k) => `${nameOf(k)}: ${shr(of(s.x, k))} ${s.col === 'mine' ? 'of the stock money' : `in the ${cmpName(ctx)}`}`;
    for (const s of sides) {
      s.g = svgEl('g', { 'data-col': s.col, class: s.col === 'theirs' ? 'cx' : null }, svg);
      s.title = svgEl('text', { class: 'hd', 'text-anchor': 'middle' }, s.g);
      s.title.textContent = s.head;
      const held = lists.filter(l => s.col === 'mine' || keys.includes(l.of[0]));
      s.labels = [...held, ...(of(s.x, UN) >= NAMED ? [{ g: 'un', k: UN, of: [UN] }] : [])].map(l => {
        const v = sum(l.of.map(k => of(s.x, k))), unseen = l.k !== UN && !keys.includes(l.of[0]), name = l.of.length > 1 ? `${l.of.length} smaller regions` : nameOf(l.k);
        const g = svgEl('g', { class: `lb ${l.g}${unseen ? ' unseen' : s.col === 'mine' && !v ? ' cx' : ''}`, 'data-label': l.k }, s.g);
        svgEl('title', {}, g).textContent = l.of.length > 1 ? `${name}: ${l.of.map(k => `${nameOf(k)} ${shr(of(s.x, k))}`).join(', ')}` : say(s, l.k);
        const nm = svgEl('text', { class: 'rname' }, g), fg = svgEl('text', { class: 'rfig' }, g);
        nm.textContent = name; fg.textContent = shr(v);
        return { ...l, el: g, nm, fg };
      });
    }
    // the household's column stays put too: its labels are as wide as the widest of those names
    const spare = svgEl('g', { class: 'spare', 'aria-hidden': 'true' }, svg);
    const names = order[0].keys.concat(order[1].keys).filter(coming).map(k => { const t = svgEl('text', { class: 'rname' }, spare); t.textContent = nameOf(k); return t; });
    const w = t => t.getComputedTextLength();
    const between = 0.55 * R, reach = (narrow ? 1.15 : tight ? 2.1 : 1.8) * R;
    for (const s of sides) {
      for (const l of s.labels) { const b = l.el.getBBox(); l.h = b.height; l.base = b.height / 2 + b.y; l.nw = w(l.nm); l.fw = w(l.fg); }
      s.figs = Math.max(0, ...s.labels.filter(l => l.g !== 'us').map(l => l.fw));
      s.wide = reach + Math.max(...s.labels.map(l => l.nw + between + (l.g === 'us' ? l.fw : s.figs)), s.col === 'mine' && names.length ? Math.max(...names.map(w)) + between + s.figs : 0);
    }
    spare.remove();

    // across: the labels outside, the columns, and the lines between them. One column alone stands in the middle.
    const cw = single ? Math.min(16 * R, W * 0.3) : Math.max(3.2 * R, Math.min(8.5 * R, W * 0.13));
    sides[0].at = single ? (W - sides[0].wide - cw) / 2 + sides[0].wide : sides[0].wide;
    if (c) sides[1].at = W - sides[1].wide - cw;
    // down: a full column is all of the stock money, with a gap between groups
    const T = (tight ? 1.95 : 2.4) * R, gap = (tight ? 0.5 : 0.7) * R, full = H - T - 2 - 3 * gap;
    for (const s of sides) {
      let y = T;
      s.y = {};
      for (const ks of [...order.map(o => o.keys), [UN]]) {
        if (y > T && ks.some(k => of(s.x, k) > 0)) y += gap;
        for (const k of ks) { const h = of(s.x, k) * full; s.y[k] = [y, h]; y += h; }
      }
      s.title.setAttribute('x', s.at + cw / 2); s.title.setAttribute('y', (tight ? 1.2 : 1.45) * R);
      const blocks = svgEl('g', {}, null);
      s.g.insertBefore(blocks, s.g.firstChild);
      for (const { g, keys: ks } of [...order, { g: 'un', keys: [UN] }]) {
        for (const k of ks) {
          const [top, h] = s.y[k];
          if (!h) continue;
          const b = svgEl('g', { 'data-region': k, class: `rblk ${g}` }, blocks), tall = Math.max(0.8, h - Math.min(1.5, h * 0.35));
          svgEl('title', {}, b).textContent = say(s, k);
          // a thin block has a thinner outline, so neighbours stay separate lines
          svgEl('rect', { x: s.at, y: top + (h - tall) / 2, width: cw, height: tall, 'stroke-width': s.col === 'mine' ? null : Math.min(1, h * 0.25).toFixed(2) }, b);
        }
      }
      // the labels: figures against their leaders, names beside them in one column
      const dir = s.col === 'mine' ? -1 : 1, edge = dir < 0 ? s.at : s.at + cw, middle = k => s.y[k][0] + s.y[k][1] / 2;
      for (const l of s.labels) l.at = sum(l.of.map(middle)) / l.of.length;
      stack(s.labels, T, H, 0.34 * R);
      for (const l of s.labels) {
        const x = edge + dir * reach, y = l.y - l.base, figs = l.g === 'us' ? l.fw : s.figs;
        svgEl('path', { class: 'ld', d: `M${(edge + dir * 3).toFixed(1)} ${l.at.toFixed(1)}L${(x - dir * 0.4 * R).toFixed(1)} ${l.y.toFixed(1)}` }, l.el);
        for (const [t, tx] of [[l.fg, dir < 0 ? x : x + figs], [l.nm, x + dir * (figs + between)]]) { t.setAttribute('x', tx.toFixed(1)); t.setAttribute('y', y.toFixed(1)); }
        l.fg.setAttribute('text-anchor', 'end'); l.nm.setAttribute('text-anchor', dir < 0 ? 'end' : 'start');
      }
    }
    if (!c) { silk.remove(); return; }
    // the lines: evenly spaced where a region is widest, each from one column to its place in the other
    const [a, b] = sides, x1 = a.at + cw + 1, x2 = b.at - 1, mx = ((x1 + x2) / 2).toFixed(1);
    svgEl('rect', { class: 'drawn', x: x1, y: 0, width: Math.max(0, x2 - x1), height: H }, svgEl('clipPath', { id: clip }, svg));
    for (const { g, keys: ks } of order) {
      for (const k of ks.filter(x => keys.includes(x))) {
        const n = Math.max(1, Math.round(Math.max(a.y[k][1], b.y[k][1]) / (0.29 * R)));
        const d = Array.from({ length: n }, (_, i) => { const t = (i + 0.5) / n, ya = (a.y[k][0] + a.y[k][1] * t).toFixed(1), yb = (b.y[k][0] + b.y[k][1] * t).toFixed(1); return `M${x1.toFixed(1)} ${ya}C${mx} ${ya} ${mx} ${yb} ${x2.toFixed(1)} ${yb}`; }).join('');
        svgEl('path', { 'data-line': k, class: `ln ${g}`, d }, silk);
      }
    }
  }

  // Draws the part as the step and the choice have it. Only a comparison that comes, goes or changes moves; the
  // household's column is drawn in place. sweep: the lines draw across first (Present's second step).
  function paint(instant, sweep = false) {
    const now = live(), calm = instant || now === drawn;
    if (sorted) syncCompare(root, ctx);
    root.classList.remove('seq');
    root.classList.add('still');
    if (now && !calm) root.classList.remove('in');   // another comparison fades in from nothing
    words();
    draw();
    void root.offsetWidth;
    if (!calm) root.classList.remove('still');
    root.classList.toggle('seq', sweep);
    root.classList.toggle('in', !!now);
    void root.offsetWidth;
    root.classList.remove('still');
    drawn = now;
  }
  document.fonts?.ready.then(() => { if (root.isConnected) paint(true); });

  function panel() {
    const note = 'A company is placed where it is based, not where it sells.';
    if (!sorted) return moneyTop(ctx) + smallNote(unreadNote(ctx));
    const c = live(), out = sum(Object.keys(REGIONS).filter(k => k !== 'us').map(k => m.region[k]?.usd || 0));
    const big = cap(headShr(abroad(m)));   // whole percents here: the group figures, rounded each on its own, can add to a tenth more or less
    return `<p class="k">Outside the United States</p><p class="big${big.length > 5 ? ' sm' : ''}">${big}</p>
      <p class="say">${usd(out)} of the stock money.${c ? unbroken(` The ${cmpName(ctx)} holds <b>${headShr(abroad(c))}</b>.`) : ''}</p>
      ${missNote(ctx)}${c ? farRows(ctx, 'region', Object.keys(REGIONS).map(k => [REGIONS[k], mine(k), of(c, k)])) : ''}${smallNote(note, unreadNote(ctx))}`;
  }

  onCompare(el, ctx, () => { paint(false); ctx.setPanel(panel()); });

  // ----- the contract -----
  // or: what a step says while the comparison is on its way, when that turns out not to hold; the caption keeps its room.
  const steps = coming => {
    const wider = `Follow the lines across: a band that widens is a region the ${cmpName(ctx)} holds more of.`;
    const beside = unranked(ctx, 'region') ? { say: 'The lines join the same regions on both sides. What has no region yet is in grey.', or: wider } : { say: wider };
    return [
      { name: 'Where the companies are', say: 'Each block is a share of the stock money, placed where the company is based.' },
      ...(other() || (sorted && coming) ? [{ name: `Beside the ${cmpName(ctx)}`, ...beside }] : []),
    ];
  };
  return {
    render() { paint(true); fresh = true; },
    relayout() {
      if (!on && laid === [pic.clientWidth, pic.clientHeight].join()) return;   // the household's own step: a comparison that comes in now waits, unseen, for its step
      const was = drawn;
      paint(false);
      bringUp(el, pic);
      if (drawn !== was) ctx.setPanel(panel());
    },
    beats: steps,
    panel,
    beat(i, instant) {
      on = !presenting() || i >= 1;
      const jump = instant || fresh, sweep = !jump && presenting() && !!live() && !drawn;
      fresh = false;
      paint(jump, sweep);
      bringUp(el, pic);
      ctx.setPanel(panel());
      return instant ? undefined : wait(sweep ? DRAW + FADE : FADE);
    },
  };
}
