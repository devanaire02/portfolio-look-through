// The figures panel on the right: the household whole, one company, or one holding. Each function returns
// html; every string from the data is escaped, and links from the data are kept only when they are https.
import { usd, pct, date, esc, safeUrl } from '../format.js';
import { costs } from '../engine/costs.js';
import { taxes } from '../engine/taxes.js';
import { overlapOf, pairs } from '../engine/overlap.js';
import { BOND_LABELS } from '../import/bonds.js';
import { TYPE_LABELS } from './holdings.js';

// ----- names and counts shared with the views -----

const NICE = { NVDA: 'NVIDIA', AAPL: 'Apple', GOOGL: 'Alphabet', GOOG: 'Alphabet', MSFT: 'Microsoft', AVGO: 'Broadcom', AMZN: 'Amazon', MU: 'Micron',
  TSM: 'Taiwan Semiconductor', META: 'Meta Platforms', TSLA: 'Tesla', AMD: 'AMD', LLY: 'Eli Lilly', 'BRK.B': 'Berkshire Hathaway', JPM: 'JPMorgan Chase',
  V: 'Visa', WMT: 'Walmart', ORCL: 'Oracle', XOM: 'Exxon Mobil' };
const titleCase = s => (s && s === s.toUpperCase() && /[A-Z]/.test(s) ? s.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()) : s);

// A company's everyday name: "NVIDIA" for "NVIDIA Corp", "Exxon Mobil" for "EXXON MOBIL CORP".
export function nice(n, t) {
  if (NICE[t]) return NICE[t];
  let s = titleCase(String(n || t || '').replace(/\s+/g, ' ').trim());
  for (let i = 0; i < 2; i++) s = s.replace(/[,/]?\s*\b(Inc|Corp|Corporation|Co|Ltd|Plc|Holdings|Company|NV|N\.V\.|SA|S\.A\.|AG|SE|The)\.?$/i, '');
  return s || String(t || '');
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
export const word = n => (n >= 0 && n <= 20 ? WORDS[n] : n.toLocaleString('en-US'));
export const Word = n => { const w = word(n); return w[0].toUpperCase() + w.slice(1); };
export const count = n => n.toLocaleString('en-US');
const plural = (n, one, many = one + 's') => `${count(n)} ${n === 1 ? one : many}`;

// What the household holds: "funds" when every holding is a fund, "holdings" otherwise.
export const holdingNoun = (ctx, n) => {
  const funds = ctx.lt.rows.every(r => r.kind === 'fund' || r.kind === 'trust' || ctx.res.get(r.id)?.by === 'none');
  return n === 1 ? (funds ? 'fund' : 'holding') : (funds ? 'funds' : 'holdings');
};

const docOf = (ctx, id) => {
  const r = ctx.res.get(id);
  return r?.kind === 'fund' || r?.kind === 'trust' ? ctx.docs?.get(r.series) ?? r.doc ?? null : null;
};

// A holding's display name: the library's fund name, else the name as found.
export function holdingName(row, ctx) {
  const r = ctx.res.get(row.id);
  if (r?.kind === 'stock') return nice(row.name, row.sym);
  const lib = r?.kind === 'fund' || r?.kind === 'trust' ? ctx.lib?.fund?.(row.sym)?.n : null;
  return lib || titleCase(row.name) || row.sym || 'Unnamed holding';
}

// The distinct funds (one per series) and direct holdings a company comes through.
export function through(c, ctx) {
  const series = new Set();
  let direct = 0;
  for (const v of c.via) { const r = ctx.res.get(v.id); if (r?.kind === 'fund' && r.series) series.add(r.series); else direct++; }
  return { funds: series.size, direct };
}
export function throughText(c, ctx) {
  const { funds, direct } = through(c, ctx);
  const f = funds ? (funds === 1 ? 'one fund' : `${count(funds)} funds`) : '';
  return [f, direct ? 'shares held directly' : ''].filter(Boolean).join(' and ');
}

const seriesCount = ctx => new Set([...ctx.res.values()].filter(r => r?.kind === 'fund' && r.series).map(r => r.series)).size;
const acctOf = (ctx, id) => ctx.h.accounts.find(a => a.id === ctx.h.holdings.find(x => x.id === id)?.acct) || null;
export function acctTitle(a) {
  if (!a) return '';
  const type = TYPE_LABELS[a.type];
  const said = { taxable: /taxable/i, traditional: /traditional/i, roth: /roth/i, hsa: /\bhsa\b|health savings/i }[a.type];
  return type && !(said && said.test(a.name)) ? `${a.name} · ${type}` : a.name;
}

// One costs summary per ctx.
const COSTS = new WeakMap();
export function costsOf(ctx) {
  if (!COSTS.has(ctx)) COSTS.set(ctx, costs(ctx.h, ctx.res, ctx.lib));
  return COSTS.get(ctx);
}

// One tax summary per household and bracket (the Taxes & location tab's ctx: rates, tax, stand and bracket).
const TAXES = new WeakMap();
export function taxesOf(ctx) {
  const o = ctx.bracket.opts, key = `${o.ord}|${o.qual}|${o.niit}`;
  let m = TAXES.get(ctx.h);
  if (!m) TAXES.set(ctx.h, (m = new Map()));
  if (!m.has(key)) m.set(key, taxes(ctx.h, ctx.res, ctx.docs, ctx.tax, ctx.stand, ctx.rates, o));
  return m.get(key);
}

// The company that comes through the most funds (the larger one on a tie).
export function mostVia(ctx) {
  let best = null, n = 0;
  for (const c of ctx.lt.companies) { const k = through(c, ctx).funds; if (k > n) { best = c; n = k; } }
  return best ? { c: best, n } : null;
}

// The two funds that hold the most of the same companies, or null when there is no pair, or when even the
// most alike pair shares so little that it rounds to 0% (then nothing is claimed about them overlapping).
export const SHARES_NONE = 0.005;
export const topPair = ctx => {
  const p = ctx.groups?.length >= 2 ? pairs(ctx.groups)[0] || null : null;
  return p && p.v >= SHARES_NONE ? p : null;
};

const SRC = { sec_nport: 'SEC filing', tickerinside: 'TickerInside' };
export const srcName = s => SRC[s] || (s ? 'Fund filing' : '');
export function srcLink(row) {
  const name = srcName(row.src), url = safeUrl(row.url);
  if (!name) return '';
  return url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(name)}</a>` : esc(name);
}
export const flags = row => [row.partial ? '<span class="chip">partial</span>' : '', row.stale ? '<span class="chip">older filing</span>' : ''].join('');

// A big name sized to fit the panel.
const bigName = s => `<p class="big ${s.length <= 9 ? 'sm' : s.length <= 15 ? 'xs' : 'xxs'}">${esc(s)}</p>`;
const row = (dt, dd, cls = '') => `<div${cls ? ` class="${cls}"` : ''}><dt>${dt}</dt><dd>${dd}</dd></div>`;

// ----- the household -----

export function homePanel(ctx) {
  const { lt } = ctx, n = lt.companies.length, nHold = lt.rows.length;
  const top = lt.companies.slice(0, 10), m = mostVia(ctx), funds = seriesCount(ctx);
  const say = !n ? 'No company comes through these holdings: they hold bonds, cash and other assets.'
    : m && m.n >= 2 ? `${esc(nice(m.c.n, m.c.t))} comes to the household through <b>${m.n} of its ${funds} funds</b>.`
      : `${esc(nice(top[0].n, top[0].t))} is the largest company inside: <span class="n">${usd(top[0].usd)}</span>.`;

  const figs = [];
  if (n && lt.total > 0) {
    const share = top.reduce((s, c) => s + c.usd, 0) / lt.total;
    figs.push(row(top.length === 10 && n > 10 ? 'Ten largest companies, together' : `The ${word(top.length)} ${top.length === 1 ? 'company' : 'companies'}, together`, pct(share), 'g'));
  }
  const tp = topPair(ctx);
  if (tp) figs.push(row(`${esc(tp.a.label)} and ${esc(tp.b.label)} hold the same`, pct(tp.v, 0)));
  const cs = costsOf(ctx), unknownCost = cs.unknown.count;
  figs.push(row(`Fund costs a year${cs.yearly !== null && unknownCost ? `<small>${plural(unknownCost, 'holding')} not known yet, left out</small>` : ''}`,
    cs.yearly === null ? `not known yet` : usd(cs.yearly)));
  const figNote = cs.yearly === null && unknownCost ? `<p class="pnote">Costs are not known yet for ${plural(unknownCost, 'holding')}.</p>` : '';

  const a = lt.alloc;
  const mixRows = lt.hasShort ? mix3(a) : `<dl class="rows">
    ${row('U.S. stocks', pct(a.net.us_stock))}
    ${row('International stocks', pct(a.net.intl_stock))}
    ${row('Bonds', pct(a.net.bond))}
    ${row('Cash and other', pct(a.net.cash + a.net.other))}
    ${a.net.not_classified > 0.0005 ? row('Not yet sorted', pct(a.net.not_classified)) : ''}
  </dl>`;

  const dates = lt.rows.map(r => r.asof).filter(d => date(d)).sort();
  return `
    <p class="k">What ${count(nHold)} ${nHold === 1 ? 'holding holds' : 'holdings hold'}, opened up</p>
    <p class="big">${count(n)}<span class="unit">${n === 1 ? 'company' : 'companies'}</span></p>
    <p class="say">${say}</p>
    <h3>${Word(figs.length)} ${figs.length === 1 ? 'figure' : 'figures'} to start with</h3>
    <dl class="rows">${figs.join('')}</dl>${figNote}
    <h3>The mix</h3>
    ${mixRows}
    ${bondsBlock(lt)}
    <h3>Coverage <span class="num">${pct(lt.coverage, 0)}</span></h3>
    <p class="src opt">${dates.length ? `Each fund as of its own latest filing; the oldest is ${date(dates[0])}.` : 'No fund holdings files in this household.'}</p>`;
}

// Long, short and net, side by side, when some fund holds short positions.
function mix3(a) {
  const keys = [['us_stock', 'U.S. stocks'], ['intl_stock', 'International stocks'], ['bond', 'Bonds'], ['cash', 'Cash'], ['other', 'Other'], ['not_classified', 'Not yet sorted']]
    .filter(([k]) => k !== 'not_classified' || a.net.not_classified > 0.0005);
  return `<table class="mix3"><thead><tr><th></th><th>Long</th><th>Short</th><th>Net</th></tr></thead><tbody>${
    keys.map(([k, l]) => `<tr><th>${l}</th><td>${pct(a.long[k])}</td><td>${pct(a.short[k])}</td><td>${pct(a.net[k])}</td></tr>`).join('')}</tbody></table>`;
}

function bondsBlock(lt) {
  const b = lt.bonds;
  if (!(b.usd > 0)) return '';
  const fundBonds = b.usd - b.own.usd, out = [];
  const same = fundBonds > 0.5 && Math.abs(b.durCover - b.igCover) < 0.005;   // one note for both when they cover the same dollars
  const on = c => `<small>on ${pct(c, 0)} of fund bond dollars</small>`;
  if (fundBonds > 0.5) {
    out.push(row(`Fund bond duration${same ? '' : on(b.durCover)}`, b.dur != null ? `${b.dur.toFixed(1)} years` : 'not given'));
    out.push(row(`Investment grade, approximate${same ? '' : on(b.igCover)}`, b.ig != null ? pct(b.ig, 0) : 'not given'));
  }
  for (const [t, v] of Object.entries(b.own.byType).sort((x, y) => y[1] - x[1])) out.push(row(esc(BOND_LABELS[t] || BOND_LABELS.other), usd(v)));
  if (b.own.years != null) out.push(row('Individual bonds, years to maturity', b.own.years.toFixed(1)));
  return `<h3>Bonds${same ? ` <span class="dim">on ${pct(b.durCover, 0)} of fund bond dollars</span>` : ''}</h3><dl class="rows">${out.join('')}</dl>`;
}

// ----- one company -----

export function companyPanel(c, ctx) {
  const name = nice(c.n, c.t), share = ctx.lt.total > 0 ? c.usd / ctx.lt.total : null;
  const via = [...c.via].sort((x, y) => y.usd - x.usd).slice(0, 8);
  const label = id => {
    const r = ctx.lt.rows.find(x => x.id === id), a = acctOf(ctx, id);
    return `${esc(r?.sym || (r ? holdingName(r, ctx) : ''))}${a ? `&ensp;<span class="dim">${esc(a.name)}</span>` : ''}`;
  };
  return `
    <p class="k">${esc(c.t || '')}</p>
    ${bigName(name)}
    <p class="big xs">${usd(c.usd)}</p>
    <p class="say">${share !== null ? `<span class="n">${pct(share)}</span> of the household, ` : ''}through ${esc(throughText(c, ctx))}.</p>
    <h3>Where it comes from</h3>
    <dl class="rows">${via.map(v => row(label(v.id), usd(v.usd))).join('')}</dl>
    ${c.via.length > via.length ? `<p class="pnote">and ${plural(c.via.length - via.length, 'more holding')}.</p>` : ''}
    <p class="src">Click anywhere else to go back.</p>`;
}

// ----- one holding -----

export function fundPanel(r, ctx) {
  const res = ctx.res.get(r.id), doc = docOf(ctx, r.id), a = acctOf(ctx, r.id), name = holdingName(r, ctx);
  const kind = res?.kind || 'other', unsorted = !res || res.by === 'none' || (kind === 'fund' && !doc);
  const cost = costsOf(ctx).rows.find(x => x.id === r.id);
  const rows = [row('Value', usd(r.value), 'g')];
  let extra = '', src = 'Click anywhere else to go back.';

  if (kind === 'fund' && doc) {
    const inside = (doc.pos || []).filter(p => p.a === 'stock' && p.p > 0).length;
    const stockShare = (doc.x?.alloc?.long?.us_stock || 0) + (doc.x?.alloc?.long?.intl_stock || 0);
    rows.push(row('Companies inside', inside ? count(inside) : stockShare > 0.005 ? 'not listed' : 'none (bonds and cash)'));
    rows.push(row('Net expense ratio', cost?.net != null ? pct(cost.net, 2) : 'unknown'));
    rows.push(row('Holdings as of', date(r.asof) || 'date not given'));
    rows.push(row('Source', srcLink(r) || 'not given'));
    rows.push(row('Coverage', r.cov != null ? pct(r.cov, 0) : 'coverage unknown'));
    const fof = (doc.fof || []).filter(f => f?.s);
    if (fof.length) {
      extra += `<h3>Funds it holds</h3><dl class="rows">${fof.slice(0, 6).map(f => {
        const nm = ctx.lib?.seriesName?.(f.s);
        return row(esc(nm?.t || nm?.n || 'A fund not in the library'), f.w != null ? pct(f.w, 0) : 'unknown');
      }).join('')}</dl>`;
    }
    const g = ctx.groups?.find(x => x.id === res.series);
    const others = g ? ctx.groups.filter(x => x !== g).map(x => [x, overlapOf(g, x)]).filter(([, v]) => v > 0).sort((p, q) => q[1] - p[1]).slice(0, 3) : [];
    if (others.length && !fof.length) {
      extra += `<h3>Holds the same as</h3><dl class="rows">${others.map(([x, v]) => row(esc(x.label), pct(v, 0))).join('')}</dl>`;
      src = 'Overlap is the share of weight both funds hold in the same companies.';
    }
  } else if (kind === 'trust') {
    rows.push(row('Counts as', esc(res.asset || 'other')));
    rows.push(row('Net expense ratio', cost?.net != null ? pct(cost.net, 2) : 'unknown'));
  } else if (kind === 'stock') {
    rows.push(row('Held', 'directly'));
    rows.push(row('Country', res.c ? esc(res.c) : 'not given'));
  } else if (kind === 'bond') {
    rows.push(row('Type', esc(BOND_LABELS[res.bondType] || BOND_LABELS.other)));
    if (date(res.maturity)) rows.push(row('Matures', date(res.maturity)));
  } else if (kind === 'cash') {
    rows.push(row('Counts as', 'cash'));
    if (res.mmf) rows.push(row('Net expense ratio', cost?.net != null ? pct(cost.net, 2) : 'unknown'));
  }
  if (unsorted) {
    rows.push(row('What it is', 'Not yet sorted'));
    src = esc(res?.reason || ctx.lt.unknown.find(u => u.id === r.id)?.reason || 'Not identified.');
  }
  const head = r.sym ? bigName(r.sym) : '';
  return `
    <p class="k">${esc(acctTitle(a))}</p>
    ${head}
    <p class="say">${esc(name)}</p>
    <dl class="rows">${rows.join('')}</dl>
    ${flags(r) ? `<p class="pflags">${flags(r)}</p>` : ''}
    ${extra}
    <p class="src">${src}</p>`;
}
