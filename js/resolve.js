// What each holding is. Everything that leaves the page goes through outbound(), which accepts
// bare identifiers (tickers, CUSIPs) and nothing else.
import { LOOKUPS, TI } from './config.js';
import { BOND_TYPES, isCusip, fixCusip, byPrefix, byWords, fromFigi, couponMaturity } from './import/bonds.js';

// A ticker never has a run of five or more digits; an account number does, so those never go out as a ticker.
const TICKER = /^(?!.*\d{5})[A-Z0-9][A-Z0-9.\-]{0,9}$/;      // what /wanted accepts
const TI_SYMBOL = /^(?!.*\d{5})[A-Za-z0-9][A-Za-z0-9.\-]{0,9}$/;
const WEEK = 7 * 24 * 3600 * 1000;
const KINDS = ['fund', 'stock', 'bond', 'cash', 'other'];
const NO_BOND = "Couldn't tell what kind of bond this is.";
const NOT_FOUND = 'Not in the fund library, and no live source had it.';
const NO_ID = 'No ticker or CUSIP to look it up by.';
const PARTIAL = "Part of this fund couldn't be matched to companies.";

const only = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).length === keys.length && keys.every(k => k in o);

// The one place a request to anywhere but the fund library is built. Throws on anything that is
// not a bare identifier, so a mistake elsewhere can't send an amount or a name out.
export function outbound(kind, payload, { lookups = LOOKUPS, ti = TI } = {}) {
  if (kind === 'ti') {
    if (typeof payload !== 'string' || !TI_SYMBOL.test(payload)) throw new Error('Only a bare ticker can be looked up.');
    return { url: `${ti}${payload.toLowerCase()}.json`, init: { method: 'GET' } };
  }
  if (kind === 'figi' || kind === 'wanted') {
    const key = kind === 'figi' ? 'ids' : 'tickers';
    if (!lookups) throw new Error('No lookup service is set up.');
    if (!only(payload, [key])) throw new Error(`A ${kind} request carries only ${key}.`);
    const list = payload[key];
    const max = kind === 'figi' ? 100 : 50;
    if (!Array.isArray(list) || list.length < 1 || list.length > max) throw new Error(`A ${kind} request carries 1 to ${max} identifiers.`);
    if (!list.every(x => typeof x === 'string' && (kind === 'figi' ? isCusip(x) : TICKER.test(x)))) throw new Error(`A ${kind} request carries bare identifiers only.`);
    return { url: `${lookups}${kind}`, init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ [key]: list }) } };
  }
  throw new Error('Unknown kind of outside request.');
}

// Tickers are upper case, with "/" or a space turned into "." (BRK/B and BRK B are BRK.B).
const upper = t => String(t ?? '').trim().toUpperCase();
export const norm = t => upper(t).replace(/[\/ ]/g, '.');

// TickerInside's answer as a library-style holdings document. Its percents become fractions.
export function tiDoc(json, lib, sym) {
  const ticker = upper(sym || json.ticker);
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const stockPct = num(json.stock_pct), unmapped = num(json.unmapped_pct);
  const pos = Object.entries(json.holdings || {}).map(([t, pct]) => {
    const s = lib?.stock?.(t) || null;
    return { k: s?.k ?? 'T:' + t, n: s?.n ?? t, t, a: 'stock', p: pct / 100, c: s?.c ?? null, sec: s?.sec ?? null, sz: s?.sz ?? null, ss: s?.ss ?? null };
  });
  // US or international comes from the country split only (ISO-2 code to percent). Without a usable
  // split the stock share is left unsorted rather than guessed.
  const cs = json.breakdown?.countries_pct;
  const countries = cs && typeof cs === 'object' && !Array.isArray(cs) ? Object.values(cs).filter(v => num(v) !== null) : [];
  const total = countries.reduce((a, b) => a + b, 0);
  const stock = Math.max(0, Math.min(1, (stockPct ?? 0) / 100));
  const noCountry = Math.max(0, Math.min(1, (num(json.breakdown?.no_country_pct) ?? 0) / 100));
  const long = { cash: 0, us_stock: 0, intl_stock: 0, bond: 0, other: 0, not_classified: 1 - stock };
  let reason = null;
  if (total > 0) {
    const us = (cs.US || 0) / total, sorted = stock * (1 - noCountry);
    long.us_stock = sorted * us; long.intl_stock = sorted * (1 - us); long.not_classified += stock * noCountry;
  } else {
    long.not_classified += stock;
    reason = "Couldn't tell US from international stock in the live data.";
  }
  if (unmapped === null) reason = reason || "Live data didn't say how much of the fund it covers.";
  const zero = { cash: 0, us_stock: 0, intl_stock: 0, bond: 0, other: 0, not_classified: 0 };
  return {
    s: 'live:' + ticker, n: json.name || ticker, asof: json.holdings_as_of ?? null, src: 'tickerinside', url: json.page_url ?? null,
    cov: unmapped === null ? null : 1 - unmapped / 100, partial: unmapped === null || unmapped > 5 || total <= 0, ...(reason ? { reason } : {}),
    stale: false, fof: [], other: 0,
    x: { alloc: { long, short: zero, net: { ...long } }, bond: { dur: null, ig: null } }, pos,
  };
}

// Saved answers, keyed by identifier only, for a week. Never by holding or amount.
function memoryStore() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, v); } };
}
function defaultStorage() {
  try {
    const s = globalThis.window ? globalThis.localStorage : null;   // only in a browser
    if (s) { s.setItem('lt:probe', '1'); s.removeItem('lt:probe'); return s; }
  } catch { /* storage blocked */ }
  return memoryStore();
}
function saver(storage, now) {
  return {
    get(key) {
      try {
        const e = JSON.parse(storage.getItem(key));
        return e && typeof e.t === 'number' && now() >= e.t && now() - e.t < WEEK ? { v: e.v } : null;
      } catch { return null; }
    },
    set(key, v) { try { storage.setItem(key, JSON.stringify({ t: now(), v })); } catch { /* a full store never breaks the page */ } },
  };
}

// The parts of TickerInside's answer the page uses, nothing else.
function trimTi(j) {
  return {
    ticker: j.ticker, name: j.name, page_url: j.page_url, holdings_as_of: j.holdings_as_of, stock_pct: j.stock_pct,
    unmapped_pct: j.unmapped_pct, abroad: j.abroad, expense_ratio: j.expense_ratio, holdings: j.holdings,
    breakdown: j.breakdown?.countries_pct ? { countries_pct: j.breakdown.countries_pct, no_country_pct: j.breakdown.no_country_pct } : undefined,
  };
}

// One request with a time limit that covers reading the answer. { status, ok, json } or a throw.
async function getJson(doFetch, { url, init }, ms) {
  const ctl = new AbortController();
  let timer;
  const limit = new Promise((_, no) => { timer = setTimeout(() => { ctl.abort(); no(new Error('timed out')); }, ms); });
  try {
    return await Promise.race([limit, (async () => {
      const res = await doFetch(url, { ...init, signal: ctl.signal });
      return { status: res.status, ok: res.ok, json: res.ok ? await res.json() : null };
    })()]);
  } finally { clearTimeout(timer); }
}

// Tickers already put on the wanted list during this page run, so each goes once however often a household is looked at.
const SENT = new Set();

export async function resolveAll(h, lib, { lookups = LOOKUPS, ti = TI, fetchImpl, onUpdate, storage, timeoutMs = 6000, now = Date.now, wanted = SENT } = {}) {
  const doFetch = fetchImpl || ((...a) => globalThis.fetch(...a));
  const store = saver(storage || defaultStorage(), now);
  const out = new Map();
  const set = (hold, r) => { out.set(hold.id, r); try { onUpdate?.(hold.id, r); } catch { /* a listener's mistake is its own */ } };
  const opts = { lookups, ti };

  const bondRes = (hold, type, by) => {
    const cm = couponMaturity(hold.desc);
    return { kind: 'bond', bondType: type, by, coupon: cm.coupon ?? hold.bond?.coupon ?? null, maturity: cm.maturity ?? hold.bond?.maturity ?? null };
  };

  const needBond = [], needLive = new Map();   // [holding, cusip] pairs; symbol -> holdings
  for (const hold of h.holdings) {
    const sym = norm(hold.sym);
    const entry = lib.fund(upper(hold.sym)) || lib.fund(sym);
    const stock = lib.stock(sym);

    if (KINDS.includes(hold.kind)) {   // the advisor's override
      if (hold.kind === 'cash') set(hold, { kind: 'cash', by: 'you' });
      else if (hold.kind === 'fund') {
        set(hold, { kind: entry?.asset ? 'trust' : 'fund', series: entry?.s ?? null, cls: entry?.c ?? null, ...(entry?.asset ? { asset: entry.asset } : {}),
          by: 'you', ...(entry ? {} : { reason: 'Marked as a fund, but it is not in the fund library.' }) });
      } else if (hold.kind === 'stock') set(hold, { kind: 'stock', k: stock?.k ?? 'H:' + hold.id, name: stock?.n ?? hold.desc ?? sym, c: stock?.c ?? null, by: 'you' });
      else if (hold.kind === 'bond') set(hold, bondRes(hold, BOND_TYPES.includes(hold.bond?.type) ? hold.bond.type : 'other', 'you'));
      else set(hold, { kind: 'other', by: 'you' });
      continue;
    }
    if (hold.cash) { set(hold, { kind: 'cash', by: 'rule' }); continue; }
    if (entry) {
      // A money market fund has no holdings file in the library: it counts as cash, and keeps its fee record (cls).
      set(hold, entry.asset
        ? { kind: 'trust', series: entry.s, cls: entry.c, asset: entry.asset, by: 'library' }
        : entry.k === 'mmf' ? { kind: 'cash', cls: entry.c, mmf: true, by: 'library' }
          : { kind: 'fund', series: entry.s, cls: entry.c, by: 'library' });
      continue;
    }
    const cusip = hold.cusip ? fixCusip(hold.cusip) : null;
    if (cusip) {
      const rule = byPrefix(cusip);
      if (rule) set(hold, bondRes(hold, rule, 'rule'));
      else needBond.push([hold, cusip]);
      continue;
    }
    if (stock) { set(hold, { kind: 'stock', k: stock.k, name: stock.n, c: stock.c, by: 'library' }); continue; }
    if (sym && TI_SYMBOL.test(sym)) {
      if (!needLive.has(sym)) needLive.set(sym, []);
      needLive.get(sym).push(hold);
      continue;
    }
    set(hold, { kind: 'other', by: 'none', reason: NO_ID });   // no usable ticker or CUSIP (an account number is not one)
  }

  // Bonds: saved answers first, then batched requests for the rest, then the description's words.
  const bondWork = async () => {
    const rows = new Map(), todo = [];   // cusip -> row, or null for "none"
    for (const c of new Set(needBond.map(([, c]) => c))) {
      const hit = store.get('lt:figi:' + c);
      if (hit) rows.set(c, hit.v.none ? null : hit.v);
      else todo.push(c);
    }
    if (lookups) {
      for (let i = 0; i < todo.length; i += 100) {
        const batch = todo.slice(i, i + 100);
        try {
          const r = await getJson(doFetch, outbound('figi', { ids: batch }, opts), timeoutMs);
          if (!r.ok) continue;
          for (const row of Array.isArray(r.json?.rows) ? r.json.rows : []) {
            if (!row || !batch.includes(row.id)) continue;   // match by id, never by position
            rows.set(row.id, row.none ? null : row);
            store.set('lt:figi:' + row.id, row.none ? { none: true } : row);
          }
        } catch { /* the service being down only sends those bonds to the words rule */ }
      }
    }
    for (const [hold, cusip] of needBond) {
      const viaFigi = fromFigi(rows.get(cusip));
      if (viaFigi) { set(hold, bondRes(hold, viaFigi, 'figi')); continue; }
      const viaWords = byWords(hold.desc);
      if (viaWords) set(hold, bondRes(hold, viaWords, 'words'));
      else set(hold, { ...bondRes(hold, 'other', 'none'), reason: NO_BOND });
    }
  };

  // Funds that aren't in the library: ask TickerInside once per ticker.
  // A 200 with holdings and a 404 are answers and are saved; a network error, timeout or server error is not.
  const liveWork = async sym => {
    const key = 'lt:ti:' + sym;
    let data = null;
    const hit = store.get(key);
    if (hit) data = hit.v.none ? null : hit.v;
    else {
      try {
        const r = await getJson(doFetch, outbound('ti', sym, opts), timeoutMs);
        if (r.status === 404) store.set(key, { none: true });
        else if (r.ok) {
          const j = r.json;
          if (j && j.holdings && typeof j.holdings === 'object' && Object.keys(j.holdings).length) { data = trimTi(j); store.set(key, data); }
          else store.set(key, { none: true });
        }
      } catch { /* not an answer, so nothing is saved */ }
    }
    for (const hold of needLive.get(sym)) {
      if (!data) { set(hold, { kind: 'other', by: 'none', reason: NOT_FOUND }); continue; }
      const doc = tiDoc(data, lib, sym);
      const er = typeof data.expense_ratio === 'number' ? data.expense_ratio / 100 : null;
      set(hold, { kind: 'fund', series: doc.s, cls: null, by: 'live', doc, er, ...(doc.partial ? { reason: doc.reason || PARTIAL } : {}) });
    }
  };

  await Promise.all([bondWork(), ...[...needLive.keys()].map(liveWork)]);

  // Tell the library's keeper which tickers it was missing: every ticker that was not in the library and went on
  // to the live steps, whatever they answered (the funds it has no answer for matter most). Bare tickers only,
  // fire and forget, once per ticker per page run.
  if (lookups) {
    const missing = [...needLive.keys()].filter(t => !wanted.has(t));
    missing.forEach(t => wanted.add(t));
    for (let i = 0; i < missing.length; i += 50) {
      try {
        const { url, init } = outbound('wanted', { tickers: missing.slice(i, i + 50) }, opts);
        Promise.resolve(doFetch(url, init)).catch(() => {});
      } catch { /* a ticker the service wouldn't take is skipped */ }
    }
  }
  return out;
}
