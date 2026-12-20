// Entry point: draws the frame, loads the fund library, and moves between the holdings screen and the tabs.
// Later tasks fill the Look-through and Costs views. Controls with no view yet stay hidden or disabled.
import { TOOL_NAME, libBase } from './config.js';
import { Library } from './library.js';
import { mountHoldings } from './views/holdings.js';

const $ = id => document.getElementById(id);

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

$('foot').textContent = `Educational illustration · Not tax or investment advice · ${new Date().getFullYear()}`;
$('print').addEventListener('click', () => window.print());

// The library: { saved, built, version }, or a rejection with a plain message the holdings screen shows.
const lib = new Library({ base: libBase() });
const loaded = lib.load();
loaded.catch(() => {});

// looked: the household, resolutions and holdings documents from the last Look through.
const state = { screen: null, looked: null };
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
  state.screen = name;
  for (const [k, el] of Object.entries(screens)) el.hidden = k !== name;
  const mark = (el, on) => (on ? el.setAttribute('aria-current', 'page') : el.removeAttribute('aria-current'));
  mark($('holdings'), name === 'holdings');
  mark($('tab-look'), name === 'look');
  syncTabs();
  if (name === 'holdings') holdings.shown();
}

// Start over: nothing of the last household stays, here or in the views drawn from it. A later view that
// mounts once and keeps its own drawing clears it here too.
function forget() {
  state.looked = null;
  $('view-main').replaceChildren();
  setLabel(null);
  syncTabs();
}

const holdings = mountHoldings(screens.holdings, {
  lib, loaded,
  onChange: ({ household }) => { if (state.screen === 'holdings') { setLabel(household); syncTabs(); } },
  onReset: forget,
  onDone: (household, res, docs) => { state.looked = { household, res, docs }; setLabel(household); show('look'); },
});

$('holdings').addEventListener('click', () => { if (state.screen !== 'holdings') show('holdings'); });
// From the holdings screen the tab does what Look through does, so it never shows a stale household.
$('tab-look').addEventListener('click', () => (state.screen === 'holdings' ? holdings.look() : show('look')));

show('holdings');
