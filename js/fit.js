// In Present nobody scrolls. A list too long for the sheet first draws closer together (the class "snug"), then keeps
// the rows that fit whole and counts the rest in a line of its own, so nothing is sliced at an edge. Outside Present
// every row is there and the view scrolls.
//   view   the element that would scroll
//   rows   the rows that may give way, the first to go first
//   more   the line that counts them, hidden when none has gone; say(gone) writes it
// Returns how many rows gave way.
export const presenting = () => document.body.classList.contains('presenting');

export function fitRows({ view, rows, more = null, say = () => {}, on = presenting() }) {
  const over = () => view.scrollHeight > view.clientHeight + 1;
  for (const r of rows) r.hidden = false;
  if (more) more.hidden = true;
  view.classList.remove('snug');
  say([]);
  if (!on || !view.clientHeight || !over()) return 0;
  view.classList.add('snug');
  if (!over()) return 0;
  if (more) more.hidden = false;
  let n = 0;
  while (n < rows.length && over()) { rows[n++].hidden = true; say(rows.slice(0, n)); }
  return n;
}

// The block a step brings in when another had to leave the sheet for it: a short fade, so it never snaps.
export function fadeIn(el, now) {
  if (now || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  el.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 600, easing: 'ease' });
}
