// Each holding's federal tax drag: the yearly tax on what it pays out, as a fraction of its value, at the rates
// chosen. The best source available is used, and named: the fund's real distributions, then its own reported tax
// cost adjusted to the rates, then an estimate from broad stand-in funds. Federal only. Pure: no fetching, no DOM.
const NO_TAX = 'No tax figures for this holding yet.';
const NOT_STANDARD = "Tax figures for this kind of holding aren't published in a standard form.";
const POOL = 'Futures funds are taxed each year on gains, paid out or not; not estimated here.';
const PHYSICAL = 'Holds the asset itself; no yearly distributions.';
const MUNI_BOND = 'Interest on municipal bonds is generally free of federal income tax.';
const DEBIT = 'A debit or pending amount; no tax on it.';
const ESTIMATE = 'Estimated from broad stand-in funds.';
const TAX_FREE_CASH = 'Tax-exempt money market fund; its income is generally free of federal tax.';

const SHELTERED = new Set(['traditional', 'roth', 'hsa']);
const PHYSICAL_ASSETS = new Set(['gold', 'silver', 'platinum', 'palladium', 'bitcoin', 'ether']);   // grantor trusts: no distributions
const POOL_ASSETS = new Set(['commodities', 'oil', 'natural gas', 'agriculture']);                  // futures pools: taxed on gains yearly
const TAXABLE_BONDS = new Set(['treasury', 'agency', 'corporate', 'cd', 'foreign']);
const UNPUBLISHED_BONDS = new Set(['annuity', 'structured', 'private']);
const TAX_FREE_NAME = /\bmunic|tax[- ]?exempt|tax[- ]?free|\bmuni\b/i;   // a money market fund or cash position that holds munis
const STAND_KEYS = ['us_stock', 'intl_stock', 'bond', 'muni', 'cash'];
// Each stand-in counts as all of its own kind, written as a holdings doc so the same rules read it.
const STAND_DOCS = {
  us_stock: { x: { alloc: { long: { us_stock: 1 } } } },
  intl_stock: { x: { alloc: { long: { intl_stock: 1 } } } },
  bond: { x: { alloc: { long: { bond: 1 } } } },
  muni: { x: { alloc: { long: { bond: 1 } }, bondmix: { muni: 1 } } },
};
const LOOSE_MAX = 0.10;          // a fund with more than this in other or unclassified holdings is not estimated
const HIGH_YIELD = 0.06, STOCK_FUND = 0.9;   // a stock fund yielding more than this likely paid a recent gain distribution

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const share = v => Math.max(0, num(v) ?? 0);   // a missing or negative share counts as 0
// how: what the figure rests on, for the sources drawer ({ years, adjusted } for a reported cost, { stands } for an
// estimate from stand-in funds, the kinds whose stand-ins it used); null otherwise.
const found = (drag, src, note, how = null) => ({ drag, src, note, how });
const missing = note => ({ drag: null, src: null, note, how: null });

// What a holdings doc says about the fund's make-up; null without one. A futures-hedged fund's long side can add up
// to more than the fund, so its stock and exempt shares are held to 1.
function profileOf(doc) {
  const long = doc?.x?.alloc?.long;
  if (!long || typeof long !== 'object') return null;
  const muni = Math.min(1, share(doc.x.bondmix?.muni));
  return { long, muni, exempt: Math.min(1, share(long.bond) * muni), stock: Math.min(1, share(long.us_stock) + share(long.intl_stock)) };
}
const MMF = profileOf({ x: { alloc: { long: { cash: 1 } } } });   // a money market fund: all cash, income ordinary

// The fund's own reported tax cost, longest period first: { years, t } or null.
function reportedOf(rec) {
  for (const years of ['10', '5', '1']) {
    const t = num(rec?.tcr?.[years]);
    if (t !== null && t >= 0) return { years, t };
  }
  return null;
}

// Rule 1, real distributions: the trailing yield split by the tax makeup. Only when the makeup gives both kinds of
// gain distribution (a trailing yield can be mostly gains) and the fund's muni share is known.
function fromDistributions(rec, p, c) {
  const yld = num(rec?.yld), m = rec?.mix, ltcg = num(m?.ltcg), stcg = num(m?.stcg);
  if (!p || yld === null || ltcg === null || stcg === null || yld < 0 || ltcg < 0 || stcg < 0) return null;
  if (p.stock >= STOCK_FUND && yld > HIGH_YIELD) return null;
  const qdi = num(m.qdi) ?? 0, s199a = num(m.s199a) ?? 0, ftc = num(m.ftc_pct) ?? 0;
  const income = Math.max(0, yld - ltcg - stcg);
  const rInc = (1 - p.exempt) * (qdi * c.qual + s199a * c.ord * (1 - c.reitDeduction) + Math.max(0, 1 - qdi - s199a) * c.ord + c.n);
  return Math.max(0, income * rInc + ltcg * (c.qual + c.n) + stcg * (c.ord + c.n) - ftc * yld);
}

// Rule 2, the fund's own reported tax cost. It is taken as figured at the top rates without the 3.8%, and rescaled
// to the rates chosen by the fund's stock and taxable-bond shares. With neither, it is used as reported.
function fromReported(rec, p, c) {
  const r = reportedOf(rec);
  if (!r) return null;
  const L = p?.long ?? {};
  const s = share(L.us_stock) + share(L.intl_stock), b = share(L.bond) * (1 - (p?.muni ?? 0)) + share(L.cash);
  const top = s + b > 0 ? (c.Q * s + c.O * b) / (s + b) : 0;
  if (!(top > 0)) return { drag: r.t, years: r.years, adjusted: false };
  const chosen = (c.qual * s + c.ord * b) / (s + b);
  return { drag: r.t * chosen / top + r.t / top * c.n, years: r.years, adjusted: true };
}

const distNote = mix => `From the fund's distributions over the last year and its ${mix?.year != null ? `${mix.year} ` : ''}tax makeup.`;
const reportedNote = ({ years, adjusted }) =>
  `From the fund's own reported tax cost (${years}-year), ${adjusted ? 'adjusted to the rates shown' : 'as reported at top rates'}.`;

// Rules 1 then 2 on a holding's own record; null when neither can run.
function ownFigures(rec, p, c) {
  const d1 = fromDistributions(rec, p, c);
  if (d1 !== null) return found(d1, 'distributions', distNote(rec.mix));
  const d2 = fromReported(rec, p, c);
  return d2 ? found(d2.drag, 'reported', reportedNote(d2), { years: d2.years, adjusted: d2.adjusted }) : null;
}

// A yield taxed at one rate; null without a yield.
const yieldAt = (rec, rate) => { const y = num(rec?.yld); return y !== null && y >= 0 ? y * rate : null; };

// A stand-in's own drag. Cash income is ordinary, so the cash stand-in takes only its yield.
function standInDrag(key, rec, c) {
  if (key === 'cash') return yieldAt(rec, c.ord + c.n);
  return ownFigures(rec, profileOf(STAND_DOCS[key]), c)?.drag ?? null;
}

// Rule 3 for a fund: its stand-ins weighted by its make-up, with the kinds used. Null if a share it holds has no
// stand-in figure, or too much of it is unclassified.
function estimateFund(p, standIn) {
  if (!p) return null;
  const L = p.long, bond = share(L.bond);
  const parts = { us_stock: share(L.us_stock), intl_stock: share(L.intl_stock), bond: bond * (1 - p.muni), muni: bond * p.muni, cash: share(L.cash) };
  const known = STAND_KEYS.reduce((t, k) => t + parts[k], 0), loose = share(L.other) + share(L.not_classified);
  if (!(known > 0) || loose > LOOSE_MAX * (known + loose)) return null;
  let drag = 0;
  const keys = [];
  for (const k of STAND_KEYS) {
    if (parts[k] === 0) continue;
    const d = standIn(k);
    if (d === null) return null;
    drag += (parts[k] / known) * d;
    keys.push(k);
  }
  return { drag, keys };
}

const estimated = (d, keys) => (d === null ? missing(NO_TAX) : found(d, 'estimate', ESTIMATE, { stands: keys }));

function dragOf(r, rec, p, c, stand, standIn, taxFree) {
  switch (r?.kind) {
    case 'stock': return estimated(yieldAt(stand?.get?.('us_stock'), c.qual + c.n), ['us_stock']);
    case 'bond':
      if (r.bondType === 'muni') return found(0, 'estimate', MUNI_BOND);
      if (UNPUBLISHED_BONDS.has(r.bondType)) return missing(NOT_STANDARD);
      return TAXABLE_BONDS.has(r.bondType) ? estimated(yieldAt(stand?.get?.('bond'), c.ord + c.n), ['bond']) : missing(NO_TAX);
    case 'cash':
      if (taxFree) return found(0, 'estimate', TAX_FREE_CASH);
      return (r.cls != null && ownFigures(rec, MMF, c)) || estimated(standIn('cash'), ['cash']);
    case 'trust':
      if (PHYSICAL_ASSETS.has(r.asset)) return found(0, 'estimate', PHYSICAL);
      if (POOL_ASSETS.has(r.asset)) return missing(POOL);
      return ownFigures(rec, p, c) ?? missing(NO_TAX);
    case 'fund': {
      const own = ownFigures(rec, p, c);
      if (own) return own;
      const e = estimateFund(p, standIn);
      return estimated(e?.drag ?? null, e?.keys);
    }
    default: return missing(NO_TAX);   // unidentified
  }
}

// The foreign tax credit a year, as a fraction of value. Only a taxable account can use it. A fund on its own
// distributions gives its own; any other fund takes its international share of the international stand-in's.
function ftcOf(r, src, rec, p, stand) {
  const credit = s => Math.max(0, (num(s?.mix?.ftc_pct) ?? 0) * (num(s?.yld) ?? 0));
  if (src === 'distributions') return credit(rec);
  return r?.kind === 'fund' && p ? share(p.long.intl_stock) * credit(stand?.get?.('intl_stock')) : 0;
}

// The stock share and the muni-exempt share, for placing holdings across accounts.
function shapeOf(r, p, taxFree) {
  switch (r?.kind) {
    case 'fund': return { stock: p ? p.stock : null, exempt: p ? p.exempt : 0 };
    case 'stock': return { stock: 1, exempt: 0 };
    case 'bond': return { stock: 0, exempt: r.bondType === 'muni' ? 1 : 0 };
    case 'cash': return { stock: 0, exempt: taxFree ? 1 : 0 };
    case 'trust': return { stock: 0, exempt: 0 };
    default: return { stock: null, exempt: 0 };
  }
}

export function taxes(h, res, docs, tax, stand, rates, opts) {
  const c = { ord: opts.ord, qual: opts.qual, n: opts.niit ? rates.niit : 0, reitDeduction: rates.reitDeduction,
    Q: rates.qualified.at(-1), O: rates.ordinary.at(-1) };
  const memo = new Map();
  const standIn = k => { if (!memo.has(k)) memo.set(k, standInDrag(k, stand?.get?.(k) ?? null, c)); return memo.get(k); };
  const accts = new Map((h.accounts || []).map(a => [a.id, a]));
  let taxableUsd = 0, taxableBase = 0, shelteredUsd = 0, uCount = 0, uUsd = 0, dCount = 0, dUsd = 0;
  const rows = [];
  for (const x of h.holdings || []) {
    const value = num(x.value) ?? 0;
    const sym = x.sym || x.cusip || null;
    const r = res?.get?.(x.id) ?? null;
    const a = accts.get(x.acct);
    const acctType = a?.type || 'taxable';   // a holding whose account is missing counts as taxable
    const sheltered = SHELTERED.has(acctType);
    const rec = r?.cls != null ? tax?.get?.(r.cls) ?? null : null;
    const p = profileOf(docs?.get?.(r?.series) ?? r?.doc ?? null);
    // A library money market fund may carry no name of its own; the download's description usually says "MUNICIPAL".
    const taxFree = r?.kind === 'cash' && TAX_FREE_NAME.test([r?.name, x.desc].filter(Boolean).join(' '));
    const row = { id: x.id, sym, name: r?.name || x.desc || sym, acct: a?.name ?? null, acctId: x.acct ?? null, acctType, value,
      kind: r?.kind ?? null, asset: r?.kind === 'trust' ? r.asset ?? null : null, ...shapeOf(r, p, taxFree),
      drag: null, ftc: 0, usd: 0, sheltered, src: null, note: null, how: null, tcr: reportedOf(rec)?.t ?? null };
    rows.push(row);
    if (value < 0) { row.note = DEBIT; dCount += 1; dUsd += -value; continue; }   // a debit or pending outflow: no tax, and not a missing figure
    const d = dragOf(r, rec, p, c, stand, standIn, taxFree);
    row.drag = d.drag; row.src = d.src; row.note = d.note; row.how = d.how;
    row.ftc = ftcOf(r, d.src, rec, p, stand);
    if (d.drag === null) { uCount += 1; uUsd += value; continue; }
    if (sheltered) { shelteredUsd += value * d.drag; continue; }
    row.usd = value * d.drag;
    taxableUsd += row.usd; taxableBase += value;
  }
  return { rows, taxableUsd, taxableBase, sheltered: { usd: shelteredUsd }, unknown: { count: uCount, usd: uUsd }, debits: { count: dCount, usd: dUsd } };
}

// The gain on each taxable holding with a cost basis, the federal tax on it at the rates chosen, and how many years
// of the holding's own tax drag that equals. The download has no purchase dates, so a holding counts as long-term
// unless marked short. Long-term gains on precious-metal trusts are taxed as collectibles.
const COLLECTIBLES = new Set(['gold', 'silver', 'platinum', 'palladium']);
const COLLECTIBLE_RATE = 0.28;   // the most a long-term collectibles gain is taxed, before the 3.8%

function gainRate(r, term, rates, opts) {
  const n = opts.niit ? rates.niit : 0;
  if (term === 'short') return opts.ord + n;
  return (COLLECTIBLES.has(r.asset) ? Math.min(COLLECTIBLE_RATE, opts.ord) : opts.qual) + n;
}

export function basis(rows, h, rates, opts) {
  const held = new Map((h.holdings || []).map(x => [x.id, x]));
  const out = [];
  for (const r of rows) {
    const x = held.get(r.id), cost = num(x?.basis);
    if (r.sheltered || !(r.value > 0) || cost === null || cost < 0) continue;   // no tax on a sale inside a sheltered account
    const gain = r.value - cost;
    const term = x.term === 'short' ? 'short' : 'long';
    const rate = gainRate(r, term, rates, opts);
    const taxIfSold = Math.max(0, gain) * rate;
    out.push({ id: r.id, gain, term, rate, taxIfSold, years: r.drag > 0 ? taxIfSold / (r.value * r.drag) : null });
  }
  return out;
}
