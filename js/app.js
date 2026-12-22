// Entry point: draws the frame, loads the fund library, and moves between the holdings screen and the tabs.
// There are two tabs: Look-through, made of parts, and Costs, one view with its own steps.
// The Look-through tab is made of parts (PARTS below); each part is a view that follows the contract in
// js/views/threads.js. Present steps through every part's beats; the presenter sets the pace.
import { TOOL_NAME, libBase, sampleWanted } from './config.js';
import { Library } from './library.js';
import { mountHoldings } from './views/holdings.js';
import { lookThrough } from './engine/lookthrough.js';
import { stockGroups } from './engine/overlap.js';
import { createPresenter } from './present.js';
import { buildPrint, clearPrint } from './print.js';
import { footLine, costsFootLine, openSources, closeSources, sourcesOpen } from './views/sources.js';
import { costsOf } from './views/panel.js';
import { esc } from './format.js';
import * as threads from './views/threads.js';
import * as overlap from './views/overlap.js';
import * as mosaic from './views/mosaic.js';
import * as costsView from './views/costs.js';

const $ = id => document.getElementById(id);
const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// The parts of the Look-through tab, in order.
const PARTS = [{ id: 'a', n: 1, name: 'Follow the money', view: threads }, { id: 'b', n: 2, name: 'Where funds overlap', view: overlap },
  { id: 'c', n: 3, name: 'Pick and compare', view: mosaic }];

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
// costs: the Costs tab ({ ctx, view }), or null.
const state = { screen: null, looked: null, look: null, costs: null };
const screens = { holdings: $('view-holdings'), look: $('view-main'), costs: $('view-costs') };
const onTab = () => state.screen === 'look' || state.screen === 'costs';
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
  $('tab-costs').disabled = !ready;
}

function applyMode() {
  $('tab-look').hidden = costsOnly;
  $('alltabs').hidden = !costsOnly;
  holdings?.repaint();   // the holdings button reads "See the costs" in this mode
}

// What each tab steps through in Present.
const lookBeats = () => PARTS.flatMap(p => state.look.views[p.id].beats().map((b, i) => ({ part: p.id, i, name: b.name, say: b.say })));
const costsBeats = () => state.costs.view.beats().map((b, i) => ({ part: 'costs', i, name: b.name,
  get say() { return state.costs?.view.beats()[i]?.say ?? ''; } }));

function show(name) {
  if (name !== state.screen) { presenter.stop(); closeSources(); }
  state.screen = name;
  for (const [k, el] of Object.entries(screens)) el.hidden = k !== name;
  const mark = (el, on) => (on ? el.setAttribute('aria-current', 'page') : el.removeAttribute('aria-current'));
  mark($('holdings'), name === 'holdings');
  mark($('tab-look'), name === 'look');
  mark($('tab-costs'), name === 'costs');
  $('parts').hidden = name !== 'look';
  $('present').hidden = !((name === 'look' && state.look) || (name === 'costs' && state.costs));
  $('print').hidden = !(onTab() && state.look);
  syncTabs();
  if (name === 'holdings') { setFoot(''); holdings.shown(); }
  else if (state.look) {
    const { lt, docs } = state.look.ctx;
    setFoot(name === 'costs' ? costsFootLine(lt, lib, docs, costsOf(state.look.ctx)) : footLine(lt, lib, docs));
    presenter.setBeats(name === 'costs' ? costsBeats() : lookBeats());
  }
}

// Opens a tab with its view showing whole and its panel set.
function openTab(name) {
  if (name === 'costs') { show('costs'); wholeCosts(); return; }
  show('look');
  showPart(state.look.part);
  whole(state.look.part);
}

// ----- the figures panel: fades out, changes, fades back in -----
let panelTimer = 0;
function setPanel(html, now = false) {
  const p = $('panel');
  clearTimeout(panelTimer);
  if (reduced() || now) { p.classList.remove('out'); p.innerHTML = html; return; }
  p.classList.add('out');
  panelTimer = setTimeout(() => {
    if (onTab()) { p.innerHTML = html; p.scrollTop = 0; }
    p.classList.remove('out');
  }, 180);
}

// ----- Present -----
const presenter = createPresenter({
  rail: $('rail'), notes: $('notes'),
  onShow: (b, instant) => {
    if (b.part === 'costs') return state.costs.view.beat(b.i, instant || reduced());
    if (b.part !== state.look?.part) showPart(b.part);
    return state.look.views[b.part].beat(b.i, instant || reduced());
  },
  onStop: part => {
    document.body.classList.remove('presenting');
    $('full').hidden = true;
    $('present').textContent = 'Present';
    if (part === 'costs') { if (state.costs && state.screen === 'costs') wholeCosts(); }
    else if (state.look && part && state.screen === 'look') whole(part);
  },
  onBusy: on => { document.body.classList.toggle('busy', on); if (!on && relayout) redraw(); },
});

function present(on) {
  const tab = state.screen;
  if (!((tab === 'look' && state.look) || (tab === 'costs' && state.costs))) return;
  if (!on) { presenter.stop(); return; }
  closeSources();
  document.body.classList.add('presenting');
  $('full').hidden = false;
  $('present').textContent = 'Stop presenting';
  presenter.start(tab === 'costs' ? 'costs' : state.look.part);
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
  state.costs?.view.destroy?.();
}

function mountLook(household, res, docs) {
  dropViews();
  const lt = lookThrough(household, res, docs);
  const ctx = { h: household, res, docs, lt, groups: stockGroups(household, res, docs), lib, setPanel };
  $('parts').innerHTML = PARTS.map(p => `<button type="button" data-part="${p.id}"><span>${p.n}</span>${esc(p.name)}</button>`).join('');
  $('view-main').innerHTML = PARTS.map(p => `<section class="pv" id="view-${p.id}" data-part="${p.id}" hidden></section>`).join('');
  const views = Object.fromEntries(PARTS.map(p => [p.id, p.view.create($(`view-${p.id}`), ctx)]));
  state.look = { ctx, views, part: PARTS[0].id };
}

// The growth rate rides with the household, so a saved client file matches what the Costs tab shows.
function setGrowth(g) {
  if (state.looked) state.looked.household.settings = { ...state.looked.household.settings, growth: g };
  holdings.setGrowth(g);
}

function mountCosts() {
  const ctx = { ...state.look.ctx, setGrowth };
  state.costs = { ctx, view: costsView.create($('view-costs'), ctx) };
}

$('parts').addEventListener('click', e => {
  const b = e.target.closest('button[data-part]');
  if (!b || !state.look) return;
  const id = b.dataset.part;
  const at = presenter.beats.findIndex(x => x.part === id);
  if (presenter.presenting && at >= 0) presenter.go(at, true);
  else { if (presenter.presenting) presenter.stop(); showPart(id); whole(id); }   // a part with no steps is shown whole
});

$('foot').addEventListener('click', e => {
  if (!e.target.closest('#sources') || !state.look) return;
  if (sourcesOpen()) closeSources(); else openSources(state.look.ctx, { returnTo: $('sources') });
});

// The sheet changes size with the window and when Present's notes come and go: lay the part out again.
// A change in the middle of a step waits for the step to settle, so its motion is never cut short.
let resizeTimer = 0, relayout = false;
function redraw() {
  if (state.screen !== 'look' || !state.look) return;
  if (presenter.busy) { relayout = true; return; }
  relayout = false;
  state.look.views[state.look.part].render(state.look.ctx.lt);
}
new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(redraw, 120); }).observe($('view-main'));

// ----- Print -----
// The pages are built into #pp from fresh views (js/print.js) and left there, so the browser's own Print command
// finds them as well. They are built when Print is clicked and again just before any print, so they match the
// screen's household and growth rate. #costs prints the Costs page alone.
const quiet = () => {};
function preparePrint() {
  if (!onTab() || !state.look || !state.costs) { clearPrint($('pp')); return false; }
  if (presenter.presenting) present(false);   // Present's quiet blocks and notes are not for paper
  const { ctx } = state.look, { lt, docs } = ctx, { setGrowth: _, ...cctx } = state.costs.ctx;
  const parts = costsOnly ? [] : PARTS.map(p => ({ key: p.id, tag: `${p.n} of 3 · ${p.name}`, foot: footLine(lt, lib, docs), view: p.view, ctx: { ...ctx, setPanel: quiet } }));
  buildPrint($('pp'), {
    tool: TOOL_NAME, label: String(state.looked?.household?.label ?? '').trim(), seal: $('seal').innerHTML, legal: LEGAL,
    sections: [...parts, { key: 'costs', tag: 'Costs', flow: true, foot: costsFootLine(lt, lib, docs, costsOf(ctx)), view: costsView, ctx: { ...cctx, setPanel: quiet } }],
  });
  return true;
}
let printing = false;
$('print').addEventListener('click', () => {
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
  state.costs = null;
  $('view-main').replaceChildren();
  $('view-costs').replaceChildren();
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
$('tab-costs').addEventListener('click', () => goTab('costs'));
$('alltabs').addEventListener('click', e => {
  e.preventDefault();
  history.replaceState(null, '', location.pathname + location.search);
  costsOnly = false;
  applyMode();
});

applyMode();
show('holdings');

// On this machine, ?sample=1 opens the sample household straight into the Look-through tab.
if (sampleWanted()) { holdings.sample(); holdings.whenLib.then(() => holdings.look()); }
