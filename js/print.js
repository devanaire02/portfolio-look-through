// The print pages: one section for each part of the Look-through tab, and one for Costs, built into their own
// container (#pp) from fresh view instances, so the live views are never touched and the screen is exactly as
// it was afterwards. Each view is shown whole (its last step, at once) with its figures panel beside it.
//
// The pages are laid out at the size they print at. A page is PAGE_REM wide and tall, and the print root is
// PRINT_REM px (css/print.css pins it), so what is measured while building is what prints. On screen the
// container sits off to the side, hidden but laid out, so the views can measure their boxes.
import { esc } from './format.js';

const made = [];   // the views behind the pages now in #pp
export const PRINT_REM = 13;   // px: the root size css/print.css sets in print

const sectionHtml = (s, o) => `
  <section class="pp-sec${s.flow ? ' flow' : ''}${s.note ? ' note' : ''}" data-sec="${esc(s.key)}">
    <table class="pp-t">
      <thead><tr><td><div class="pp-head">
        <span class="pp-brand"><svg viewBox="-52 -52 104 104" aria-hidden="true">${o.seal}</svg><span><b>A.A.I.</b> Research Intelligence</span><em>${esc(o.tool)}</em></span>
        <span class="pp-where">${o.label ? `<span class="pp-label">${esc(o.label)}</span>` : ''}<span>${esc(s.tag)}</span></span>
      </div></td></tr></thead>
      <tbody><tr><td>${s.note ? `<p class="pp-note">${esc(s.note)}</p>` : '<div class="pp-body"><div class="pp-pic"><div class="pp-view pv"></div></div><aside class="panel pp-panel"></aside></div>'}</td></tr></tbody>
      <tfoot><tr><td><div class="pp-foot">${s.foot ? `<p class="srcline">${esc(s.foot)}</p>` : ''}<p class="legal">${esc(o.legal)}</p></div></td></tr></tfoot>
    </table>
  </section>`;

// Builds the pages into root. o = { tool, label, seal, legal, sections: [{ key, tag, foot, flow, view, ctx }] }.
// Each section's ctx is the live one with setPanel silenced: a view only ever calls it to paint the live panel.
// A section with note in place of a view is a page with that one line on it.
export function buildPrint(root, o) {
  clearPrint(root);
  const html = document.documentElement, was = html.style.fontSize;
  html.style.fontSize = `${PRINT_REM}px`;   // views read the root size while they lay out
  try {
    root.setAttribute('aria-hidden', 'true');
    root.innerHTML = o.sections.map(s => sectionHtml(s, o)).join('');
    root.querySelectorAll('.pp-sec').forEach((sec, i) => {
      const s = o.sections[i];
      if (s.note) return;
      const v = s.view.create(sec.querySelector('.pp-view'), s.ctx);
      made.push(v);
      v.render(s.ctx.lt);
      v.beat(Math.max(0, v.beats().length - 1), true);
      sec.querySelector('.pp-panel').innerHTML = v.panel();
      // A long list of holdings makes part 1's picture taller than its box and scroll; paper cannot scroll, so
      // the whole picture is fitted into the box instead.
      const box = sec.querySelector('.threads.tall');
      if (box) { box.classList.remove('tall'); box.querySelector('svg').style.height = ''; }
    });
    document.body.classList.add('report');
  } finally {
    // The views finish laying out in microtasks (fonts ready, the body class change): the root size goes back
    // after those, still before anything paints, so they measure at the print size too.
    queueMicrotask(() => { html.style.fontSize = was; });
  }
}

// body.report is what css/print.css prints from: the pages alone, with the screen's frame left out.
export function clearPrint(root) {
  for (const v of made.splice(0)) v.destroy?.();
  root.replaceChildren();
  document.body.classList.remove('report');
}
