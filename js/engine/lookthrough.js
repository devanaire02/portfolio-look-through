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
const SHORTFALL = 0.005;   // a rounding hair: not worth flagging
const DAY = 86400000;

const zeroSide = () => Object.fromEntries(KEYS.map(k => [k, 0]));
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// Smallest of 1, 2, 2.5 or 5 x 10^n that keeps total / unit at 1000 or fewer.
export function lineUnit(total) {
  if (!(total > 0)) return 1;
  for (let n = 0; ; n++) {
    for (const m of [1, 2, 2.5, 5]) {
      const unit = m * 10 ** n;
      if (total / unit <= 1000) return unit;
    }
  }
}

export function lookThrough(h, res, docs, { today = new Date() } = {}) {
  const holdings = h?.holdings || [];
  const acctName = new Map((h?.accounts || []).map(a => [a.id, a.name]));
  const sums = { long: zeroSide(), short: zeroSide(), net: zeroSide() };
  const companies = new Map();
  const other = {};
  const rows = [], unknown = [];
  const bond = { fundUsd: 0, durUsd: 0, durSum: 0, igUsd: 0, igSum: 0, own: 0, byType: {}, matUsd: 0, matSum: 0 };
  let total = 0, stockUsd = 0, foldedUsd = 0, covNum = 0, covDen = 0, hasShort = false;

  const addAll = (v, key) => { sums.long[key] += v; sums.net[key] += v; };
  const addCompany = (hold, c, usd) => {
    if (!(usd > 0)) return;
    let e = companies.get(c.k);
    if (!e) { e = { k: c.k, n: '', t: '', c: null, sec: null, usd: 0, via: [] }; companies.set(c.k, e); }
    e.n ||= c.n || ''; e.t ||= c.t || ''; e.c ||= c.c || null; e.sec ||= c.sec || null;
    e.usd += usd; stockUsd += usd;
    const v = e.via.find(x => x.id === hold.id);
    if (v) v.usd += usd; else e.via.push({ id: hold.id, usd });
  };

  for (const hold of holdings) {
    const value = num(hold.value);
    const r = res?.get(hold.id) || null;
    total += value;
    let kind = r?.kind || 'other';
    let doc = null;
    if (kind === 'fund') doc = docs?.get(r.series) ?? r.doc ?? null;
    else if (kind === 'trust') doc = docs?.get(r.series) ?? null;
    let reason = r?.reason || null;

    if (kind === 'fund' && doc) {
      for (const s of SIDES) for (const key of KEYS) sums[s][key] += value * num(doc.x?.alloc?.[s]?.[key]);
      if (KEYS.some(key => num(doc.x?.alloc?.short?.[key]) !== 0)) hasShort = true;
      const mixed = KEYS.reduce((n, key) => n + num(doc.x?.alloc?.net?.[key]), 0);
      if (1 - mixed > SHORTFALL) {   // part of the fund has no asset mix: unknown, never zero
        const gap = value * (1 - mixed);
        addAll(gap, 'not_classified');
        unknown.push({ id: hold.id, reason: doc.x?.alloc ? NO_PART : NO_MIX });
      }
      foldedUsd += value * num(doc.other);
      for (const p of doc.pos || []) {
        if (p.a === 'stock' && p.p > 0) addCompany(hold, p, value * p.p);
      }
      const bondUsd = value * num(doc.x?.alloc?.long?.bond);
      bond.fundUsd += bondUsd;
      if (doc.x?.bond?.dur != null) { bond.durUsd += bondUsd; bond.durSum += bondUsd * doc.x.bond.dur; }
      if (doc.x?.bond?.ig != null) { bond.igUsd += bondUsd; bond.igSum += bondUsd * doc.x.bond.ig; }
      covNum += Math.max(0, value) * num(doc.cov);
    } else if (kind === 'fund') {
      addAll(value, 'not_classified');
      unknown.push({ id: hold.id, reason: NO_DOC });
    } else if (kind === 'trust') {
      addAll(value, 'other');
      const asset = r.asset || 'other';
      other[asset] = (other[asset] || 0) + value;
      covNum += Math.max(0, value);
    } else if (kind === 'stock') {
      const c = r.c;
      addAll(value, c === 'US' ? 'us_stock' : c ? 'intl_stock' : 'not_classified');
      if (!c) unknown.push({ id: hold.id, reason: NO_COUNTRY });
      addCompany(hold, { k: r.k, n: r.name, t: hold.sym, c }, value);
      covNum += Math.max(0, value);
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
    } else if (kind === 'cash') {
      addAll(value, 'cash');
      covNum += Math.max(0, value);
    } else {
      addAll(value, 'not_classified');
      unknown.push({ id: hold.id, reason: reason || 'Not identified.' });
    }
    covDen += Math.max(0, value);

    rows.push({
      id: hold.id, sym: hold.sym ?? null, name: r?.name || doc?.n || hold.desc || hold.sym || '',
      acct: acctName.get(hold.acct) ?? '', value, kind,
      asof: doc?.asof ?? null, src: doc?.src ?? null, url: doc?.url ?? null,
      partial: !!doc?.partial, stale: !!doc?.stale, cov: doc?.cov ?? null, live: r?.by === 'live',
    });
  }

  const frac = v => (total ? v / total : 0);
  const alloc = Object.fromEntries(SIDES.map(s => [s, Object.fromEntries(KEYS.map(k => [k, frac(sums[s][k])]))]));
  const years = bond.matUsd ? bond.matSum / bond.matUsd : null;

  return {
    total, alloc, hasShort,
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
