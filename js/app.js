// Entry point: draws the frame, loads the fund library, and moves between the holdings screen and the tabs.
// There are four tabs: Look-through, Mix and Taxes & location, each made of parts, and Costs, one view with its own
// steps. Each part is a view that follows the contract in js/views/threads.js (PARTS, MIX_PARTS and TAX_PARTS below).
// Present steps through every part's beats on the tab shown; the presenter sets the pace.
import { TOOL_NAME, libBase, sampleWanted } from './config.js';
import { Library } from './library.js';
import { mountHoldings } from './views/holdings.js';
import { lookThrough } from './engine/lookthrough.js';
import { stockGroups } from './engine/overlap.js';
import { mix } from './engine/mix.js';
import { createPresenter } from './present.js';
import { buildPrint, clearPrint } from './print.js';
import { footLine, mixFootLine, costsFootLine, taxesFootLine, openSources, openMixSources, fillMixSources, openTaxSources, openTaxWait, fillTaxSources, closeSources, sourcesOpen, taxWait, taxLeftOut } from './views/sources.js';
import { costsOf } from './views/panel.js';
import { loadRates } from './rates.js';
import { esc } from './format.js';
import * as threads from './views/threads.js';
import * as overlap from './views/overlap.js';
import * as mosaic from './views/mosaic.js';
import { cmpChoice, cmpOf, readCmp, unbroken } from './views/mix.js';
import * as sectors from './views/sectors.js';
import * as regions from './views/regions.js';
import * as sizestyle from './views/sizestyle.js';
import * as costsView from './views/costs.js';
import * as taxesView from './views/taxes.js';
import * as locationView from './views/location.js';
import * as saleView from './views/sale.js';

const $ = id => document.getElementById(id);
const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// The parts of the Look-through tab, in order.
const PARTS = [{ id: 'a', n: 1, name: 'Follow the money', view: threads }, { id: 'b', n: 2, name: 'Where funds overlap', view: overlap },
  { id: 'c', n: 3, name: 'Pick and compare', view: mosaic }];
// The parts of the Mix tab, in order.
const MIX_PARTS = [{ id: 'm1', name: 'Sectors', view: sectors }, { id: 'm2', name: 'Regions', view: regions }, { id: 'm3', name: 'Size & style', view: sizestyle }];
const isMixPart = id => MIX_PARTS.some(p => p.id === id);
// The parts of the Taxes & location tab, in order; a part whose view says it doesn't apply is left out. Parts are
// numbered as shown. Part 2's picture fills its page in print; the other two run on from page to page.
const TAX_PARTS = [{ id: 't1', name: 'What taxes take', view: taxesView },
  { id: 't2', name: 'Same holdings, placed differently', view: locationView, page: true },
  { id: 't3', name: 'If sold today', view: saleView }];
const TAX_TAB = 'Taxes & location';
const isTaxPart = id => TAX_PARTS.some(p => p.id === id);

document.title = `${TOOL_NAME} · A.A.I. Research Intelligence`;
$('tool-name').textContent = TOOL_NAME;

// The A.A.I. seal: three fine rings of silk.
$('seal').innerHTML = [[46, 12], [36, 12], [26, 12]].map(([r, n], q) => {
  let d = '';
  for (let k = 0; k <= 720; k++) {
    const a = k / 720 * Math.PI * 2, z = r + 5 * Math.cos(n * a + q * Math.PI);
    d += (k ? 'L' : 'M') + (z * Math.cos(a)).toFixed(1) + ' ' + (z * Math.sin(a)).toFixed(1);
  }
  return `<path d="${d}"/>`;
}).join('');

const LEGAL = `Educational illustration · Not tax or investment advice · ${new Date().getFullYear()}`;
// The footer: the sources line (on the Look-through tab) above the line every view carries.
function setFoot(line) {
  $('foot').innerHTML = `${line ? `<span class="srcline">${esc(line)}<button type="button" class="line" id="sources" aria-haspopup="dialog">Sources</button></span>` : ''}<span class="legal">${esc(LEGAL)}</span>`;
}
setFoot('');

// The library: { saved, built, version }, or a rejection with a plain message the holdings screen shows.
const lib = new Library({ base: libBase() });
const loaded = lib.load();
loaded.catch(() => {});

// looked: the household, resolutions and holdings documents from the last Look through.
// look: what the Look-through tab draws from them ({ ctx, views, part }), or null.
// mix: the Mix tab ({ ctx, views, part, p }), or null; p, once its comparison funds have been asked for, settles when
// they are in or have failed, and is null again after a failure.
// costs: the Costs tab ({ ctx, view }), or null.
// taxIn: the Taxes & location tab's figures for the household looked through ({ look, p, ctx, parts, failed }), asked
// for as soon as it is looked through; ctx and parts once they are in.
// taxes: the Taxes & location tab ({ ctx, parts, views, part }), or null until it is drawn from taxIn.
const state = { screen: null, looked: null, look: null, mix: null, costs: null, taxIn: null, taxes: null };
const screens = { holdings: $('view-holdings'), look: $('view-main'), mix: $('view-mix'), costs: $('view-costs'), taxes: $('view-taxes') };
const onTab = () => state.screen === 'look' || state.screen === 'mix' || state.screen === 'costs' || state.screen === 'taxes';
// The comparison fund chosen on the Mix tab: one for the page, kept across households.
const compare = cmpChoice();
// The bracket chosen on the Taxes & location tab: one for the page, kept across households.
const bracket = taxesView.bracketChoice();
// The federal rates, asked for once.
let ratesP = null;
// #costs: the page opens on the Costs tab alone. "All tabs" brings the other one back.
let costsOnly = location.hash === '#costs', pendingTab = null;
$('view-main').replaceChildren();   // its loading line is only for a page whose scripts didn't run

function setLabel(h) {
  const t = String(h?.label ?? '').trim();
  $('label').textContent = t;
  $('label').hidden = !t;
}

function syncTabs() {
  const ready = state.screen === 'holdings' ? holdings.ready : !!state.looked;
  $('tab-look').disabled = !ready;
  $('tab-mix').disabled = !ready;
  $('tab-costs').disabled = !ready;
  $('tab-taxes').disabled = !ready;
}

function applyMode() {
  $('tab-look').hidden = costsOnly;
  $('tab-mix').hidden = costsOnly;
  $('tab-taxes').hidden = costsOnly;
  $('alltabs').hidden = !costsOnly;
  holdings?.repaint();   // the holdings button reads "See the costs" in this mode
}

// What each tab steps through in Present.
const lookBeats = () => PARTS.flatMap(p => state.look.views[p.id].beats().map((b, i) => ({ part: p.id, i, name: b.name, say: b.say })));
const mixBeats = () => MIX_PARTS.flatMap(p => state.mix.views[p.id].beats().map((b, i) => ({ part: p.id, i, name: b.name, say: b.say })));
const costsBeats = () => state.costs.view.beats().map((b, i) => ({ part: 'costs', i, name: b.name,
  get say() { return state.costs?.view.beats()[i]?.say ?? ''; } }));
const taxBeats = () => state.taxes.parts.flatMap(p => state.taxes.views[p.id].beats().map((b, i) => ({ part: p.id, i, name: b.name,
  get say() { return state.taxes?.views[p.id]?.beats()[i]?.say ?? ''; } })));

// The parts row: the parts of the tab shown, numbered as shown.
function paintParts(name) {
  const tax = name === 'taxes', mixed = name === 'mix';
  const list = tax ? state.taxes?.parts || [] : mixed && state.mix ? MIX_PARTS : name === 'look' && state.look ? PARTS : [];
  const cur = tax ? state.taxes?.part : mixed ? state.mix?.part : state.look?.part;
  $('parts').setAttribute('aria-label', tax ? 'Parts of taxes and location' : mixed ? 'Parts of the mix' : 'Parts of the look-through');
  $('parts').innerHTML = list.map((p, k) => `<button type="button" data-part="${p.id}" aria-current="${p.id === cur}"><span>${k + 1}</span>${esc(p.name)}</button>`).join('');
}

function show(name) {
  if (name !== state.screen) { presenter.stop(); closeSources(); }
  state.screen = name;
  for (const [k, el] of Object.entries(screens)) el.hidden = k !== name;
  const mark = (el, on) => (on ? el.setAttribute('aria-current', 'page') : el.removeAttribute('aria-current'));
  mark($('holdings'), name === 'holdings');
  mark($('tab-look'), name === 'look');
  mark($('tab-mix'), name === 'mix');
  mark($('tab-costs'), name === 'costs');
  mark($('tab-taxes'), name === 'taxes');
  paintParts(name);
  $('parts').hidden = !(name === 'look' || name === 'mix' || (name === 'taxes' && state.taxes));
  $('present').hidden = !((name === 'look' && state.look) || (name === 'mix' && state.mix && mixBeats().length) || (name === 'costs' && state.costs) || (name === 'taxes' && state.taxes));
  $('print').hidden = !(onTab() && state.look);
  syncTabs();
  if (name === 'holdings') { setFoot(''); holdings.shown(); }
  else if (name === 'taxes') {
    setFoot(state.taxes ? taxesFootLine(state.taxes.ctx, lib) : state.look ? taxWait(!!state.taxIn?.failed) : '');
    presenter.setBeats(state.taxes ? taxBeats() : []);
  } else if (state.look) {
    const { lt, docs } = state.look.ctx;
    setFoot(name === 'costs' ? costsFootLine(lt, lib, docs, costsOf(state.look.ctx)) : name === 'mix' ? mixFootLine(state.mix.ctx) : footLine(lt, lib, docs));
    presenter.setBeats(name === 'costs' ? costsBeats() : name === 'mix' ? mixBeats() : lookBeats());
  }
}

// Opens a tab with its view showing whole and its panel set.
function openTab(name) {
  if (name === 'mix') { readCompare(); show('mix'); showMixPart(state.mix.part); wholeMix(state.mix.part); return; }
  if (name === 'costs') { show('costs'); wholeCosts(); return; }
  if (name === 'taxes') { taxesReady(); show('taxes'); openTaxes(); return; }
  show('look');
  showPart(state.look.part);
  whole(state.look.part);
}

// ----- the figures panel: fades out, changes, fades back in -----
let panelTimer = 0;
function setPanel(html, now = false) {
  const p = $('panel');
  clearTimeout(panelTimer);
  if (reduced() || now) { p.classList.remove('out'); p.innerHTML = html; fitPanel(); return; }
  p.classList.add('out');
  panelTimer = setTimeout(() => {
    if (onTab()) { p.innerHTML = html; p.scrollTop = 0; fitPanel(); }
    p.classList.remove('out');
  }, 180);
}
// A list that can give up rows (what is furthest from the comparison on Mix, the years of tax drag in If sold today)
// does so, last first, before the note under it is cut, and has them back when there is room.
function fitPanel() {
  const p = $('panel'), rows = [...p.querySelectorAll('.rows.far > div, .rows.give > div')];
  for (const r of rows) r.hidden = false;
  p.classList.remove('close');
  if (document.body.classList.contains('presenting') && p.scrollHeight > p.clientHeight) p.classList.add('close');   // nobody scrolls in Present: the figures draw closer first
  while (rows.length > 1 && p.scrollHeight > p.clientHeight) rows.pop().hidden = true;
}
new ResizeObserver(fitPanel).observe($('panel'));

// ----- Present -----
const presenter = createPresenter({
  rail: $('rail'), notes: $('notes'),
  onShow: (b, instant) => {
    holdCaption(b.part);
    if (b.part === 'costs') return state.costs.view.beat(b.i, instant || reduced());
    if (isMixPart(b.part)) {
      if (b.part !== state.mix.part) showMixPart(b.part);
      return state.mix.views[b.part].beat(b.i, instant || reduced());
    }
    if (isTaxPart(b.part)) {
      const moved = b.part !== state.taxes.part, v = state.taxes.views[b.part];
      if (moved) showTaxPart(b.part);
      const done = v.beat(b.i, instant || reduced());
      if (moved) setPanel(v.panel());   // a step into another part brings that part's panel, whichever step it is
      return done;
    }
    if (b.part !== state.look?.part) showPart(b.part);
    return state.look.views[b.part].beat(b.i, instant || reduced());
  },
  onStop: part => {
    document.body.classList.remove('presenting');
    $('notes').style.minHeight = '';
    $('full').hidden = true;
    $('present').textContent = 'Present';
    if (part === 'costs') { if (state.costs && state.screen === 'costs') wholeCosts(); }
    else if (isMixPart(part)) { if (state.mix && state.screen === 'mix') wholeMix(part); }
    else if (isTaxPart(part)) { if (state.taxes && state.screen === 'taxes') wholeTax(part); }
    else if (state.look && part && state.screen === 'look') whole(part);
  },
  onBusy: on => { document.body.classList.toggle('busy', on); if (!on && relayout) redraw(); },
});

// The caption keeps the height of its part's longest one: a line more or less would change the sheet's size, and the
// part's picture with it, from one step to the next. On the Mix tab that counts the step a comparison that isn't there
// adds or would have added, and what a step said before the comparison was in.
const beatsOf = part => (part === 'costs' ? state.costs.view.beats()
  : isMixPart(part) ? state.mix.views[part].beats(!cmpOf(state.mix.ctx))
    : isTaxPart(part) ? state.taxes.views[part].beats() : state.look.views[part].beats());
function holdCaption(part) {
  const n = $('notes'), said = n.textContent, say = t => { n.innerHTML = unbroken(esc(t)); };
  n.style.minHeight = '';
  const tall = Math.max(...beatsOf(part).flatMap(b => (b.or ? [b.say, b.or] : [b.say])).map(t => { say(t); return n.getBoundingClientRect().height; }));
  say(said);
  n.style.minHeight = `${Math.ceil(tall)}px`;
}

function present(on) {
  const tab = state.screen;
  if (!((tab === 'look' && state.look) || (tab === 'mix' && state.mix) || (tab === 'costs' && state.costs) || (tab === 'taxes' && state.taxes))) return;
  if (!on) { presenter.stop(); return; }
  closeSources();
  document.body.classList.add('presenting');
  $('full').hidden = false;
  $('present').textContent = 'Stop presenting';
  if (tab === 'taxes') presenter.setBeats(taxBeats());   // part 2's steps follow the bracket chosen: one when nothing is placed
  if (tab === 'mix') presenter.setBeats(mixBeats());   // a comparison that is chosen, or has come in, since the tab was shown
  presenter.start(tab === 'costs' ? 'costs' : tab === 'mix' ? state.mix.part : tab === 'taxes' ? state.taxes.part : state.look.part);
}

$('present').addEventListener('click', () => present(!presenter.presenting));
$('full').addEventListener('click', () => presenter.full());
// A rail click is a jump, like Full view: instant, and taken even while a step settles.
$('rail').addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (b) presenter.go(+b.dataset.i, true); });
window.addEventListener('keydown', e => {
  if (e.key === 'Escape' && sourcesOpen()) { closeSources(); e.preventDefault(); return; }
  if (!onTab() || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
  if (presenter.key(e.key)) e.preventDefault();
});

// ----- the Look-through tab -----
function showPart(id) {
  const L = state.look;
  L.part = id;
  for (const b of $('parts').querySelectorAll('button')) b.setAttribute('aria-current', String(b.dataset.part === id));
  for (const p of PARTS) $(`view-${p.id}`).hidden = p.id !== id;
  L.views[id].render(L.ctx.lt);
}

// A part shown whole: its last beat, at once, with its panel.
function whole(id) {
  const v = state.look.views[id], n = v.beats().length;
  v.beat(n - 1, true);
  setPanel(v.panel());
}

// The Costs tab shown whole: everything in, nothing marked, its panel set.
function wholeCosts() {
  const v = state.costs.view;
  v.beat(v.beats().length - 1, true);
  setPanel(v.panel());
}

function dropViews() {
  for (const v of Object.values(state.look?.views || {})) v.destroy?.();
  for (const v of Object.values(state.mix?.views || {})) v.destroy?.();
  state.costs?.view.destroy?.();
  for (const v of Object.values(state.taxes?.views || {})) v.destroy?.();
}

function mountLook(household, res, docs) {
  dropViews();
  const lt = lookThrough(household, res, docs);
  const ctx = { h: household, res, docs, lt, groups: stockGroups(household, res, docs), lib, setPanel };
  state.taxes = null; state.taxIn = null;   // a new household: the Taxes & location tab reads its figures again
  $('view-taxes').replaceChildren();
  $('view-main').innerHTML = PARTS.map(p => `<section class="pv" id="view-${p.id}" data-part="${p.id}" hidden></section>`).join('');
  const views = Object.fromEntries(PARTS.map(p => [p.id, p.view.create($(`view-${p.id}`), ctx)]));
  state.look = { ctx, views, part: PARTS[0].id };
  if (!costsOnly) readTaxes(state.look);   // #costs asks for them only once All tabs brings the tab back
}

// ----- the Mix tab -----
// Drawn at once from the household. The comparison funds are asked for as soon as a household is looked through, and
// again when the tab is opened after one couldn't be read: plain reads of the library's own files, with nothing about
// the household in them.
function mountMix() {
  const look = state.look.ctx;
  const ctx = { ...look, mix: mix(look.h, look.res, look.docs, lib), cmp: null, choice: compare,
    get cmpFailed() { return !!this.cmp && !this.cmp[this.choice.key]; } };
  $('view-mix').innerHTML = MIX_PARTS.map(p => `<section class="pv" id="view-${p.id}" data-part="${p.id}" hidden></section>`).join('');
  const views = Object.fromEntries(MIX_PARTS.map(p => [p.id, p.view.create($(`view-${p.id}`), ctx)]));
  state.mix = { ctx, views, part: MIX_PARTS[0].id, p: null };
  if (!costsOnly) readCompare();   // #costs asks for them only once All tabs brings the tab back
}

function readCompare() {
  const M = state.mix, had = M?.ctx.cmp;
  if (!M || M.p) return;
  if (M.ctx.cmpFailed) M.ctx.cmp = null;   // on its way once more
  M.p = readCmp(lib, had).then(cmp => {
    if (state.mix !== M) return;   // Start over, or another household, while they were on their way
    M.ctx.cmp = cmp;
    if (!cmp.VT || !cmp.VTI) M.p = null;   // asked for again when the tab is next opened
    if (state.screen !== 'mix') return;   // a part not on screen draws them when it is shown
    setFoot(mixFootLine(M.ctx));
    fillMixSources(M.ctx);
    redraw();
    if (presenter.presenting && M.ctx.cmpFailed) setPanel(M.views[M.part].panel());   // the panel says so, and the step stays as it is
  });
}

// Another comparison fund chosen (the part has drawn it by now): the line under the page names it.
$('view-mix').addEventListener('click', e => { if (e.target.closest('button[data-cmp]') && state.mix) setFoot(mixFootLine(state.mix.ctx)); });

function showMixPart(id) {
  state.mix.part = id;
  for (const b of $('parts').querySelectorAll('button')) b.setAttribute('aria-current', String(b.dataset.part === id));
  for (const p of MIX_PARTS) $(`view-${p.id}`).hidden = p.id !== id;
  state.mix.views[id].render();
}

// A Mix part shown whole: its last step, at once, with its panel.
function wholeMix(id) {
  const v = state.mix.views[id];
  v.beat(v.beats().length - 1, true);
  setPanel(v.panel());
}

$('panel').addEventListener('click', e => { if (e.target.closest('.back') && state.screen === 'mix') state.mix?.views[state.mix.part].back?.(); });

// The growth rate rides with the household, so a saved client file matches what the Costs tab shows.
function setGrowth(g) {
  if (state.looked) state.looked.household.settings = { ...state.looked.household.settings, growth: g };
  holdings.setGrowth(g);
}

function mountCosts() {
  const ctx = { ...state.look.ctx, setGrowth };
  state.costs = { ctx, view: costsView.create($('view-costs'), ctx) };
}

// ----- the Taxes & location tab -----
// Its figures (the federal rates, and the tax records of the funds held and of the stand-ins) are asked for as soon
// as a household is looked through: plain reads of the shared rates file and the library's tax records, with nothing
// about the household in them. So print has the tab's pages whether or not it was opened. The parts are drawn only
// once all of them are in, so nothing on the tab jumps.
function setTerm(id, term) { holdings.setTerm(id, term); }

function readTaxes(look) {
  ratesP ||= loadRates();
  const I = { look, p: null, ctx: null, parts: null, failed: false };
  I.p = Promise.all([ratesP, taxesView.taxInputs(lib, look.ctx.res)]).then(([rates, { tax, stand }]) => {
    const ctx = { ...look.ctx, rates, tax, stand, bracket, setTerm };
    I.parts = TAX_PARTS.filter(p => !p.view.applies || p.view.applies(ctx));
    I.ctx = ctx;
  }).catch(() => { I.ctx = null; I.parts = null; I.failed = true; });
  state.taxIn = I;
  I.p.then(() => taxesIn(I));
  return I;
}

// The figures are in, or have failed: the tab, if it is shown and waiting, is drawn (or says they failed), and a
// Sources drawer waiting on them shows them.
function taxesIn(I) {
  if (state.taxIn !== I || state.screen !== 'taxes' || state.taxes) return;   // Start over, another household, or not waited on
  if (I.ctx) openTab('taxes');
  else { show('taxes'); openTaxes(); }   // they failed: said on the tab; opening it again asks again
  const T = state.taxes;
  fillTaxSources(T ? T.ctx : null, { sale: !!T?.parts.some(p => p.id === 't3') });
}

// Draws the tab from its figures once they are in; true when it is drawn. Figures that failed are asked for again.
function taxesReady() {
  if (state.taxes) return true;
  const look = state.look;
  if (!look) return false;
  let I = state.taxIn?.look === look ? state.taxIn : null;
  if (!I || I.failed) I = readTaxes(look);
  if (!I.ctx) return false;
  const { ctx, parts } = I;
  $('view-taxes').innerHTML = parts.map(p => `<section class="pv" id="view-${p.id}" data-part="${p.id}" hidden></section>`).join('');
  const views = Object.fromEntries(parts.map(p => [p.id, p.view.create($(`view-${p.id}`), ctx)]));
  state.taxes = { ctx, parts, views, part: parts[0].id };
  return true;
}

function openTaxes() {
  if (state.taxes) { showTaxPart(state.taxes.part); wholeTax(state.taxes.part); return; }
  if (!state.look) return;
  const say = taxWait(!!state.taxIn?.failed);
  setPanel(`<p class="k">${esc(TAX_TAB)}</p><p class="say">${esc(say)}</p>`);
  $('view-taxes').innerHTML = `<p class="lead tx-wait" role="status">${esc(say)}</p>`;
}

function showTaxPart(id) {
  const T = state.taxes;
  T.part = id;
  for (const b of $('parts').querySelectorAll('button')) b.setAttribute('aria-current', String(b.dataset.part === id));
  for (const p of T.parts) $(`view-${p.id}`).hidden = p.id !== id;
  T.views[id].render();
}

// A Taxes & location part shown whole: its last step, at once, with its panel.
function wholeTax(id) {
  const v = state.taxes.views[id];
  v.beat(v.beats().length - 1, true);
  setPanel(v.panel());
}

$('parts').addEventListener('click', e => {
  const b = e.target.closest('button[data-part]');
  const tax = state.screen === 'taxes', mixed = state.screen === 'mix';
  if (!b || !(tax ? state.taxes : mixed ? state.mix : state.look)) return;
  const id = b.dataset.part;
  const at = presenter.beats.findIndex(x => x.part === id);
  if (presenter.presenting && at >= 0) presenter.go(at, true);
  else {   // a part with no steps is shown whole
    if (presenter.presenting) presenter.stop();
    if (tax) { showTaxPart(id); wholeTax(id); } else if (mixed) { showMixPart(id); wholeMix(id); } else { showPart(id); whole(id); }
  }
});

// Sources: on the Taxes & location tab, each holding's tax source (or, while those figures are on their way, a line
// saying so); elsewhere, where each holding's figures come from, and on the Mix tab how they are sorted as well.
$('foot').addEventListener('click', e => {
  if (!e.target.closest('#sources') || !state.look) return;
  if (sourcesOpen()) { closeSources(); return; }
  const at = { returnTo: $('sources') };
  if (state.screen === 'mix') { openMixSources(state.mix.ctx, at); return; }
  if (state.screen !== 'taxes') { openSources(state.look.ctx, at); return; }
  const T = state.taxes;
  if (T) openTaxSources(T.ctx, { ...at, sale: T.parts.some(p => p.id === 't3') });
  else openTaxWait(!!state.taxIn?.failed, at);
});

// The sheet changes size with the window and when Present's notes come and go: lay the part out again (on Mix and
// Taxes & location through its relayout, when it has one). A change in the middle of a step waits for the step to
// settle, so its motion is never cut short.
let resizeTimer = 0, relayout = false;
function redraw() {
  const tax = state.screen === 'taxes' && state.taxes, mixed = state.screen === 'mix' && state.mix, costs = state.screen === 'costs' && state.costs;
  if (!tax && !mixed && !costs && (state.screen !== 'look' || !state.look)) return;
  if (presenter.busy) { relayout = true; return; }
  relayout = false;
  if (presenter.presenting && !mixed) holdCaption(presenter.part);
  if (tax) state.taxes.views[state.taxes.part].relayout?.();
  else if (mixed) {
    if (presenter.presenting) {
      const beats = mixBeats();
      if (beats.length !== presenter.beats.length) presenter.renew(beats);   // the comparison came in: its steps join
      holdCaption(state.mix.part);
    }
    state.mix.views[state.mix.part].relayout();
  }
  else if (costs) costs.view.relayout();
  else state.look.views[state.look.part].render(state.look.ctx.lt);
}
const sized = new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(redraw, 120); });
sized.observe($('view-main'));
sized.observe($('view-mix'));
sized.observe($('view-costs'));
sized.observe($('view-taxes'));

// ----- Print -----
// The pages are built into #pp from fresh views (js/print.js) and left there, so the browser's own Print command
// finds them as well. They are built when Print is clicked and again just before any print, so they match the
// screen's household, growth rate and comparison fund. #costs prints the Costs page alone. The Mix and Taxes & location
// pages come from what was read when the household was looked through, opened or not: Print waits for it if it is still
// on its way. The browser's own Print command cannot wait: then the Mix pages show the household alone and say the
// comparison was still being read, and one line says the Taxes & location pages couldn't be included.
const quiet = () => {};
function mixSections() {
  const M = state.mix;
  if (costsOnly || !M?.ctx.mix.stock) return [];   // with no stock there is nothing to sort
  const cmp = M.ctx.cmp || {}, ctx = { ...M.ctx, cmp, cmpFailed: !cmp[compare.key], cmpLate: !M.ctx.cmp, setPanel: quiet };
  return MIX_PARTS.map(p => ({ key: p.id, tag: `Mix · ${p.name}`, foot: mixFootLine(ctx), view: p.view, ctx }));
}
function taxSections() {
  const I = state.taxIn?.look === state.look ? state.taxIn : null;
  if (costsOnly || !I) return [];
  if (!I.ctx) return [{ key: 'tx', tag: TAX_TAB, note: taxLeftOut(I.failed) }];
  return I.parts.map(p => ({ key: p.id, tag: `${TAX_TAB} · ${p.name}`, flow: !p.page, foot: taxesFootLine(I.ctx, lib), view: p.view, ctx: { ...I.ctx, setPanel: quiet } }));
}
function preparePrint() {
  if (!onTab() || !state.look || !state.costs) { clearPrint($('pp')); return false; }
  if (presenter.presenting) present(false);   // Present's quiet blocks and notes are not for paper
  const { ctx } = state.look, { lt, docs } = ctx, { setGrowth: _, ...cctx } = state.costs.ctx;
  const parts = costsOnly ? [] : PARTS.map(p => ({ key: p.id, tag: `${p.n} of 3 · ${p.name}`, foot: footLine(lt, lib, docs), view: p.view, ctx: { ...ctx, setPanel: quiet } }));
  buildPrint($('pp'), {
    tool: TOOL_NAME, label: String(state.looked?.household?.label ?? '').trim(), seal: $('seal').innerHTML, legal: LEGAL,
    sections: [...parts, ...mixSections(), { key: 'costs', tag: 'Costs', flow: true, foot: costsFootLine(lt, lib, docs, costsOf(ctx)), view: costsView, ctx: { ...cctx, setPanel: quiet } }, ...taxSections()],
  });
  return true;
}
let printing = false;
$('print').addEventListener('click', async () => {
  const { look, mix: M, taxIn: I } = state, btn = $('print');
  const due = costsOnly ? [] : [M?.ctx.mix.stock && !M.ctx.cmp && M.p, I?.look === look && !I.ctx && !I.failed && I.p].filter(Boolean);
  if (due.length) {
    btn.disabled = true; btn.setAttribute('aria-busy', 'true');   // the comparison funds, the tax figures: plain reads, seconds at most
    try { await Promise.all(due); } finally { btn.disabled = false; btn.removeAttribute('aria-busy'); }
    if (state.look !== look) return;   // Start over, or another household, while they were on their way
  }
  if (!preparePrint()) return;
  printing = true;   // print() fires beforeprint, which would build the same pages again
  try { window.print(); } finally { printing = false; }
});
window.addEventListener('beforeprint', () => { if (!printing) preparePrint(); });

// Start over: nothing of the last household stays, here or in the views drawn from it.
function forget() {
  presenter.setBeats([]);
  closeSources();
  dropViews();
  state.looked = null; state.look = null;
  state.mix = null;
  state.costs = null;
  state.taxes = null; state.taxIn = null;
  $('view-main').replaceChildren();
  $('view-mix').replaceChildren();
  $('view-costs').replaceChildren();
  $('view-taxes').replaceChildren();
  $('parts').replaceChildren();
  $('present').hidden = true;
  $('print').hidden = true;
  clearPrint($('pp'));
  setFoot('');
  setLabel(null);
  syncTabs();
}

const holdings = mountHoldings(screens.holdings, {
  lib, loaded,
  onChange: ({ household }) => { if (state.screen === 'holdings') { setLabel(household); syncTabs(); } },
  onReset: forget,
  lookLabel: () => (costsOnly ? 'See the costs' : 'Look through'),
  onDone: (household, res, docs) => {
    state.looked = { household, res, docs }; setLabel(household);
    mountLook(household, res, docs);
    mountMix();
    mountCosts();
    openTab(pendingTab || (costsOnly ? 'costs' : 'look'));
  },
});

$('holdings').addEventListener('click', () => { if (state.screen !== 'holdings') show('holdings'); });
// The seal and name go home: out of Present, to the holdings screen at its top. Nothing entered is lost, so
// the page is not reloaded. A click that asks for a new tab or window is left to the browser.
$('home').addEventListener('click', e => {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  if (presenter.presenting) presenter.stop();
  closeSources();
  if (state.screen !== 'holdings') show('holdings');
  screens.holdings.scrollTop = 0;
  window.scrollTo(0, 0);
});
// From the holdings screen a tab does what Look through does, so it never shows a stale household.
function goTab(name) {
  if (state.screen === name) return;
  if (state.screen !== 'holdings') { openTab(name); return; }
  pendingTab = name;
  Promise.resolve(holdings.look()).finally(() => { pendingTab = null; });
}
$('tab-look').addEventListener('click', () => goTab('look'));
$('tab-mix').addEventListener('click', () => goTab('mix'));
$('tab-costs').addEventListener('click', () => goTab('costs'));
$('tab-taxes').addEventListener('click', () => goTab('taxes'));
$('alltabs').addEventListener('click', e => {
  e.preventDefault();
  history.replaceState(null, '', location.pathname + location.search);
  costsOnly = false;
  applyMode();
  if (state.look && !state.taxIn) readTaxes(state.look);
  readCompare();
});

applyMode();
show('holdings');

// On this machine, ?sample=1 opens the sample household straight into the Look-through tab.
if (sampleWanted()) { holdings.sample(); holdings.whenLib.then(() => holdings.look()); }
