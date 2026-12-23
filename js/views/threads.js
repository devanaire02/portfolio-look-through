// Part 1, Follow the money: holdings on the left, grouped by account; companies on the right. Every line is
// the same number of dollars (pickUnit: from the positive holdings, never the net total, and never more than
// about 1,200 lines). Gold lines reach the ten largest companies; grey lines reach everything else.
//
// The view contract (every part of the Look-through tab follows it):
//   create(el, ctx) -> { render(lt), beats() -> [{ name, say }], beat(i, instant), panel() -> html }
//   ctx = { h, res, docs, lt, groups, lib, setPanel }
//   - render(lt): draws the part into el, laid out to el's size, keeping the step on screen. Called again
//     on resize, and when the part is shown.
//   - beats(): the part's steps for Present, leaving out any that don't apply to this household.
//     The last one shows the part whole.
//   - beat(i, instant): shows step i and sets the figures panel through ctx.setPanel. Returns a promise that
//     settles when the step's motion has ended (the presenter waits on it), or nothing when instant.
//   - panel(): the panel's html for the part shown whole.
//   - destroy() (optional): releases anything the view hung on the document or body (observers, timers). Called
//     whenever a view is dropped: Start over, a new look-through, and each print rebuild.
//   While presenting (document.body has the class "presenting"), pointing and clicking don't change the step.
import { usd, kd, pct, esc, fit } from '../format.js';
import { pickUnit } from '../engine/lookthrough.js';
import { homePanel, companyPanel, fundPanel, nice, word, Word, count, holdingName, holdingNoun, through, acctTitle, topPair } from './panel.js';

const NS = 'http://www.w3.org/2000/svg';
const DRAW_MS = 1800, SETTLE_DRAW = 1900, SETTLE = 520;
const svgEl = (tag, attrs, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  parent?.appendChild(e);
  return e;
};
const presenting = () => document.body.classList.contains('presenting');
const wait = ms => new Promise(r => setTimeout(r, ms));

// Where each holding's dollars go: the ten largest companies, other companies, bonds/cash/other, not yet sorted.
// The engine splits each holding (row.split: stock, unsorted, other), so the picture adds up to the same figures
// as the mix; here the stock part is only divided between the ten largest companies and the rest.
function flows(ctx) {
  const { lt, res, h } = ctx;
  const top = lt.companies.slice(0, 10);
  const topVia = new Map();
  top.forEach((c, i) => { for (const v of c.via) { if (!topVia.has(v.id)) topVia.set(v.id, new Map()); topVia.get(v.id).set(i, v.usd); } });
  const acctOf = new Map(h.holdings.map(x => [x.id, x.acct]));
  const rows = lt.rows.map(r => {
    const s = r.split || { stock: 0, unsorted: 0, other: 0 };
    const toTop = topVia.get(r.id) || new Map();
    const inTop = [...toTop.values()].reduce((t, v) => t + v, 0);
    return { r, value: Math.max(0, r.value), toTop, rest: Math.max(0, s.stock - inTop), other: s.other, unsorted: s.unsorted, acct: acctOf.get(r.id), series: res.get(r.id)?.series || null };
  });
  const accts = h.accounts.map(a => ({ a, rows: rows.filter(f => f.acct === a.id) })).filter(g => g.rows.length);
  const sum = k => rows.reduce((t, f) => t + f[k], 0);
  // every piece that becomes lines, for choosing the line size
  const pieces = rows.flatMap(f => [...f.toTop.values(), f.rest, f.other, f.unsorted]);
  return { top, rows, accts, pieces, rest: sum('rest'), other: sum('other'), unsorted: sum('unsorted') };
}

export function create(el, ctx) {
  const { lt } = ctx;
  const F = flows(ctx);
  const unit = pickUnit(F.pieces, lt.positiveTotal);   // from what is drawn, capped near 1,200 lines
  const n = lt.companies.length, nHold = lt.rows.length, noun = holdingNoun(ctx, nHold);
  const top = F.top, tp = topPair(ctx);
  const big = top[0] || null;
  const many = lt.companies.some(c => through(c, ctx).funds >= 2);
  const keyGold = n > 10 ? `${usd(unit)} in one of the ten largest` : n === 1 ? `${usd(unit)} in this company` : `${usd(unit)} in one of these ${word(n)} companies`;
  const lead = !n ? `${Word(nHold)} ${noun} with no company underneath to follow: bonds, cash and other assets.`
    : `${Word(nHold)} ${noun} open up into ${count(n)} ${n === 1 ? 'company' : 'companies'}${many ? ', and the same names keep arriving from different funds' : ''}.`;

  el.innerHTML = `
    <div class="va-head">
      <div><p class="kicker">Follow the money</p><h2>Every dollar, down to the companies underneath.</h2>
      <p class="lead">${esc(lead)}</p></div>
      <div class="key">${n ? `<span style="--c:var(--line)"><i></i>${esc(keyGold)}</span>` : ''}<span style="--c:#b6ae9f"><i></i>${esc(usd(unit))} ${n ? 'elsewhere' : 'each'}</span></div>
    </div>
    <div class="threads"><svg role="img" aria-label="Lines from each holding to the companies it holds"></svg></div>`;
  const box = el.querySelector('.threads'), svg = box.querySelector('svg');
  const byId = new Map(lt.rows.map(r => [r.id, r]));

  let G = null, focus = null, pinned = null, laid = '';
  const size = () => `${box.clientWidth}x${box.clientHeight}${presenting()}`;   // what a layout was made for
  let state = { drawn: true, lit: null };   // what the lines show: drawn or not, and which are lit

  // ----- the steps -----
  const steps = [{ id: 'funds', name: `The ${noun}`, say: `${Word(nHold)} ${noun} in ${word(F.accts.length)} ${F.accts.length === 1 ? 'account' : 'accounts'}, ${usd(lt.total)} in all. This is what the statement shows.` }];
  if (n) {
    steps.push({ id: 'open', name: 'Opened up', say: `Open every fund and ${count(n)} ${n === 1 ? 'company comes' : 'companies come'} out. Each line is ${usd(unit)}.` });
    const t = through(big, ctx), nm = nice(big.n, big.t), share = lt.total > 0 ? `, or ${pct(big.usd / lt.total)} of everything` : '';
    const how = t.funds >= 2 ? `reaches the household through ${t.funds} different funds${t.direct ? ' and shares held directly' : ''}`
      : t.funds === 1 ? `reaches the household through one fund${t.direct ? ' and shares held directly' : ''}` : 'is held directly';
    steps.push({ id: 'company', name: nm, say: `${nm} ${how}: ${usd(big.usd)}${share}.` });
  }
  if (tp) {
    const most = tp.v >= 0.5 ? 'most' : tp.v >= 0.2 ? 'many' : 'some';
    steps.push({ id: 'pair', name: `${tp.a.label} and ${tp.b.label}`, say: `${tp.a.label} and ${tp.b.label} hold the same companies for ${pct(tp.v, 0)} of their weight, so ${most} of their lines land in the same places.` });
  }
  steps.push({ id: 'whole', name: 'The whole picture', say: n ? 'The whole picture. Point at any fund or company to follow it.' : 'The whole picture. Point at any holding to follow it.' });

  // ----- drawing -----
  function layout() {
    box.classList.remove('tall'); svg.style.height = '';
    const H0 = box.clientHeight;
    if (!box.clientWidth || !H0) return;
    laid = size();
    svg.innerHTML = '';
    const R = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    // In Present the picture never scrolls: when the holdings take more height than there is, the smallest share one
    // row at the foot, "9 more holdings", and their lines leave from it. The two funds a step names go last.
    let accts = F.accts, gone = new Set();
    const slotsNow = () => accts.reduce((s, g) => s + g.rows.length + 0.95, gone.size ? 1 : 0);
    if (presenting()) {
      const named = new Set(tp ? [...tp.a.holdings, ...tp.b.holdings] : []);
      for (const f of [...F.rows].sort((a, b) => named.has(a.r.id) - named.has(b.r.id) || a.value - b.value)) {
        if (slotsNow() * 1.35 * R <= H0 || F.rows.length - gone.size <= 1) break;
        gone.add(f.r.id);
        accts = F.accts.map(g => ({ a: g.a, all: g.rows, rows: g.rows.filter(x => !gone.has(x.r.id)) })).filter(g => g.rows.length);
      }
    }
    const slots = slotsNow();
    const rh = Math.max(H0 / slots, 1.35 * R), H = Math.max(H0, rh * slots);
    if (H > H0 + 1) { box.classList.add('tall'); svg.style.height = `${H}px`; }   // many holdings: the picture scrolls
    const W = box.clientWidth;
    const FW = Math.min(W * 0.34, 24 * R), CW = Math.min(W * 0.3, 21 * R), x0 = FW, x1 = W - CW;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);

    // left: holdings by account
    const gl = svgEl('g', { class: 'fl' }, svg);
    const vmax = Math.max(1, ...F.rows.map(f => f.value));
    const tkLen = Math.min(9, Math.max(0, ...F.rows.map(f => (f.r.sym || '').length)));
    const nmX = Math.max(3.9, 1.1 + 0.56 * tkLen) * R;
    const frow = new Map();
    let y = 0;
    for (const g of accts) {
      const total = (g.all || g.rows).reduce((s, f) => s + f.r.value, 0);
      svgEl('text', { x: 0, y: y + rh * 0.68, class: 'ac' }, gl).textContent = `${acctTitle(g.a)}  ·  ${kd(total)}`;
      y += rh * 0.95;
      for (const f of g.rows) {
        const row = svgEl('g', { 'data-r': f.r.id }, gl);
        svgEl('rect', { x: 0, y, width: FW, height: rh, class: 'row-hit' }, row);
        const t = svgEl('g', {}, row);
        if (f.r.sym) svgEl('text', { x: 0, y: y + rh * 0.46, class: 'tk' }, t).textContent = f.r.sym;
        const nx = f.r.sym ? nmX : 0;
        svgEl('text', { x: nx, y: y + rh * 0.46, class: 'nm' }, t).textContent = fit(holdingName(f.r, ctx), Math.max(4, (FW - nx - 5.2 * R) / (0.41 * R)));
        svgEl('text', { x: FW - 0.8 * R, y: y + rh * 0.5, class: 'vl', 'text-anchor': 'end' }, t).textContent = kd(f.r.value);
        if (f.value > 0) svgEl('rect', { x: 0, y: y + rh * 0.66, width: Math.max(2, (FW - 5.5 * R) * f.value / vmax), height: 2, class: 'bar-f' }, t);
        frow.set(f.r.id, { y0: y + rh * 0.12, y1: y + rh * 0.88 });
        y += rh;
      }
    }
    if (gone.size) {
      const sum = F.rows.filter(f => gone.has(f.r.id)).reduce((s, f) => s + f.r.value, 0), t = svgEl('g', { class: 'more' }, gl);
      svgEl('text', { x: 0, y: y + rh * 0.5, class: 'tk' }, t).textContent = `${count(gone.size)} more ${holdingNoun(ctx, gone.size)}`;
      svgEl('text', { x: FW - 0.8 * R, y: y + rh * 0.5, class: 'vl', 'text-anchor': 'end' }, t).textContent = kd(sum);
      frow.set('more', { y0: y + rh * 0.12, y1: y + rh * 0.88 });
    }

    // right: the largest companies, then everything else
    const dest = top.map((c, i) => ({ kind: 'c', i, c, h: 1, usd: c.usd }));
    if (F.rest > 0.5) dest.push({ kind: 'rest', h: 1.9, usd: F.rest });
    if (F.other > 0.5) dest.push({ kind: 'other', h: 1.5, usd: F.other });
    if (F.unsorted > 0.5) dest.push({ kind: 'unsorted', h: 1.5, usd: F.unsorted });
    const gap = top.length && dest.length > top.length ? 0.6 : 0;
    const uh = H / (dest.reduce((s, d) => s + d.h, 0) + gap || 1);
    const two = uh * 0.36 >= 0.95 * R;   // room for a second line under each company's name
    const gr = svgEl('g', { class: 'cl fade-in' }, svg);
    const cmax = top[0]?.usd || 1, lx = x1 + 1.05 * R;
    const bigPx = Math.min(1.4 * R, uh * 0.74), bigSize = `font-size:${bigPx.toFixed(1)}px`;
    const destY = new Map();
    // characters that fit: a name stays clear of the dollar figure beside it; the note under it may run the
    // column's full width only when there is height enough to clear that figure too
    const room = v => CW - 1.95 * R - kd(v).length * 0.52 * bigPx;
    const nameLen = v => Math.max(6, room(v) / (0.5 * R));
    const subLen = (v, gap) => Math.max(10, (gap > 0.75 * R + 0.28 * bigPx ? W - lx - 0.3 * R : room(v)) / (0.42 * R));
    let cy = 0;
    const nOther = n - top.length, cap = lt.companies[10] && lt.total > 0 ? Math.floor(lt.companies[10].usd / lt.total * 1000 + 1) / 1000 : null;
    dest.forEach((d, k) => {
      const hh = d.h * uh, g = svgEl('g', d.kind === 'c' ? { 'data-c': d.i } : { 'data-d': d.kind }, gr);
      svgEl('rect', { x: x1, y: cy, width: CW, height: hh, class: 'row-hit' }, g);
      const t = svgEl('g', {}, g);
      if (d.kind === 'c') {
        const tt = through(d.c, ctx), via = [tt.funds ? `${tt.funds} ${tt.funds === 1 ? 'fund' : 'funds'}` : '', tt.direct ? 'held directly' : ''].filter(Boolean).join(' + ');
        svgEl('text', { x: lx, y: cy + hh * (two ? 0.42 : 0.62), class: 'tk' }, t).textContent = fit(nice(d.c.n, d.c.t), nameLen(d.c.usd));
        svgEl('text', { x: W, y: cy + hh * (two ? 0.46 : 0.64), class: 'cbig', 'text-anchor': 'end', style: bigSize }, t).textContent = kd(d.c.usd);
        if (two) svgEl('text', { x: lx, y: cy + hh * 0.8, class: 'cvia' }, t).textContent = fit(`${lt.total > 0 ? `${pct(d.c.usd / lt.total)} of everything · ` : ''}${via}`, subLen(d.c.usd, hh * (0.8 - 0.46)));
        svgEl('rect', { x: x1 + 4, y: cy + hh * 0.14, width: 2, height: hh * 0.72 * d.c.usd / cmax + 2, class: 'bar-c' }, t);
      } else {
        const label = { rest: nOther > 0 ? `${count(nOther)} other ${nOther === 1 ? 'company' : 'companies'}` : 'Other stocks', other: 'Bonds, cash and other', unsorted: 'Not yet sorted' }[d.kind];
        const sub = { rest: nOther > 0 && cap ? `each under ${pct(cap)} of the household` : 'inside the funds, not listed by name', other: 'no company underneath to follow', unsorted: 'not matched to a company or asset type yet' }[d.kind];
        svgEl('text', { x: lx, y: cy + hh * 0.42, class: 'tk' }, t).textContent = fit(label, nameLen(d.usd));
        svgEl('text', { x: W, y: cy + hh * 0.46, class: 'cbig', 'text-anchor': 'end', style: bigSize }, t).textContent = kd(d.usd);
        svgEl('text', { x: lx, y: cy + hh * 0.72, class: 'cvia' }, t).textContent = fit(sub, subLen(d.usd, hh * (0.72 - 0.46)));
        svgEl('rect', { x: x1 + 4, y: cy + hh * 0.14, width: 2, height: hh * 0.72, class: 'bar-r' }, t);
      }
      destY.set(d.kind === 'c' ? d.i : d.kind, { y0: cy + hh * 0.1, y1: cy + hh * 0.9 });
      cy += hh + (k === top.length - 1 ? uh * gap : 0);
    });

    // the lines: one per unit of dollars, gold to the largest companies
    const lines = [];
    const rowOf = id => (gone.has(id) ? 'more' : id);   // the row a holding's lines leave from
    const order = new Map(F.rows.map((f, i) => [f.r.id, gone.has(f.r.id) ? F.rows.length + i : i]));
    const destOrder = d => (typeof d === 'number' ? d : { rest: 10, other: 11, unsorted: 12 }[d]);
    for (const f of F.rows) {
      for (const [i, v] of f.toTop) for (let k = Math.round(v / unit); k > 0; k--) lines.push({ r: f.r.id, d: i, gold: true, series: f.series });
      for (const kind of ['rest', 'other', 'unsorted']) for (let k = Math.round(f[kind] / unit); k > 0; k--) lines.push({ r: f.r.id, d: kind, gold: false, series: f.series });
    }
    const atRow = new Map(), atDest = new Map();
    for (const l of lines) {
      const at = rowOf(l.r);
      if (!atRow.has(at)) atRow.set(at, []); atRow.get(at).push(l);
      if (!atDest.has(l.d)) atDest.set(l.d, []); atDest.get(l.d).push(l);
    }
    for (const [id, list] of atRow) {
      const r = frow.get(id);
      list.sort((a, b) => destOrder(a.d) - destOrder(b.d)).forEach((l, i) => { l.ya = r.y0 + (r.y1 - r.y0) * (i + 0.5) / list.length; });
    }
    for (const [d, list] of atDest) {
      const r = destY.get(d);
      list.sort((a, b) => order.get(a.r) - order.get(b.r)).forEach((l, i) => { l.yb = r.y0 + (r.y1 - r.y0) * (i + 0.5) / list.length; });
    }
    const gt = svgEl('g', { class: 'lines', 'clip-path': 'url(#thr-draw)' });
    svg.insertBefore(gt, gl);
    const clip = svgEl('clipPath', { id: 'thr-draw' }, svg);
    const cr = svgEl('rect', { x: 0, y: 0, width: W, height: H, style: 'transform-box:fill-box;transform-origin:0 0' }, clip);
    const xa = x0 + 6, xb = x1 - 6, mx = (xa + xb) / 2;
    for (const l of [...lines.filter(q => !q.gold), ...lines.filter(q => q.gold)]) {   // gold on top
      const a = l.ya.toFixed(1), b = l.yb.toFixed(1);
      l.el = svgEl('path', { d: `M${xa} ${a}C${mx} ${a} ${mx} ${b} ${xb} ${b}`, class: `th ${l.gold ? 'g' : 'r'}` }, gt);
    }
    G = { lines, cr, gr };
  }

  // ----- what the lines show -----
  const key = g => (g ? (g.dataset.r ? `r:${g.dataset.r}` : `c:${g.dataset.c}`) : null);
  function light(fn) {
    if (!G) return;
    box.classList.toggle('focus', !!fn);
    for (const l of G.lines) l.el.classList.toggle('hit', !!fn && fn(l));
  }
  function drawn(on, instant) {
    if (!G) return;
    const r = G.cr;
    r.style.transition = instant ? 'none' : `transform ${DRAW_MS}ms cubic-bezier(.3,0,.15,1)`;
    r.style.transform = on ? 'scaleX(1)' : 'scaleX(0)';
    G.gr.classList.toggle('on', on);
    if (instant) { G.gr.style.transition = 'none'; void G.gr.getBoundingClientRect(); G.gr.style.transition = ''; }
  }
  const litFn = lit => {
    if (!lit) return null;
    if (lit.r) return l => l.r === lit.r;
    if (lit.c != null) return l => l.d === lit.c;
    if (lit.series) return l => lit.series.includes(l.series);
    return null;
  };
  function apply(next, instant) {
    const redraw = next.drawn !== state.drawn;
    state = next;
    drawn(state.drawn, instant);
    light(litFn(state.lit));
    el.querySelectorAll('.lit').forEach(x => x.classList.remove('lit'));
    return redraw;
  }

  // ----- pointing and clicking (not while presenting) -----
  function mark(g) {
    el.querySelectorAll('.lit').forEach(x => x.classList.remove('lit'));
    if (!g) return light(null);
    g.classList.add('lit');
    if (g.dataset.r) { const id = g.dataset.r; light(l => l.r === id); } else { const i = +g.dataset.c; light(l => l.d === i); }
  }
  function point(g, force) {
    const k = key(g);
    if (k === focus && !force) return;
    focus = k;
    mark(g);
    ctx.setPanel(!g ? homePanel(ctx) : g.dataset.r ? fundPanel(byId.get(g.dataset.r), ctx) : companyPanel(top[+g.dataset.c], ctx));
  }
  const target = e => e.target.closest?.('[data-r],[data-c]');
  svg.addEventListener('mousemove', e => { if (!pinned && !presenting()) point(target(e)); });
  svg.addEventListener('mouseleave', () => { if (!pinned && !presenting()) point(null); });
  el.addEventListener('click', e => {
    if (presenting()) return;
    const g = target(e);
    pinned = g && pinned !== key(g) ? key(g) : null;
    point(g, true);
  });

  // ----- the contract -----
  return {
    render() {
      layout(); apply(state, true); focus = null;
      if (pinned && !presenting()) {   // a pinned holding or company stays lit through a resize
        const [k, v] = [pinned.slice(0, 1), pinned.slice(2)];
        const g = el.querySelector(k === 'r' ? `[data-r="${CSS.escape(v)}"]` : `[data-c="${CSS.escape(v)}"]`);
        if (g) { focus = pinned; mark(g); } else pinned = null;
      } else pinned = null;
    },
    beats: () => steps.map(({ name, say }) => ({ name, say })),
    panel: () => homePanel(ctx),
    beat(i, instant) {
      const s = steps[Math.max(0, Math.min(steps.length - 1, i))];
      pinned = null; focus = null;
      if (laid !== size()) layout();
      let panel = homePanel(ctx), next = { drawn: true, lit: null };
      if (s.id === 'funds') next = { drawn: false, lit: null };
      else if (s.id === 'company') { next.lit = { c: 0 }; panel = companyPanel(big, ctx); }
      else if (s.id === 'pair') {
        next.lit = { series: [tp.a.id, tp.b.id] };
        const first = byId.get(tp.a.holdings[0]);
        if (first) panel = fundPanel(first, ctx);
      }
      const redraw = apply(next, instant);
      ctx.setPanel(panel);
      return instant ? undefined : wait(redraw ? SETTLE_DRAW : SETTLE);
    },
  };
}
