// Entry point: draws the frame, loads the fund library, and moves between the holdings screen and the tabs.
// The Look-through tab is made of parts (PARTS below); each part is a view that follows the contract in
// js/views/threads.js. Present steps through every part's beats; the presenter sets the pace.
import { TOOL_NAME, libBase, sampleWanted } from './config.js';
import { Library } from './library.js';
import { mountHoldings } from './views/holdings.js';
import { lookThrough } from './engine/lookthrough.js';
import { stockGroups } from './engine/overlap.js';
import { createPresenter } from './present.js';
import { footLine, openSources, closeSources, sourcesOpen } from './views/sources.js';
import { esc } from './format.js';
import * as threads from './views/threads.js';
import * as overlap from './views/overlap.js';
import * as mosaic from './views/mosaic.js';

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
$('print').addEventListener('click', () => window.print());

// The library: { saved, built, version }, or a rejection with a plain message the holdings screen shows.
const lib = new Library({ base: libBase() });
const loaded = lib.load();
loaded.catch(() => {});

// looked: the household, resolutions and holdings documents from the last Look through.
// look: what the Look-through tab draws from them ({ ctx, views, part }), or null.
const state = { screen: null, looked: null, look: null };
const screens = { holdings: $('view-holdings'), look: $('view-main') };
$('view-main').replaceChildren();   // its loading line is only for a page whose scripts didn't run

function setLabel(h) {
  const t = String(h?.label ?? '').trim();
  $('label').textContent = t;
  $('label').hidden = !t;
}

function syncTabs() {
  $('tab-look').disabled = state.screen === 'holdings' ? !holdings.ready : !state.looked;
}

function show(name) {
  if (name !== 'look') { presenter.stop(); closeSources(); }
  state.screen = name;
  for (const [k, el] of Object.entries(screens)) el.hidden = k !== name;
  const mark = (el, on) => (on ? el.setAttribute('aria-current', 'page') : el.removeAttribute('aria-current'));
  mark($('holdings'), name === 'holdings');
  mark($('tab-look'), name === 'look');
  $('parts').hidden = name !== 'look';
  $('present').hidden = !(name === 'look' && state.look);
  syncTabs();
  if (name === 'holdings') { setFoot(''); holdings.shown(); }
  else if (state.look) setFoot(footLine(state.look.ctx.lt, lib, state.look.ctx.docs));
}

// ----- the figures panel: fades out, changes, fades back in -----
let panelTimer = 0;
function setPanel(html) {
  const p = $('panel');
  clearTimeout(panelTimer);
  if (reduced()) { p.classList.remove('out'); p.innerHTML = html; return; }
  p.classList.add('out');
  panelTimer = setTimeout(() => {
    if (state.screen === 'look') { p.innerHTML = html; p.scrollTop = 0; }
    p.classList.remove('out');
  }, 180);
}

// ----- Present -----
const presenter = createPresenter({
  rail: $('rail'), notes: $('notes'),
  onShow: (b, instant) => {
    if (b.part !== state.look?.part) showPart(b.part);
    return state.look.views[b.part].beat(b.i, instant || reduced());
  },
  onStop: part => {
    document.body.classList.remove('presenting');
    $('full').hidden = true;
    $('present').textContent = 'Present';
    if (state.look && part && state.screen === 'look') whole(part);
  },
  onBusy: on => { document.body.classList.toggle('busy', on); if (!on && relayout) redraw(); },
});

function present(on) {
  if (!state.look) return;
  if (!on) { presenter.stop(); return; }
  closeSources();
  document.body.classList.add('presenting');
  $('full').hidden = false;
  $('present').textContent = 'Stop presenting';
  presenter.start(state.look.part);
}

$('present').addEventListener('click', () => present(!presenter.presenting));
$('full').addEventListener('click', () => presenter.full());
// A rail click is a jump, like Full view: instant, and taken even while a step settles.
$('rail').addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (b) presenter.go(+b.dataset.i, true); });
window.addEventListener('keydown', e => {
  if (e.key === 'Escape' && sourcesOpen()) { closeSources(); e.preventDefault(); return; }
  if (state.screen !== 'look' || e.ctrlKey || e.metaKey || e.altKey) return;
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

function mountLook(household, res, docs) {
  const lt = lookThrough(household, res, docs);
  const ctx = { h: household, res, docs, lt, groups: stockGroups(household, res, docs), lib, setPanel };
  $('parts').innerHTML = PARTS.map(p => `<button type="button" data-part="${p.id}"><span>${p.n}</span>${esc(p.name)}</button>`).join('');
  $('view-main').innerHTML = PARTS.map(p => `<section class="pv" id="view-${p.id}" data-part="${p.id}" hidden></section>`).join('');
  const views = Object.fromEntries(PARTS.map(p => [p.id, p.view.create($(`view-${p.id}`), ctx)]));
  state.look = { ctx, views, part: PARTS[0].id };
  presenter.setBeats(PARTS.flatMap(p => views[p.id].beats().map((b, i) => ({ part: p.id, i, name: b.name, say: b.say }))));
  setFoot(footLine(lt, lib, docs));
  show('look');
  showPart(PARTS[0].id);
  whole(PARTS[0].id);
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

// Start over: nothing of the last household stays, here or in the views drawn from it.
function forget() {
  presenter.setBeats([]);
  closeSources();
  state.looked = null; state.look = null;
  $('view-main').replaceChildren();
  $('parts').replaceChildren();
  $('present').hidden = true;
  setFoot('');
  setLabel(null);
  syncTabs();
}

const holdings = mountHoldings(screens.holdings, {
  lib, loaded,
  onChange: ({ household }) => { if (state.screen === 'holdings') { setLabel(household); syncTabs(); } },
  onReset: forget,
  onDone: (household, res, docs) => { state.looked = { household, res, docs }; setLabel(household); mountLook(household, res, docs); },
});

$('holdings').addEventListener('click', () => { if (state.screen !== 'holdings') show('holdings'); });
// From the holdings screen the tab does what Look through does, so it never shows a stale household.
$('tab-look').addEventListener('click', () => (state.screen === 'holdings' ? holdings.look() : show('look')));

show('holdings');

// On this machine, ?sample=1 opens the sample household straight into the Look-through tab.
if (sampleWanted()) { holdings.sample(); holdings.whenLib.then(() => holdings.look()); }
