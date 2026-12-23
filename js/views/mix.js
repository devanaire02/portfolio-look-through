// What the parts of the Mix tab share: the comparison chosen and remembered, the comparison funds read, and the
// pieces of page every part draws the same way. A part is a view that follows the contract in js/views/threads.js,
// with two more methods:
//   relayout()         the sheet changed size, or the comparison funds came in: draw again, keeping what is picked
//   back() (optional)  the panel's back button (class "back"): nothing picked any more
// Its beats take one argument: beats(true) counts the step that a comparison still on its way will add.
// ctx is the Look-through tab's ctx with:
//   mix        the household's stock money, sorted (js/engine/mix.js)
//   cmp        { VT, VTI }, each a mix with its fund's ticker, name, asof and src, or null when it couldn't be read;
//              null while they are still on their way
//   cmpFailed  true when the comparison chosen couldn't be read
//   cmpLate    true on a page printed before the comparison was in
//   choice     which comparison is chosen (cmpChoice below): one for the page, shared by every part
// Every share is of the household's stock money. A comparison that isn't there leaves no marks and no figures.
import { usd, pct, esc } from '../format.js';
import { norm } from '../resolve.js';
import { mixOf, share, furthest } from '../engine/mix.js';

export const presenting = () => document.body.classList.contains('presenting');
export const UN = 'not_classified';   // the engine's key for money not sorted yet
export const wait = ms => new Promise(r => setTimeout(r, ms));
export const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
export const svgEl = (tag, attrs, parent) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
  parent?.appendChild(e);
  return e;
};
// In Present, a picture that runs past the foot of a short sheet is brought up into view.
export function bringUp(el, pic) {
  if (!presenting()) return;
  el.scrollTop = 0;
  const p = pic.getBoundingClientRect(), s = el.getBoundingClientRect(), past = Math.max(0, p.bottom - s.bottom);
  el.scrollTop = past && p.top - past - s.top < 3 * rem() ? p.top - s.top : past;   // with nothing cut off just above it
}

// ----- the comparison -----

export const CMP = { VT: 'total-world fund', VTI: 'total U.S. fund' };
const CMP_LABELS = { VT: 'Total world (VT)', VTI: 'Total U.S. (VTI)' };
export const CMP_KEY = 'lt:cmp';
const pageStore = { get: () => globalThis.localStorage.getItem(CMP_KEY), set: v => globalThis.localStorage.setItem(CMP_KEY, v) };

// The page's one choice, remembered. Storage may be blocked; the switch then works for the visit.
export function cmpChoice(store = pageStore) {
  let key = null;
  try { key = store.get(); } catch { /* blocked */ }
  if (!Object.hasOwn(CMP, key)) key = 'VT';
  return {
    get key() { return key; },
    pick(k) { if (!Object.hasOwn(CMP, k)) return; key = k; try { store.set(k); } catch { /* blocked */ } },
  };
}

// Both comparison funds, sorted: plain reads of the library's own files. One that can't be read is null. had: what an
// earlier read brought in, kept as it is.
export async function readCmp(lib, had = null) {
  const one = async ticker => {
    if (had?.[ticker]) return had[ticker];
    try {
      const f = lib.fund(ticker), doc = f ? await lib.doc(f.s) : null, m = doc ? mixOf(doc, lib) : null;
      return m?.stock ? { ...m, ticker, name: f.n, asof: doc.asof, src: doc.src } : null;
    } catch { return null; }
  };
  const [VT, VTI] = await Promise.all(['VT', 'VTI'].map(one));
  return { VT, VTI };
}

// The comparison chosen, or null when it isn't there (yet), and what it is called.
export const cmpOf = ctx => ctx.cmp?.[ctx.choice.key] || null;
export const cmpName = ctx => CMP[ctx.choice.key];

export const cmpControl = ctx => `<div class="cmp"><span>Compare with</span><div class="seg" role="group" aria-label="Comparison fund">${Object.entries(CMP_LABELS)
  .map(([k, label]) => `<button type="button" data-cmp="${k}" aria-pressed="${k === ctx.choice.key}">${label}</button>`).join('')}</div></div>`;

// Wires a part's comparison switch: redraw() is called once another fund is chosen.
export function onCompare(el, ctx, redraw) {
  el.addEventListener('click', e => {
    const b = e.target.closest('button[data-cmp]');
    if (!b || presenting() || b.dataset.cmp === ctx.choice.key) return;
    ctx.choice.pick(b.dataset.cmp);
    redraw();
  });
}

// The switch and the line that says why there is no comparison, matched to the choice.
export const CMP_MISSING = "The comparison fund couldn't be read just now, so only the household is shown.";
export const CMP_LATE = 'The comparison fund was still being read when this was printed.';
export const cmpMissing = '<p class="miss" role="status" hidden></p>';
export function syncCompare(el, ctx) {
  for (const b of el.querySelectorAll('button[data-cmp]')) b.setAttribute('aria-pressed', String(b.dataset.cmp === ctx.choice.key));
  const p = el.querySelector('.miss');
  p.textContent = ctx.cmpLate ? CMP_LATE : CMP_MISSING;
  p.hidden = !ctx.cmpFailed;
}
// In Present the panel says it instead (css/mix.css leaves it off the sheet): there it can come in and move nothing.
export const missNote = ctx => (presenting() && ctx.cmpFailed ? `<p class="miss">${CMP_MISSING}</p>` : '');

// ----- figures -----

// A share, one decimal: something is never shown as 0.0%. As text; escape it on its way into html.
export const shr = f => (f > 0 && f < 0.0005 ? '<0.1%' : pct(f));
// A share in a headline, in whole percents: something is never "0%", and nearly all is never "100%".
export const headShr = f => (f > 0 && f < 0.005 ? 'under 1%' : f < 1 && f >= 0.995 ? 'over 99%' : pct(f, 0));
export const cap = s => s[0].toUpperCase() + s.slice(1);   // for one that opens a sentence

// ----- what can't be ranked -----
// What each part can't sort, as a share of a mix's stock money, and the words for it.
const LACKS = {
  sector: { of: m => share(m, 'sector', UN), no: 'sector', its: 'sectors' },
  region: { of: m => share(m, 'region', UN), no: 'region', its: 'regions' },
  size: { of: m => (m.usNoStyle + m.small + m.intl.N) / m.stock, no: 'size or style', its: 'sizes and styles' },   // on neither the grid nor the strip
};
const BLIND = 0.1 + 1e-9;   // ten points, and a hair for rounding

// The household's unsorted share on a part when it is more than ten points above the comparison's; otherwise 0. The gaps
// between the two are then as likely in what is known as in what is held, so nothing on the part, on screen, in Present
// or on paper, ranks them or says which holds more.
export function unranked(ctx, part) {
  const c = cmpOf(ctx), { of } = LACKS[part], mine = c ? of(ctx.mix) : 0;
  return c && mine - of(c) > BLIND ? mine : 0;
}

// What an entry comes from, largest first: [{ label, fund, usd }]. One entry per fund (a series, labeled with every
// ticker it is held under), and one per stock held directly.
export function sources(ctx, via) {
  const by = new Map();
  for (const v of via || []) {
    const r = ctx.res.get(v.id), hold = ctx.h.holdings.find(x => x.id === v.id), fund = r?.kind !== 'stock';
    const key = fund ? `fund ${r?.series ?? v.id}` : `stock ${r.k}`;
    let e = by.get(key);
    if (!e) { e = { tickers: [], fund, usd: 0 }; by.set(key, e); }
    const t = hold?.sym ? norm(hold.sym) : hold?.desc;
    if (t && !e.tickers.includes(t)) e.tickers.push(t);
    e.usd += v.usd;
  }
  return [...by.values()].map(({ tickers, fund, usd: v }) => ({ label: tickers.join(' · ') || 'Unnamed holding', fund, usd: v })).sort((a, b) => b.usd - a.usd);
}
export const fundNoun = (list, n = list.length) => `${list.every(s => s.fund) ? 'fund' : 'holding'}${n === 1 ? '' : 's'}`;

// ----- html -----

// Html whose "total-world" stays on one line. The words are as they were; only the break at the hyphen is gone.
export const unbroken = html => html.replaceAll('total-world', '<span class="nb">total-world</span>');

// A part's heading. The kicker is text; the headline and lead are html.
export const frame = (kicker, headline, lead = '') => `<header><p class="kicker">${esc(kicker)}</p><h2>${headline}</h2>${lead ? `<p class="lead">${lead}</p>` : ''}</header>`;

// The panel's rows furthest from the comparison, six at most, from [label, household's share, comparison's share].
// Two figures that read the same are not a difference; with none left, or no comparison, there is no list. Where a part
// ('sector', 'region' or 'size') can't be ranked, one sentence says why in place of the list.
export function farRows(ctx, part, pairs) {
  const bare = unranked(ctx, part);
  if (bare) return unbroken(`<p class="say sep"><b>${cap(headShr(bare))}</b> of the stock money has no ${LACKS[part].no} yet, so its ${LACKS[part].its} aren't ranked against the ${cmpName(ctx)}.</p>`);
  const far = cmpOf(ctx) ? furthest(pairs.filter(([, mine, theirs]) => shr(mine) !== shr(theirs))) : [];
  return far.length ? unbroken(`<h3><span>Furthest from the ${cmpName(ctx)}</span></h3><dl class="rows far">${far
    .map(([label, mine, theirs]) => `<div class="g"><dt>${esc(label)}<small>${esc(shr(theirs))} in the ${cmpName(ctx)}</small></dt><dd>${esc(shr(mine))}</dd></div>`).join('')}</dl>`) : '';
}

const MOST = 9;   // rows of a panel list; two or more past that are counted and summed in a line
// The panel's list of what an entry comes from.
export function sourceRows(ctx, via) {
  const all = sources(ctx, via), shown = all.slice(0, all.length > MOST + 1 ? MOST : all.length), rest = all.slice(shown.length);
  if (!all.length) return '';
  return `<h3>The ${fundNoun(all, 2)} it comes from</h3><dl class="rows">${shown.map(s => `<div class="g"><dt>${esc(s.label)}</dt><dd>${usd(s.usd)}</dd></div>`).join('')}</dl>`
    + (rest.length ? `<p class="pnote">and ${rest.length} more ${fundNoun(rest)}, ${usd(rest.reduce((t, s) => t + s.usd, 0))} in all.</p>` : '');
}

// Said in the panel's small note when some of the household couldn't be read.
export function unreadNote(ctx) {
  const v = ctx.mix.unread.usd;
  return v >= 0.5 ? `${usd(v)} of this household couldn't be read, so it isn't counted here.` : '';
}
export const smallNote = (...lines) => { const said = lines.filter(Boolean).join(' '); return said ? `<p class="src">${unbroken(esc(said))}</p>` : ''; };

// The top of the panel: the stock money, out of everything the household holds.
export function moneyTop(ctx) {
  const { stock } = ctx.mix, { total } = ctx.lt, big = usd(stock);
  return `<p class="k">The stock money</p><p class="big ${big.length > 10 ? 'xs' : 'sm'}">${big}</p>
    <p class="say">${total >= stock ? `of the household's ${usd(total)}. ` : ''}Bonds, cash and the rest are left out.</p>`;
}

// A part of a household with no stock: one line in place of the picture, and no steps.
export function noStock(el, ctx, kicker) {
  const line = unreadNote(ctx) ? 'No stock was found in what could be read, so there is nothing to sort here.' : 'This household holds no stock, so there is nothing to sort here.';
  el.innerHTML = `<div class="mxv">${frame(kicker, line)}</div>`;
  const panel = () => moneyTop(ctx) + smallNote(unreadNote(ctx));
  return { render() {}, relayout() {}, beats: () => [], beat() { ctx.setPanel(panel()); }, panel };
}
