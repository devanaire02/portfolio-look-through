// Look-through: a household, each holding's resolution and each fund's holdings
// document become dollars per company, allocation, bonds and coverage.
// Pure functions: no fetching, no DOM. Library documents are already flattened
// through funds of funds, so nothing here recurses.

const KEYS = ['cash', 'us_stock', 'intl_stock', 'bond', 'other', 'not_classified'];
const SIDES = ['long', 'short', 'net'];
const NO_DOC = 'Holdings file not available.';
const NO_MIX = "This fund's holdings file has no asset mix.";
const NO_PART = "Part of this fund's asset mix is not sorted.";
const NO_COUNTRY = 'Country not available.';
export const SHORTFALL = 0.005;   // a rounding hair: not worth flagging
const DAY = 86400000;

const zeroSide = () => Object.fromEntries(KEYS.map(k => [k, 0]));
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// Lines picture: each line is a unit of dollars. Pass the sum of positive holding values (what gets drawn),
// never the net total, which a margin debit can shrink or push below zero.
const LADDER = [1, 2, 2.5, 5];
export const MAX_LINES = 1200;

// Smallest of 1, 2, 2.5 or 5 x 10^n that keeps total / unit at 1000 or fewer.
export function lineUnit(total) {
  if (!(total > 0)) return 1;
  for (let n = 0; ; n++) {
    for (const m of LADDER) {
      const unit = m * 10 ** n;
      if (total / unit <= 1000) return unit;
    }
  }
}

// The next unit up the same ladder: 1, 2, 2.5, 5, 10, 20, 25, 50, 100...
export function nextUnit(unit) {
  const n = Math.floor(Math.log10(unit) + 1e-9), m = unit / 10 ** n;
  const i = LADDER.findIndex(x => x > m + 1e-9);
  return i < 0 ? 10 ** (n + 1) : LADDER[i] * 10 ** n;
}

// The unit for a picture whose lines are drawn from these dollar pieces (each rounds to whole lines):
// lineUnit(positiveTotal), stepped up until no more than max lines are drawn.
export function pickUnit(pieces, positiveTotal, max = MAX_LINES) {
  const count = u => pieces.reduce((n, v) => n + (v > 0 ? Math.round(v / u) : 0), 0);
  let unit = lineUnit(positiveTotal);
  while (count(unit) > max) unit = nextUnit(unit);
  return unit;
}

export function lookThrough(h, res, docs, { today = new Date() } = {}) {
  const holdings = h?.holdings || [];
  const acctName = new Map((h?.accounts || []).map(a => [a.id, a.name]));
  const sums = { long: zeroSide(), short: zeroSide(), net: zeroSide() };
  const companies = new Map();
  const other = {};
  const rows = [], unknown = [];
  const bond = { fundUsd: 0, durUsd: 0, durSum: 0, igUsd: 0, igSum: 0, own: 0, byType: {}, matUsd: 0, matSum: 0 };
  let total = 0, positiveTotal = 0, stockUsd = 0, foldedUsd = 0, covNum = 0, covDen = 0, hasShort = false;
  let rowCo = 0;   // company dollars found in the holding being read

  const addAll = (v, key) => { sums.long[key] += v; sums.net[key] += v; };
  const addCompany = (hold, c, usd) => {
    if (!(usd > 0)) return;
    let e = companies.get(c.k);
    if (!e) { e = { k: c.k, n: '', t: '', c: null, sec: null, usd: 0, via: [] }; companies.set(c.k, e); }
    e.n ||= c.n || ''; e.t ||= c.t || ''; e.c ||= c.c || null; e.sec ||= c.sec || null;
    e.usd += usd; stockUsd += usd; rowCo += usd;
    const v = e.via.find(x => x.id === hold.id);
    if (v) v.usd += usd; else e.via.push({ id: hold.id, usd });
  };

  for (const hold of holdings) {
    const value = num(hold.value), v = Math.max(0, value);
    const r = res?.get(hold.id) || null;
    total += value; positiveTotal += v; rowCo = 0;
    // What the lines picture draws for this holding: stock to companies, the not_classified part to
    // "Not yet sorted", everything else (bonds, cash, other) to its own place. A negative holding draws nothing.
    let split = { stock: 0, unsorted: 0, other: 0 };
    let kind = r?.kind || 'other';
    let doc = null;
    if (kind === 'fund') doc = docs?.get(r.series) ?? r.doc ?? null;
    else if (kind === 'trust') doc = docs?.get(r.series) ?? null;
    let reason = r?.reason || null;

    if (kind === 'fund' && doc) {
      for (const s of SIDES) for (const key of KEYS) sums[s][key] += value * num(doc.x?.alloc?.[s]?.[key]);
      if (KEYS.some(key => num(doc.x?.alloc?.short?.[key]) !== 0)) hasShort = true;
      const mixed = KEYS.reduce((n, key) => n + num(doc.x?.alloc?.net?.[key]), 0);
      const gapShare = 1 - mixed > SHORTFALL ? 1 - mixed : 0;
      if (gapShare) {   // part of the fund has no asset mix: unknown, never zero
        addAll(value * gapShare, 'not_classified');
        unknown.push({ id: hold.id, reason: doc.x?.alloc ? NO_PART : NO_MIX });
      }
      foldedUsd += value * num(doc.other);
      for (const p of doc.pos || []) {
        if (p.a === 'stock' && p.p > 0) addCompany(hold, p, value * p.p);
      }
      const long = doc.x?.alloc?.long || {};
      const unsorted = Math.min(v, v * Math.max(0, num(doc.x?.alloc?.net?.not_classified) + gapShare));
      const stock = Math.min(v - unsorted, Math.max(v * (num(long.us_stock) + num(long.intl_stock)), rowCo));
      split = { stock, unsorted, other: Math.max(0, v - stock - unsorted) };
      const bondUsd = value * num(doc.x?.alloc?.long?.bond);
      bond.fundUsd += bondUsd;
      if (doc.x?.bond?.dur != null) { bond.durUsd += bondUsd; bond.durSum += bondUsd * doc.x.bond.dur; }
      if (doc.x?.bond?.ig != null) { bond.igUsd += bondUsd; bond.igSum += bondUsd * doc.x.bond.ig; }
      covNum += Math.max(0, value) * num(doc.cov);
    } else if (kind === 'fund') {
      addAll(value, 'not_classified');
      unknown.push({ id: hold.id, reason: NO_DOC });
      split.unsorted = v;
    } else if (kind === 'trust') {
      addAll(value, 'other');
      const asset = r.asset || 'other';
      other[asset] = (other[asset] || 0) + value;
      covNum += Math.max(0, value);
      split.other = v;
    } else if (kind === 'stock') {
      const c = r.c;
      addAll(value, c === 'US' ? 'us_stock' : c ? 'intl_stock' : 'not_classified');
      if (!c) unknown.push({ id: hold.id, reason: NO_COUNTRY });
      addCompany(hold, { k: r.k, n: r.name, t: hold.sym, c }, value);
      covNum += Math.max(0, value);
      split.stock = v;   // a company in the picture even when its country, and so its place in the mix, is unknown
    } else if (kind === 'bond') {
      addAll(value, 'bond');
      bond.own += value;
      const type = r.bondType || 'other';
      bond.byType[type] = (bond.byType[type] || 0) + value;
      const t = r.maturity ? Date.parse(r.maturity + 'T00:00:00Z') : NaN;
      if (Number.isFinite(t) && value > 0) {
        bond.matUsd += value; bond.matSum += value * Math.max(0, (t - today.getTime()) / (365.25 * DAY));
      }
      covNum += Math.max(0, value);
      split.other = v;
    } else if (kind === 'cash') {
      addAll(value, 'cash');
      covNum += Math.max(0, value);
      split.other = v;
    } else {
      addAll(value, 'not_classified');
      unknown.push({ id: hold.id, reason: reason || 'Not identified.' });
      split.unsorted = v;
    }
    covDen += Math.max(0, value);

    rows.push({
      id: hold.id, sym: hold.sym ?? null, name: r?.name || doc?.n || hold.desc || hold.sym || '',
      acct: acctName.get(hold.acct) ?? '', value, kind,
      asof: doc?.asof ?? null, src: doc?.src ?? null, url: doc?.url ?? null,
      partial: !!doc?.partial, stale: !!doc?.stale, cov: doc?.cov ?? null, live: r?.by === 'live', split,
    });
  }

  const frac = v => (total ? v / total : 0);
  const alloc = Object.fromEntries(SIDES.map(s => [s, Object.fromEntries(KEYS.map(k => [k, frac(sums[s][k])]))]));
  const years = bond.matUsd ? bond.matSum / bond.matUsd : null;

  return {
    total, positiveTotal, alloc, hasShort,
    companies: [...companies.values()].sort((a, b) => b.usd - a.usd || (a.k < b.k ? -1 : 1)),
    stockUsd, foldedUsd,
    coverage: covDen ? covNum / covDen : 0,
    bonds: {
      usd: bond.fundUsd + bond.own,
      dur: bond.durUsd ? bond.durSum / bond.durUsd : null,
      durCover: bond.fundUsd ? bond.durUsd / bond.fundUsd : 0,
      ig: bond.igUsd ? bond.igSum / bond.igUsd : null,
      igCover: bond.fundUsd ? bond.igUsd / bond.fundUsd : 0,
      own: { usd: bond.own, byType: bond.byType, years },
    },
    other, rows, unknown,
  };
}
