// The Costs tab: what the funds cost each year, fund by fund, and what that adds up to over 10, 20 and 30 years.
// Follows the view contract in js/views/threads.js, with one more thing in ctx: setGrowth(g), called when the
// stepper moves, so the household (and a saved client file) carries the rate that is shown.
//
// Unknown is never zero: a holding with no fee data is grey, says why, and is left out of the average. A stock,
// cash or a plain bond has no fund cost, so it shows a true 0.00%.
// In Present the table and the bars wait for their step, the bars draw on "Over time", and the last step marks
// the three holdings that cost the most. Outside Present everything is shown and nothing is marked or greyed.
import { usd, pct, date, esc, safeUrl } from '../format.js';
import { costOverTime } from '../engine/costs.js';
import { costsOf, holdingName, count } from './panel.js';
import { fitRows, fadeIn } from '../fit.js';

export const GROWTH = { min: 0, max: 0.1, step: 0.005, start: 0.05, key: 'lt:growth' };
const PAID = '#171717', LOST = '#b0a898';   // dollars paid; the growth those dollars gave up
const DRAW_MS = 1500, SETTLE = 760;
const wait = ms => new Promise(r => setTimeout(r, ms));
const presenting = () => document.body.classList.contains('presenting');
const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// ----- the growth rate -----

const inRange = v => Number.isFinite(v) && v >= GROWTH.min && v <= GROWTH.max;
// One step up (+1) or down (-1), kept on the half-point grid and inside 0% to 10%.
export function stepGrowth(g, d) {
  const n = Math.max(0, Math.min(Math.round(GROWTH.max / GROWTH.step), Math.round(g / GROWTH.step) + d));
  return Math.round(n * GROWTH.step * 1000) / 1000;
}
// What was saved if it is a number in range, else the household's own setting, else 5%.
export function readGrowth(saved, fallback) {
  if (saved != null && saved !== '' && inRange(Number(saved))) return stepGrowth(Number(saved), 0);
  return inRange(fallback) ? stepGrowth(fallback, 0) : GROWTH.start;
}
// Storage may be blocked; the stepper then works for the visit and remembers nothing.
const store = {
  get() { try { return globalThis.localStorage.getItem(GROWTH.key); } catch { return null; } },
  set(v) { try { globalThis.localStorage.setItem(GROWTH.key, String(v)); } catch { /* blocked */ } },
};

// ----- what a row says -----

const has = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
// The notes under a holding, in the words the page uses for them.
export function rowNotes(r) {
  if (r.value < 0) return ['Not counted: a negative balance'];
  if (r.net === null) return r.why ? [r.why] : [];
  const out = [];
  if (has(r.gross) && r.waiverEnd && date(r.waiverEnd)) out.push(`Waiver ends ${date(r.waiverEnd)} (gross ${pct(r.gross, 2)})`);
  if (has(r.front)) out.push(`One-time sales charge up to ${pct(r.front, 2)}`);
  if (has(r.deferred)) out.push(`Sales charge on an early sale up to ${pct(r.deferred, 2)}`);
  if (has(r.ib)) out.push(`Includes ${pct(r.ib, 2)} interest on borrowings`);
  if (has(r.af)) out.push(`Includes ${pct(r.af, 2)} from the funds it holds`);
  return out;
}
const source = r => {
  const u = r.net === null ? null : safeUrl(r.url);
  return u ? `<a href="${esc(u)}" target="_blank" rel="noopener">Fee source${date(r.d) ? `, ${esc(date(r.d))}` : ''}</a>` : '';
};

const plural = (n, one, many = one + 's') => `${count(n)} ${n === 1 ? one : many}`;
const bigClass = s => (s.length <= 7 ? '' : s.length <= 9 ? ' sm' : ' xs');
const NO_DATA = 'There is no fee data for these holdings yet, so there is no yearly cost to show.';

export function create(el, ctx) {
  const cs = costsOf(ctx);
  const known = cs.yearly !== null;
  const acctOf = new Map(ctx.h.holdings.map(x => [x.id, x.acct]));
  const nameOf = r => holdingName(r, ctx);
  let g = readGrowth(store.get(), ctx.h.settings?.growth);
  if (g !== ctx.h.settings?.growth) ctx.setGrowth?.(g);

  // The three holdings that cost the most a year.
  const top = cs.rows.filter(r => r.yearly > 0).sort((a, b) => b.yearly - a.yearly).slice(0, 3);
  const topIds = new Set(top.map(r => r.id));
  const over = known && cs.ratio > 0;

  // ----- the table -----
  const rowHtml = r => {
    const notes = rowNotes(r), link = source(r), unk = r.net === null && r.value >= 0;
    const small = notes.length || link ? `<small class="nt">${notes.map(esc).join('; ')}${notes.length && link ? '; ' : ''}${link}</small>` : '';
    return `<tr class="cr${unk ? ' unk' : ''}${r.value < 0 ? ' neg' : ''}" data-id="${esc(r.id)}">
      <td class="hc"><b>${esc(r.sym || '')}</b><span>${esc(nameOf(r))}</span>${small}</td>
      <td class="cv">${usd(r.value)}</td>
      <td class="cn">${r.value < 0 ? '—' : r.net === null ? 'unknown' : pct(r.net, 2)}</td>
      <td class="cy">${r.net === null ? '—' : usd(r.yearly)}</td></tr>`;
  };
  const groups = ctx.h.accounts.map(a => ({ name: a.name, rows: cs.rows.filter(r => acctOf.get(r.id) === a.id) }));
  const placed = new Set(groups.flatMap(x => x.rows.map(r => r.id)));
  const rest = cs.rows.filter(r => !placed.has(r.id));
  if (rest.length) groups.push({ name: 'Other holdings', rows: rest });
  const body = groups.filter(x => x.rows.length).map(x => {
    const counted = x.rows.filter(r => r.net !== null && r.value >= 0);
    const sub = counted.reduce((t, r) => t + r.yearly, 0), val = x.rows.reduce((t, r) => t + r.value, 0);
    const cval = counted.reduce((t, r) => t + r.value, 0);   // the account's weighted average expense ratio, over holdings with fee data
    return `<tr class="acct"><th scope="rowgroup"><span class="an">${esc(x.name)}</span></th><td class="cv">${usd(val)}</td><td class="cn">${cval > 0 ? `<span class="wa" title="Weighted average expense ratio">${pct(sub / cval, 2)}</span>` : ''}</td><td class="cy">${counted.length ? usd(sub) : '—'}</td></tr>`
      + x.rows.map(rowHtml).join('');
  }).join('');

  el.innerHTML = `
    <div class="cst">
      <header><p class="kicker">Costs</p><h2>What the funds cost each year.</h2>
        <p class="lead">${known ? 'Each fund’s net expense ratio, applied to what the household holds in it.' : esc(NO_DATA)}</p></header>
      <section class="blk cst-table" data-b="1"><table class="ct">
        <thead><tr><th>Holding</th><th class="r">Value</th><th class="r">Net expense ratio</th><th class="r">Cost a year</th></tr></thead>
        <tbody>${body}<tr class="more" hidden><td colspan="4"></td></tr></tbody></table></section>
      <section class="blk cst-bars" data-b="2"></section>
    </div>`;
  const root = el.querySelector('.cst'), tableBlk = el.querySelector('.cst-table'), barsBlk = el.querySelector('.cst-bars');
  const rows = [...el.querySelectorAll('tr.cr')], moreRow = el.querySelector('tr.more');

  // ----- the bars and the stepper -----
  const barsHtml = co => {
    const max = Math.max(...co.map(c => c.paid + c.lost));
    return co.map(c => {
      const tot = c.paid + c.lost, lost = Math.max(0, c.lost);
      return `<div class="cb" data-y="${c.years}" data-paid="${Math.round(c.paid)}" data-lost="${Math.round(lost)}">
        <div class="track"><div class="cbar" style="height:${max > 0 ? (tot / max * 100).toFixed(2) : 0}%"><i class="seg-l" style="flex:${lost} 1 0;background:${LOST}"></i><i class="seg-p" style="flex:${c.paid} 1 0;background:${PAID}"></i></div></div>
        <p class="yr"><b>${c.years} years</b><span class="ct2">${usd(tot)}<small>together</small></span></p>
        <dl><div><dt><i style="background:${PAID}"></i>Paid</dt><dd>${usd(c.paid)}</dd></div>
        <div><dt><i style="background:${LOST}"></i>Growth given up</dt><dd>${usd(lost)}</dd></div></dl></div>`;
    }).join('');
  };
  const co = () => (over ? costOverTime(cs.base, cs.ratio, g) : []);
  barsBlk.innerHTML = `<h3>What the yearly cost adds up to<span>dollars paid, and the growth those dollars gave up</span></h3>${over ? `
    <div class="cbars"></div>
    <div class="grow"><div class="gs"><span>If the money grows</span>
      <button type="button" class="line" data-g="-1" aria-label="Lower the growth rate">−</button><output>${pct(g, 1)}</output><button type="button" class="line" data-g="1" aria-label="Raise the growth rate">+</button>
      <span>a year</span></div>
      <p class="gcap">An illustration at the growth rate shown, not a forecast.</p></div>`
    : `<p class="none">${known ? 'The yearly cost is $0, so there is nothing to add up.' : esc(NO_DATA)}</p>`}`;
  const barsEl = barsBlk.querySelector('.cbars'), out = barsBlk.querySelector('output');
  const dn = barsBlk.querySelector('[data-g="-1"]'), upb = barsBlk.querySelector('[data-g="1"]');
  function paintBars() {
    if (!over) return;
    barsEl.innerHTML = barsHtml(co());
    out.textContent = pct(g, 1);
    dn.disabled = g <= GROWTH.min; upb.disabled = g >= GROWTH.max;
  }
  paintBars();
  barsBlk.addEventListener('click', e => {
    const b = e.target.closest('button[data-g]');
    if (!b || b.disabled || presenting()) return;
    const next = stepGrowth(g, +b.dataset.g);
    if (next === g) return;
    g = next;
    store.set(g); ctx.setGrowth?.(g);
    paintBars();
    ctx.setPanel(panel(), true);
  });

  // ----- the panel -----
  function panel() {
    if (!known) {
      return `<p class="k">What the funds cost each year</p>
        <p class="say">${esc(NO_DATA)}</p>
        <p class="src">Costs come from each fund’s prospectus. A holding with no fee data is left out rather than counted as zero.</p>`;
    }
    const u = cs.unknown, c = co(), y = usd(cs.yearly);
    return `
    <p class="k">What the funds cost each year</p>
    <p class="big${bigClass(y)}">${y}</p>
    <div class="wear"><p class="wl">Weighted average expense ratio</p><p class="wv">${pct(cs.ratio, 2)}</p><p class="wo">of ${usd(cs.base)}</p></div>
    ${u.count ? `<p class="pnote">${plural(u.count, 'holding')} with no fee data, ${usd(u.usd)}, left out of the average.</p>` : ''}
    ${c.length ? `<h3>Added up <span class="dim">at ${pct(g, 1)} growth</span></h3>
    <dl class="rows yrs">${c.map(t => `
      <div class="g"><dt>${t.years} years, together</dt><dd>${usd(t.paid + Math.max(0, t.lost))}</dd></div>
      <div class="sub"><dt>Dollars paid</dt><dd>${usd(t.paid)}</dd></div>
      <div class="sub"><dt>Growth given up</dt><dd>${usd(Math.max(0, t.lost))}</dd></div>`).join('')}
    </dl>` : ''}
    <p class="src">Net expense ratios from fund prospectuses. The growth given up is what those fee dollars would have earned.</p>`;
  }

  // ----- the steps -----
  const share = cs.yearly > 0 ? top.reduce((t, r) => t + r.yearly, 0) / cs.yearly : 0;
  const names = top.map(r => r.sym || nameOf(r));
  const list = a => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] || '');
  const steps = () => {
    const s = [{ id: 'cost', name: 'What the funds cost a year', say: known
      ? `The funds cost ${usd(cs.yearly)} a year, ${pct(cs.ratio, 2)} of the ${usd(cs.base)} they hold.`
      : NO_DATA },
    { id: 'table', name: 'Fund by fund', say: known
      ? `Each fund's cost is its net expense ratio times what the household holds in it.${cs.unknown.count ? ` ${plural(cs.unknown.count, 'holding')} with no fee data ${cs.unknown.count === 1 ? 'is' : 'are'} left out of the average.` : ''}`
      : 'These are the holdings, and why none has a cost to show yet.' }];
    if (over) {
      const t = co()[2];
      s.push({ id: 'over', name: 'Over time', say: `Over ${t.years} years at ${pct(g, 1)} growth, the fees come to ${usd(t.paid)}, and the growth those dollars would have earned is another ${usd(Math.max(0, t.lost))}.` });
    }
    if (top.length) {
      s.push({ id: 'top', name: 'Where it comes from', say: `${list(names)} ${top.length === 1 ? 'is' : 'are'} ${pct(share, 0)} of the yearly cost.` });
    }
    return s;
  };
  const idxOf = id => steps().findIndex(s => s.id === id);

  let timer = 0, drawn = null;
  const snap = fn => {
    root.classList.add('snap'); fn(); void root.offsetHeight; root.classList.remove('snap');
  };
  const setDrawn = on => { barsBlk.classList.toggle('drawn', on); drawn = on; };

  // In Present, when the table and the bars don't both fit on the sheet, a step shows the one it is about. A table
  // still too long gives up its cheapest holdings and counts them; the three that cost the most always stay.
  let step = 0;
  const byId = new Map(cs.rows.map(r => [r.id, r])), costOf = r => byId.get(r.dataset.id)?.yearly || 0;
  const giving = rows.filter(r => !topIds.has(r.dataset.id)).sort((a, b) => costOf(a) - costOf(b));
  const sayGone = gone => {
    const sum = gone.reduce((t, r) => t + costOf(r), 0);
    moreRow.firstElementChild.textContent = `${plural(gone.length, 'more holding')}${sum >= 0.5 ? `, ${usd(sum)} a year${gone.length > 1 ? ' together' : ''}` : ''}, counted in the totals`;
  };
  function fit(instant = true) {
    const was = root.classList.contains('solo-b') ? 'b' : root.classList.contains('solo-t') ? 't' : '';
    root.classList.remove('solo-b', 'solo-t');
    fitRows({ view: el, rows: giving, more: moreRow, say: sayGone, on: false });
    el.scrollTop = 0;
    if (!presenting() || el.scrollHeight <= el.clientHeight + 1) return;
    const now = steps()[step]?.id === 'over' ? 'b' : 't';
    root.classList.add(`solo-${now}`);
    if (now === 't') fitRows({ view: el, rows: giving, more: moreRow, say: sayGone });
    if (was && was !== now) fadeIn(now === 'b' ? barsBlk : tableBlk, instant);
  }

  return {
    destroy: () => clearTimeout(timer),
    render() {},
    relayout() { fit(); },
    beats: () => steps().map(({ name, say }) => ({ name, say })),
    panel,
    beat(i, instant) {
      const all = steps(), k = Math.max(0, Math.min(all.length - 1, i)), pres = presenting();
      const at = id => all[k]?.id === id, reached = id => { const j = all.findIndex(s => s.id === id); return j >= 0 && k >= j; };
      const barsAt = over ? 'over' : 'table';
      const quiet = (blk, show) => {
        if (instant) blk.style.transition = 'none';
        blk.classList.toggle('wait', pres && !show);
        if (instant) { void blk.offsetHeight; blk.style.transition = ''; }
      };
      quiet(tableBlk, reached('table'));
      quiet(barsBlk, reached(barsAt));
      const marks = pres && at('top');
      for (const r of rows) {
        r.classList.toggle('hi', marks && topIds.has(r.dataset.id));
        r.classList.toggle('mute', marks && !topIds.has(r.dataset.id));
      }
      // the bars: drawn outside Present, and from "Over time" on inside it
      const want = !pres || (over && reached('over'));
      clearTimeout(timer);
      let drawing = false;
      if (want && !drawn) {
        if (instant || reduced() || !pres) snap(() => setDrawn(true));
        else { drawing = true; requestAnimationFrame(() => requestAnimationFrame(() => setDrawn(true))); }
      } else if (!want && drawn) {
        // put the bars away once their block has faded, so they do not collapse in plain sight
        if (instant || reduced()) snap(() => setDrawn(false));
        else timer = setTimeout(() => snap(() => setDrawn(false)), SETTLE);
      }
      step = k;
      fit(instant);
      if (instant || i === 0) ctx.setPanel(panel());
      return instant || reduced() ? undefined : wait(drawing ? DRAW_MS + 200 : SETTLE);
    },
  };
}
