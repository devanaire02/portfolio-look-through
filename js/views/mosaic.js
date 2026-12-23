// Part 3, Pick and compare: one tile for each of the largest 700 companies, sized by the household's dollars in it
// and grouped by sector. Pick funds on the left and each tile takes a color for how many of the picked funds hold
// that company: light gold for one, middle for two, deep for three or more. Follows the view contract in
// js/views/threads.js. A fund here is a series (VTSAX · VTI is one picker). Each sector's smaller companies, too
// small for a readable tile, are drawn as one band of fine grain along the sector's far edge, colored the same way.
// Picking is page state only: it is never saved, and Present sets it for each step.
import { usd, kd, pct, esc } from '../format.js';
import { squarify } from '../treemap.js';
import { overlapOf, contrast, outsideShare } from '../engine/overlap.js';
import { SECTORS } from '../engine/mix.js';
import { homePanel, nice, word, count, through, throughText, SHARES_NONE } from './panel.js';
import { fitRows } from '../fit.js';

const NS = 'http://www.w3.org/2000/svg';
const MAX_TILES = 700;
const MIN_AREA = 560;   // a company whose tile would be smaller than this (square pixels) joins the grain
const SETTLE = 640;     // a little longer than the colors' fade
// Any sector the page does not know, or none, is "Other": a company is never dropped for want of one.
const sectorName = s => {
  if (typeof s !== 'string' || !s || s === 'not_classified') return 'Other';
  const t = SECTORS[s] || s.replace(/_/g, ' ');
  return t[0].toUpperCase() + t.slice(1);
};

const wait = ms => new Promise(r => setTimeout(r, ms));
const presenting = () => document.body.classList.contains('presenting');
const el = (tag, attrs, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  parent?.appendChild(e);
  return e;
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Text widths come from a canvas, so a label can be sized before it is drawn (and while the part is hidden).
const canvas = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
const measure = (text, font) => { canvas.font = font; return canvas.measureText(text).width; };
// The longest start of the text that fits, ending in an ellipsis; '' when not even a few letters fit.
function fitText(text, room, font) {
  if (room <= 0) return '';
  if (measure(text, font) <= room) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (measure(text.slice(0, mid).trimEnd() + '…', font) <= room) lo = mid; else hi = mid - 1; }
  return lo >= 5 ? text.slice(0, lo).trimEnd() + '…' : '';
}

// The caption for swapping in a partner with little in common. The overlap figure alone doesn't say where the
// partner's other weight goes, so that is measured: the partner's stock inside and outside the big fund.
export function contrastSay(big, con) {
  const b = con.b, lead = `Swap in ${b.label}: only ${pct(con.v, 0)} of their weight is in common`;
  const out = outsideShare(b, big);
  if (out > 0.5) return `${lead}, and most of ${b.label}'s stock is in companies ${big.label} does not hold.`;
  // inside the big fund for most of it, but not at the same weights (the overlap is below what is inside)
  let total = 0; for (const p of b.pos.values()) total += p;
  if (out < 0.5 && con.v < total * (1 - out) - 1e-9) return `${lead}, though most of ${b.label}'s stock is in companies ${big.label} also holds, in different amounts.`;
  return `${lead}.`;
}

export function create(el_, ctx) {
  const { lt, groups, h } = ctx;
  const list = lt.companies.filter(c => c.usd > 0).slice(0, MAX_TILES);
  const capped = lt.companies.filter(c => c.usd > 0).length > MAX_TILES;
  const ok = lt.stockUsd > 0 && list.length > 0;

  if (!ok) {
    el_.innerHTML = `
      <div class="vc empty">
        <header><p class="kicker">Pick and compare</p><h2>No stocks underneath to map.</h2>
        <p class="lead">The holdings here come to bonds, cash and other assets, so there are no companies to draw as tiles.</p></header>
      </div>`;
    return { render() {}, beats: () => [], beat() { ctx.setPanel(homePanel(ctx)); }, panel: () => homePanel(ctx) };
  }

  // ----- what the picture is made of, worked out once -----
  const bySector = new Map();
  for (const c of list) {
    const name = sectorName(c.sec);
    let o = bySector.get(name);
    if (!o) bySector.set(name, o = { name, v: 0, list: [] });
    o.v += c.usd; o.list.push(c);
  }
  const sectors = [...bySector.values()].sort((a, b) => b.v - a.v);
  const drawn = list.reduce((t, c) => t + c.usd, 0);
  const top = list.slice(0, 10);
  const byId = new Map(groups.map(g => [g.id, g]));

  // pickers: one for each fund, under the first account its holdings are in
  const acctIndex = new Map(h.accounts.map((a, i) => [a.id, i]));
  const homeOf = g => {
    let best = null;
    for (const id of g.holdings) {
      const a = h.holdings.find(x => x.id === id)?.acct;
      if (a != null && (best == null || (acctIndex.get(a) ?? 1e9) < (acctIndex.get(best) ?? 1e9))) best = a;
    }
    return best;
  };
  const byAcct = new Map();
  for (const g of groups) { const a = homeOf(g); if (!byAcct.has(a)) byAcct.set(a, []); byAcct.get(a).push(g); }
  const picks = h.accounts.filter(a => byAcct.has(a.id)).map(a => `<h4>${esc(a.name)}</h4>${byAcct.get(a.id).map(g =>
    `<button type="button" class="pk" data-s="${esc(g.id)}" aria-pressed="false"${g.pos.size ? '' : ' disabled title="No list of companies for this fund"'}><i></i><b title="${esc(g.label)}">${esc(g.label)}</b><span>${kd(g.usd)}</span></button>`).join('')}`).join('')
    || '<p class="note">No fund in the household holds stocks to pick. The tiles are the shares held directly.</p>';

  const tiers = [['In one picked fund', 1], ['In two', 2], ['In three or more', 3]].filter(([, n]) => n <= groups.length);
  const key = [...tiers, ['Not in the funds picked', 0]].map(([t, n]) => `<span><i data-n="${n}"></i>${esc(t)}</span>`).join('');

  el_.innerHTML = `
    <div class="vc">
      <header><p class="kicker">Pick and compare</p><h2>Everything the household owns, one tile per company.</h2>
        <p class="lead">Each tile is a company, sized by the dollars the household has in it. ${groups.length ? 'Pick funds on the left to see where they land, and where they land on each other.' : ''}</p>
        <div class="crow"><div class="ckey">${key}</div><p class="note" hidden>Fine grain along a sector's edge is its smaller companies, colored the same way.</p></div></header>
      <nav class="picks" aria-label="Funds to pick">${picks}<p class="note more" hidden></p></nav>
      <div class="mosaic"><svg role="img" aria-label="One tile for each of the household's largest companies, grouped by sector"></svg></div>
    </div>`;
  const box = el_.querySelector('.mosaic'), svg = box.querySelector('svg'), pickNav = el_.querySelector('.picks');
  const grainNote = el_.querySelector('.crow .note');

  // ----- the state: the funds picked, and whether the ten largest are ringed -----
  const sel = new Set();
  let rings = false, T = [], built = null;

  const pickedGroups = () => groups.filter(g => sel.has(g.id));
  const countFor = (k, picked) => { let n = 0; for (const g of picked) if (g.pos.get(k) > 0) n++; return n; };

  // ----- the picture -----
  function layout() {
    const W = Math.floor(box.clientWidth), H = Math.floor(box.clientHeight);
    if (W < 60 || H < 60) return false;   // not on screen yet
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    if (built && built.W === W && built.H === H && built.rem === rem) return true;
    built = { W, H, rem };
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.replaceChildren();
    T = [];
    const fs = clamp(rem * 0.7, 10.5, 15), sfs = clamp(rem * 1.0, 13, 20), lineH = fs + 4;
    svg.style.setProperty('--fs', `${fs}px`); svg.style.setProperty('--sfs', `${sfs}px`);
    const nameFont = `600 ${fs}px Archivo, sans-serif`, valFont = `400 ${fs}px Archivo, sans-serif`, secFont = `300 ${sfs}px Newsreader, Georgia, serif`;
    const gTiles = el('g', {}, svg), gLabels = el('g', {}, svg), gRings = el('g', { class: 'rings' }, svg);
    let anyGrain = false;
    const add = (c, r, grain) => {
      const rect = el('rect', { x: r.x.toFixed(2), y: r.y.toFixed(2), width: Math.max(0, r.w).toFixed(2), height: Math.max(0, r.h).toFixed(2), class: grain ? 'tile gr' : 'tile', 'data-k': c.k, 'data-n': 0 }, gTiles);
      el('title', {}, rect).textContent = grain ? `${nice(c.n, c.t)}: ${usd(c.usd)}` : `${nice(c.n, c.t)}: ${usd(c.usd)}, through ${throughText(c, ctx)}`;
      const t = { c, r, rect, labs: [], grain };
      T.push(t);
      return t;
    };

    for (const b of squarify(sectors.map(s => s.v), { x: 0, y: 0, w: W, h: H }).map((r, i) => ({ ...r, s: sectors[i] }))) {
      const pad = 3, name = b.s.name;
      const share = drawn > 0 ? b.s.v / drawn : 0;
      const nameW = measure(name, secFont);
      const labH = b.h > 5 * sfs && b.w > nameW + 20 ? Math.round(sfs * 1.6) : 0;
      if (labH) {
        const tx = el('text', { x: (b.x + pad + 3).toFixed(1), y: (b.y + pad + sfs * 1.15).toFixed(1), class: 'slab' }, gLabels);
        tx.textContent = name;
        const p = pct(share, 0);
        if (b.w > nameW + measure(p, `400 ${fs}px Archivo, sans-serif`) + 34) {
          const t2 = el('text', { x: (b.x + pad + 3 + nameW + 8).toFixed(1), y: (b.y + pad + sfs * 1.15).toFixed(1), class: 'slab-p' }, gLabels);
          t2.textContent = p;
        }
      }
      let ix = b.x + pad, iy = b.y + pad + labH, iw = Math.max(0, b.w - pad * 2), ih = Math.max(0, b.h - pad * 2 - labH);
      if (!(iw > 0 && ih > 0)) continue;
      const perDollar = iw * ih / b.s.v;
      const at = b.s.list.findIndex(c => c.usd * perDollar < MIN_AREA);
      const big = at < 0 ? b.s.list : b.s.list.slice(0, at), grain = at < 0 ? [] : b.s.list.slice(at);
      if (grain.length) {   // the smaller companies: one band of fine slices along the far edge
        anyGrain = true;
        const gUsd = grain.reduce((t, c) => t + c.usd, 0), part = gUsd / b.s.v, down = ih >= iw * 0.7;
        const band = down ? { x: ix, y: iy + ih * (1 - part), w: iw, h: ih * part } : { x: ix + iw * (1 - part), y: iy, w: iw * part, h: ih };
        let cur = down ? band.x : band.y;
        for (const c of grain) {
          const len = c.usd / gUsd * (down ? band.w : band.h);
          add(c, down ? { x: cur, y: band.y, w: len, h: band.h } : { x: band.x, y: cur, w: band.w, h: len }, true);
          cur += len;
        }
        if (down) ih -= band.h; else iw -= band.w;
      }
      if (!big.length) continue;
      const boxes = squarify(big.map(c => c.usd), { x: ix, y: iy, w: iw, h: ih });
      big.forEach((c, i) => {
        const r = boxes[i], t = add(c, r, false), nm = nice(c.n, c.t);
        // a big tile gets bigger type, so the picture reads from across a screen share
        const f = Math.round(fs * clamp(Math.min(r.w, r.h) / 72, 1, 2.2) * 10) / 10, lh = f + 4;
        t.f = f;
        const label = (text, y, cls) => {
          const l = el('text', { x: (r.x + 5).toFixed(1), y: y.toFixed(1), class: cls, 'data-k': c.k, style: `font-size:${f}px` }, gLabels);
          l.textContent = text; t.labs.push(l);
        };
        if (r.h >= lh + 4) { const s = fitText(nm, r.w - 11, `600 ${f}px Archivo, sans-serif`); if (s) label(s, r.y + f + 3, 'tl'); }
        if (r.h >= lh * 2 + 6 && r.w > 60) { const s = kd(c.usd); if (measure(s, `400 ${f}px Archivo, sans-serif`) <= r.w - 11) label(s, r.y + f * 2 + 7, 'tl v'); }
      });
    }
    // rings on the ten largest, with how many of the household's funds each comes through
    for (const c of top) {
      const t = T.find(x => x.c === c && !x.grain);
      if (!t || t.r.w < 8 || t.r.h < 8) continue;
      el('rect', { x: (t.r.x + 1.5).toFixed(2), y: (t.r.y + 1.5).toFixed(2), width: (t.r.w - 3).toFixed(2), height: (t.r.h - 3).toFixed(2), class: 'ring' }, gRings);
      const n = through(c, ctx).funds, s = `${n} ${n === 1 ? 'fund' : 'funds'}`, f = t.f || fs;
      if (n && t.r.h >= (f + 4) * 3 && measure(s, `600 ${f}px Archivo, sans-serif`) <= t.r.w - 12) {
        const l = el('text', { x: (t.r.x + t.r.w - 6).toFixed(1), y: (t.r.y + t.r.h - 7).toFixed(1), 'text-anchor': 'end', class: 'tl', 'data-k': c.k, style: `font-size:${f}px` }, gRings);
        l.textContent = s; t.labs.push(l);
      }
    }
    grainNote.hidden = !anyGrain;
    paintTiles();
    return true;
  }

  // colors only: the tiles keep their places while the picks change
  function paintTiles() {
    const picked = pickedGroups();
    for (const t of T) {
      const n = Math.min(3, countFor(t.c.k, picked));
      if (+t.rect.dataset.n !== n) t.rect.dataset.n = n;
      for (const l of t.labs) l.classList.toggle('on', n >= 2);
    }
    svg.classList.toggle('rings-on', rings);
    for (const b of pickNav.querySelectorAll('.pk')) b.setAttribute('aria-pressed', String(sel.has(b.dataset.s)));
  }
  // snap: show the state at once, with no fade
  function apply(snap) {
    if (!layout()) return;
    if (snap) { svg.classList.add('snap'); }
    paintTiles();
    if (snap) { void svg.getBoundingClientRect(); svg.classList.remove('snap'); }
  }

  // ----- the figures panel -----
  const tiers3 = [['In one picked fund', 1], ['In two', 2], ['In three or more', 3]];
  function panel() {
    const picked = pickedGroups();
    if (!picked.length) {
      if (rings) {
        const rows = top.map(c => `<div><dt>${esc(nice(c.n, c.t))}<small>${count(through(c, ctx).funds)} ${through(c, ctx).funds === 1 ? 'fund' : 'funds'}</small></dt><dd>${kd(c.usd)}</dd></div>`).join('');
        return `
    <p class="k">The ten largest companies</p>
    <p class="big sm">${pct(top.reduce((t, c) => t + c.usd, 0) / drawn, 0)}</p>
    <p class="say">of the dollars in the tiles, in <b>${count(top.length)} companies</b>.</p>
    <h3>Each, and the funds it comes through</h3>
    <dl class="rows">${rows}</dl>
    <p class="src">Dollars are the household's whole holding in each company.</p>`;
      }
      return `
    <p class="k">Pick and compare</p>
    <p class="say">${groups.length ? 'Pick one or more funds on the left. Each tile takes a color for how many of the picked funds hold that company.' : 'No fund here holds stocks to pick. The tiles show the shares held directly.'}</p>
    <h3>What is drawn</h3>
    <dl class="rows"><div class="g"><dt>Companies</dt><dd>${count(list.length)}</dd></div><div><dt>Their dollars</dt><dd>${usd(drawn)}</dd></div></dl>
    <p class="src">${capped ? `The largest ${count(MAX_TILES)} companies the household owns, each sized by its dollars.` : 'Every company the household owns, each sized by its dollars.'}</p>`;
    }
    const sum = picked.reduce((t, g) => t + g.usd, 0);
    const buckets = [0, 0, 0, 0].map(() => ({ n: 0, usd: 0 }));
    for (const c of list) { const b = buckets[Math.min(3, countFor(c.k, picked))]; b.n++; b.usd += c.usd; }
    const landed = list.length - buckets[0].n;
    const rows = [...tiers3.filter(([, n]) => n <= picked.length), ['Not in the funds picked', 0]]
      .filter(([, n]) => buckets[n].n > 0)
      .map(([t, n]) => `<div><dt><i class="sw" data-n="${n}"></i>${esc(t)} <span class="dim">${count(buckets[n].n)}</span></dt><dd>${kd(buckets[n].usd)}</dd></div>`).join('');
    const both = picked.length === 2 ? overlapOf(picked[0], picked[1]) : null;
    const name = picked.length === 1 ? picked[0].label : picked.length === 2 ? `${picked[0].label} and ${picked[1].label}` : `${count(picked.length)} funds picked`;
    return `
    <p class="k">${esc(name)}</p>
    <p class="big sm">${kd(sum)}</p>
    <p class="say">Lands on <b>${count(landed)} of the ${capped ? 'largest ' : ''}${count(list.length)}</b> companies.</p>
    ${both != null ? `<h3>Hold the same companies</h3><p class="big xs">${pct(both, 0)}</p><p class="k">of the two funds' weight</p>` : ''}
    <h3>Where the money lands<span class="dim">companies · dollars</span></h3>
    <dl class="rows">${rows}</dl>
    <p class="src">Dollars are the household's whole holding in each company, over the ${capped ? 'largest ' : ''}${count(list.length)} it owns.</p>`;
  }

  function toggle(id) {
    if (sel.has(id)) sel.delete(id); else sel.add(id);
    rings = false;
    paintTiles();
    ctx.setPanel(panel());
  }
  pickNav.addEventListener('click', e => {
    const b = e.target.closest('.pk');
    if (!b || b.disabled || presenting() || !byId.has(b.dataset.s)) return;
    toggle(b.dataset.s);
  });

  // In Present, a list too long for the sheet gives up its smallest funds, never a picked one, and counts them.
  // An account whose funds have all gone takes its name with it.
  const more = pickNav.querySelector('.more'), heads = [...pickNav.querySelectorAll('h4')];
  function fitPicks() {
    const rows = [...pickNav.querySelectorAll('.pk')].filter(b => !sel.has(b.dataset.s)).sort((a, b) => byId.get(a.dataset.s).usd - byId.get(b.dataset.s).usd);
    if (presenting()) pickNav.scrollTop = 0;
    for (const b of pickNav.querySelectorAll('.pk')) b.hidden = false;
    fitRows({ view: pickNav, rows, more, say: gone => {
      more.textContent = `${count(gone.length)} more ${gone.length === 1 ? 'fund' : 'funds'}, ${kd(gone.reduce((t, b) => t + byId.get(b.dataset.s).usd, 0))}`;
      for (const h4 of heads) { let n = h4.nextElementSibling, left = false; while (n?.classList.contains('pk')) { left ||= !n.hidden; n = n.nextElementSibling; } h4.hidden = !left; }
    } });
  }

  // ----- the steps -----
  const big = groups[0] || null;   // the largest fund (groups arrive largest first)
  let partner = null, pv = -1;
  for (const g of groups.slice(1)) { const v = overlapOf(big, g); if (v > pv) { partner = g; pv = v; } }
  const con = groups.length >= 2 ? contrast(groups, groups) : null;
  const landedOf = ids => { const p = groups.filter(g => ids.includes(g.id)); return list.filter(c => countFor(c.k, p) > 0).length; };
  const nTop = top.length;
  const steps = [
    { name: 'Everything', ids: [], rings: false,
      say: `Everything the household owns in stocks: ${capped ? `the largest ${count(list.length)} of its companies` : `${count(list.length)} ${list.length === 1 ? 'company' : 'companies'}`}, one tile each, grouped by sector.` },
    { name: nTop >= 10 ? 'The ten largest' : nTop === 1 ? 'The largest' : `The ${word(nTop)} largest`, ids: [], rings: true,
      say: `${nTop >= 10 ? 'The ten largest companies' : nTop === 1 ? 'The largest company' : `The ${word(nTop)} largest companies`}, and how many of the household's funds each one comes through.` },
  ];
  if (big) steps.push({ name: big.label, ids: [big.id], rings: false, say: `${big.label}: ${usd(big.usd)}, landing on ${count(landedOf([big.id]))} of the household's companies.` });
  if (partner) {
    steps.push({ name: `Add ${partner.label}`, ids: [big.id, partner.id], rings: false,
      say: pv >= SHARES_NONE ? `Add ${partner.label}. The deeper gold tiles are companies both funds hold: ${pct(pv, 0)} of their weight lands in the same place.`
        : pv > 0 ? `Add ${partner.label}. The two funds hold almost no companies in common.` : `Add ${partner.label}. The two funds hold no companies in common.` });
    if (con && con.b !== partner) {
      steps.push({ name: `${big.label} and ${con.b.label}`, ids: [big.id, con.b.id], rings: false,
        say: contrastSay(big, con) });
    }
  }

  let resizeBound = false;
  return {
    render() {
      if (!resizeBound) { resizeBound = true; document.fonts?.ready.then(() => { built = null; if (box.clientWidth) layout(); }); }
      layout(); fitPicks();
    },
    beats: () => steps.map(({ name, say }) => ({ name, say })),
    panel,
    beat(i, instant) {
      const s = steps[clamp(i, 0, steps.length - 1)];
      sel.clear(); s.ids.forEach(id => sel.add(id));
      rings = s.rings;
      apply(!!instant);
      fitPicks();
      ctx.setPanel(panel());
      return instant ? undefined : wait(SETTLE);
    },
  };
}
