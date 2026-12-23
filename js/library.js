// The fund library: the only module that fetches it. Network first, with a saved copy
// (Cache API) so the page still opens in a meeting when the library can't be reached.
const GONE = "The fund library couldn't be reached, and no saved copy is here yet.";

export class Library {
  constructor({ base, fetchImpl = globalThis.fetch?.bind(globalThis), cacheStore = globalThis.caches, cacheName = 'lt-lib-v1', timeoutMs = 8000 } = {}) {
    this.base = base; this.fetchImpl = fetchImpl; this.cacheStore = cacheStore; this.cacheName = cacheName; this.timeoutMs = timeoutMs;
    this._cache = null; this._m = null; this.saved = false; this._names = null; this._tickers = {}; this._fees = {}; this._stocks = null; this._regions = null; this._docs = new Map(); this._tax = null;
  }

  get manifest() { return this._m; }

  async _open() {
    if (this._cache === null) {
      try { this._cache = (await this.cacheStore?.open(this.cacheName)) || false; } catch { this._cache = false; }
    }
    return this._cache || null;
  }

  // One file: { json, saved } on success, { gone: true } for a 404, null when neither network nor saved copy has it.
  async _get(file) {
    const url = this.base + file, cache = await this._open();
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(url, { cache: 'no-cache', signal: ctl.signal });
      if (res.status === 404) return { gone: true };
      if (res.ok) {
        const text = await res.text(), json = JSON.parse(text);
        try { await cache?.put(url, new Response(text, { headers: { 'content-type': 'application/json' } })); } catch { /* a full cache never blocks the page */ }
        return { json, saved: false };
      }
    } catch { /* unreachable, timed out or unreadable: fall back to the saved copy */ }
    finally { clearTimeout(timer); }
    try {
      const hit = await cache?.match(url);
      if (hit) return { json: JSON.parse(await hit.text()), saved: true };
    } catch { /* an unreadable saved copy counts as none */ }
    return null;
  }

  async load() {
    const [m, t, f, s, g] = await Promise.all(['manifest.json', 'tickers.json', 'fees.json', 'stocks.json', 'regions.json'].map(x => this._get(x)));
    if (!m?.json || !t?.json || !f?.json) throw new Error(GONE);
    this._m = m.json; this._tickers = t.json; this._fees = f.json; this._stocks = s?.json || null;
    this._regions = g?.json || null;
    this._docs.clear(); this._names = null; this._tax = null;
    this.saved = [m, t, f, s, g].some(r => r?.saved);
    return { saved: this.saved, built: m.json.built, version: m.json.version };
  }

  fund(ticker) { return this._tickers[String(ticker ?? '').trim().toUpperCase()] || null; }
  fee(cls) { return this._fees[cls] || null; }
  stock(ticker) { return this._stocks?.[String(ticker ?? '').trim().toUpperCase()] || null; }

  region(country) { return this._regions?.[String(country ?? '').trim().toUpperCase()] || null; }

  async doc(series) {
    if (this._docs.has(series)) return this._docs.get(series);
    const r = await this._get(`h/${String(series).replace(/:/g, '_')}.json`);
    const doc = r?.json || null;
    if (doc) this._docs.set(series, doc);
    return doc;
  }

  // A class's tax record from tax.json, fetched on first use; null if unknown or unreachable.
  async taxOf(cls) {
    const pending = (this._tax ||= this._get('tax.json'));
    const r = await pending;
    if (!r && this._tax === pending) this._tax = null;   // nothing came back: ask again next time
    return r?.json?.[cls] || null;
  }

  // A series by its tickers and fund name ({ t: 'VTSAX · VTI', n }), for the funds a fund of funds holds; null if unknown.
  seriesName(series) {
    if (!this._names) {
      this._names = new Map();
      for (const [t, f] of Object.entries(this._tickers)) {
        if (!f?.s) continue;
        const e = this._names.get(f.s) || { t: [], n: String(f.n || '').replace(/\s+—\s+[^—]*$/, '') };
        e.t.push(t); this._names.set(f.s, e);
      }
    }
    const e = this._names.get(series);
    return e ? { t: e.t.join(' · '), n: e.n } : null;
  }

  usedTickerInside(docs) {
    if (!docs) return false;
    for (const d of (docs instanceof Map ? docs.values() : docs)) if (d?.src === 'tickerinside') return true;
    return false;
  }
}
