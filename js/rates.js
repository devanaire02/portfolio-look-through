// Federal tax rates. The shared figures file is read first; the built-in copy below covers a blocked or
// unfinished file. Federal only.

// ---- Year-specific figures: one object keyed by year, each year with its source and last-verified date ----
const SRC = 'IRC §1(j) (rates made permanent by P.L. 119-21); IRC §1(h); IRC §1411; IRC §199A (made permanent by P.L. 119-21)';
const STATUTE = { ordinary: [0.10, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37], qualified: [0, 0.15, 0.20], niit: 0.038, reitDeduction: 0.20 };
export const RATES_BUILTIN = {
  2026: { ...STATUTE, src: SRC, lastVerified: '2026-12-22' },
  2027: { ...STATUTE, src: SRC, lastVerified: '2026-12-22' },
};

// Bracket presets. The 3.8% investment income tax threshold is below where the 32% bracket starts, single or joint,
// so it is on by default from 32% up.
export const BRACKETS = [
  { key: 'top', ord: 0.37, qual: 0.20, niit: true },
  { key: '35', ord: 0.35, qual: 0.20, niit: true },
  { key: '32', ord: 0.32, qual: 0.15, niit: true },
  { key: '24', ord: 0.24, qual: 0.15, niit: false },
];
// ---- end of year-specific figures ----

export const FIGURES = 'https://devanaire02.github.io/figures/limits.json';

const share = x => typeof x === 'number' && x >= 0 && x <= 1;
const shares = (a, n) => Array.isArray(a) && a.length === n && a.every(share);
const usable = r => !!r && shares(r.ordinary, 7) && shares(r.qualified, 3) && share(r.niit) && share(r.reitDeduction);

// A real calendar date written YYYY-MM-DD.
const isDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);

// The latest year in `years` that is not after `now` and passes `ok`; null if none does.
const latest = (years, now, ok = () => true) => Object.keys(years).map(Number)
  .filter(y => y <= now && ok(years[y])).sort((a, b) => b - a)[0] ?? null;

const result = (year, r, lastVerified, from) => ({
  year, ordinary: [...r.ordinary], qualified: [...r.qualified], niit: r.niit, reitDeduction: r.reitDeduction,
  src: r.src || '', lastVerified, from,
});

async function fromFigures(fetchImpl, now, timeoutMs) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(FIGURES, { cache: 'no-cache', signal: ctl.signal });
    if (!res.ok) return null;
    const years = (await res.json())?.years || {};
    const y = latest(years, now, b => usable(b?.rates));
    if (y === null) return null;
    const { rates, lastVerified } = years[y];   // the rates block's own date wins over the year's
    return result(y, rates, isDay(rates.lastVerified) ? rates.lastVerified : lastVerified || '', 'figures');
  } catch { return null; }   // unreachable, timed out or unreadable
  finally { clearTimeout(timer); }
}

export async function loadRates({ fetchImpl = globalThis.fetch?.bind(globalThis), today = new Date(), timeoutMs = 8000 } = {}) {
  const now = today.getFullYear();
  const found = await fromFigures(fetchImpl, now, timeoutMs);
  if (found) return found;
  const y = latest(RATES_BUILTIN, now) ?? Math.min(...Object.keys(RATES_BUILTIN).map(Number));
  return result(y, RATES_BUILTIN[y], RATES_BUILTIN[y].lastVerified, 'builtin');
}
