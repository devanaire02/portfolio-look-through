// Taxes & location, part 3, If sold today: for each taxable holding with a cost basis, its gain, the illustrated
// federal tax on a sale today at the rates chosen, and how many years of its own yearly tax drag that tax equals.
// The tab shows this part only when a taxable holding has a basis (applies). Purchase dates are not recorded, so a
// holding counts as long-term until its switch says short-term; the switch is kept on the holding (x.term), so a
// saved client file carries it. Follows the view contract in js/views/threads.js, with ctx as for part 1
// (js/views/taxes.js). An illustration at the rates shown, never a recommendation.
import { usd, kd, pct, esc } from '../format.js';
import { basis, isCollectible, collectibleRate } from '../engine/taxes.js';
import { taxesOf, holdingName, word } from './panel.js';
import { isSheltered, bigClass, plural } from './taxes.js';
import { fitRows } from '../fit.js';

const DRAW_MS = 1100, SETTLE = 760;
const wait = ms => new Promise(r => setTimeout(r, ms));
const presenting = () => document.body.classList.contains('presenting');
const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const gainsOf = ctx => basis(taxesOf(ctx).rows, ctx.h, ctx.rates, ctx.bracket.opts);
export const applies = ctx => gainsOf(ctx).length > 0;

// The rates behind the table, in a sentence: long-term, then short-term. A long-term gain on a precious-metal trust
// is taxed as a collectible, so when any row is one, its rate is given too. gs are basis() results, rowOf finds a
// taxes() row by id, o the bracket's options.
export function rateNote(gs, rowOf, rates, o) {
  const n = o.niit ? rates.niit : 0;
  const metals = gs.some(g => g.term === 'long' && isCollectible(rowOf(g.id)))
    ? ` (${pct(collectibleRate(rates, o), 1)} on a gold, silver, platinum or palladium trust, which is taxed as a collectible)` : '';
  return `Long-term gains are taxed at ${pct(o.qual + n, 1)}${metals} and short-term at ${pct(o.ord + n, 1)} at the rates shown.`;
}

export function create(el, ctx) {
  const byId = new Map(ctx.h.holdings.map(x => [x.id, x]));
  const rowOf = id => taxesOf(ctx).rows.find(r => r.id === id);
  const taxableHeld = () => {
    const accts = new Map(ctx.h.accounts.map(a => [a.id, a]));
    return ctx.h.holdings.filter(x => x.value > 0 && !isSheltered(accts.get(x.acct))).length;
  };
  let drawn = null, root = null;

  const totals = gs => ({ tax: gs.reduce((t, g) => t + g.taxIfSold, 0), gains: gs.reduce((t, g) => t + Math.max(0, g.gain), 0) });
  const yearsHtml = g => {
    if (!(g.gain > 0)) return '<span class="no">No gain to tax</span>';
    if (g.years == null) return '<span class="no">No yearly tax drag to compare</span>';
    if (g.years < 1) return 'under 1<small>year</small>';
    const y = Math.round(g.years);
    return `${y}<small>${y === 1 ? 'year' : 'years'}</small>`;
  };

  function rowHtml(g, max) {
    const x = byId.get(g.id), r = rowOf(g.id), cost = x.basis, value = r.value;
    const sym = esc(r.sym || holdingName(r, ctx)), name = esc(holdingName(r, ctx));
    const wb = Math.min(cost, value) / max * 100, wg = Math.max(0, g.gain) / max * 100, wt = g.gain > 0 ? g.taxIfSold / g.gain * 100 : 0;
    const over = g.gain < 0 ? 'a loss' : cost > 0 ? `${pct(g.gain / cost, 0)} over cost` : 'all of it gain';
    return `<tr data-id="${esc(g.id)}">
      <td class="ho"><b>${sym}</b>${r.sym ? `<span>${name}</span>` : ''}</td>
      <td class="vb"><div class="vbar" title="${esc(`${r.sym || holdingName(r, ctx)}: cost ${usd(cost)}, value ${usd(value)}`)}"><i class="bs" style="width:${wb.toFixed(2)}%"></i><i class="gn" style="width:${wg.toFixed(2)}%"><u style="width:${wt.toFixed(2)}%"></u></i></div>
        <div class="vcap" style="--w:${(wb + wg).toFixed(2)}%"><span>Cost ${kd(cost)}</span><span>Value ${kd(value)}</span></div></td>
      <td class="gn r">${usd(g.gain)}<small>${over}</small></td>
      <td class="term"><div class="seg sm" role="group" aria-label="Holding period for ${sym}"><button type="button" data-term="long" aria-pressed="${g.term === 'long'}">Long<span class="lt">-term</span></button><button type="button" data-term="short" aria-pressed="${g.term === 'short'}">Short<span class="lt">-term</span></button></div></td>
      <td class="tx r">${usd(g.taxIfSold)}<small>at ${pct(g.rate, 1)}</small></td>
      <td class="yy r">${yearsHtml(g)}</td></tr>`;
  }

  function paint() {
    const gs = gainsOf(ctx).sort((a, b) => b.gain - a.gain), { gains } = totals(gs), o = ctx.bracket.opts;
    const all = gs.length >= taxableHeld(), who = all ? 'The taxable holdings' : 'The taxable holdings with a cost basis';
    const max = Math.max(1, ...gs.map(g => Math.max(byId.get(g.id).basis, rowOf(g.id).value)));
    el.innerHTML = `<div class="txp t3">
      <header><p class="kicker">If sold today</p><h2>${gains > 0 ? `${who} carry <b>${usd(gains)}</b> of gains.` : `${who} show no gain over their cost.`}</h2>
        <p class="lead">Cost basis as entered for the taxable account. The illustrated federal tax on a sale today sits beside each holding’s own yearly tax drag. A conversation for your advisor team and CPA.</p></header>
      <section class="blk p3">
        <table class="st3">
          <thead><tr><th>Holding</th><th>Cost and gain</th><th class="r">Gain</th><th>Holding period</th><th class="r">Illustrated tax on a sale</th><th class="r">About this many years<br>of its yearly tax drag</th></tr></thead>
          <tbody>${gs.map(g => rowHtml(g, max)).join('')}<tr class="more" hidden><td colspan="2"></td><td class="gn r"></td><td></td><td class="tx r"></td><td></td></tr></tbody></table>
      </section>
      <div class="p3key"><span><i class="bs"></i>Cost basis</span><span><i class="gn"></i>Gain</span><span><i class="cu"></i>Illustrated federal tax on the gain</span></div>
      <p class="p3note">Purchase dates aren’t recorded here, so each gain counts as long-term unless switched. ${esc(rateNote(gs, rowOf, ctx.rates, o))} The years compare the tax on a sale with the holding’s own tax drag from part 1; they are not a forecast.</p>
    </div>`;
    root = el.querySelector('.txp'); drawn = null;
  }

  function panel() {
    const gs = gainsOf(ctx), { tax, gains } = totals(gs), k = gs.length, all = k >= taxableHeld();
    const what = k === 1 ? (all ? 'the taxable holding' : 'the one taxable holding with a cost basis')
      : all ? `all ${word(k)} taxable holdings` : `the ${word(k)} taxable holdings with a cost basis`;
    const rates = [...new Set(gs.filter(g => g.gain > 0).map(g => g.rate))], allLong = gs.every(g => g.term === 'long');
    const big = usd(tax);
    const byYears = [...gs].sort((a, b) => (b.gain > 0 ? b.years ?? -1 : -2) - (a.gain > 0 ? a.years ?? -1 : -2));
    return `
    <p class="k">Illustrated federal tax on a sale today, ${esc(what)}</p>
    <p class="big cu${bigClass(big)}">${big}</p>
    <p class="say">on <b>${usd(gains)}</b> of gains${allLong && rates.length === 1 ? `, all long-term at <span class="cu">${pct(rates[0], 1)}</span>` : ''}</p>
    <h3>Years of each holding’s yearly tax drag</h3>
    <dl class="rows give">${byYears.map(g => {
      const r = rowOf(g.id), y = !(g.gain > 0) || g.years == null ? '—' : g.years < 1 ? 'under 1' : `about ${Math.round(g.years)}`;
      return `<div><dt>${esc(r.sym || holdingName(r, ctx))}</dt><dd>${y}</dd></div>`;
    }).join('')}</dl>
    <p class="src">Cost basis as entered. A holding counts as long-term unless switched. An illustration at the rates shown; a conversation for your advisor team and CPA.</p>`;
  }

  const steps = () => {
    const { tax, gains } = totals(gainsOf(ctx));
    return [{ name: 'If sold today', say: gains > 0
      ? `The illustrated federal tax on a sale today is ${usd(tax)}, on ${usd(gains)} of gains, at the rates shown. A conversation for your advisor team and CPA.`
      : 'The taxable holdings with a cost basis show no gain over their cost, so there is no tax on a sale to illustrate.' }];
  };

  const snap = fn => { root.classList.add('snap'); fn(); void root.offsetHeight; root.classList.remove('snap'); };
  const setDrawn = on => { root.querySelector('.p3').classList.toggle('drawn', on); drawn = on; };
  // In Present, a table too long for the sheet gives up the smallest gains and adds them up in one line.
  function fit() {
    const of = new Map(gainsOf(ctx).map(g => [g.id, g])), more = root.querySelector('tr.more');
    fitRows({ view: el, more, rows: [...root.querySelectorAll('tbody tr[data-id]')].reverse(), say: gone => {
      const gs = gone.map(x => of.get(x.dataset.id)).filter(Boolean), sum = k => gs.reduce((t, g) => t + g[k], 0);
      more.cells[0].textContent = plural(gone.length, 'more holding');
      more.cells[1].textContent = usd(sum('gain')); more.cells[3].textContent = usd(sum('taxIfSold'));
    } });
  }
  function apply(instant) {
    fit();
    if (drawn) return false;
    if (instant || reduced() || !presenting()) { snap(() => setDrawn(true)); return false; }
    snap(() => setDrawn(false));
    requestAnimationFrame(() => requestAnimationFrame(() => setDrawn(true)));
    return true;
  }

  // The holding-period switch: kept on the holding, so the saved client file carries it.
  el.addEventListener('click', e => {
    const b = e.target.closest('button[data-term]');
    if (!b || presenting() || b.getAttribute('aria-pressed') === 'true') return;
    const id = b.closest('tr')?.dataset.id, x = byId.get(id), term = b.dataset.term === 'short' ? 'short' : 'long';
    if (!x) return;
    x.term = term;
    ctx.setTerm?.(id, term);
    const had = el.contains(document.activeElement), top = el.scrollTop;
    paint(); apply(true); el.scrollTop = top;
    if (had) el.querySelector(`tr[data-id="${CSS.escape(id)}"] button[data-term="${term}"]`)?.focus({ preventScroll: true });
    ctx.setPanel(panel(), true);
  });

  paint();
  return {
    destroy() {},
    render() { const top = el.scrollTop; paint(); apply(true); el.scrollTop = top; },
    relayout: fit,
    beats: () => steps(),
    panel,
    beat(i, instant) {
      if (presenting()) { drawn = false; el.scrollTop = 0; }
      const drawing = apply(instant);
      ctx.setPanel(panel());
      return instant || reduced() ? undefined : wait(drawing ? DRAW_MS + 200 : SETTLE);
    },
  };
}
