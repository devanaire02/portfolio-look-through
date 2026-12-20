// What the funds cost each year, and what that costs over 10, 20 and 30 years. Pure: no fetching, no DOM.
const NO_FEE = 'No fee data for this fund yet.';
const NOT_FOUND = 'No fee data for this holding yet.';
const NOT_STANDARD = "Costs for this kind of holding aren't published in a standard form.";
const UNPUBLISHED_BONDS = ['annuity', 'structured', 'private'];
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// { ratio: number|null, why: string|null, rec: fee record|null, url, d }
function rateFor(r, lib) {
  if (!r || (r.kind === 'other' && r.by === 'none')) return { ratio: null, why: NOT_FOUND };   // the page could not identify it: say so, never imply its costs are unpublished
  if (r.kind === 'stock' || (r.kind === 'cash' && r.cls == null)) return { ratio: 0, why: null };   // cash with a fee record is a money market fund
  if (r.kind === 'bond') return UNPUBLISHED_BONDS.includes(r.bondType) ? { ratio: null, why: NOT_STANDARD } : { ratio: 0, why: null };
  if (r.kind === 'fund' || r.kind === 'trust' || r.kind === 'cash') {
    if (r.by === 'live' || (r.cls == null && r.er !== undefined)) {
      const er = num(r.er);
      return er === null ? { ratio: null, why: NO_FEE } : { ratio: er, why: null, url: r.doc?.url ?? null, d: r.doc?.asof ?? null };
    }
    const rec = r.cls != null ? lib?.fee?.(r.cls) ?? null : null;
    const n = num(rec?.n);
    return n === null ? { ratio: null, why: NO_FEE } : { ratio: n, why: null, rec };
  }
  return { ratio: null, why: NOT_STANDARD };
}

export function costs(h, res, lib) {
  const accts = new Map((h.accounts || []).map(a => [a.id, a.name]));
  let yearly = 0, base = 0, uCount = 0, uUsd = 0;
  const rows = [];
  for (const x of h.holdings || []) {
    const value = num(x.value) ?? 0;
    const sym = x.sym || x.cusip || null;
    const r = res?.get?.(x.id) ?? null;
    const row = { id: x.id, sym, name: r?.name || x.desc || sym, acct: accts.get(x.acct) ?? null, value,
      net: null, gross: null, waiverEnd: null, yearly: 0, front: null, deferred: null, af: null, ib: null, url: null, d: null, why: null };
    rows.push(row);
    if (value < 0) continue;   // a debit or pending outflow: cost is never negative
    const k = rateFor(r, lib);
    if (k.ratio === null) { row.why = k.why; uCount += 1; uUsd += value; continue; }
    row.net = k.ratio;
    row.yearly = value * k.ratio;
    base += value; yearly += row.yearly;
    const rec = k.rec;
    if (rec) {
      const g = num(rec.g);
      if (g !== null && g !== k.ratio) { row.gross = g; row.waiverEnd = rec.we ?? null; }
      row.front = num(rec.fl); row.deferred = num(rec.dl); row.af = num(rec.af); row.ib = num(rec.ib);
      row.url = rec.url ?? null; row.d = rec.d ?? null;
    } else { row.url = k.url ?? null; row.d = k.d ?? null; }
  }
  return { yearly: base > 0 ? yearly : null, ratio: base > 0 ? yearly / base : null, base, rows, unknown: { count: uCount, usd: uUsd } };
}

// Each year the money grows by g, then the fee is e of what it has grown to.
export function costOverTime(base, ratio, growth, years = [10, 20, 30]) {
  if (!(base > 0) || ratio === null || ratio === undefined || !Number.isFinite(ratio)) return [];
  const last = Math.max(...years), out = [];
  let n = base, paid = 0;
  for (let t = 1; t <= last; t++) {
    const fee = n * (1 + growth) * ratio;
    paid += fee;
    n = n * (1 + growth) * (1 - ratio);
    if (years.includes(t)) {
      const gross = base * Math.pow(1 + growth, t);
      out.push({ years: t, gross, net: n, paid, lost: gross - n - paid });
    }
  }
  return out;
}
