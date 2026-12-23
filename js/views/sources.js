// Where the figures come from: the sources line under the page, and a drawer listing every holding with its
// date, source, coverage and flags. On the Mix tab the comparison fund and how the money is sorted follow the list. On
// the Taxes & location tab the drawer lists each holding's tax source instead, with the notes on how the tax figures
// are worked out (or, while those figures are on their way, says so). The drawer closes on a click outside it, on Esc,
// or with its Close button.
import { date, esc, pct, safeUrl } from '../format.js';
import { holdingName, srcLink, flags, taxesOf } from './panel.js';
import { STAND_TICKERS, srcLabel } from './taxes.js';
import { cmpOf, CMP_MISSING } from './mix.js';
import { FIGURES } from '../rates.js';

export const TI_LINE = 'Some ETF holdings: TickerInside (tickerinside.com), CC BY 4.0';

const usedTi = (lt, lib, docs) => !!lib?.usedTickerInside?.(docs) || lt.rows.some(r => r.live || r.src === 'tickerinside');

// One line: the holdings dates, fees, TickerInside when used, and when the library was built. On the Mix tab, cmp is the
// comparison fund shown (js/views/mix.js), named last with the date of its holdings.
export function footLine(lt, lib, docs, cmp = null) {
  const dates = lt.rows.map(r => r.asof).filter(d => date(d)).sort();
  const out = [];
  if (dates.length) {
    const a = date(dates[0]), b = date(dates[dates.length - 1]);
    out.push(`Holdings from each fund's latest filing (${a === b ? a : `${a} to ${b}`}).`);
  }
  out.push('Fees from fund prospectuses.');
  if (usedTi(lt, lib, docs) || cmp?.src === 'tickerinside') out.push(`${TI_LINE}.`);
  const built = date(lib?.manifest?.built);
  if (built) out.push(`Library built ${built}${lib.saved ? ' (saved copy)' : ''}.`);
  if (cmp) out.push(`Compared with ${cmp.ticker}${date(cmp.asof) ? `, holdings as of ${date(cmp.asof)}` : ''}.`);
  return out.join(' ');
}

// The Mix tab's line. ctx is the tab's (js/views/mix.js); a household with no stock is compared with nothing.
const compared = ctx => (ctx.mix.stock ? cmpOf(ctx) : null);
export const mixFootLine = ctx => footLine(ctx.lt, ctx.lib, ctx.docs, compared(ctx));

// The Costs tab's line: where the fees come from and when, TickerInside when used, and when the library was built.
export function costsFootLine(lt, lib, docs, cs) {
  const dates = (cs?.rows || []).map(r => r.d).filter(d => date(d)).sort();
  const out = [];
  if (dates.length) {
    const a = date(dates[0]), b = date(dates[dates.length - 1]);
    out.push(`Fees from fund prospectuses (${a === b ? a : `${a} to ${b}`}).`);
  } else out.push('Fees from fund prospectuses.');
  if (usedTi(lt, lib, docs)) out.push(`${TI_LINE}.`);
  const built = date(lib?.manifest?.built);
  if (built) out.push(`Library built ${built}${lib.saved ? ' (saved copy)' : ''}.`);
  return out.join(' ');
}

// The Taxes & location tab's line: the federal rates and when they were checked, where the yields, tax makeup and
// reported tax costs come from, and when the library was built. ctx carries rates, tax and stand (js/views/taxes.js).
// rates: false leaves the rates out (the drawer names them on a line of their own).
export function taxesFootLine(ctx, lib, { rates = true } = {}) {
  const r = ctx.rates, out = rates ? [`Federal rates for ${r.year}, last verified ${date(r.lastVerified) || 'on an unknown date'}.`] : [];
  const asof = [...(ctx.tax?.values() || []), ...(ctx.stand?.values() || [])].map(x => x?.yld_asof).filter(d => date(d)).sort();
  const from = ['tax makeup from fund companies’ year-end tax documents', 'reported tax costs from fund prospectuses filed with the SEC'];
  if (asof.length) {
    const a = date(asof[0]), b = date(asof[asof.length - 1]);
    from.unshift(`trailing yields from Tiingo (${a === b ? a : `${a} to ${b}`})`);
  }
  const s = from.join('; ');
  out.push(`${s[0].toUpperCase()}${s.slice(1)}.`);
  const built = date(lib?.manifest?.built);
  if (built) out.push(`Library built ${built}${lib.saved ? ' (saved copy)' : ''}.`);
  return out.join(' ');
}

// ----- the tax source of each holding (the Taxes & location tab) -----

// The fund family behind a year-end tax document, from where it is published. Null for a family not named here.
const FAMILIES = [['vanguard.com', 'Vanguard'], ['ishares.com', 'iShares'], ['ssga.com', 'State Street'], ['capitalgroup.com', 'Capital Group']];
export function familyOf(url) {
  const u = safeUrl(url);
  if (!u) return null;
  const host = new URL(u).hostname;
  return FAMILIES.find(([d]) => host === d || host.endsWith(`.${d}`))?.[1] ?? null;
}

const span = dates => {
  const ds = dates.filter(d => date(d)).sort();
  if (!ds.length) return '';
  const a = date(ds[0]), b = date(ds[ds.length - 1]);
  return a === b ? a : `${a} to ${b}`;
};
const NO_TAX = 'No tax figures for this holding yet.';

// Where one holding's tax figure comes from, as plain text: { src, what, link, detail }. src is the engine's source
// ('distributions', 'reported', 'estimate' or null), what the source and its date, link a safe address for it or
// null, detail a shorter line under it ('' for none). row is a taxes() row, rec its class's tax.json record, stand
// the stand-ins by kind (each with its ticker as sym).
export function taxSource(row, rec, stand) {
  const out = (what, detail = '', link = null) => ({ src: row.drag == null ? null : row.src, what, link, detail });
  if (row.value < 0 || row.drag == null) return out(row.note || NO_TAX);
  if (row.src === 'distributions') {
    const m = rec?.mix, fam = familyOf(m?.src), when = date(rec?.yld_asof);
    const what = `${fam ? `${fam}’s` : 'The fund company’s'} ${m?.year != null ? `${m.year} ` : ''}tax figures`;
    const detail = `Trailing yield ${when ? `as of ${when}` : 'date not given'}${rec?.yfrom ? ', measured on another share class and adjusted for the fee difference' : ''}`;
    return out(what, detail, safeUrl(m?.src));
  }
  if (row.src === 'reported') {
    const d = date(rec?.d), h = row.how;
    return out(d ? `Prospectus filed ${d}` : 'Prospectus, filing date not given', h?.years ? `Its ${h.years}-year tax cost, ${h.adjusted ? 'adjusted to the rates shown' : 'as reported at top rates'}` : '');
  }
  const keys = row.how?.stands || [];
  if (!keys.length) return out(row.note || 'Estimated');   // a muni bond, tax-free cash, or a trust holding the asset itself
  const tickers = keys.map(k => stand?.get?.(k)?.sym || STAND_TICKERS[k]?.[0]).filter(Boolean);
  const many = tickers.length > 1, when = span(keys.map(k => stand?.get?.(k)?.yld_asof));
  const yields = when ? `${many ? 'yields' : 'yield'} as of ${when}` : '';
  const detail = row.kind === 'fund' ? `Weighted by what the fund holds${yields ? `; ${yields}` : ''}` : yields && `${yields[0].toUpperCase()}${yields.slice(1)}`;
  return out(`Stand-in fund${many ? 's' : ''}: ${tickers.join(', ')}`, detail);
}

// How the tax figures are worked out, for the drawer: short plain notes. sale: part 3 (a sale today) is shown.
export function taxNotes({ sale = false } = {}) {
  return [
    'Reported tax costs: a fund’s prospectus reports its tax cost at the top federal rates. It is taken here as figured without the 3.8% tax on investment income, using the longest period the fund reports: 10 years first, then 5, then 1. It is then adjusted to the rates shown by the fund’s known shares of stocks, taxable bonds and cash; a fund with none of these known is used as reported.',
    'Foreign tax credit: the foreign tax a fund pays is a credit a taxable account can claim, and it is netted into a taxable holding’s tax drag, counted once. Inside an IRA, Roth or HSA no yearly federal tax is owed, so there is nothing to credit. Grossing up the foreign income behind it isn’t modelled.',
    'Payout year and tax makeup: the last year of payouts and the tax makeup’s year can differ, since the makeup comes from the fund’s latest year-end tax document. A fund’s payouts are used only when its tax makeup splits out its gain distributions, and not for a stock fund yielding over 6%, whose payouts likely include a large gain distribution. Those funds use their reported tax cost, or stand-in funds when none is reported.',
    ...(sale ? ['Holding period: purchase dates aren’t recorded here, so each gain in part 3 counts as long-term unless it is switched to short-term there.'] : []),
    'Federal only; no state tax.',
  ];
}

// The federal rates: their year, where they were read, their statutes and when they were last checked. html.
export function ratesSource(r) {
  const file = `<a href="${esc(FIGURES)}" target="_blank" rel="noopener">figures file</a>`, when = date(r.lastVerified) || 'on an unknown date';
  const law = r.src ? `: ${esc(r.src)}` : '';
  return r.from === 'figures'
    ? `Federal rates for ${r.year} from the shared ${file}, last verified ${when}${law}.`
    : `Federal rates for ${r.year}, last verified ${when}${law}. The shared ${file} couldn’t be read, so the copy kept with this page is used.`;
}

// While the Taxes & location tab's figures are on their way, or once they have failed: one line, said the same on the
// tab, in its panel, under it and in its Sources drawer.
export const taxWait = failed => (failed ? 'The tax figures couldn’t be read just now.' : 'The tax figures are still being read.');
// In place of the Taxes & location pages, when print comes before the figures.
export const taxLeftOut = failed => `The Taxes & location pages couldn’t be included: ${failed ? 'the tax figures couldn’t be read just now' : 'the tax figures are still being read'}.`;

// ----- the Mix tab -----

// The comparison fund and the date of its holdings, then how each part is worked out and what is left unsorted: short
// plain notes for the drawer.
export function mixNotes(ctx) {
  const c = compared(ctx), of = !c ? '' : `${c.name ? `${c.name} (${c.ticker})` : c.ticker}, holdings ${date(c.asof) ? `as of ${date(c.asof)}` : 'date not given'}`;
  return [
    ...(c ? [`Comparison: ${of}. As with the household, only its stocks are counted.`] : ctx.mix.stock ? [ctx.cmpFailed ? CMP_MISSING : 'The comparison fund is still being read.'] : []),
    'Sectors: each company is in one of 11 sectors. A company that files with the SEC is sorted by the industry code it files under, and any other by its industry on Wikidata. A.A.I. set the sector of about 175 companies by its own judgment (last reviewed December 2026).',
    'Regions: a company is placed by the country it is based in, not by where it does business. Korea and Taiwan count as developed Asia. Israel is counted in Africa & Middle East, which is grouped here with the emerging markets.',
    "Size & style: the largest companies that together make up the first 70% of their market's value, U.S. or international, are large, the next 20% mid-size, and the rest small. Companies that file annual reports with the SEC are then ranked within their size by their price against earnings, book value, sales, cash flow and dividends, and by how fast the business has grown, and split into thirds: value, blend and growth. Styles are A.A.I.'s own calculation from annual reports filed with the SEC.",
    "Not yet sorted: money in a company whose sector or region isn't known is shown as not yet sorted, never spread over the rest. What has no size or style is listed under the grid.",
  ];
}

const DASH = '<span class="dim">—</span>';

function cells(r, ctx) {
  const res = ctx.res.get(r.id), kind = res?.kind || 'other';
  const doc = kind === 'fund' ? ctx.docs?.get(res.series) ?? res.doc ?? null : null;
  if (kind === 'fund' && doc) {
    return [date(r.asof) || 'date not given', srcLink(r) || 'not given', r.cov != null ? pct(r.cov, 0) : 'coverage unknown', flags(r)];
  }
  if (!res || res.by === 'none' || kind === 'fund' || kind === 'other') {
    const why = res?.reason || ctx.lt.unknown.find(u => u.id === r.id)?.reason || '';
    return [DASH, `Not yet sorted${why ? `<small>${esc(why)}</small>` : ''}`, DASH, ''];
  }
  const what = { trust: `Counts as ${esc(res.asset || 'other')}`, stock: 'Held directly', bond: 'Individual bond', cash: res.mmf ? 'Money market fund, counts as cash' : 'Cash' }[kind];
  return [DASH, what, DASH, ''];
}

let current = null;   // { el, close, fill } while the drawer is open
export const sourcesOpen = () => !!current;
export const closeSources = () => current?.close();

// The drawer's frame: its header and body, sliding in from the right, closed by a click outside it, Esc (js/app.js)
// or its Close button. kind names what it shows ('look', 'mix', 'tax', or 'tax-wait' while the tax figures are on their way);
// fill(kind, title, body) changes what it shows without closing it.
function drawer(kind, title, body, returnTo) {
  if (current) return current;
  const el = document.createElement('aside');
  el.className = 'drawer'; el.id = 'drawer'; el.hidden = true; el.dataset.kind = kind;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-labelledby', 'drawer-h');
  el.innerHTML = `
    <header class="dr-head">
      <div><p class="kicker">Sources</p><h3 id="drawer-h">${esc(title)}</h3></div>
      <button type="button" class="line" data-close>Close</button>
    </header>
    <div class="dr-body">${body}</div>`;
  document.body.append(el);

  const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const onDown = e => { if (!el.contains(e.target) && !e.target.closest?.('#sources')) close(); };
  function close() {
    if (current?.el !== el) return;
    current = null;
    document.removeEventListener('pointerdown', onDown, true);
    el.classList.remove('open');
    const gone = () => { el.remove(); };
    if (reduced()) gone();
    else { el.addEventListener('transitionend', gone, { once: true }); setTimeout(gone, 700); }
    // the footer may have been drawn again while it was open: focus goes back to the Sources button there now
    const back = returnTo?.isConnected ? returnTo : document.getElementById('sources');
    if (back && document.activeElement && el.contains(document.activeElement)) back.focus();
  }
  function fill(k, t, b) {
    el.dataset.kind = k;
    el.querySelector('#drawer-h').textContent = t;
    el.querySelector('.dr-body').innerHTML = b;
  }
  el.querySelector('[data-close]').addEventListener('click', close);
  document.addEventListener('pointerdown', onDown, true);

  el.hidden = false;
  void el.offsetWidth;   // let the closed position apply before it slides in
  el.classList.add('open');
  el.querySelector('[data-close]').focus({ preventScroll: true });
  current = { el, close, fill };
  return current;
}

const TITLE = 'Where each holding\'s figures come from.';
// Every holding, then notes, then the tab's line.
function lookBody(ctx, notes, foot) {
  const acctName = id => ctx.h.accounts.find(a => a.id === ctx.h.holdings.find(x => x.id === id)?.acct)?.name || '';
  return `
      <table class="srcs">
        <thead><tr><th>Holding</th><th>Account</th><th>Holdings as of</th><th>Source</th><th class="r">Coverage</th><th></th></tr></thead>
        <tbody>${ctx.lt.rows.map(r => {
          const [asof, src, cov, fl] = cells(r, ctx);
          return `<tr class="hold"><td class="ho"><b>${esc(r.sym || '')}</b><span>${esc(holdingName(r, ctx))}</span></td><td>${esc(acctName(r.id))}</td>
            <td>${asof}</td><td class="so">${src}</td><td class="r">${cov}</td><td>${fl}</td></tr>`;
        }).join('')}</tbody>
      </table>
      ${["Coverage: the share of a fund's holdings known to be stock, bonds, cash or another kind of asset. Partial: part of the fund sits in derivatives or isn't listed line by line. Older filing: a newer list of holdings may exist.",
        ...notes, foot].map(n => `<p class="dr-note">${esc(n)}</p>`).join('')}`;
}

export function openSources(ctx, { returnTo } = {}) {
  if (current) return current;
  return drawer('look', TITLE, lookBody(ctx, [], footLine(ctx.lt, ctx.lib, ctx.docs)), returnTo);
}

// The Mix tab's drawer: the same list, with the comparison fund and how the money is sorted. ctx is the tab's.
const mixBody = ctx => lookBody(ctx, mixNotes(ctx), mixFootLine(ctx));
export function openMixSources(ctx, { returnTo } = {}) {
  if (current) return current;
  return drawer('mix', TITLE, mixBody(ctx), returnTo);
}
// The comparison funds have come in, or have failed: the Mix drawer, if it is open, says so.
export function fillMixSources(ctx) {
  if (current?.el.dataset.kind === 'mix') current.fill('mix', TITLE, mixBody(ctx));
}

// The Taxes & location tab's drawer: each holding's tax source and its date, then how the figures are worked out.
// ctx is the tab's (js/views/taxes.js); sale: part 3 is shown.
const TAX_TITLE = 'Where each holding\'s tax figures come from.';
function taxBody(ctx, sale) {
  const t = taxesOf(ctx), recOf = r => { const c = ctx.res.get(r.id)?.cls; return c != null ? ctx.tax?.get(c) ?? null : null; };
  return `
      <table class="srcs tx">
        <thead><tr><th>Holding</th><th>Account</th><th>Figures</th><th>Tax source and date</th></tr></thead>
        <tbody>${t.rows.map(r => {
          const s = taxSource(r, recOf(r), ctx.stand);
          const what = s.link ? `<a href="${esc(s.link)}" target="_blank" rel="noopener">${esc(s.what)}</a>` : esc(s.what);
          return `<tr class="hold${s.src ? '' : ' none'}" data-id="${esc(r.id)}"><td class="ho"><b>${esc(r.sym || '')}</b><span>${esc(holdingName(r, ctx))}</span></td><td>${esc(r.acct || '')}</td>
            <td>${s.src ? srcLabel(s.src) : DASH}</td><td class="so">${what}${s.detail ? `<small>${esc(s.detail)}</small>` : ''}</td></tr>`;
        }).join('')}</tbody>
      </table>
      ${taxNotes({ sale }).map(n => `<p class="dr-note">${esc(n)}</p>`).join('')}
      <p class="dr-note">${ratesSource(ctx.rates)}</p>
      <p class="dr-note">${esc(taxesFootLine(ctx, ctx.lib, { rates: false }))}</p>`;
}
const waitBody = failed => `<p class="dr-note tx-wait" role="status">${esc(taxWait(failed))}</p>`;

export function openTaxSources(ctx, { returnTo, sale = false } = {}) {
  if (current) return current;
  return drawer('tax', TAX_TITLE, taxBody(ctx, sale), returnTo);
}

// The same drawer while the tab's figures are on their way, or after they failed: it says so.
export function openTaxWait(failed, { returnTo } = {}) {
  if (current) return current;
  return drawer('tax-wait', TAX_TITLE, waitBody(failed), returnTo);
}

// Once the figures are in (ctx) or have failed (null), a waiting drawer that is open shows them, or says they failed.
// True when there was one.
export function fillTaxSources(ctx, { sale = false } = {}) {
  if (current?.el.dataset.kind !== 'tax-wait') return false;
  if (ctx) current.fill('tax', TAX_TITLE, taxBody(ctx, sale));
  else current.fill('tax-wait', TAX_TITLE, waitBody(true));
  return true;
}
