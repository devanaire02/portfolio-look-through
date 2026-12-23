// Mix: a household's stock dollars by sector, by region and by size & style.
// Pure functions: no fetching, no DOM. A fund file's totals are shares of the fund's stock; a file without them
// (a fund read live) is sorted from its positions. Whatever can't be sorted is kept and named, never dropped.
import { norm } from '../resolve.js';
import { SHORTFALL } from './lookthrough.js';

// The sectors' names, on every tab.
export const SECTORS = {
  technology: 'Technology', financials: 'Financials', industrials: 'Industrials', consumer_cyclical: 'Discretionary consumer',
  communication: 'Communication', healthcare: 'Healthcare', consumer_defensive: 'Everyday consumer', energy: 'Energy',
  materials: 'Materials', utilities: 'Utilities', real_estate: 'Real estate',
};
export const REGIONS = {
  us: 'United States', canada: 'Canada', united_kingdom: 'United Kingdom', europe_developed: 'Developed Europe', japan: 'Japan',
  asia_developed: 'Developed Asia', australasia: 'Australia & N.Z.', latin_america: 'Latin America', europe_emerging: 'Emerging Europe',
  africa_middle_east: 'Africa & Mid. East', asia_emerging: 'Emerging Asia',
};
export const GROUPS = [
  { key: 'us', label: 'United States', of: ['us'] },
  { key: 'developed', label: 'Developed markets', of: ['canada', 'united_kingdom', 'europe_developed', 'japan', 'asia_developed', 'australasia'] },
  { key: 'emerging', label: 'Emerging markets', of: ['latin_america', 'europe_emerging', 'africa_middle_east', 'asia_emerging'] },
];
export const CELLS = ['LV', 'LB', 'LG', 'MV', 'MB', 'MG', 'SV', 'SB', 'SG'];

const NC = 'not_classified';
const KNOWN = ['cash', 'us_stock', 'intl_stock', 'bond', 'other'];   // asset types that are read
const TINY = 1e-7;   // dollars: what is left of a sum after rounding, not money
const SPECK = 1e-5;  // of a fund: two shares of its file, each rounded on its own, can be this far apart and be the same
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const total = parts => parts.reduce((t, [, usd]) => t + usd, 0);

// The positive parts, scaled down together if they come to more than there is room for, and the room left over.
function fit(parts, room) {
  const kept = parts.filter(([, usd]) => usd > 0), sum = total(kept);
  const f = sum > room ? room / sum : 1;
  return { parts: kept.map(([k, usd]) => [k, usd * f]), left: Math.max(0, room - sum * f) };
}

function put(box, key, id, usd) {
  if (!(usd > TINY)) return;
  const e = (box[key] ||= { usd: 0, via: [] });
  e.usd += usd;
  const v = e.via.find(x => x.id === id);
  if (v) v.usd += usd; else e.via.push({ id, usd });
}

// Fills a box up to `room`: the known parts, then the rest as not yet sorted.
function fill(box, id, parts, room) {
  const f = fit(parts, room);
  for (const [k, usd] of f.parts) put(box, k, id, usd);
  put(box, NC, id, f.left);
}

// A country's region outside the U.S. (North America less the U.S. is shown as Canada); null when not known.
function abroad(country, lib) {
  if (!country || country === 'US') return null;
  const r = lib?.region?.(country);
  if (r === 'north_america') return 'canada';
  return r && r !== 'us' && Object.hasOwn(REGIONS, r) ? r : null;
}

// Positions with no style, by where they belong: 'us', or a size for a company known to be abroad.
const unstyled = positions => positions
  .filter(p => !CELLS.includes(p.ss) && p.c)
  .map(p => [p.c === 'US' ? 'us' : ['L', 'M', 'S'].includes(p.sz) ? p.sz : 'N', p.usd]);

// Parts from a list of companies with dollars: a stock held directly, or a fund read live.
const fromPositions = (positions, lib) => ({
  sector: positions.filter(p => Object.hasOwn(SECTORS, p.sec)).map(p => [p.sec, p.usd]),
  region: positions.map(p => [abroad(p.c, lib), p.usd]).filter(([k]) => k),
  cells: positions.filter(p => CELLS.includes(p.ss)).map(p => [p.ss, p.usd]),
  unstyled: unstyled(positions),
});

// Parts from a library file's own totals, which also cover the companies too small to be listed one by one.
function fromTotals(x, positions, stock, us) {
  const of = (shares, keys) => keys.map(k => [k, stock * num(shares?.[k])]);
  return {
    sector: of(x.sector, Object.keys(SECTORS)),
    region: [
      ...of(x.region, Object.keys(REGIONS).filter(k => k !== 'us' && k !== 'canada')),
      ['canada', stock * num(x.region?.north_america) - us],
    ],
    cells: of(x.ss, CELLS),
    unstyled: unstyled(positions),
  };
}

export function mix(h, res, docs, lib) {
  const out = { stock: 0, sector: {}, region: {}, grid: {}, intl: { L: 0, M: 0, S: 0, N: 0 }, usNoStyle: 0, small: 0, unread: { usd: 0, via: [] } };
  const companies = new Map();

  const addCompany = (c, id, usd) => {
    let e = companies.get(c.k);
    if (!e) { e = { k: c.k, n: '', t: '', c: null, sec: null, sz: null, ss: null, usd: 0, via: [] }; companies.set(c.k, e); }
    for (const f of ['n', 't']) e[f] ||= c[f] || '';
    for (const f of ['c', 'sec', 'sz', 'ss']) e[f] ||= c[f] || null;
    e.usd += usd;
    const v = e.via.find(x => x.id === id);
    if (v) v.usd += usd; else e.via.push({ id, usd });
  };

  // Dollars this page can't say are stock or not. A holding marked Other by hand is said not to be.
  const unread = (id, usd) => put(out, 'unread', id, usd);

  // One holding's stock, sorted into every box.
  const add = (id, stock, us, parts) => {
    out.stock += stock;
    fill(out.sector, id, parts.sector, stock);
    put(out.region, 'us', id, us);
    fill(out.region, id, parts.region, stock - us);
    const styled = fit(parts.cells, stock), rest = fit(parts.unstyled, styled.left);
    for (const [k, usd] of styled.parts) put(out.grid, k, id, usd);
    for (const [k, usd] of rest.parts) { if (k === 'us') out.usNoStyle += usd; else out.intl[k] += usd; }
    if (rest.left > TINY) out.small += rest.left;
  };

  for (const hold of h?.holdings || []) {
    const value = Math.max(0, num(hold.value));
    const r = res?.get(hold.id);
    if (!value) continue;

    if (r?.kind === 'stock') {
      const s = lib?.stock?.(norm(hold.sym));
      const p = { k: r.k, n: r.name, t: norm(hold.sym), c: r.c, sec: s?.sec, sz: s?.sz, ss: s?.ss, usd: value };
      addCompany(p, hold.id, value);
      add(hold.id, value, p.c === 'US' ? value : 0, fromPositions([p], lib));
      continue;
    }
    if (r?.kind === 'trust' || r?.kind === 'bond' || r?.kind === 'cash' || (r?.kind === 'other' && r.by === 'you')) continue;
    const doc = r?.kind === 'fund' ? docs?.get(r.series) ?? r.doc : null;
    if (!doc) { unread(hold.id, value); continue; }

    const long = doc.x?.alloc?.long;
    const said = Math.max(0, num(long?.us_stock) + num(long?.intl_stock));
    const saidUs = value * Math.max(0, num(long?.us_stock));
    let positions = (doc.pos || []).filter(p => p.a === 'stock' && p.p > 0).map(p => ({ ...p, usd: value * p.p }));
    const totals = !!doc.x?.sector;
    // No totals (a fund read live): its stock is at least what its positions come to, up to the whole fund.
    const listed = totals ? 0 : positions.reduce((t, p) => t + p.p, 0);
    const part = totals ? said : Math.max(said, Math.min(1, listed));
    const stock = value * part;
    if (listed > part) positions = positions.map(p => ({ ...p, usd: p.usd * part / listed }));   // all scaled alike
    for (const p of positions) addCompany(p, hold.id, p.usd);
    // With no U.S. / international split at all, U.S. dollars are the positions known to be U.S.
    let us = Math.min(stock, !totals && !said ? positions.reduce((t, p) => t + (p.c === 'US' ? p.usd : 0), 0) : saidUs);
    // North America is the U.S. and Canada: a speck more than the U.S. is rounding, not money in Canada.
    const na = totals ? Math.min(stock, stock * num(doc.x.region?.north_america)) : 0;
    if (na > us && na - us < SPECK * value) us = na;
    add(hold.id, stock, us, totals ? fromTotals(doc.x, positions, stock, us) : fromPositions(positions, lib));

    const known = KNOWN.reduce((t, k) => t + Math.max(0, num(long?.[k])), 0);
    // The file's own unsorted share counts even where a leveraged fund's other types already fill it.
    const gap = Math.max(Math.min(1, num(long?.not_classified)), 1 - known) - (part - said);
    if (gap > SHORTFALL) unread(hold.id, value * gap);
  }

  return { ...out, companies: [...companies.values()].sort((a, b) => b.usd - a.usd || (a.k < b.k ? -1 : 1)) };
}

// The same for one fund's holdings file, on $1.
export const mixOf = (doc, lib) => mix({ holdings: [{ id: 'fund', value: 1 }] }, new Map([['fund', { kind: 'fund', doc }]]), null, lib);

// A box entry's share of the stock money.
export const share = (m, box, key) => (m.stock ? (m[box][key]?.usd || 0) / m.stock : 0);

// Of [label, mine, theirs] pairs, the n with the widest gap either way, widest first.
export const furthest = (pairs, n = 6) => [...pairs].sort((a, b) => Math.abs(b[1] - b[2]) - Math.abs(a[1] - a[2])).slice(0, n);
