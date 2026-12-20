// Part 2, Where funds overlap: the pairs of funds that hold the most in common, then the largest companies
// with a dot under every fund each comes through. Follows the view contract in js/views/threads.js.
// A fund here is a series: VTSAX and VTI are one column, "VTSAX · VTI", with their dollars added.
// With fewer than two stock funds nothing overlaps, and the part says so (its Present steps are skipped).
import { kd, pct, usd, esc } from '../format.js';
import { pairs, shared, grid, dotRem } from '../engine/overlap.js';
import { homePanel, nice, count, SHARES_NONE } from './panel.js';

// What Part 2 says about its most alike pair. When even that pair shares almost nothing (it rounds to 0%),
// the part says the funds hold different companies instead of claiming an overlap.
export function overlapWords(twin) {
  const names = `${twin.a.label} and ${twin.b.label}`;
  if (twin.v < SHARES_NONE) {
    const none = twin.v > 0 ? 'almost none' : 'none';
    return { apart: true, heading: 'Funds that hold <i>different companies</i>',
      lead: 'These funds hold different companies, so they add little to each other.',
      step: `${names} hold different companies: ${none} of what they hold is the same.`,
      panel: `${esc(names)} hold <b>different companies</b>: ${none} of their weight is in the same ones.` };
  }
  return { apart: false, heading: 'Where the funds <i>hold the same companies</i>',
    lead: 'Different funds, much of the same stock underneath.',
    step: `${names} are different funds, but ${pct(twin.v, 0)} of what they hold is the same.`,
    panel: `${esc(names)} hold the <b>same companies</b> for ${pct(twin.v, 0)} of their weight.` };
}

const SETTLE = 760;   // a little longer than the block's fade
const wait = ms => new Promise(r => setTimeout(r, ms));

export function create(el, ctx) {
  const { lt, groups } = ctx;
  const ok = groups.length >= 2;

  if (!ok) {
    const one = groups.length === 1;
    el.innerHTML = `
      <div class="vb2 empty">
        <header><h2>${one ? 'One stock fund,' : 'No stock funds,'} <i>so nothing overlaps</i></h2>
        <p class="lead">${one
    ? `${esc(groups[0].label)} is the only fund in the household that is mostly stock, so there is no second fund for it to share companies with.`
    : 'None of the holdings is a fund that is mostly stock, so there are no funds to compare.'}</p></header>
      </div>`;
    return {
      render() {},
      beats: () => [],
      beat() { ctx.setPanel(homePanel(ctx)); },
      panel: () => homePanel(ctx),
    };
  }

  const top = pairs(groups), twin = top[0], words = overlapWords(twin), sh = shared(lt, groups), G = grid(lt, groups);
  const cards = top.slice(0, 4).map(p =>
    `<div class="ovc"><b>${pct(p.v, 0)}</b><span>${esc(p.a.label)} and ${esc(p.b.label)}</span><i><s style="width:${Math.max(0, Math.min(1, p.v)) * 100}%"></s></i></div>`).join('');
  const vmax = Math.max(0, ...G.rows.flatMap(r => r.cells));
  const dot = v => (v > 0 ? `<td class="dt"><i style="--d:${dotRem(v, vmax).toFixed(3)}rem" title="${esc(usd(v))}"></i></td>` : '<td class="dt"></td>');
  const heads = G.cols.map(g => `<th class="dt" title="${esc(g.label)}">${esc(g.label)}</th>`).join('');
  const body = G.rows.map((r, i) => {
    const c = r.company, nm = nice(c.n, c.t), n = groups.filter(g => g.pos.has(c.k)).length;
    return `<tr><td class="rk">${i + 1}</td><td class="co"><span title="${esc(nm)}">${esc(nm)}</span></td>`
      + `<td class="usd">${kd(c.usd)}${lt.total > 0 ? `<small>${pct(c.usd / lt.total)}</small>` : ''}</td>${r.cells.map(dot).join('')}<td class="nf">${n}</td></tr>`;
  }).join('');
  const classes = groups.some(g => g.tickers.length > 1);
  el.innerHTML = `
    <div class="vb2">
      <header><h2>${words.heading}</h2>
        <p class="lead">${esc(words.lead)}</p></header>
      <section class="blk" data-b="0"><h3>How much the funds hold in common<span>share of their weight the two hold in common</span></h3><div class="ovs">${cards}</div>
        ${classes ? '<p class="note">Share classes of one fund count as one fund, shown together, such as VTSAX · VTI.</p>' : ''}</section>
      <section class="blk own" data-b="1"><h3>The largest companies, and every fund each comes through<span>a dot for each fund, sized by the dollars it puts there</span></h3>
        <table><thead><tr><th></th><th>Company</th><th class="r">Household</th>${heads}<th class="r">Funds</th></tr></thead><tbody>${body}</tbody></table></section>
    </div>`;
  const blocks = [...el.querySelectorAll('.blk')];

  const most = G.rows.map(r => ({ c: r.company, n: groups.filter(g => g.pos.has(r.company.k)).length })).sort((a, b) => b.n - a.n || b.c.usd - a.c.usd)[0];
  const steps = [
    { name: 'Overlap', say: words.step },
    { name: 'Fund by fund', say: most && most.n >= 2
      ? `Every dot is a fund that holds the company. ${nice(most.c.n, most.c.t)} sits in ${most.n} of the household's funds.`
      : 'Every dot is a fund that holds the company, sized by the dollars it puts there.' },
  ];

  const panel = () => {
    const share = lt.stockUsd > 0 && sh ? sh.usd / lt.stockUsd : null;
    return `
    <p class="k">${words.apart ? 'The two funds with the most in common' : 'The two funds that overlap most'}</p>
    <p class="big">${pct(twin.v, 0)}</p>
    <p class="say">${words.panel}</p>
    <h3>Companies that come through ${count(sh.k)} or more funds</h3>
    <dl class="rows">
      <div class="g"><dt>How many</dt><dd>${sh.count ? count(sh.count) : 'none'}</dd></div>
      ${sh.count ? `<div><dt>Their value</dt><dd>${usd(sh.usd)}</dd></div><div><dt>Share of the household's stocks</dt><dd>${pct(share)}</dd></div>` : ''}
    </dl>
    <p class="src">Counted over the companies the household owns. Overlap is the share of weight both funds hold in the same companies.</p>`;
  };

  // Show only the grid rows that fit whole. The section's own bottom is a fixed edge; while presenting, the
  // visible edge of the part is one too (the step keys do not scroll). At least the top row always shows.
  const KEEP = 1;
  function trim() {
    if (!el.isConnected) { watch.disconnect(); return; }   // the view was dropped: stop watching
    const sec = el.querySelector('.own'), rows = [...sec.querySelectorAll('tbody tr')];
    rows.forEach(r => { r.hidden = false; });
    if (!sec.getBoundingClientRect().height) return;   // not on screen
    const presenting = document.body.classList.contains('presenting');
    if (presenting) el.scrollTop = 0;
    const bottom = Math.min(sec.getBoundingClientRect().bottom, presenting ? el.getBoundingClientRect().bottom : Infinity);
    rows.forEach((r, i) => { if (i >= KEEP && r.getBoundingClientRect().bottom > bottom + 1) r.hidden = true; });
  }
  // Present starting or stopping changes the sheet's size and the rule; fonts change row heights.
  const watch = new MutationObserver(trim);
  watch.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  document.fonts?.ready.then(trim);

  return {
    destroy: () => watch.disconnect(),
    render: trim,
    beats: () => steps.map(({ name, say }) => ({ name, say })),
    panel,
    beat(i, instant) {
      const k = Math.max(0, Math.min(steps.length - 1, i));
      blocks.forEach(b => {
        if (instant) b.style.transition = 'none';
        b.classList.toggle('wait', +b.dataset.b > k);
        if (instant) { void b.offsetHeight; b.style.transition = ''; }
      });
      el.querySelector('.vb2').classList.toggle('grid-only', k === 1);
      trim();
      ctx.setPanel(panel());
      return instant ? undefined : wait(SETTLE);
    },
  };
}
