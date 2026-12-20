// Overlap between funds: how much of each fund's stock weight sits in the same
// companies. One series is one fund, however many holdings or accounts it spans.
// Pure functions: no fetching, no DOM.

const MIN_STOCK = 0.10;
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// Funds that are mostly stock, one group per series, largest first.
export function stockGroups(h, res, docs) {
  const groups = new Map();
  for (const hold of h?.holdings || []) {
    const r = res?.get(hold.id);
    if (r?.kind !== 'fund') continue;
    const doc = docs?.get(r.series) ?? r.doc ?? null;
    if (!doc) continue;
    const long = doc.x?.alloc?.long;
    if (num(long?.us_stock) + num(long?.intl_stock) < MIN_STOCK) continue;
    let g = groups.get(r.series);
    if (!g) {
      const pos = new Map();
      for (const p of doc.pos || []) if (p.a === 'stock' && p.p > 0) pos.set(p.k, (pos.get(p.k) || 0) + p.p);
      g = { id: r.series, label: '', tickers: [], holdings: [], usd: 0, pos };
      groups.set(r.series, g);
    }
    const t = hold.sym || hold.desc;
    if (t && !g.tickers.includes(t)) g.tickers.push(t);
    g.holdings.push(hold.id);
    g.usd += num(hold.value);
  }
  for (const g of groups.values()) g.label = g.tickers.join(' · ');
  return [...groups.values()].sort((a, b) => b.usd - a.usd);
}

export function overlapOf(a, b) {
  const [small, big] = a.pos.size <= b.pos.size ? [a, b] : [b, a];
  let v = 0;
  for (const [k, p] of small.pos) { const q = big.pos.get(k); if (q) v += Math.min(p, q); }
  return v;
}

export function pairs(groups) {
  const out = [];
  for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) out.push({ a: groups[i], b: groups[j], v: overlapOf(groups[i], groups[j]) });
  return out.sort((x, y) => y.v - x.v);
}

// Companies held by at least k funds (k = 5, or fewer when there are fewer funds).
export function shared(lt, groups) {
  if (groups.length < 2) return null;
  const k = Math.min(5, groups.length);
  let count = 0, usd = 0;
  for (const c of lt.companies) {
    if (groups.reduce((n, g) => n + (g.pos.has(c.k) ? 1 : 0), 0) >= k) { count++; usd += c.usd; }
  }
  return { k, count, usd, share: lt.total ? usd / lt.total : 0 };
}

// Top funds as columns, the largest companies among them as rows; cells are dollars.
export function grid(lt, groups, rows = 18, cols = 16) {
  const columns = [...groups].sort((a, b) => b.usd - a.usd).slice(0, cols);
  const list = lt.companies.filter(c => columns.some(g => g.pos.has(c.k))).slice(0, rows);
  return { cols: columns, rows: list.map(company => ({ company, cells: columns.map(g => (g.pos.has(company.k) ? g.usd * g.pos.get(company.k) : 0)) })) };
}

// The largest fund against a partner whose overlap is modest (10% to 30%, lowest first),
// else the lowest overlap above zero, else nothing.
export function contrast(groups, list) {
  if (!groups.length) return null;
  const big = groups.reduce((m, g) => (g.usd > m.usd ? g : m), groups[0]);
  const all = list.filter(g => g !== big).map(g => ({ a: big, b: g, v: overlapOf(big, g) }));
  const eps = 1e-9;
  const modest = all.filter(x => x.v >= 0.10 - eps && x.v <= 0.30 + eps).sort((x, y) => x.v - y.v)[0];
  if (modest) return modest;
  return all.filter(x => x.v > 0).sort((x, y) => x.v - y.v)[0] || null;
}

// The part of a fund's stock weight that sits in companies the other fund does not hold at all (0 to 1).
// This is not what the overlap figure measures: a fund can share little weight with another and still have
// every one of its companies inside it, held in other amounts.
export function outsideShare(other, big) {
  let total = 0, out = 0;
  for (const [k, p] of other.pos) { total += p; if (!(big.pos.get(k) > 0)) out += p; }
  return total > 0 ? out / total : 0;
}

// A dot's diameter in rem: 0.35rem plus 1.15rem times the square root of its share of the largest cell.
// A cell with no dollars draws no dot (0), not a tiny one.
export function dotRem(usd, max) {
  if (!(usd > 0) || !(max > 0)) return 0;
  return 0.35 + 1.15 * Math.sqrt(Math.min(1, usd / max));
}
