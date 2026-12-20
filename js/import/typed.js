// Typed holdings such as "VOO 310,000, VTSAX 240000; QQQ 120k" to a household.
// A line ending in ":" starts a new account.
import { makeBook, newHousehold } from './accounts.js';

const PAIR = /([A-Za-z][A-Za-z.\-]{0,9})\s*[:=]?\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?[ \t]*([kKmM%])?(?![A-Za-z])/g;
const SCALE = { k: 1e3, m: 1e6 };
const trim = n => String(Math.round(n * 10) / 10);

export function parseTyped(text, total = 1000000) {
  const book = makeBook(), found = [];
  let current = 'Typed holdings';
  for (const line of String(text).split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    if (t.endsWith(':')) { current = t.slice(0, -1).trim() || current; continue; }
    for (const m of t.matchAll(PAIR)) {
      const n = Number(m[2].replace(/,/g, '') + (m[3] || ''));
      const suffix = (m[4] || '').toLowerCase();
      found.push({ sym: m[1].toUpperCase(), n: suffix === '%' ? n : n * (SCALE[suffix] || 1), pct: suffix === '%', account: current });
    }
  }
  if (!found.length) return { error: 'No tickers with amounts found. Try lines like "VOO 310,000".' };

  const pcts = found.filter(f => f.pct).length;
  if (pcts && pcts !== found.length) return { error: 'Use dollars for all or percentages for all, not a mix.' };
  if (pcts) {
    const sum = found.reduce((s, f) => s + f.n, 0);
    if (Math.abs(sum - 100) > 0.5) return { error: `Percentages add up to ${trim(sum)}%, not 100%.` };
  }

  const holdings = found.map((f, i) => ({
    id: `h${i + 1}`, acct: book.get(f.account, f.account).id, sym: f.sym, cusip: null, desc: f.sym,
    value: f.pct ? Math.round(f.n / 100 * total * 100) / 100 : f.n,
    qty: null, basis: null, cash: false, kind: null, bond: null,
  }));
  return { household: newHousehold(book.accounts, holdings) };
}
