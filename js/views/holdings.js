// The holdings screen: bring a household in (positions download, typed holdings, saved client file or
// the sample), match columns when a download's headers aren't known, then review what each holding is.
// The page never saves the household itself; only a column mapping is kept, under its header row.
import { parseCsv } from '../import/csv.js';
import { readSheet } from '../import/sheet.js';
import { parsePositions, looksLikeData, FIELDS } from '../import/positions.js';
import { parseTyped } from '../import/typed.js';
import { cleanName } from '../import/accounts.js';
import { BOND_TYPES, BOND_LABELS } from '../import/bonds.js';
import { toFile, fromFile, fileName } from '../household.js';
import { resolveAll } from '../resolve.js';
import { SAMPLE } from '../sample.js';
import { usd, date, esc, safeUrl } from '../format.js';

const TI_LINE = 'Some ETF holdings: TickerInside (tickerinside.com), CC BY 4.0';
const HOW = { rule: 'sorted by its number', figi: 'from its lookup', words: 'from its description' };
const FIXED = new Set(['muni', 'treasury', 'agency', 'corporate', 'cd']);   // the types with a coupon and a maturity
const KIND_LABELS = { fund: 'Fund', stock: 'Stock', bond: 'Bond or CD', cash: 'Cash', other: 'Other' };
export const TYPE_LABELS = { taxable: 'Taxable', traditional: 'Traditional IRA or 401(k)', roth: 'Roth', hsa: 'HSA' };
const FIELD_LABELS = {
  acctNo: ['Account number', 'Only tells accounts apart; never kept'], acct: ['Account name', ''],
  sym: ['Symbol or CUSIP', 'This or the description'], desc: ['Description', 'This or the symbol'],
  qty: ['Quantity', ''], value: ['Current value', 'Required'], basis: ['Cost basis', ''],
};

// ---------- pure helpers (no page needed) ----------

// One status line for a holding. doc: undefined while its holdings file is on its way, null if it has none.
export function statusOf(hold, r, doc) {
  if (!r) return { text: 'Looking it up…', tone: 'wait' };
  if (r.by === 'you') return { text: 'Set by you', tone: 'you', note: r.reason || null };
  if (r.by === 'none') return { text: `Not yet sorted: ${r.reason || 'Not identified.'}`, tone: 'none' };
  if (r.kind === 'fund' && r.by === 'live') return { text: 'Filled live from TickerInside', tone: 'ok', url: r.doc?.url || null, note: r.reason || null };
  if (r.kind === 'trust') return { text: `In the fund library · counts as ${r.asset || 'other'}`, tone: 'ok' };
  if (r.kind === 'fund') {
    const when = doc === null ? ' · holdings file not available' : doc?.asof ? ` · ${date(doc.asof)}` : '';
    return { text: `In the fund library${when}`, tone: 'ok' };
  }
  if (r.kind === 'stock') return { text: `Stock: ${r.name || hold?.desc || hold?.sym || ''}`.trim(), tone: 'ok' };
  if (r.kind === 'bond') return { text: `${BOND_LABELS[r.bondType] || BOND_LABELS.other}, ${HOW[r.by] || 'sorted'}`, tone: 'ok' };
  if (r.kind === 'cash' && r.mmf) return { text: 'In the fund library · counts as cash', tone: 'ok' };
  if (r.kind === 'cash') return { text: !hold?.sym && /pending/i.test(hold?.desc || '') ? 'Pending activity, counted as cash' : 'Cash', tone: 'ok' };
  return { text: 'Other', tone: 'ok' };
}

// "5% coupon · due Aug 1, 2034" for bonds and CDs. A structured note's "10% BUFFER" is not a coupon.
export function bondLine(r) {
  if (r?.kind !== 'bond' || !FIXED.has(r.bondType)) return '';
  const coupon = typeof r.coupon === 'number' ? `${+(r.coupon * 100).toFixed(3)}% coupon` : '';
  return [coupon, r.maturity ? `due ${date(r.maturity)}` : ''].filter(Boolean).join(' · ');
}

// Column mappings are kept under the download's header row, so the next file like it opens straight away.
// A row that holds data (an account number, an amount) is never a key: only real column names are.
export const mapKey = columns => (looksLikeData(columns) ? null : 'lt:map:' + columns.map(c => String(c ?? '').trim()).join('|'));
const fits = (columns, v) => Number.isInteger(v) && v >= 0 && v < columns.length;
export function saveMap(storage, columns, map) {
  const key = mapKey(columns);
  if (!key) return;
  const keep = Object.fromEntries(FIELDS.filter(f => fits(columns, map[f])).map(f => [f, map[f]]));
  try { storage.setItem(key, JSON.stringify(keep)); } catch { /* a full or blocked store only means asking again */ }
}
export function loadMap(storage, columns) {
  try {
    const key = mapKey(columns);
    if (!key) return null;
    const m = JSON.parse(storage.getItem(key));
    if (!m || typeof m !== 'object' || Array.isArray(m) || !Object.keys(m).length) return null;
    return Object.entries(m).every(([f, v]) => FIELDS.includes(f) && fits(columns, v)) ? m : null;
  } catch { return null; }
}

export const isPercentEntry = text => /\d\s*%/.test(String(text ?? ''));

// "1,000,000", "$2.3M" or "750k" to dollars; anything else, zero or less is null.
export function parseTotal(s) {
  const m = String(s ?? '').replace(/[$,\s]/g, '').match(/^(\d+(?:\.\d+)?|\.\d+)([kKmM])?$/);
  if (!m) return null;
  const n = Number(m[1]) * ({ k: 1e3, m: 1e6 }[m[2]?.toLowerCase()] || 1);
  return n > 0 ? n : null;
}

// A typed cost basis: "182,000", "$182k" or "1.2M" to dollars; blank is null (no basis). Anything else, or below
// zero, is undefined, so the field can say it wasn't read.
export function parseBasis(s) {
  const t = String(s ?? '').replace(/[$,\s]/g, '');
  if (!t) return null;
  const m = t.match(/^(\d+(?:\.\d+)?|\.\d+)([kKmM])?$/);
  return m ? Math.round(Number(m[1]) * ({ k: 1e3, m: 1e6 }[m[2]?.toLowerCase()] || 1) * 100) / 100 : undefined;
}
const basisText = v => (typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '');

// The column preview never shows a run of 4 or more digits (an account number, most likely).
export const maskDigits = s => String(s ?? '').replace(/\d{4,}/g, d => '•'.repeat(d.length));

// Every fund's holdings file, asked for once per series. Live funds bring their own document.
export async function collectDocs(res, docFor) {
  const docs = new Map(), wanted = new Set();
  for (const r of res.values()) {
    if (r?.kind !== 'fund' || !r.series) continue;
    if (r.by === 'live' || String(r.series).startsWith('live:')) { if (r.doc) docs.set(r.series, r.doc); }
    else wanted.add(r.series);
  }
  await Promise.all([...wanted].map(async s => { const d = await docFor(s); if (d) docs.set(s, d); }));
  return docs;
}

// Everything Start over forgets: the household and its edits, what was found, typed text and total, any
// left-out note and a half-done column match. A newer gen drops answers still on their way. The fund
// library, and fund files already fetched, stay: they're public data, not the client's.
export function startOver(st) {
  st.gen++; st.h = null; st.res = new Map(); st.stamp = new Map(); st.runs = new Set();
  st.left = []; st.mapping = null; st.typed = ''; st.total = ''; st.screen = 'start';
  return st;
}

// ---------- the screen ----------

function pageStore() {
  try { const s = globalThis.localStorage; s.setItem('lt:probe', '1'); s.removeItem('lt:probe'); return s; } catch { /* blocked */ }
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); } };
}

const option = (value, label, on) => `<option value="${esc(value)}"${on ? ' selected' : ''}>${esc(label)}</option>`;
const sum = list => list.reduce((s, x) => s + (Number.isFinite(x.value) ? x.value : 0), 0);
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

const DROP_MARK = `<svg class="drop-mark" viewBox="0 0 40 48" aria-hidden="true"><path d="M6 2h20l8 8v36H6z"/><path d="M26 2v8h8"/><path d="M12 20h16M12 26h16M12 32h16M12 38h10"/></svg>`;

export function mountHoldings(el, { lib, loaded, onDone, onChange, onReset, lookLabel = () => 'Look through', panel = document.getElementById('panel') } = {}) {
  const store = pageStore();
  const known = new Map();      // series -> holdings document, or null when it has none
  const sigs = new Map();       // holding id -> the pickers last drawn for it
  const asking = new Map();     // series -> one shared request
  const st = {
    screen: 'start', h: null, res: new Map(), left: [], mapping: null, typed: '', total: '',
    lib: 'loading', gen: 0, stamp: new Map(), runs: new Set(), busy: false, looking: null,
  };

  const whenLib = Promise.resolve(loaded ?? lib.load()).then(
    info => { st.lib = info || {}; },
    e => { st.lib = { error: e?.message || "The fund library couldn't be reached." }; },
  ).then(() => {
    paintLib(); paintPanel(); paintActs(); notify();
    if (st.h && !st.lib.error) resolveSome(st.h.holdings);
  });
  const libReady = () => st.lib !== 'loading' && !st.lib.error;
  const canLook = () => st.screen === 'review' && !!st.h?.holdings.length && libReady();
  const notify = () => { try { onChange?.({ household: st.h, ready: canLook() }); } catch { /* the frame's mistake is its own */ } };

  // A fund file that came back is kept. One that didn't (a timeout, a 404) is not: the row keeps saying it was
  // not available, but the next look asks for it again, so one bad moment never loses the household.
  const docFor = s => {
    if (!asking.has(s)) asking.set(s, Promise.resolve().then(() => lib.doc(s)).catch(() => null).then(d => {
      known.set(s, d);
      if (!d) asking.delete(s);
      return d;
    }));
    return asking.get(s);
  };
  const $ = sel => el.querySelector(sel);
  const msg = (name, text) => { const m = $(`[data-msg="${name}"]`); if (m) m.textContent = text || ''; };
  const holding = id => st.h?.holdings.find(x => x.id === id);
  const account = id => st.h?.accounts.find(a => a.id === id);

  // ----- bringing a household in -----

  function load(h, { left = [] } = {}) {
    st.gen++; st.h = h; st.res = new Map(); st.stamp = new Map(); st.runs = new Set();
    st.left = left; st.mapping = null; st.screen = 'review';
    render(); notify();
    if (libReady()) resolveSome(h.holdings);
  }

  async function readPositions(file) {
    msg('positions', '');
    const ext = (String(file?.name).match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
    if (ext === 'json') return openSaved(file, 'positions');
    if (!['csv', 'txt', 'xlsx', 'xls'].includes(ext)) return msg('positions', 'Choose a .csv, .xlsx or .xls file.');
    let rows;
    try { rows = ext === 'csv' || ext === 'txt' ? parseCsv(await file.text()) : await readSheet(file); }
    catch (e) { return msg('positions', e?.message || "Couldn't read that file."); }
    let out = parsePositions(rows);
    if (out.needsMap && out.headerRow >= 0) {
      const saved = loadMap(store, out.columns);
      if (saved) { const again = parsePositions(rows, saved, out.headerRow); if (!again.needsMap) out = again; }
    }
    if (out.needsMap) {
      st.mapping = { rows, columns: out.columns.map(c => String(c ?? '')), headerRow: out.headerRow, guess: out.guess || {} };
      st.screen = 'map'; render();
      return;
    }
    took(out, 'positions');
  }

  const leftLine = list => (list.length ? `Left out: no value in the download (${list.map(x => x.sym || x.desc || 'unnamed').join(', ')}).` : '');
  function took(out, where) {
    if (!out.household.holdings.length) return msg(where, `No holdings with a value were found in that file. ${leftLine(out.noValue || [])}`.trim());
    load(out.household, { left: out.noValue || [] });
  }

  function useMap() {
    const map = {};
    el.querySelectorAll('select[data-field]').forEach(s => { if (s.value !== '') map[s.dataset.field] = Number(s.value); });
    const out = parsePositions(st.mapping.rows, map, st.mapping.headerRow);
    if (out.needsMap) return msg('map', 'Point out the current value, and the symbol or the description.');
    if (st.mapping.headerRow >= 0) saveMap(store, st.mapping.columns, map);   // a file with no column names has nothing to key it by
    took(out, 'map');
  }

  function useTyped() {
    const text = st.typed, pct = isPercentEntry(text), total = parseTotal(st.total);
    const out = parseTyped(text, total ?? 1);
    if (out.error) return msg('typed', out.error);
    if (pct && total == null) return msg('typed', st.total.trim() ? "That household total isn't a dollar amount." : 'Add the household total so the percentages can become dollars.');
    load(out.household);
  }

  async function openSaved(file, where = 'saved') {
    msg(where, '');
    try { load(await fromFile(file)); } catch (e) { msg(where, e?.message || "That file couldn't be opened."); }
  }

  // Start over: the screen redraws from nothing (fresh file pickers, empty fields), and the frame is told
  // so it can drop the last look-through too.
  function restart() {
    startOver(st);
    render(); notify();
    try { onReset?.(); } catch { /* the frame's mistake is its own */ }
  }

  // ----- what each holding is -----

  // Resolve some holdings. Each holding carries a stamp, so an answer that arrives after a newer
  // request (the advisor changed the kind meanwhile) is dropped.
  function resolveSome(list) {
    if (!libReady() || !list.length) return;
    const gen = st.gen, marks = new Map();
    for (const x of list) { const n = (st.stamp.get(x.id) || 0) + 1; st.stamp.set(x.id, n); marks.set(x.id, n); st.res.delete(x.id); }
    const live = id => gen === st.gen && marks.get(id) === st.stamp.get(id);
    const take = (id, r) => {
      if (!live(id)) return;
      st.res.set(id, r); paintRow(id); paintPanel();
      if (r.kind === 'fund' && r.series && r.by !== 'live') docFor(r.series).then(() => { if (gen === st.gen) paintSeries(r.series); });
    };
    const run = resolveAll({ ...st.h, holdings: list }, lib, { onUpdate: take })
      .catch(() => null)
      .then(() => { for (const x of list) if (live(x.id) && !st.res.has(x.id)) take(x.id, { kind: 'other', by: 'none', reason: 'Not identified.' }); })
      .finally(() => { st.runs.delete(run); });
    st.runs.add(run);
    for (const x of list) paintRow(x.id);
    paintPanel();
  }

  function statusFor(x) {
    const r = st.res.get(x.id);
    if (!r && st.lib.error) return x.kind ? { text: 'Set by you', tone: 'you' } : { text: 'Not looked up yet', tone: 'wait' };
    return statusOf(x, r, r?.series && known.has(r.series) ? known.get(r.series) : undefined);
  }

  function statusHtml(x) {
    const s = statusFor(x), r = st.res.get(x.id);
    const link = safeUrl(s.url), main = link ? esc(s.text).replace('TickerInside', `<a href="${esc(link)}" target="_blank" rel="noopener">TickerInside</a>`) : esc(s.text);
    const subs = [s.note, bondLine(r)].filter(Boolean).map(t => `<span class="st-sub">${esc(t)}</span>`).join('');
    return { tone: s.tone, html: `<span class="st-main">${main}</span>${subs}` };
  }

  function changeHtml(x) {
    const r = st.res.get(x.id), sym = x.sym || x.cusip || x.desc || 'this holding';
    const out = [];
    if (r?.by === 'none' || r?.by === 'you' || x.kind || (!r && st.lib.error)) {
      out.push(`<select data-act="kind" aria-label="What ${esc(sym)} is">${option('', x.kind ? 'As the page found it' : 'Not yet sorted', !x.kind)}${
        Object.entries(KIND_LABELS).map(([k, l]) => option(k, l, x.kind === k)).join('')}</select>`);
    }
    if (r?.kind === 'bond' || x.kind === 'bond') {
      const type = r?.bondType || x.bond?.type || 'other';
      out.push(`<select data-act="bond" aria-label="Bond type for ${esc(sym)}">${BOND_TYPES.map(t => option(t, BOND_LABELS[t], t === type)).join('')}</select>`);
    }
    return out.join('');
  }

  // An optional cost basis, for holdings in a taxable account only. It stays in the household (and so in a saved
  // client file) and is never sent anywhere.
  const taxable = x => (account(x.acct)?.type || 'taxable') === 'taxable';
  const basisHtml = x => {
    const sym = x.sym || x.cusip || x.desc || 'this holding';
    return `<label class="bas"${taxable(x) ? '' : ' hidden'}><span>Cost basis</span><input data-act="basis" inputmode="decimal" autocomplete="off" placeholder="Optional" aria-label="Cost basis for ${esc(sym)}" value="${esc(basisText(x.basis))}"></label>`;
  };

  function rowHtml(x) {
    const s = statusHtml(x), name = x.sym || x.cusip || x.desc || '', ch = changeHtml(x);
    sigs.set(x.id, ch);
    return `<tr class="hrow" data-id="${esc(x.id)}">
      <td class="ho"><b>${esc(name)}</b>${x.desc && x.desc !== name ? `<span>${esc(x.desc)}</span>` : ''}</td>
      <td class="val">${usd(x.value)}</td>
      <td class="st tone-${s.tone}">${s.html}</td>
      <td class="ch"><span class="pick">${ch}</span>${basisHtml(x)}</td></tr>`;
  }

  function paintRow(id) {
    const tr = el.querySelector(`tr.hrow[data-id="${CSS.escape(id)}"]`), x = holding(id);
    if (!tr || !x) return;
    const s = statusHtml(x), td = tr.querySelector('.st');
    td.className = `st tone-${s.tone}`; td.innerHTML = s.html;
    const html = changeHtml(x);
    if (sigs.get(id) !== html) {
      const had = tr.contains(document.activeElement) ? document.activeElement.dataset.act : null;
      tr.querySelector('.ch .pick').innerHTML = html; sigs.set(id, html);
      if (had) tr.querySelector(`[data-act="${had}"]`)?.focus();
    }
  }
  const paintSeries = s => { for (const [id, r] of st.res) if (r.series === s) paintRow(id); };

  function setKind(x, kind) {
    x.kind = kind || null;
    if (x.kind !== 'bond') x.bond = null;
    resolveSome([x]); notify();
  }
  function setBond(x, type) {
    const r = st.res.get(x.id);
    x.kind = 'bond'; x.bond = { type, coupon: r?.coupon ?? x.bond?.coupon ?? null, maturity: r?.maturity ?? x.bond?.maturity ?? null };
    resolveSome([x]); notify();
  }

  // ----- leaving the screen -----

  function save() {
    msg('save', '');
    let blob;
    try { blob = toFile(st.h); } catch (e) { return msg('save', e.message); }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = fileName(st.h);
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    msg('save', `Saved as ${a.download}.`);
  }

  // Asked again while it is under way (a tab clicked then), it is the same look: whoever asked waits for its end.
  function look() {
    if (!st.busy) st.looking = lookThem();
    return st.looking;
  }
  async function lookThem() {
    if (!canLook()) return false;
    const gen = st.gen;
    st.busy = true; paintActs();
    try {
      while (st.runs.size) await Promise.all([...st.runs]);
      const docs = await collectDocs(st.res, docFor);
      if (gen !== st.gen) return false;
      onDone?.(structuredClone(st.h), new Map(st.res), docs);
      return true;
    } finally { st.busy = false; paintActs(); }
  }

  // ----- drawing -----

  const libLine = () => {
    if (st.lib === 'loading') return 'Loading the fund library…';
    if (st.lib.error) return st.lib.error;
    const when = st.lib.built ? date(st.lib.built) : 'an unknown date';
    return `Fund data from ${when}${st.lib.saved ? ' (saved copy)' : ''}`;
  };
  const libNote = () => (st.lib !== 'loading' && st.lib.error
    ? `${esc(st.lib.error)} Holdings can still be brought in and saved; looking through them waits for the library.` : '');

  function paintLib() { const n = $('[data-lib]'); if (n) n.innerHTML = libNote(); }

  function paintActs() {
    const b = $('[data-act="look"]');
    if (!b) return;
    b.disabled = !canLook() || st.busy;
    b.textContent = lookLabel();
    msg('look', st.busy ? 'Getting each fund’s holdings…' : '');
  }

  let queued = false;
  function paintPanel() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; if (!el.hidden && panel) panel.innerHTML = panelHtml(); });
  }

  function panelHtml() {
    const tail = [libLine(), [...st.res.values()].some(r => r.by === 'live') ? TI_LINE : ''].filter(Boolean).map(esc).join('<br>');
    if (!st.h) {
      const say = st.screen === 'map' ? 'Point out the columns on the left, and the holdings come next.'
        : 'Bring them in on the left: a positions download, typed tickers, a saved client file or the sample household.';
      return `<p class="k">The household</p><p class="say">${say}</p><p class="src">${tail}</p>`;
    }
    const hs = st.h.holdings, total = sum(hs), money = usd(total);
    const done = hs.filter(x => st.res.has(x.id)), unsorted = done.filter(x => st.res.get(x.id).by === 'none');
    const waiting = hs.length - done.length;
    const groups = [['Funds', r => r.kind === 'fund' || r.kind === 'trust'], ['Stocks', r => r.kind === 'stock'], ['Bonds and CDs', r => r.kind === 'bond'],
      ['Cash', r => r.kind === 'cash'], ['Other', r => r.kind === 'other' && r.by !== 'none'], ['Not yet sorted', r => r.by === 'none']]
      .map(([name, is]) => [name, done.filter(x => is(st.res.get(x.id)))]).filter(([, list]) => list.length);
    return `<p class="k">Household total</p>
      <p class="big ${money.length > 10 ? 'xs' : 'sm'}">${money}</p>
      <p class="say"><b>${plural(hs.length, 'holding')}</b> in ${plural(st.h.accounts.length, 'account')}</p>
      <h3>What each one is</h3>
      <dl class="rows">
        <div class="g"><dt>Sorted</dt><dd>${done.length - unsorted.length}</dd></div>
        <div><dt>Not yet sorted</dt><dd>${unsorted.length}</dd></div>
        ${waiting ? `<div><dt>${st.lib.error ? 'Not looked up' : 'Being looked up'}</dt><dd>${waiting}</dd></div>` : ''}
      </dl>
      ${groups.length ? `<h3>By kind</h3><dl class="rows">${groups.map(([name, list]) => `<div><dt>${name}</dt><dd>${usd(sum(list))}</dd></div>`).join('')}</dl>` : ''}
      <p class="src">${tail}</p>`;
  }

  function startHtml() {
    return `<header class="hv-head">
      <p class="kicker">Holdings</p>
      <h2>Bring the holdings in, then look through them.</h2>
      <p class="lead">A positions download, typed tickers or a saved client file. Names and amounts stay on this computer; only tickers and bond numbers are looked up.</p>
    </header>
    <p class="msg hv-lib" data-lib>${libNote()}</p>
    <div class="hv-doors">
      <section class="door d-pos" data-door="positions">
        <h3><span>1</span>Positions download</h3>
        <label class="drop">${DROP_MARK}
          <b>Drop the positions download here</b>
          <span>or <u>choose a file</u> · .csv, .xlsx or .xls</span>
          <input type="file" class="vh" data-in="positions" accept=".csv,.xlsx,.xls,text/csv">
        </label>
        <p class="msg" data-msg="positions" role="status"></p>
      </section>
      <section class="door d-typed" data-door="typed">
        <h3><span>2</span>Type the holdings</h3>
        <textarea data-in="typed" spellcheck="false" aria-label="Typed holdings" placeholder="VOO 310,000&#10;VTSAX 240k&#10;&#10;Roth IRA:&#10;QQQ 120,000">${esc(st.typed)}</textarea>
        <p class="hint">One per line, or separated by commas. A line ending in a colon starts an account. Percentages work too.</p>
        <label class="total"${isPercentEntry(st.typed) ? '' : ' hidden'}>Household total <input data-in="total" inputmode="decimal" placeholder="1,000,000" value="${esc(st.total)}"></label>
        <div class="hv-row"><button class="solid" data-act="typed">Use these</button></div>
        <p class="msg" data-msg="typed" role="status"></p>
      </section>
      <section class="door" data-door="saved">
        <h3><span>3</span>Saved client file</h3>
        <p>Opens a household saved from this page, with every choice made on it.</p>
        <div class="hv-row"><label class="line">Open a saved client file<input type="file" class="vh" data-in="saved" accept=".json,application/json"></label></div>
        <p class="msg" data-msg="saved" role="status"></p>
      </section>
      <section class="door" data-door="sample">
        <h3><span>4</span>Sample household</h3>
        <p>Thirteen made-up holdings in four accounts, for trying the page.</p>
        <div class="hv-row"><button class="line" data-act="sample">Use the sample household</button></div>
      </section>
    </div>`;
  }

  function mapHtml() {
    const { columns, rows, headerRow, guess } = st.mapping;
    const peek = rows.slice(headerRow + 1).filter(r => r.some(c => String(c).trim())).slice(0, 3);
    const name = (c, i) => c.trim() || `Column ${i + 1}`;
    return `<header class="hv-head">
      <p class="kicker">Holdings</p>
      <h2>Which column is which?</h2>
      <p class="lead">${headerRow < 0
    ? 'This positions download has no column names. Point out what each column holds.'
    : 'This positions download has column names the page doesn’t know. Point out each one; the choice is kept for files with the same columns.'}</p>
    </header>
    <div class="hv-map">
      <div class="fields">${FIELDS.map(f => `<label><span>${FIELD_LABELS[f][0]}</span>
        <select data-field="${f}">${option('', 'Not in this file', guess[f] == null)}${columns.map((c, i) => option(String(i), name(c, i), guess[f] === i)).join('')}</select>
        ${FIELD_LABELS[f][1] ? `<small>${FIELD_LABELS[f][1]}</small>` : ''}</label>`).join('')}
      </div>
      <div class="peek"><h4>The first lines of the file</h4><div class="peek-in"><table>
        <thead><tr>${columns.map((c, i) => `<th>${esc(maskDigits(name(c, i)))}</th>`).join('')}</tr></thead>
        <tbody>${peek.map(r => `<tr>${columns.map((_, i) => `<td>${esc(maskDigits(r[i] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div></div>
    </div>
    <div class="hv-row"><button class="solid" data-act="use-map">Use these columns</button><button class="line" data-act="restart">Back</button></div>
    <p class="msg" data-msg="map" role="status"></p>`;
  }

  function reviewHtml() {
    const h = st.h, byAcct = a => h.holdings.filter(x => x.acct === a.id);
    return `<header class="hv-head hv-rev">
      <p class="kicker">Holdings</p>
      <h2>Check each holding, then look through.</h2>
      <p class="lead">${plural(h.holdings.length, 'holding')} in ${plural(h.accounts.length, 'account')}. Each line says what the page found; change any that aren’t right.</p>
      <div class="hv-bar">
        <label class="hv-label"><span>Client label</span><input data-act="label" maxlength="60" placeholder="Optional, shown at the top" value="${esc(h.label || '')}"></label>
        <div class="acts">
          <button class="line" data-act="restart">Start over</button>
          <button class="line" data-act="save">Save client file</button>
          <button class="solid" data-act="look">${esc(lookLabel())}</button>
        </div>
      </div>
      <p class="msg" data-msg="save" role="status"></p>
      <p class="msg" data-msg="look" role="status"></p>
      <p class="msg hv-lib" data-lib>${libNote()}</p>
      ${st.left.length ? `<p class="hv-left">${esc(leftLine(st.left))}</p>` : ''}
    </header>
    <div class="ht-wrap"><table class="ht">
      <caption class="vh">Holdings by account</caption>
      <colgroup><col class="c-ho"><col class="c-val"><col class="c-st"><col class="c-ch"></colgroup>
      <thead><tr><th scope="col">Holding</th><th scope="col" class="r">Value</th><th scope="col">What it is</th><th scope="col">Change it</th></tr></thead>
      ${h.accounts.map(a => `<tbody>
        <tr class="acct"><td colspan="4"><div class="acct-in">
          <input data-act="name" data-acct="${esc(a.id)}" value="${esc(a.name)}" aria-label="Account name">
          <select data-act="type" data-acct="${esc(a.id)}" aria-label="Account type for ${esc(a.name)}">${Object.entries(TYPE_LABELS).map(([t, l]) => option(t, l, a.type === t)).join('')}</select>
          <span class="sub">${usd(sum(byAcct(a)))}</span>
        </div></td></tr>
        ${byAcct(a).map(rowHtml).join('')}
      </tbody>`).join('')}
    </table></div>`;
  }

  function render() {
    sigs.clear();
    el.innerHTML = st.screen === 'map' ? mapHtml() : st.screen === 'review' ? reviewHtml() : startHtml();
    el.scrollTop = 0;
    paintActs(); paintPanel();
  }

  // ----- events -----

  el.addEventListener('click', e => {
    const b = e.target.closest('button[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act;
    if (act === 'typed') useTyped();
    else if (act === 'sample') load(structuredClone(SAMPLE));
    else if (act === 'use-map') useMap();
    else if (act === 'restart') restart();
    else if (act === 'save') save();
    else if (act === 'look') look();
  });

  el.addEventListener('input', e => {
    const t = e.target;
    if (t.matches('textarea[data-in="typed"]')) {
      st.typed = t.value;
      const box = $('label.total');
      if (box) box.hidden = !isPercentEntry(st.typed);
    } else if (t.matches('input[data-in="total"]')) st.total = t.value;
    else if (t.matches('input[data-act="label"]') && st.h) { st.h.label = t.value; msg('save', ''); notify(); }
  });

  el.addEventListener('change', e => {
    const t = e.target, row = t.closest('tr.hrow'), x = row && holding(row.dataset.id);
    if (t.matches('input[data-in="positions"]')) { const f = t.files?.[0]; t.value = ''; if (f) readPositions(f); }
    else if (t.matches('input[data-in="saved"]')) { const f = t.files?.[0]; t.value = ''; if (f) openSaved(f); }
    else if (t.matches('select[data-act="kind"]') && x) setKind(x, t.value);
    else if (t.matches('select[data-act="bond"]') && x) setBond(x, t.value);
    else if (t.matches('select[data-act="type"]')) {
      const a = account(t.dataset.acct);
      if (a) {
        a.type = t.value;
        for (const r of el.querySelectorAll('tr.hrow')) { const h = holding(r.dataset.id); if (h?.acct === a.id) r.querySelector('label.bas').hidden = !taxable(h); }
        notify();
      }
    }
    else if (t.matches('input[data-act="basis"]') && x) {
      const v = parseBasis(t.value);
      if (v === undefined) { t.setAttribute('aria-invalid', 'true'); t.title = 'A dollar amount, such as 182,000'; return; }
      t.removeAttribute('aria-invalid'); t.removeAttribute('title');
      x.basis = v; t.value = basisText(v);
      msg('save', ''); notify();
    }
    else if (t.matches('input[data-act="name"]')) {
      const a = account(t.dataset.acct);
      if (a) { a.name = cleanName(t.value) || a.name; t.value = a.name; notify(); }
    }
  });

  // A file dropped anywhere on the start screen is read; a stray drop elsewhere never navigates away.
  const zone = () => $('.drop');
  el.addEventListener('dragover', e => { if (st.screen !== 'start') return; e.preventDefault(); zone()?.classList.add('over'); });
  el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget)) zone()?.classList.remove('over'); });
  el.addEventListener('drop', e => {
    if (st.screen !== 'start') return;
    e.preventDefault(); zone()?.classList.remove('over');
    const f = e.dataTransfer?.files?.[0];
    if (f) readPositions(f);
  });
  for (const type of ['dragover', 'drop']) window.addEventListener(type, e => { if (!el.contains(e.target) || st.screen !== 'start') e.preventDefault(); });

  render();
  return {
    look,
    sample: () => load(structuredClone(SAMPLE)),
    shown: () => { paintPanel(); },
    repaint: paintActs,
    // The growth setting rides in the client file, so a saved file matches what the Costs tab shows.
    setGrowth: g => { if (st.h) st.h.settings = { ...st.h.settings, growth: g }; },
    // So does each holding's holding period, set on the Taxes & location tab.
    setTerm: (id, term) => { const x = holding(id); if (x) x.term = term === 'short' ? 'short' : 'long'; },
    get ready() { return canLook(); },
    whenLib,
  };
}
