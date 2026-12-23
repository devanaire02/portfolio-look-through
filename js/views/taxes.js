// Taxes & location, part 1, What taxes take: each holding's federal tax drag at the bracket chosen, ranked, and the
// yearly federal tax it brings in the taxable account. It follows the view contract in js/views/threads.js, with more
// in ctx:
//   rates    the federal rates (loadRates in js/rates.js)
//   tax      class -> its tax.json record, for every class held
//   stand    stand-in kind -> its tax.json record (taxInputs below)
//   bracket  the bracket chosen (bracketChoice below): one for the page, shared by every part of the tab
//   setTerm(id, term)  tells the holdings screen a holding's holding period, so a saved client file carries it
// The module also holds what the tab's parts share: the bracket chosen and remembered, the tax records and stand-ins
// the engine reads, the ranking and the headline.
//
// Unknown is never zero: a holding with no tax figure says so, sits at the foot of the table, and is left out of the
// totals with a count and dollar note. In Present the table waits for its step, and its bars draw then.
import { usd, pct, date, esc } from '../format.js';
import { BRACKETS } from '../rates.js';
import { taxesOf, holdingName, count } from './panel.js';
import { fitRows } from '../fit.js';

const SETTLE = 760, DRAW_MS = 1100;
const wait = ms => new Promise(r => setTimeout(r, ms));
const presenting = () => document.body.classList.contains('presenting');
const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// ----- the bracket chosen -----

export const BRACKET_KEY = 'lt:bracket';
export const QUALS = [0.20, 0.15];
const preset = key => BRACKETS.find(b => b.key === key) || BRACKETS[0];
const defaults = b => ({ br: b.key, qual: b.qual, niit: b.niit });

// What was saved, when it reads: { br, qual, niit }. Anything else is the top bracket with its defaults.
export function readBracket(saved) {
  let o = null;
  try { o = JSON.parse(saved); } catch { /* unreadable */ }
  const b = o && typeof o === 'object' ? BRACKETS.find(x => x.key === o.br) : null;
  if (!b) return defaults(BRACKETS[0]);
  return { br: b.key, qual: QUALS.includes(o.qual) ? o.qual : b.qual, niit: typeof o.niit === 'boolean' ? o.niit : b.niit };
}

// A bracket picked: the qualified rate and the 3.8% follow its defaults, except a switch set by hand this visit.
export function pickBracket(cur, key, touched = {}) {
  const b = preset(key);
  return { br: b.key, qual: touched.qual ? cur.qual : b.qual, niit: touched.niit ? cur.niit : b.niit };
}

// The engine's options for a choice: { ord, qual, niit }.
export const optsOf = c => ({ ord: preset(c.br).ord, qual: c.qual, niit: c.niit });

const pageStore = { get: () => globalThis.localStorage.getItem(BRACKET_KEY), set: v => globalThis.localStorage.setItem(BRACKET_KEY, v) };

// The page's one choice. Which switches were set by hand lasts for the visit; the choice itself is remembered.
// Storage may be blocked; the switches then work for the visit and remember nothing.
export function bracketChoice(store = pageStore) {
  let saved = null;
  try { saved = store.get(); } catch { /* blocked */ }
  let cur = readBracket(saved);
  const touched = { qual: false, niit: false };
  const save = next => { cur = next; try { store.set(JSON.stringify(cur)); } catch { /* blocked */ } };
  return {
    get choice() { return { ...cur }; },
    get opts() { return optsOf(cur); },
    pick(key) { save(pickBracket(cur, key, touched)); },
    setQual(v) { if (QUALS.includes(v)) { touched.qual = true; save({ ...cur, qual: v }); } },
    setNiit(on) { touched.niit = true; save({ ...cur, niit: !!on }); },
  };
}

// ----- what the engine reads -----

// The stand-in funds for an estimate, by kind. Cash takes the first whose record carries a yield.
export const STAND_TICKERS = { us_stock: ['VTI'], intl_stock: ['VXUS'], bond: ['BND'], muni: ['MUB'], cash: ['VMFXX', 'BIL'] };

// Every held class's tax record and every stand-in's, asked for together (the library fetches tax.json once).
// { tax: class -> record, stand: kind -> record, with the stand-in's ticker as sym }; a class or stand-in with no
// record is left out.
export async function taxInputs(lib, res) {
  const classes = [...new Set([...res.values()].map(r => r?.cls).filter(c => c != null))];
  const kinds = Object.entries(STAND_TICKERS);
  const [recs, picks] = await Promise.all([
    Promise.all(classes.map(c => lib.taxOf(c))),
    Promise.all(kinds.map(([, list]) => Promise.all(list.map(t => { const c = lib.fund(t)?.c; return c != null ? lib.taxOf(c) : null; })))),
  ]);
  const tax = new Map(classes.map((c, i) => [c, recs[i]]).filter(([, r]) => r));
  const stand = new Map();
  kinds.forEach(([k, list], i) => {
    const at = picks[i].findIndex(r => r && (k !== 'cash' || (typeof r.yld === 'number' && Number.isFinite(r.yld))));
    if (at >= 0) stand.set(k, { ...picks[i][at], sym: list[at] });
  });
  return { tax, stand };
}

// ----- shared by the parts -----

const SHELTERED = new Set(['traditional', 'roth', 'hsa']);
export const isSheltered = a => SHELTERED.has(a?.type);
export const list = a => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] || '');
export const plural = (n, one, many = one + 's') => `${count(n)} ${n === 1 ? one : many}`;
export const bigClass = s => (s.length <= 7 ? '' : s.length <= 9 ? ' sm' : ' xs');
export const ratesLine = r => `Federal rates for ${r.year}, last verified ${date(r.lastVerified) || 'on an unknown date'}`;

// Holdings ranked by tax drag, largest first; a tie goes to the larger holding. Those with no figure come last.
export const ranked = rows => [...rows].sort((a, b) => (b.drag ?? -1) - (a.drag ?? -1) || b.value - a.value);

// The longest period the fund reports its own tax cost for: '10', '5', '1' or null.
// What the totals leave out, by where it sits: holdings with no tax figure yet, and debit or pending amounts (no tax
// on them). For the taxable accounts it reconciles: taxableBase + unknown.usd - debits.usd = value.
export function leftOut(t) {
  const part = sheltered => {
    const rows = t.rows.filter(r => !!r.sheltered === sheltered);
    const none = rows.filter(r => r.value >= 0 && r.drag == null), debit = rows.filter(r => r.value < 0);
    return { value: rows.reduce((s, r) => s + r.value, 0),
      unknown: { count: none.length, usd: none.reduce((s, r) => s + r.value, 0) },
      debits: { count: debit.length, usd: debit.reduce((s, r) => s - r.value, 0) } };
  };
  return { taxable: part(false), sheltered: part(true) };
}
// The same, as short notes: for the total row ('short') or as sentences for the panel.
export function leftNotes(p, sentences = false) {
  const u = p.unknown, d = p.debits, one = n => n === 1, out = [];
  if (u.count) out.push(sentences ? `${plural(u.count, 'holding')}, ${usd(u.usd)}, ${one(u.count) ? 'has' : 'have'} no tax figures yet and ${one(u.count) ? 'is' : 'are'} left out.`
    : `${plural(u.count, 'holding')}, ${usd(u.usd)}, left out: no tax figures yet`);
  if (d.count) out.push(sentences ? `${plural(d.count, 'debit or pending amount')}, ${usd(d.usd)}, ${one(d.count) ? 'is' : 'are'} left out: no tax on ${one(d.count) ? 'it' : 'them'}.`
    : `${plural(d.count, 'debit or pending amount')}, ${usd(d.usd)}, left out: no tax on ${one(d.count) ? 'it' : 'them'}`);
  return out;
}

export const tcrYears = rec => ['10', '5', '1'].find(y => typeof rec?.tcr?.[y] === 'number' && rec.tcr[y] >= 0) ?? null;

// The headline over the table: the taxable holding whose share of the tax most outruns its share of the money.
// t is a taxes() result; label(row) names a holding. Returns html (names escaped).
export function headline(t, label = r => r.sym || 'One holding') {
  const taxable = t.rows.filter(r => !r.sheltered && r.value > 0);
  if (!taxable.length) return 'No holding here sits in a taxable account, so none owes federal tax each year.';
  if (!(t.taxableBase > 0)) return 'No taxable holding has a tax figure yet.';
  const tx = taxable.filter(r => r.usd > 0);
  if (!(t.taxableUsd > 0) || !tx.length) return 'Nothing here owes federal tax each year at the rates shown.';
  if (tx.length === 1) return `<b>${esc(label(tx[0]))}</b> carries all of the yearly tax.`;
  const best = tx.map(r => ({ r, ts: r.usd / t.taxableUsd, vs: r.value / t.taxableBase }))
    .sort((a, b) => (b.ts - b.vs) - (a.ts - a.vs) || b.r.usd - a.r.usd)[0];
  return `${esc(label(best.r))} is <b>${pct(best.vs, 0)}</b> of the taxable money and <b>${pct(best.ts, 0)}</b> of its tax.`;
}

const SRC = { distributions: ['d', 'Distributions'], reported: ['r', 'Reported'], estimate: ['e', 'Estimate'] };
export const SRC_SAY = {
  distributions: 'the fund’s payouts over the last year, split by its tax makeup',
  reported: 'the fund’s own reported tax cost, adjusted to the rates shown',
  estimate: 'broad stand-in funds, weighted by what the fund holds',
};
export const srcLabel = src => (SRC[src] ? `<span class="sr ${SRC[src][0]}" title="${SRC[src][1]}"><i></i><span>${SRC[src][1]}</span></span>` : '<span class="sr">—</span>');
const NO_TAX = 'No tax figures for this holding yet.';
const strip = html => html.replace(/<[^>]+>/g, '');

// ----- the view -----

export function create(el, ctx) {
  const label = r => r.sym || holdingName(r, ctx);
  const recOf = r => { const c = ctx.res.get(r.id)?.cls; return c != null ? ctx.tax?.get(c) ?? null : null; };
  const held = new Set(ctx.h.holdings.map(x => x.acct));
  const accts = ctx.h.accounts.filter(a => held.has(a.id));
  const taxableNames = list(accts.filter(a => !isSheltered(a)).map(a => a.name)) || 'taxable account';
  const shelter = accts.filter(isSheltered);
  const shelterWhere = shelter.length && shelter.length <= 3 ? `the ${list(shelter.map(a => a.name))}` : 'the sheltered accounts';
  const many = accts.filter(a => !isSheltered(a)).length > 1;
  let step = 1, drawn = null, timer = 0, root = null, tableBlk = null;

  const controls = () => {
    const c = ctx.bracket.choice;
    const b = BRACKETS.map(x => `<button type="button" data-br="${x.key}" aria-pressed="${c.br === x.key}">${x.key === 'top' ? 'Top 37%' : `${x.key}%`}</button>`).join('');
    const q = QUALS.map(v => `<button type="button" data-q="${v}" aria-pressed="${c.qual === v}">${pct(v, 0)}</button>`).join('');
    const n = [true, false].map(v => `<button type="button" data-n="${v ? 1 : 0}" aria-pressed="${c.niit === v}">${v ? 'On' : 'Off'}</button>`).join('');
    return `<div class="ctl">
        <div class="grp"><span>Federal bracket</span><div class="seg" role="group" aria-label="Federal bracket">${b}</div></div>
        <div class="grp"><span>Qualified dividends and long-term gains</span><div class="seg" role="group" aria-label="Qualified rate">${q}</div></div>
        <div class="grp"><span>3.8% net investment income tax</span><div class="seg" role="group" aria-label="3.8% net investment income tax">${n}</div></div>
      </div>
      <p class="ratesline">${esc(ratesLine(ctx.rates))}</p>`;
  };

  const rowHtml = (r, max) => {
    const name = esc(holdingName(r, ctx)), sym = esc(r.sym || '');
    const ho = `<td class="ho"><b>${sym || name}</b>${sym ? `<span>${name}</span>` : ''}</td>`;
    const ac = `<td class="ac"><i class="${r.sheltered ? '' : 'tx'}"></i>${esc(r.acct || 'Other holdings')}</td>`;
    const yrs = tcrYears(recOf(r));
    const rp = `<td class="rp r">${r.tcr != null ? `${pct(r.tcr, 2)}<small>${yrs ? `${yrs}-yr` : ''}</small>` : '<small>not reported</small>'}</td>`;
    if (r.drag == null) return `<tr class="unk" data-id="${esc(r.id)}">${ho}${ac}<td class="nt" colspan="3">${esc(r.note || NO_TAX)}</td>${rp}</tr>`;
    return `<tr class="${r.sheltered ? 'sh' : 'tx'}" data-id="${esc(r.id)}" title="${esc(r.note || '')}">${ho}${ac}
      <td class="dg"><div class="dgw"><div class="dgb"><i style="width:${(r.drag / max * 100).toFixed(2)}%"></i></div><output>${pct(r.drag, 2)}</output></div></td>
      <td class="ty r">${r.sheltered ? 'sheltered' : usd(r.usd)}</td>
      <td>${srcLabel(r.src)}</td>${rp}</tr>`;
  };

  function tableHtml(t) {
    const rows = ranked(t.rows), max = Math.max(1e-9, ...rows.map(r => r.drag ?? 0));
    const known = t.taxableBase > 0, anyTaxable = t.rows.some(r => !r.sheltered && r.value > 0);
    const tot = anyTaxable ? `<tr class="tot"><td>${many ? 'Taxable accounts' : 'Taxable account'}, together</td><td></td>
      <td class="dg"><div class="dgw"><div class="dgb none"></div><output>${known ? pct(t.taxableUsd / t.taxableBase, 2) : '—'}</output></div></td>
      <td class="ty r">${known ? usd(t.taxableUsd) : '—'}</td>
      <td colspan="2" class="nt">${esc(leftNotes(leftOut(t).taxable).join('; '))}</td></tr>` : '';
    return `<table class="dragt">
      <thead><tr><th>Holding</th><th>Account</th><th>Tax drag, a year</th><th class="r">Tax a year</th><th>Source</th><th class="r">Fund’s own reported tax cost</th></tr></thead>
      <tbody>${rows.map(r => rowHtml(r, max)).join('')}<tr class="more" hidden><td colspan="6"></td></tr>${tot}</tbody></table>`;
  }

  function paint() {
    const t = taxesOf(ctx);
    const lead = `Tax drag is the yearly federal tax on what a holding pays out, as a share of its value.${shelter.length ? ` Inside ${shelterWhere} it shows what the same holding would carry if taxed.` : ''}`;
    el.innerHTML = `<div class="txp t1">
      <header><p class="kicker">What taxes take</p><h2>${headline(t, label)}</h2><p class="lead">${esc(lead)}</p></header>
      ${controls()}
      <section class="blk tx-table" data-b="1">${tableHtml(t)}</section>
    </div>`;
    root = el.querySelector('.txp'); tableBlk = el.querySelector('.tx-table'); drawn = null;
  }

  // ----- the panel -----
  function panel() {
    const t = taxesOf(ctx), L = leftOut(t), known = t.taxableBase > 0, r = ctx.rates;
    const n = k => t.rows.filter(x => x.src === k).length;
    const partial = L.taxable.unknown.count > 0;
    const big = known ? usd(t.taxableUsd) : '—';
    return `
    <p class="k">Federal tax a year, ${many ? 'taxable accounts' : 'taxable account'}</p>
    <p class="big cu${bigClass(big)}">${big}</p>
    <p class="say">${known ? `<span class="cu">${pct(t.taxableUsd / t.taxableBase, 2)}</span> of the <b>${usd(t.taxableBase)}</b>${partial ? ' with tax figures' : ''} in the ${esc(taxableNames)}`
      : esc(strip(headline(t)))}</p>
    ${leftNotes(L.taxable, true).map(x => `<p class="pnote">${esc(x)}</p>`).join('')}
    <h3>Where the figures come from</h3>
    <dl class="rows">${['distributions', 'reported', 'estimate'].map(k => `
      <div><dt>${srcLabel(k)}<small>${SRC_SAY[k]}</small></dt><dd>${plural(n(k), 'holding')}</dd></div>`).join('')}
    </dl>
    ${shelter.length ? `<h3>In ${esc(shelterWhere)}</h3>
    <dl class="rows"><div class="c"><dt>The same drag, if taxed each year</dt><dd>${usd(t.sheltered.usd)}</dd></div></dl>
    <p class="pnote">Nothing is owed on it each year inside them.</p>
    ${leftNotes(L.sheltered, true).map(x => `<p class="pnote">${esc(x)}</p>`).join('')}` : ''}
    <p class="src">${esc(ratesLine(r))}: ${esc(r.src)}. Federal only; no state tax.</p>`;
  }

  // ----- the steps -----
  const steps = () => {
    const t = taxesOf(ctx), known = t.taxableBase > 0, u = t.unknown, L = leftOut(t);
    const tx = leftNotes(L.taxable, true);
    return [
      { id: 'big', name: 'What taxes take a year', say: known
        ? `At the rates shown, the holdings in the ${taxableNames} carry about ${usd(t.taxableUsd)} a year in federal tax on what they pay out: ${pct(t.taxableUsd / t.taxableBase, 2)} of the ${usd(t.taxableBase)}${L.taxable.unknown.count ? ' with tax figures' : ''}.${tx.length ? ` ${tx.join(' ')}` : ''}`
        : strip(headline(t)) },
      { id: 'table', name: 'Holding by holding', say: `Ranked by tax drag. ${strip(headline(t, label))}${u.count ? ` ${plural(u.count, 'holding')} with no tax figures ${u.count === 1 ? 'is' : 'are'} left out of the totals.` : ''}` },
    ];
  };

  const snap = fn => { root.classList.add('snap'); fn(); void root.offsetHeight; root.classList.remove('snap'); };
  const setDrawn = on => { tableBlk.classList.toggle('drawn', on); drawn = on; };

  // In Present, a table too long for the sheet gives up rows from its foot: no figures first, then the lowest drag.
  function fit() {
    const t = taxesOf(ctx), of = new Map(t.rows.map(r => [r.id, r])), more = tableBlk.querySelector('tr.more');
    fitRows({ view: el, more, rows: [...tableBlk.querySelectorAll('tbody tr[data-id]')].reverse(), say: gone => {
      const owed = gone.map(x => of.get(x.dataset.id)).filter(r => r && !r.sheltered && r.usd > 0).reduce((s, r) => s + r.usd, 0);
      more.firstElementChild.textContent = `${plural(gone.length, 'more holding')}${owed >= 0.5 ? `, ${usd(owed)} of the yearly tax` : ''}`;
    } });
  }

  // Shows step k on the sheet. Returns true when the bars are drawing.
  function apply(k, instant) {
    const pres = presenting(), show = !pres || k >= 1;
    if (instant) tableBlk.style.transition = 'none';
    tableBlk.classList.toggle('wait', pres && !show);
    if (instant) { void tableBlk.offsetHeight; tableBlk.style.transition = ''; }
    clearTimeout(timer);
    let drawing = false;
    if (show && !drawn) {
      if (instant || reduced() || !pres) snap(() => setDrawn(true));
      else { drawing = true; requestAnimationFrame(() => requestAnimationFrame(() => setDrawn(true))); }
    } else if (!show && drawn !== false) {
      // the bars go away once their block has faded, so they never shrink in plain sight
      if (instant || reduced() || drawn === null) snap(() => setDrawn(false));
      else timer = setTimeout(() => snap(() => setDrawn(false)), SETTLE);
    }
    if (pres) el.scrollTop = 0;
    fit();
    return drawing;
  }

  // The bracket switches. A switch keeps keyboard focus after the table is drawn again.
  el.addEventListener('click', e => {
    const b = e.target.closest('button[data-br], button[data-q], button[data-n]');
    if (!b || presenting() || b.getAttribute('aria-pressed') === 'true') return;
    const which = b.dataset.br != null ? 'br' : b.dataset.q != null ? 'q' : 'n', val = b.dataset[which];
    if (which === 'br') ctx.bracket.pick(val);
    else if (which === 'q') ctx.bracket.setQual(Number(val));
    else ctx.bracket.setNiit(val === '1');
    const had = el.contains(document.activeElement);
    paint(); apply(step, true);
    if (had) el.querySelector(`button[data-${which}="${CSS.escape(val)}"]`)?.focus({ preventScroll: true });
    ctx.setPanel(panel(), true);
  });

  paint();
  return {
    destroy: () => clearTimeout(timer),
    render() { const top = el.scrollTop; paint(); apply(step, true); el.scrollTop = top; },
    relayout: fit,
    beats: () => steps().map(({ name, say }) => ({ name, say })),
    panel,
    beat(i, instant) {
      const k = Math.max(0, Math.min(steps().length - 1, i));
      step = k;
      const drawing = apply(k, instant);
      if (instant || i === 0) ctx.setPanel(panel());
      return instant || reduced() ? undefined : wait(drawing ? DRAW_MS + 200 : SETTLE);
    },
  };
}
