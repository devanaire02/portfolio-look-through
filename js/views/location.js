// Taxes & location, part 2, Same holdings, placed differently. Today's accounts make one bar, each holding a block
// sized by its dollars; the same accounts at the same sizes make an illustrated bar below, and fine silk threads carry
// each holding's dollars from one to the other: gold where they are placed in another account, grey where they stay.
// Copper above today's bar and below the illustrated one is each holding's federal tax a year; inside a sheltered
// account, hatched, the foreign tax credit the holding gives up there.
//
// The placing is js/engine/location.js. The view follows the contract in js/views/threads.js, with ctx as part 1's
// (js/views/taxes.js), and two additions: panel() gives the panel for the step shown, which is the whole part's
// panel whenever the part is shown whole, and relayout() draws the picture again at a new size.
//
// An illustration at the rates shown, never a recommendation: the words stay neutral, and the published research
// range is context with this household's figure marked on it, never a target.
import { usd, kd, pct, esc } from '../format.js';
import { place, RESEARCH_RANGE } from '../engine/location.js';
import { BRACKETS } from '../rates.js';
import { taxesOf, holdingName } from './panel.js';
import { isSheltered, list, bigClass, ratesLine, leftOut, leftNotes } from './taxes.js';

const NS = 'http://www.w3.org/2000/svg';
const SETTLE = 760;
const RISE = [0, 1100, 1900, 1400, SETTLE];   // how long each step's motion takes, forward
const STEPS = 5;
const wait = ms => new Promise(r => setTimeout(r, ms));
const presenting = () => document.body.classList.contains('presenting');
const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

// ----- the picture's arithmetic: pure, so the tests can check it -----

export const TYPES = ['taxable', 'traditional', 'roth', 'hsa'];
const sum = a => a.reduce((t, v) => t + v, 0);
const costIn = (r, t) => (t === 'taxable' ? r.drag : r.ftc ?? 0);
const benefit = r => (r.drag == null ? -Infinity : r.drag - (r.ftc ?? 0));

// The blocks of both bars and the threads between them, in dollars along each bar. rows are taxes().rows, p is
// place(rows, accounts). Within an account type the blocks run in the order the engine fills shelter (most benefit
// first), so the threads cross as little as they can.
//   kinds     the account types held, in bar order
//   cap       dollars held by account type; start: where each type's segment begins, in dollars before gaps
//   today     [{ id, t, usd, at, tax }], one block per holding; ill the same, one per holding and account type
//   threads   [{ id, from, to, usd, a, b, kind }]: a and b where the dollars leave today's block and land in the
//             illustrated one; kind 'move' for another account type, 'stay' for the same
// tax is the block's yearly cost: its drag in a taxable account, the credit it gives up when sheltered; null with
// no figures.
export function layout(rows, accounts, p) {
  const types = new Map((accounts || []).map(a => [a.id, a.type]));
  const typeOf = r => { const t = types.get(r.acctId) ?? r.acctType; return TYPES.includes(t) ? t : 'taxable'; };
  const held = rows.filter(r => r.value > 0);
  const byId = new Map(held.map(r => [r.id, r]));
  const cap = Object.fromEntries(TYPES.map(t => [t, 0]));
  for (const r of held) cap[typeOf(r)] += r.value;
  const kinds = TYPES.filter(t => cap[t] > 0);
  const start = {};
  let run = 0;
  for (const t of kinds) { start[t] = run; run += cap[t]; }
  const rank = new Map([...held].sort((a, b) => benefit(b) - benefit(a) || b.value - a.value || (String(a.id) < String(b.id) ? -1 : 1))
    .map((r, i) => [r.id, i]));
  const moved = new Map((p.nothing ? [] : p.moves).map(m => [m.id, m.to]));
  const taxOf = (id, t, v) => { const r = byId.get(id); return r.drag == null ? null : v * costIn(r, t); };
  const bar = entries => {
    const out = [];
    for (const t of kinds) {
      let at = start[t];
      for (const e of entries.filter(x => x.t === t).sort((a, b) => rank.get(a.id) - rank.get(b.id))) {
        out.push({ ...e, at, tax: taxOf(e.id, t, e.usd) });
        at += e.usd;
      }
    }
    return out;
  };
  const today = bar(held.map(r => ({ id: r.id, t: typeOf(r), usd: r.value })));
  const ill = bar(held.flatMap(r => (moved.get(r.id) || [{ type: typeOf(r), usd: r.value }]).map(x => ({ id: r.id, t: x.type, usd: x.usd }))));
  const threads = [];
  for (const tb of today) {
    const parts = ill.filter(b => b.id === tb.id)
      .sort((a, b) => (a.t === tb.t ? -1 : b.t === tb.t ? 1 : TYPES.indexOf(a.t) - TYPES.indexOf(b.t)));
    let a = tb.at;
    for (const ib of parts) {
      threads.push({ id: tb.id, from: tb.t, to: ib.t, usd: ib.usd, a, b: ib.at, kind: ib.t === tb.t ? 'stay' : 'move' });
      a += ib.usd;
    }
  }
  return { kinds, cap, start, total: run, today, ill, threads };
}

// Why the picture is today's picture, if it is: the engine's reason, or, whatever the accounts, no tax figures for
// anything held (then there is no tax to show at all).
export function reasonOf(rows, p) {
  if (p.nothing && rows.every(r => !(r.value > 0) || r.drag == null)) return 'no-figures';
  return p.nothing;
}
export const NOTHING = {
  'no-sheltered': 'Every account here is taxable, so there is nowhere else to place these holdings.',
  'no-taxable': 'Every account here is sheltered from yearly tax, so placing the holdings differently changes nothing.',
  'nothing-moves': 'At the rates shown, placing these holdings differently changes their yearly tax by less than a dollar.',
  'no-figures': 'None of these holdings has tax figures yet, so there is nothing to place differently.',
};

// The engine's reason a holding stays, said of several at once.
const SEVERAL = {
  'No tax figures for this holding yet.': 'No tax figures for these holdings yet.',
  'Municipal income is generally tax-free, so it stays in the taxable account.': 'Municipal income is generally tax-free, so they stay in the taxable account.',
  'Municipal income is generally tax-free, so it is left where it is.': 'Municipal income is generally tax-free, so they are left where they are.',
};
export const reasonFor = (why, n) => (n > 1 ? SEVERAL[why] ?? why : why);
const NO_TAX = 'No tax figures for this holding yet.';

// What part 2's totals leave out, taxable and sheltered together: holdings with no tax figures yet, and debit or
// pending amounts. Part 1's leftNotes words it.
export function leftAll(t) {
  const L = leftOut(t), add = k => ({ count: L.taxable[k].count + L.sheltered[k].count, usd: L.taxable[k].usd + L.sheltered[k].usd });
  return { unknown: add('unknown'), debits: add('debits') };
}

// Basis points, read aloud: one decimal under ten, whole above, and a floor rather than a misleading zero.
export const bpsText = b => (b < 0.1 ? 'under 0.1' : b < 10 ? b.toFixed(1) : String(Math.round(b)));
// The same share as a percent for the gauge; under 0.1 basis points reads as under 0.001%, so the two agree.
export const shareText = f => (f < 0.00001 ? 'under 0.001%' : pct(f, 3));
// Where the household's illustrated figure sits against the published range: a fact, not a verdict.
export const rangeWord = f => (f < RESEARCH_RANGE.lo ? 'below' : f > RESEARCH_RANGE.hi ? 'above' : 'inside');

const PLACED = new WeakMap();
function placeOf(ctx) {
  const t = taxesOf(ctx);
  if (!PLACED.has(t)) PLACED.set(t, place(t.rows, ctx.h.accounts));
  return { t, p: PLACED.get(t) };
}

// ----- drawing -----

const svgEl = (tag, attrs, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  parent?.appendChild(e);
  return e;
};
const measure = (() => {
  let c = null;
  return (text, px, weight = 400, family = 'Archivo') => {
    c ||= document.createElement('canvas').getContext('2d');
    c.font = `${weight} ${px}px ${family}`;
    return c.measureText(text).width;
  };
})();
let made = 0;   // each picture's clip paths get their own ids (the print pages draw a second copy)

export function create(el, ctx) {
  const held = new Set(ctx.h.holdings.map(x => x.acct));
  const accts = ctx.h.accounts.filter(a => held.has(a.id));
  const shelter = accts.filter(isSheltered);
  const shelterWhere = shelter.length && shelter.length <= 3 ? `the ${list(shelter.map(a => a.name))}` : 'the sheltered accounts';
  const typeName = t => list(accts.filter(a => (TYPES.includes(a.type) ? a.type : 'taxable') === t).map(a => a.name))
    || { taxable: 'Taxable account', traditional: 'Traditional account', roth: 'Roth account', hsa: 'HSA' }[t];
  const sym = id => { const r = taxesOf(ctx).rows.find(x => x.id === id); return r?.sym || (r ? holdingName(r, ctx) : ''); };
  const uid = ++made;
  let step = STEPS - 1, fresh = true, root = null, pic = null, why = null, L = null, P = null, T = null;

  const figures = () => { ({ t: T, p: P } = placeOf(ctx)); why = reasonOf(T.rows, P); L = layout(T.rows, ctx.h.accounts, P); };
  const hasFtc = () => P.ftcToday >= 0.5 || P.ftcIllustrated >= 0.5;
  // what the totals leave out, as sentences; nothing when there are no totals at all
  const leftSay = () => (why === 'no-figures' ? [] : leftNotes(leftAll(T), true));
  const pnotes = () => leftSay().map(x => `<p class="pnote">${esc(x)}</p>`).join('');
  // a year's cost, tax and credit given up named apart
  const carry = (all, ftc) => (ftc >= 0.5 ? `${usd(all - ftc)} a year in federal tax and give up ${usd(ftc)} of foreign tax credit inside ${shelterWhere}`
    : `${usd(all)} a year in federal tax`);
  const bracketLine = () => {
    const c = ctx.bracket.choice, b = BRACKETS.find(x => x.key === c.br) || BRACKETS[0];
    return `At the ${b.key === 'top' ? 'top 37%' : `${b.key}%`} bracket, ${pct(c.qual, 0)} on qualified dividends and long-term gains, ${c.niit ? 'with' : 'without'} the 3.8% tax (set in part 1). ${ratesLine(ctx.rates)}.`;
  };

  // ----- the sheet -----
  function legend() {
    return `<div class="pkey" aria-hidden="true"><span><i class="blk"></i>Each holding’s dollars</span>
      <span><i class="go"></i>Dollars placed in another account</span><span><i class="gr"></i>Dollars that stay</span>
      <span><i class="cu"></i>Federal tax a year</span>${hasFtc() ? `<span><i class="cuo"></i>Foreign tax credit given up inside ${esc(shelterWhere)}</span>` : ''}</div>`;
  }
  function notes() {
    const out = [];
    if (!why && hasFtc()) {
      out.push(`<p class="n-ftc"><b>Foreign tax credit.</b> A taxable account can claim the foreign tax its funds pay; an IRA, Roth or HSA cannot. So today’s <span class="cu">${usd(P.today)}</span> counts <span class="cu">${usd(P.ftcToday)}</span> of credit given up inside them, and the illustration <span class="cu">${usd(P.ftcIllustrated)}</span>. Part 1’s ${usd(T.taxableUsd)} is the taxable account alone.</p>`);
    }
    // Holdings with no tax figures are left out of every total: counted with their dollars, as in part 1, and named.
    // With no figures at all there is no total, so they are simply named as staying.
    const unknown = why === 'no-figures' ? [] : P.fixed.filter(f => f.why === NO_TAX).map(f => sym(f.id));
    const fixed = P.fixed.filter(f => why === 'no-figures' || f.why !== NO_TAX);
    if (fixed.length) {
      const groups = new Map();
      for (const f of fixed) { if (!groups.has(f.why)) groups.set(f.why, []); groups.get(f.why).push(sym(f.id)); }
      out.push(`<p><b>${fixed.length === 1 ? 'Stays where it is.' : 'Stay where they are.'}</b> ${[...groups].map(([w, s]) => `${esc(list(s))}: ${esc(reasonFor(w, s.length))}`).join(' ')}</p>`);
    }
    const lo = leftSay();
    if (lo.length) {
      const stay = unknown.length ? ` ${esc(list(unknown))} ${unknown.length === 1 ? 'stays where it is' : 'stay where they are'}.` : '';
      out.push(`<p class="n-left"><b>Left out of the totals.</b> ${esc(lo.join(' '))}${stay}</p>`);
    }
    if (why === 'no-taxable' && P.ftcToday >= 0.5) {
      out.push(`<p><b>Credit given up a year, today.</b> <span class="cu">${usd(P.ftcToday)}</span> of foreign tax credit at the rates shown, inside ${esc(shelterWhere)}.</p>`);
    } else if (why && why !== 'no-figures' && P.today >= 0.5) {
      out.push(`<p><b>Tax a year, today.</b> <span class="cu">${usd(P.today - P.ftcToday)}</span> of federal tax${P.ftcToday >= 0.5 ? ` and <span class="cu">${usd(P.ftcToday)}</span> of foreign tax credit given up inside ${esc(shelterWhere)}` : ''}, at the rates shown.</p>`);
    }
    out.push(`<p class="rl">${esc(bracketLine())}</p>`);
    return out.join('');
  }

  function paint() {
    figures();
    const lead = why ? 'An illustration at the rates shown. Each account keeps its size.'
      : `With the same holdings placed differently, each account keeps its size and the holdings that gain the most from shelter fill ${shelterWhere} first. An illustration at the rates shown.`;
    el.innerHTML = `<div class="txp t2">
      <header><p class="kicker">Same holdings, placed differently</p><h2>Where a holding sits changes the tax it carries.</h2>
        <p class="lead">${esc(lead)}</p></header>
      ${why ? '' : legend()}
      ${why ? `<div class="nothing"><p>${esc(NOTHING[why])}<small>No saving is shown: the illustration is today’s picture.</small></p></div>`
        : `<div class="pic" role="img" aria-label="${esc(ariaOf())}"></div>`}
      <div class="p2foot">${why ? '' : `<div class="gauge"><h3>Against published research</h3><p class="g-l" aria-hidden="true"></p><svg role="img" aria-label="${esc(gaugeAria())}"></svg><p class="g-h" aria-hidden="true"></p></div>`}
        <div class="p2notes">${notes()}</div></div>
    </div>`;
    root = el.querySelector('.txp'); pic = el.querySelector('.pic');
    const g = el.querySelector('.gauge');
    if (g) drawGauge(g);
    draw();
  }

  const ariaOf = () => `Account bars, with each account at the same size: today the holdings carry ${carry(P.today, P.ftcToday)}; illustrated, ${carry(P.illustrated, P.ftcIllustrated)}.${leftSay().length ? ` ${leftSay().join(' ')}` : ''}`;
  const gaugeAria = () => `Published research finds about ${pct(RESEARCH_RANGE.lo, 2)} to ${pct(RESEARCH_RANGE.hi, 2)} a year; this household, illustrated, ${shareText(P.saved / L.total)} a year`;

  // The research range, with this household's illustrated figure marked on it. Heights are set in rem (Y), so the
  // gauge keeps its proportions at the print pages' smaller root size. Its two labels are HTML, above and below: each
  // has its left edge at f of the free width (margin f, pulled back by f of its own width), so it stays inside the
  // gauge whatever the share and the width, with nothing to measure.
  function drawGauge(box) {
    const svg = box.querySelector('svg');
    const f = L.total > 0 ? P.saved / L.total : 0, { lo, hi } = RESEARCH_RANGE, u = rem() / 16;
    const max = Math.max(0.0035, f * 1.15), X = v => `${(v / max * 100).toFixed(3)}%`, Y = v => (v * u).toFixed(1);
    const ticks = [0, 0.001, 0.002, 0.003].filter(v => v <= max);
    svg.innerHTML = `
      <defs><pattern id="loc-gh-${uid}" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="#f3e9d3"/><line x1="0" y1="0" x2="0" y2="5" stroke="#d8c39a" stroke-width="1"/></pattern></defs>
      <rect x="0" y="${Y(12)}" width="100%" height="1" fill="#cfc9bd"/>
      <rect x="${X(lo)}" y="${Y(4)}" width="${X(hi - lo)}" height="${Y(17)}" fill="url(#loc-gh-${uid})" stroke="#b98f42" stroke-width=".75"/>
      ${ticks.map(v => `<line x1="${X(v)}" x2="${X(v)}" y1="${Y(21)}" y2="${Y(26)}" stroke="#b5ad9f"/><text x="${X(v)}" y="${Y(40)}" text-anchor="${v === 0 ? 'start' : 'middle'}" class="g-t">${pct(v, 1)}</text>`).join('')}
      <line x1="${X(f)}" x2="${X(f)}" y1="0" y2="${Y(24)}" stroke="#80591a" stroke-width="2"/>
      <circle cx="${X(f)}" cy="${Y(12)}" r="${Y(4.5)}" fill="#80591a"/>`;
    const label = (cls, at, words) => { const e = box.querySelector(cls); e.style.setProperty('--at', at); e.textContent = words; };
    label('.g-l', X((lo + hi) / 2), `Published research: about ${pct(lo, 2)} to ${pct(hi, 2)} a year`);
    label('.g-h', X(f), `This household, illustrated: ${shareText(f)} a year`);
  }

  // The two bars, the threads, the copper and every label, laid out for the picture's box.
  function draw() {
    if (!pic || !pic.clientWidth || !pic.clientHeight) return;
    const W = pic.clientWidth, H = pic.clientHeight, r = rem();
    const narrow = W < 46 * r;
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: narrow ? 'nar' : null, 'aria-hidden': 'true' });
    pic.replaceChildren(svg);
    svgEl('defs', {}, svg).innerHTML = `<pattern id="loc-h-${uid}" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="#fffdf8"/><line x1="0" y1="0" x2="0" y2="4" stroke="#d9a47e" stroke-width="1.1"/></pattern>`;
    const { kinds, cap, start, total } = L;
    const gut = narrow ? 6.6 * r : Math.max(8.6 * r, Math.min(11 * r, W * 0.15));
    const x0 = gut, x1 = W - 2, gap = (narrow ? 0.5 : 0.7) * r;
    const span = x1 - x0 - gap * (kinds.length - 1), k = span / total;
    const idx = Object.fromEntries(kinds.map((t, i) => [t, i]));
    const X = (t, at) => x0 + idx[t] * gap + at * k;
    const both = H > 30 * r;   // a short picture names the accounts once, above
    const lab = 2.7 * r, clear = 1.6 * r;
    // the bars and copper give way before the threads do: the band between the bars keeps at least a third
    const room = H - 2 * clear - lab - (both ? lab : 0.3 * r), band = Math.max(4 * r, room / 3);
    let strip = Math.max(1.4 * r, Math.min(6 * r, H * 0.12)), bar = Math.max(2.2 * r, Math.min(5.2 * r, H * 0.1));
    if (2 * (strip + bar) > room - band) {
      const f = Math.max(0, room - band) / (2 * (strip + bar));
      strip = Math.max(1 * r, strip * f); bar = Math.max(1.8 * r, bar * f);
    }
    // A block too narrow for its ticker across carries it on its side, which takes a bar as tall as the name. The bar
    // takes that height from the copper strip when it can (up to a six-letter name), so a thin block keeps its name:
    // paper has no tooltips.
    const side = [...L.today, ...L.ill].map(b => ({ w: b.usd * k, name: sym(b.id) }))
      .filter(o => o.w >= 0.8 * r && o.w < measure(o.name, (narrow ? 0.72 : 0.8) * r, 600) + 10)
      .reduce((m, o) => Math.max(m, measure(o.name, 0.68 * r, 600) + 8), 0);
    const more = Math.max(0, Math.min(side, 3.4 * r) - bar), take = Math.min(more, Math.max(0, strip - 1 * r));
    bar += take; strip -= take;
    const tTop = lab + clear + strip, tBot = tTop + bar, iBot = H - (both ? lab : 0.3 * r) - clear - strip, iTop = iBot - bar;
    const maxTax = Math.max(1e-9, ...[...L.today, ...L.ill].map(b => b.tax ?? 0));
    // What a copper label keeps clear of, as boxes [left, top, right, bottom]: every copper strip, the account names,
    // the row titles, and the labels already placed. A text's box runs from its font's ascent to its descent.
    const keep = [], labels = [];
    const textBox = (x, base, w, fs) => [x, base - 0.95 * fs, x + w, base + 0.3 * fs];

    // the threads: stays underneath, moves on top; each draws itself downward through its own clip
    const cl = (cls, kind) => {
      const c = svgEl('clipPath', { id: `loc-${kind}-${uid}`, class: `cl ${cls}` }, svg);
      svgEl('rect', { x: 0, y: tBot - 1, width: W, height: iTop - tBot + 2 }, c);
    };
    cl('cl-st', 'st'); cl('cl-mv', 'mv');
    const silks = svgEl('g', { class: 'silks' }, svg);
    const spacing = Math.max(2.6, 0.19 * r), ym = (tBot + iTop) / 2;
    const paths = { stay: '', move: '' };
    for (const th of L.threads) {
      const w = th.usd * k, n = Math.max(1, Math.round(w / spacing));
      for (let i = 0; i < n; i++) {
        const f = (i + 0.5) / n, xa = (X(th.from, th.a) + f * w).toFixed(1), xb = (X(th.to, th.b) + f * w).toFixed(1);
        paths[th.kind] += `M${xa} ${tBot}C${xa} ${ym.toFixed(1)} ${xb} ${ym.toFixed(1)} ${xb} ${iTop}`;
      }
    }
    svgEl('path', { d: paths.stay || 'M0 0', class: 'silk stay', 'clip-path': `url(#loc-st-${uid})` }, silks);
    svgEl('path', { d: paths.move || 'M0 0', class: 'silk mv', 'clip-path': `url(#loc-mv-${uid})` }, silks);

    // a bar: its blocks, tickers and copper, then each account's outline
    const drawBar = (blocks, top, side) => {
      const g = svgEl('g', { class: side === 'today' ? 'bar-t' : 'ill' }, svg);
      for (const b of blocks) {
        const x = X(b.t, b.at), w = b.usd * k, name = sym(b.id), sheltered = b.t !== 'taxable';
        // a block whose dollars all stay is lighter than one whose dollars move
        const whole = side === 'today' ? !L.threads.some(th => th.id === b.id && th.kind === 'move') : L.threads.some(th => th.id === b.id && th.to === b.t && th.kind === 'stay');
        const rect = svgEl('rect', { x: x + 0.5, y: top, width: Math.max(0.5, w - 1), height: bar, class: `ab-blk${b.tax == null ? ' nf' : whole ? ' st' : ''}` }, g);
        const cost = b.tax == null ? 'no tax figures yet' : sheltered ? `${usd(b.tax)} of foreign tax credit given up a year` : `${usd(b.tax)} federal tax a year`;
        svgEl('title', {}, rect).textContent = `${name} · ${usd(b.usd)} in the ${typeName(b.t)} · ${cost}`;
        const fs = (narrow ? 0.72 : 0.8) * r, tw = measure(name, fs, 600);
        if (w >= tw + 10) svgEl('text', { x: x + w / 2, y: top + bar / 2 + fs * 0.35, 'text-anchor': 'middle', class: 'ab-tk' }, g).textContent = name;
        else if (w >= 0.8 * r && bar >= measure(name, 0.68 * r, 600) + 8) {
          svgEl('text', { x: 0, y: 0, 'text-anchor': 'middle', class: 'ab-tk sm', transform: `translate(${(x + w / 2 + 0.24 * r).toFixed(1)} ${(top + bar / 2).toFixed(1)}) rotate(-90)` }, g).textContent = name;
        }
        if (b.tax == null || b.tax < 0.5) continue;
        const h = Math.max(1.5, b.tax / maxTax * strip), up = side === 'today', y = up ? top - h - 2 : top + bar + 2, cw = Math.max(1, w - 4);
        svgEl('rect', { x: x + 2, y, width: cw, height: h, class: `${sheltered ? 'ab-ftc' : 'ab-tax'} ${up ? 'cu-t' : 'cu-i'}`, fill: sheltered ? `url(#loc-h-${uid})` : null,
          'data-id': b.id, 'data-tax': Math.round(b.tax) }, g);
        const own = [x + 2, y, x + 2 + cw, y + h];
        keep.push(own);
        if (!sheltered) labels.push({ g, up, id: b.id, cx: x + w / 2, top: y, bot: y + h, tax: b.tax, own });
      }
      for (const t of kinds) {
        const o = svgEl('rect', { x: X(t, start[t]), y: top, width: cap[t] * k, height: bar, class: `ab-acct${t === 'taxable' ? ' tx' : ''}` }, g);
        svgEl('title', {}, o).textContent = `${typeName(t)} · ${usd(cap[t])}`;
      }
    };
    drawBar(L.today, tTop, 'today');
    drawBar(L.ill, iTop, 'ill');

    // the account names, placed left to right; one that cannot fit beside its neighbours shortens, then gives way
    // (its block's tooltip still names it)
    const names = (y, below, cls) => {
      const g = svgEl('g', { class: cls }, svg);
      const fsN = 0.92 * r, fsV = 0.8 * r, pad = 0.9 * r;
      const opts = t => {
        const nm = typeName(t), full = t === 'taxable' ? `${usd(cap[t])}, taxed each year` : usd(cap[t]);
        return [[nm, full], [nm, kd(cap[t])], [nm, '']].map(([a, b]) => ({ a, b, w: Math.max(measure(a, fsN, 600), b ? measure(b, fsV) : 0) }));
      };
      let end = -Infinity;
      kinds.forEach((t, i) => {
        const sx = X(t, start[t]), last = i === kinds.length - 1 && kinds.length > 1;
        for (const o of opts(t)) {
          let lx = last ? Math.min(sx, x1 - o.w) : sx;
          if (lx < end + pad) lx = end + pad;
          if (lx + o.w > x1 + 0.5) continue;
          const y1 = below ? y + 1.1 * r : y - 1.45 * r, y2 = below ? y + 2.25 * r : y - 0.35 * r;
          svgEl('text', { x: lx, y: y1, class: `ab-an${t === 'taxable' ? ' tx' : ''}` }, g).textContent = o.a;
          if (o.b) svgEl('text', { x: lx, y: y2, class: 'ab-av' }, g).textContent = o.b;
          keep.push(textBox(lx, y1, o.w, fsN), ...(o.b ? [textBox(lx, y2, o.w, fsV)] : []));
          end = lx + o.w;
          return;
        }
      });
    };
    names(lab - 0.15 * r, false, 'nm-t');
    if (both) names(H - lab + 0.15 * r, true, 'ill');

    // the two rows' names and their tax a year, and the difference set between them
    const tall = bar >= 3.6 * r;
    const fsRow = (narrow ? 1.2 : 1.7) * r, fsRt = (narrow ? 1.05 : 1.25) * r;
    const rowTitle = (y, title, v, cls, valueCls) => {
      const g = svgEl('g', { class: cls }, svg), ty = tall ? y - 0.55 * r : y - 0.3 * r, vy = tall ? y + 0.95 * r : y + 1.3 * r;
      svgEl('text', { x: 0, y: ty, class: 'ab-row' }, g).textContent = title;
      const gv = svgEl('g', { class: valueCls }, g);
      svgEl('text', { x: 0, y: vy, class: 'ab-rt' }, gv).textContent = usd(v);
      if (tall) svgEl('text', { x: 0, y: y + 2.05 * r, class: 'ab-rs' }, gv).textContent = 'federal tax a year';
      keep.push(textBox(0, ty, measure(title, fsRow, 300, 'Newsreader'), fsRow), textBox(0, vy, measure(usd(v), fsRt, 300, 'Newsreader'), fsRt),
        ...(tall ? [textBox(0, y + 2.05 * r, measure('federal tax a year', 0.8 * r), 0.8 * r)] : []));
    };
    rowTitle(tTop + bar / 2, 'Today', P.today, 'row-t', 'tv-t');
    rowTitle(iTop + bar / 2, 'Illustrated', P.illustrated, 'ill', null);
    const sv = svgEl('g', { class: 'sv' }, svg), mid = (tBot + iTop) / 2;
    if (tall) {
      svgEl('text', { x: 0, y: mid - 0.1 * r, class: 'ab-mvl' }, sv).textContent = `${usd(P.saved)} less`;
      svgEl('text', { x: 0, y: mid + 1.05 * r, class: 'ab-rs' }, sv).textContent = 'a year, illustrated';
    } else svgEl('text', { x: 0, y: mid + 0.3 * r, class: 'ab-mvl' }, sv).textContent = `${usd(P.saved)} less a year`;

    // Each taxable block's dollars a year on its copper, the largest first, so the largest always has its place. A
    // label is centred on its block and may hang past the block's edges, even into the gutter at either end, as long
    // as it covers nothing in keep; if it would, it slides just clear of what it meets while still over its own
    // block. Failing that it sits a line further out with a short leader to its copper (centred, then slid); failing
    // both it is left off (the block's tooltip still says it).
    const fsL = 0.98 * r, padL = 0.15 * r, lift = 1.4 * fsL;   // a line out: clear of a neighbour's label on the first line
    const hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    const clearOf = (bx, own) => bx[1] >= 0 && bx[3] <= H && !keep.some(o => o !== own && hit(o, bx));
    for (const o of labels.sort((a, b) => b.tax - a.tax)) {
      const text = usd(o.tax), lw = measure(text, fsL, 300, 'Newsreader');
      const [cl, , cr] = o.own, over = Math.min(4, (cr - cl) / 2);
      const place = k => {
        const base = o.up ? o.top - 0.35 * r - k : o.bot + 1.05 * r + k;
        const box = lx => textBox(lx - padL, base, lw + 2 * padL, fsL);
        const tryAt = x0 => {
          const lx = Math.max(0, Math.min(x0, W - lw));
          if (lx > cr - over || lx + lw < cl + over) return null;   // no longer over its own block
          const bx = box(lx), mid = Math.max(Math.max(cl, lx) + 1, Math.min(o.cx, Math.min(cr, lx + lw) - 1));
          const lead = k ? (o.up ? [mid - 1, base + 0.2 * fsL, mid + 1, o.top - 1.5] : [mid - 1, o.bot + 1.5, mid + 1, base - 0.8 * fsL]) : null;
          return clearOf(bx, o.own) && (!lead || clearOf(lead, o.own)) ? { lx, base, box: bx, lead } : null;
        };
        const c = o.cx - lw / 2, first = tryAt(c);
        if (first) return first;
        for (const b of keep.filter(b => b !== o.own && hit(b, box(c)))) {
          const p = tryAt(b[2] + padL) || tryAt(b[0] - lw - padL);
          if (p) return p;
        }
        return null;
      };
      const p = place(0) || place(lift);
      if (!p) continue;
      const { lx, lead } = p;
      keep.push(p.box);
      if (lead) {
        keep.push(lead);
        const lxm = (lead[0] + lead[2]) / 2;
        svgEl('line', { x1: lxm, x2: lxm, y1: lead[1], y2: lead[3], class: `ab-ld${o.up ? ' tv-t' : ''}` }, o.g);
      }
      svgEl('text', { x: lx + lw / 2, y: p.base, 'text-anchor': 'middle', class: `ab-tv${o.up ? ' tv-t' : ''}`, 'data-id': o.id }, o.g).textContent = text;
    }
  }

  // ----- the panel, for the step shown -----
  const accountRows = () => L.kinds.map(t => `<div><dt>${esc(typeName(t))}${t === 'taxable' ? '<small>taxed each year</small>' : ''}</dt><dd>${usd(L.cap[t])}</dd></div>`).join('');
  const src = 'Each account keeps its size. An illustration at the rates shown, not a forecast; a conversation for your advisor team and CPA.';
  function panelAt(k) {
    if (why) {
      // a row only for a figure there is: never a bare $0 for holdings with no tax figures
      const row = why === 'no-figures' ? ''
        : why === 'no-taxable' ? (P.ftcToday >= 0.5 ? `<div class="c"><dt>Foreign tax credit given up a year<small>inside ${esc(shelterWhere)}</small></dt><dd>${usd(P.ftcToday)}</dd></div>` : '')
          : P.today >= 0.5 ? `<div class="c"><dt>Federal tax a year, today</dt><dd>${usd(P.today)}</dd></div>${P.ftcToday >= 0.5 ? `<div class="c"><dt>Of it, foreign tax credit given up<small>inside ${esc(shelterWhere)}</small></dt><dd>${usd(P.ftcToday)}</dd></div>` : ''}` : '';
      return `<p class="k">The same holdings, placed differently</p>
        <p class="say">${esc(NOTHING[why])}</p>
        ${row ? `<dl class="rows sep">${row}</dl>` : ''}
        ${pnotes()}
        <p class="src">An illustration at the rates shown. A conversation for your advisor team and CPA.</p>`;
    }
    if (k === 0) {
      const big = usd(L.total);
      return `<p class="k">Today’s accounts</p>
        <p class="big${bigClass(big)}">${big}</p>
        <p class="say">held across ${L.kinds.length === 1 ? 'one kind of account' : `${L.kinds.length} kinds of account`}; each keeps its size in the illustration</p>
        <dl class="rows sep">${accountRows()}</dl>
        <p class="src">${esc(ratesLine(ctx.rates))}. Federal only; no state tax.</p>`;
    }
    if (k < STEPS - 1) {
      const big = usd(P.today);
      return `<p class="k">Federal tax a year, today</p>
        <p class="big cu${bigClass(big)}">${big}</p>
        <p class="say">on what the holdings pay out, where they sit today, at the rates shown</p>
        ${P.ftcToday >= 0.5 ? `<dl class="rows sep"><div class="c"><dt>Of it, foreign tax credit given up<small>inside ${esc(shelterWhere)}</small></dt><dd>${usd(P.ftcToday)}</dd></div></dl>` : ''}
        ${pnotes()}
        <p class="src">${esc(src)}</p>`;
    }
    const f = P.saved / L.total, big = usd(P.saved), lo = RESEARCH_RANGE.lo * 1e4, hi = RESEARCH_RANGE.hi * 1e4;
    return `<p class="k">Illustrated, a year</p>
      <p class="big${bigClass(big)}">${big}<span class="unit">less federal tax on distributions</span></p>
      <p class="say"><b>${bpsText(P.savedBps)}</b> basis points of the household’s ${usd(L.total)}</p>
      <p class="range">That is ${rangeWord(f)} the range published research finds, about <b>${pct(RESEARCH_RANGE.lo, 2)}</b> to <b>${pct(RESEARCH_RANGE.hi, 2)}</b> a year (${lo} to ${hi} basis points).</p>
      <div class="pair sep"><p>Today<b>${usd(P.today)}</b></p><p>Illustrated<b>${usd(P.illustrated)}</b></p></div>
      ${hasFtc() ? `<dl class="rows">
        <div class="c"><dt>Foreign tax credit given up, today<small>inside ${esc(shelterWhere)}</small></dt><dd>${usd(P.ftcToday)}</dd></div>
        <div class="c"><dt>Foreign tax credit given up, illustrated</dt><dd>${usd(P.ftcIllustrated)}</dd></div></dl>` : ''}
      ${pnotes()}
      <p class="src">${esc(src)}</p>`;
  }

  // ----- the steps -----
  function steps() {
    figures();
    if (why) {
      const today = why === 'no-figures' ? ''
        : why === 'no-taxable' ? (P.ftcToday >= 0.5 ? ` Inside ${shelterWhere}, ${usd(P.ftcToday)} of foreign tax credit is given up a year at the rates shown.` : '')
          : P.today >= 0.5 ? ` Today the holdings carry ${carry(P.today, P.ftcToday)} at the rates shown.` : '';
      const lo = leftSay();
      return [{ name: 'Same holdings, placed differently', say: `${NOTHING[why]}${today}${lo.length ? ` ${lo.join(' ')}` : ''} No saving is shown.` }];
    }
    const sizes = list(L.kinds.map(t => `the ${typeName(t)}, ${usd(L.cap[t])}${t === 'taxable' ? ', taxed each year' : ''}`));
    const lo = leftSay(), left = lo.length ? ` ${lo.join(' ')}` : '';
    const copper = P.ftcToday >= 0.5
      ? `The copper above each holding is what it costs a year where it sits today: solid for federal tax in the ${typeName('taxable')}, hatched for foreign tax credit given up inside ${shelterWhere}. In all, ${usd(P.today - P.ftcToday)} of federal tax and ${usd(P.ftcToday)} of credit given up at the rates shown.`
      : `The copper above each holding is its federal tax a year where it sits today: ${usd(P.today)} in all at the rates shown.`;
    const where = rangeWord(P.saved / L.total);
    return [
      { name: 'Today’s accounts', say: `Today’s accounts, each drawn at its size: ${sizes}. Each block is one holding, sized by its dollars.` },
      { name: 'Today’s federal tax', say: `${copper}${left}` },
      { name: 'Where the dollars go', say: 'With the same holdings placed differently, the threads carry each holding’s dollars to its illustrated place: gold where they are placed in another account, grey where they stay.' },
      { name: 'The illustration', say: `Each account keeps its size. Illustrated, the same holdings carry ${carry(P.illustrated, P.ftcIllustrated)} at the rates shown.` },
      { name: 'The saving', say: `That is ${usd(P.saved)} less a year, ${bpsText(P.savedBps)} basis points of the household’s ${usd(L.total)}: ${where} the range published research finds, about ${pct(RESEARCH_RANGE.lo, 2)} to ${pct(RESEARCH_RANGE.hi, 2)} a year. An illustration, not a forecast; a conversation for your advisor team and CPA.` },
    ];
  }

  const snap = fn => { root.classList.add('snap'); fn(); void root.offsetHeight; root.classList.remove('snap'); };
  // Step k on the sheet: k1 today's copper, k2 the threads, k3 the illustrated bar, k4 the saving and the gauge.
  function apply(k, now) {
    if (!root) return;
    const set = () => { for (let i = 1; i < STEPS; i++) root.classList.toggle(`k${i}`, k >= i); };
    if (now) snap(set); else set();
  }
  // In Present, a picture taller than the sheet brings the part of it the step is about into view.
  function bringIntoView(k, now) {
    if (el.scrollHeight <= el.clientHeight + 1) return;
    const behavior = now ? 'auto' : 'smooth';
    if (k === 0) { el.scrollTo({ top: 0, behavior }); return; }
    const target = k >= STEPS - 1 ? el.querySelector('.p2foot') : pic;
    target?.scrollIntoView({ block: 'nearest', behavior });
  }

  // The fonts measure the labels; once they are in, the picture is drawn again with their true widths.
  document.fonts?.ready.then(() => { if (pic?.isConnected && pic.clientWidth) draw(); });

  paint();
  return {
    destroy() { root = null; pic = null; },
    render() { const top = el.scrollTop; paint(); apply(step, true); el.scrollTop = top; fresh = true; },
    relayout() { if (pic) draw(); },
    beats: () => steps().map(({ name, say }) => ({ name, say })),
    panel: () => { figures(); return panelAt(why ? 0 : step); },
    beat(i, instant) {
      const pres = presenting(), last = steps().length - 1;
      const k = why || !pres ? STEPS - 1 : Math.max(0, Math.min(last, i));
      const jump = instant || reduced() || fresh || !pres, from = step;
      const before = panelAt(from);
      fresh = false; step = k;
      apply(k, jump);
      if (pres) bringIntoView(k, jump);
      const now = panelAt(k);
      if (instant || now !== before) ctx.setPanel(now);
      if (instant || reduced()) return undefined;
      return wait(jump || k <= from ? SETTLE : RISE[k]);
    },
  };
}
