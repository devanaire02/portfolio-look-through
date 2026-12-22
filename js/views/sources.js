// Where the figures come from: the sources line under the page, and a drawer listing every holding with its
// date, source, coverage and flags. The drawer closes on a click outside it, on Esc, or with its Close button.
import { date, esc, pct } from '../format.js';
import { holdingName, srcLink, flags } from './panel.js';

export const TI_LINE = 'Some ETF holdings: TickerInside (tickerinside.com), CC BY 4.0';

const usedTi = (lt, lib, docs) => !!lib?.usedTickerInside?.(docs) || lt.rows.some(r => r.live || r.src === 'tickerinside');

// One line: the holdings dates, fees, TickerInside when used, and when the library was built.
export function footLine(lt, lib, docs) {
  const dates = lt.rows.map(r => r.asof).filter(d => date(d)).sort();
  const out = [];
  if (dates.length) {
    const a = date(dates[0]), b = date(dates[dates.length - 1]);
    out.push(`Holdings from each fund's latest filing (${a === b ? a : `${a} to ${b}`}).`);
  }
  out.push('Fees from fund prospectuses.');
  if (usedTi(lt, lib, docs)) out.push(`${TI_LINE}.`);
  const built = date(lib?.manifest?.built);
  if (built) out.push(`Library built ${built}${lib.saved ? ' (saved copy)' : ''}.`);
  return out.join(' ');
}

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
export function taxesFootLine(ctx, lib) {
  const r = ctx.rates, out = [`Federal rates for ${r.year}, last verified ${date(r.lastVerified) || 'on an unknown date'}.`];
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

let current = null;   // { el, close } while the drawer is open
export const sourcesOpen = () => !!current;
export const closeSources = () => current?.close();

export function openSources(ctx, { returnTo } = {}) {
  if (current) return current;
  const { lt } = ctx;
  const acctName = id => ctx.h.accounts.find(a => a.id === ctx.h.holdings.find(x => x.id === id)?.acct)?.name || '';
  const el = document.createElement('aside');
  el.className = 'drawer'; el.id = 'drawer'; el.hidden = true;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-labelledby', 'drawer-h');
  el.innerHTML = `
    <header class="dr-head">
      <div><p class="kicker">Sources</p><h3 id="drawer-h">Where each holding's figures come from.</h3></div>
      <button type="button" class="line" data-close>Close</button>
    </header>
    <div class="dr-body">
      <table class="srcs">
        <thead><tr><th>Holding</th><th>Account</th><th>Holdings as of</th><th>Source</th><th class="r">Coverage</th><th></th></tr></thead>
        <tbody>${lt.rows.map(r => {
          const [asof, src, cov, fl] = cells(r, ctx);
          return `<tr class="hold"><td class="ho"><b>${esc(r.sym || '')}</b><span>${esc(holdingName(r, ctx))}</span></td><td>${esc(acctName(r.id))}</td>
            <td>${asof}</td><td class="so">${src}</td><td class="r">${cov}</td><td>${fl}</td></tr>`;
        }).join('')}</tbody>
      </table>
      <p class="dr-note">Coverage: the share of a fund's holdings that could be sorted. Partial: part of the fund sits in derivatives or isn't listed line by line. Older filing: a newer list of holdings may exist.</p>
      <p class="dr-note">${esc(footLine(lt, ctx.lib, ctx.docs))}</p>
    </div>`;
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
    if (returnTo && document.activeElement && el.contains(document.activeElement)) returnTo.focus();
  }
  el.querySelector('[data-close]').addEventListener('click', close);
  document.addEventListener('pointerdown', onDown, true);

  el.hidden = false;
  void el.offsetWidth;   // let the closed position apply before it slides in
  el.classList.add('open');
  el.querySelector('[data-close]').focus({ preventScroll: true });
  current = { el, close };
  return current;
}
