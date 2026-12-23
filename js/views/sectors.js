// The Mix tab, part 1, Sectors: one bar per sector, a share of the household's stock money, split by the holding it
// comes from, with a black mark at what the comparison fund holds in the same sector. It follows the contract in
// js/views/threads.js and js/views/mix.js.
//
// The bars keep one scale, with room for either comparison fund, so only its marks come, go and slide; a fund with a
// share past the end of the track is the one thing that would redraw them. In Present the household's bars come
// first, and the marks wait for their step. Not yet sorted has a row of its own, last.
import { usd, esc } from '../format.js';
import { SECTORS, share } from '../engine/mix.js';
import { UN, wait, presenting, cmpOf, cmpName, cmpControl, cmpMissing, missNote, onCompare, syncCompare, shr, headShr, cap, sources, fundNoun, unbroken, frame, farRows, unranked, sourceRows, unreadNote, smallNote, moneyTop, noStock } from './mix.js';

const SETTLE = 460;    // a little longer than the marks' fade
const REACH = 0.45;    // the least a full track stands for: room for either comparison fund's marks before they are in
const THIN = 0.024;    // a piece narrower than this share of the track joins the last piece
const nameOf = k => SECTORS[k] || 'Not yet sorted';

export function create(el, ctx) {
  const m = ctx.mix;
  if (!m.stock) return noStock(el, ctx, 'Sectors');

  const mine = k => share(m, 'sector', k), theirs = (c, k) => share(c, 'sector', k);
  const keys = Object.keys(SECTORS).sort((a, b) => mine(b) - mine(a)), all = [...keys, UN];
  let scale = Math.max(REACH, ...all.map(k => mine(k) * 1.04));
  let picked = null, on = true;   // the sector picked, and whether this step shows the comparison
  let drawn = null;               // the comparison the marks show, or null
  let known = null;               // the comparison the tickers make way for: the one there was when the part was last drawn
  const live = () => (on ? cmpOf(ctx) : null);

  function pieces(k) {
    const list = sources(ctx, m.sector[k]?.via), wide = list.filter(s => s.usd / m.stock / scale >= THIN), rest = list.slice(wide.length);
    if (rest.length === 1) wide.push(rest[0]);
    else if (rest.length) wide.push({ label: `${rest.length}${wide.length ? ' more' : ''} ${fundNoun(rest)}`, usd: rest.reduce((t, s) => t + s.usd, 0) });
    return wide.map(s => `<i style="flex-grow:${s.usd}" title="${esc(`${s.label}, ${usd(s.usd)}`)}"><b>${esc(s.label)}</b></i>`).join('');
  }
  const headline = !mine(keys[0]) ? 'None of the stock money could be sorted yet.'
    : mine(UN) > mine(keys[0]) ? `<b>${cap(headShr(mine(UN)))}</b> of the stock money has no sector yet.`
      : `${SECTORS[keys[0]]} is <b>${headShr(mine(keys[0]))}</b> of the stock money.`;
  el.innerHTML = `<div class="mxv">${frame('Sectors', headline, 'Every company sorted by what it does. <span class="ask">Pick a sector to see which holdings it comes from.</span>')}
    <div class="ctl"><div class="lg"><span><i></i>This household, by holding</span><span class="cx"><i class="tick"></i><span class="cname"></span></span></div>${cmpControl(ctx)}</div>${cmpMissing}
    <div class="secs"><span class="hd"></span><span class="hd"></span><span class="hd r">Household</span><span class="hd r cx cfund"></span>${all.map(k => `
      <button type="button" class="srow${k === UN ? ' un' : ''}" data-sec="${k}" aria-pressed="false"><span class="nm">${nameOf(k)}</span><span class="trk"><span class="sb">${pieces(k)}</span><span class="mk cx"></span></span><span class="hh">${esc(shr(mine(k)))}</span><span class="cc cx"></span></button>`).join('')}
    </div></div>`;
  const root = el.firstElementChild, rows = [...root.querySelectorAll('[data-sec]')];

  // ----- drawing -----
  // The comparison's marks and figures, as the step and the choice have them. Marks that come in start in place.
  function paint(instant) {
    const c = known = cmpOf(ctx), now = live();
    syncCompare(root, ctx);
    root.classList.toggle('still', instant || !drawn);
    if (c) scale = Math.max(scale, ...all.map(k => theirs(c, k)));
    root.querySelector('.cname').innerHTML = unbroken(`The ${cmpName(ctx)}`);
    root.querySelector('.cfund').textContent = ctx.choice.key;
    for (const r of rows) {
      const k = r.dataset.sec, name = `${nameOf(k)}: ${shr(mine(k))} of the stock money`;
      r.querySelector('.sb').style.width = `${mine(k) / scale * 100}%`;
      if (c) { r.querySelector('.mk').style.left = `${theirs(c, k) / scale * 100}%`; r.querySelector('.cc').textContent = shr(theirs(c, k)); }
      r.setAttribute('aria-label', now ? `${name}, ${shr(theirs(now, k))} in the ${cmpName(ctx)}` : name);
    }
    if (!instant) { void root.offsetWidth; root.classList.remove('still'); }
    root.classList.toggle('in', !!now);
    drawn = now;
    label();
    if (instant) { void root.offsetWidth; root.classList.remove('still'); }
  }

  // A ticker shows only where it fits its piece and no mark crosses it; the piece's title always carries it.
  function label() {
    const c = known;
    for (const r of rows) {
      const t = r.querySelector('.trk').getBoundingClientRect(), x = c ? t.left + theirs(c, r.dataset.sec) / scale * t.width : null;
      if (!t.width) return;   // not on screen
      for (const b of r.querySelectorAll('.sb b')) {
        const q = b.getBoundingClientRect();
        b.classList.toggle('gone', q.width + 6 > b.parentElement.getBoundingClientRect().width || (x !== null && x > q.left - 4 && x < q.right + 4));
      }
    }
  }
  document.fonts?.ready.then(() => { if (root.isConnected) label(); });

  function panel() {
    const c = live(), name = cmpName(ctx);
    if (picked) {
      const usdIn = m.sector[picked]?.usd || 0;
      const said = !c ? '' : picked === UN ? `${shr(theirs(c, UN))} of the ${name} has no sector yet.` : `The ${name} holds ${shr(theirs(c, picked))}.`;
      return `<p class="k">${nameOf(picked)}</p><p class="big">${esc(shr(mine(picked)))}</p><p class="say">${usd(usdIn)} of the household's stock money</p>
        ${sourceRows(ctx, m.sector[picked]?.via)}<button type="button" class="back">All sectors</button>${smallNote(said, unreadNote(ctx))}`;
    }
    // the household's own is left to the sentence above it, where there is one
    const bare = [c && theirs(c, UN) ? `${shr(theirs(c, UN))} of the ${name}` : '', mine(UN) && !(c && unranked(ctx, 'sector')) ? `${shr(mine(UN))} of the household` : ''].filter(Boolean);
    return moneyTop(ctx) + missNote(ctx) + (c ? farRows(ctx, 'sector', keys.map(k => [SECTORS[k], mine(k), theirs(c, k)])) : '')
      + smallNote(bare.length ? `${bare.join(' and ')} ${bare.length > 1 ? 'have' : 'has'} no sector yet.` : '', unreadNote(ctx));
  }

  // ----- picking (not while presenting) -----
  function pick(k) {
    picked = k;
    for (const r of rows) r.setAttribute('aria-pressed', String(r.dataset.sec === k));
  }
  el.addEventListener('click', e => {
    const r = e.target.closest('[data-sec]');
    if (!r || presenting()) return;
    pick(picked === r.dataset.sec ? null : r.dataset.sec);
    ctx.setPanel(panel());
  });
  onCompare(el, ctx, () => { paint(false); ctx.setPanel(panel()); });

  // ----- the contract -----
  const steps = coming => [
    { name: "The household's sectors", say: 'Each bar is a share of the stock money, split by the holding it comes from.' },
    ...(cmpOf(ctx) || coming ? [{ name: `Beside the ${cmpName(ctx)}`, say: `The black mark is what the ${cmpName(ctx)} holds in the same sector.` }] : []),
  ];
  return {
    render() { paint(true); },
    relayout() {
      if (!on) { label(); return; }   // the household's own step: a comparison that comes in now waits, unseen, for its step
      const was = drawn;
      paint(false);
      if (drawn !== was) ctx.setPanel(panel());
    },
    beats: steps,
    panel,
    beat(i, instant) {
      on = !presenting() || i >= 1;
      pick(null);
      paint(instant);
      if (presenting()) el.scrollTop = 0;
      ctx.setPanel(panel());
      return instant ? undefined : wait(SETTLE);
    },
    back() {
      const from = rows.find(r => r.dataset.sec === picked);
      pick(null);
      from?.focus({ preventScroll: true });
      ctx.setPanel(panel());
    },
  };
}
