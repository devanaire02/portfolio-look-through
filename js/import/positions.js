// A brokerage positions download (rows of text) to a household. Account numbers are used only to
// tell accounts apart while reading; they are never stored.
import { makeBook, newHousehold, cleanName } from './accounts.js';
import { fixCusip } from './bonds.js';

export const FIELDS = ['acctNo', 'acct', 'sym', 'desc', 'qty', 'value', 'basis'];

const norm = s => String(s ?? '').toLowerCase().replace(/#/g, 'no').replace(/%/g, 'pct').replace(/[^a-z0-9]/g, '');
const ALIASES = {
  acctNo: ['account number', 'account #', 'acct #', 'account no'],
  acct: ['account name', 'account', 'account description', 'registration'],
  sym: ['symbol', 'ticker', 'symbol/cusip', 'security id'],
  desc: ['description', 'security description', 'security name', 'name'],
  qty: ['quantity', 'shares', 'qty'],
  value: ['current value', 'market value', 'value', 'total value'],
  basis: ['cost basis total', 'cost basis', 'total cost basis'],
  // Not a column to map by hand: only read for a Pending Activity line, which some downloads fill in here instead of Current Value.
  chg: ['last price change'],
};
const LOOKUP = new Map(Object.entries(ALIASES).flatMap(([f, list]) => list.map(a => [norm(a), f])));

// "$(1,200.00)", "-$1,200.00", "1,234.5" to a number. "--" and anything else to null.
export function money(s) {
  let t = String(s ?? '').trim();
  if (!t) return null;
  let neg = false;
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
  t = t.replace(/[$,\s]/g, '');
  if (/^\(.*\)$/.test(t)) { neg = !neg; t = t.slice(1, -1); }
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return neg ? -n : n;
}

function mapOf(cells) {
  const map = {};
  cells.forEach((c, i) => { const f = LOOKUP.get(norm(c)); if (f && !(f in map)) map[f] = i; });
  return map;
}

// The first row, within the first 15, where 3 or more cells are known column names.
export function findHeader(rows) {
  for (let r = 0; r < Math.min(15, rows.length); r++) {
    const map = mapOf(rows[r]);
    if (Object.keys(map).length >= 3) return { row: r, map };
  }
  return null;
}

// A row that holds data, not column names: a run of 4 or more digits (an account number) or an amount.
export const looksLikeData = cells => (cells || []).some(c => /\d{4,}/.test(String(c ?? '')) || money(c) != null);
// Column labels for a file with no column names: empty, so nothing from its rows is ever shown or kept as a name.
const blankColumns = rows => Array(Math.max(0, ...rows.slice(0, 15).map(r => r.length))).fill('');

const usable = map => map && map.value != null && (map.sym != null || map.desc != null);

// A symbol cell is a ticker, a CUSIP, or a CUSIP Excel turned into a number (leading zeros lost).
function identify(raw) {
  const s = raw.trim().toUpperCase();
  const cusip = fixCusip(s);
  if (cusip) return { sym: null, cusip };
  return { sym: s || null, cusip: null };
}

const isTotal = cells => cells.some(c => /^\s*(account\s+|grand\s+|household\s+|sub\s*)?totals?\b/i.test(c));
const looksLikeId = s => /^[A-Z0-9][A-Z0-9.\/-]{0,11}$/.test(s);

export function parsePositions(rows, map, headerRow) {
  let head = headerRow;
  if (!map) {
    const found = findHeader(rows);
    if (found) { map = found.map; head = found.row; }
    else {
      head = Math.max(0, rows.findIndex(r => r.filter(c => String(c).trim()).length >= 2));
      // The row taken for the names is data (or a line with an account number): then there are no names,
      // and that row is the first holding.
      if (looksLikeData(rows[head])) return { needsMap: true, columns: blankColumns(rows), headerRow: -1, guess: {} };
      return { needsMap: true, columns: rows[head] || [], headerRow: head, guess: mapOf(rows[head] || []) };
    }
  }
  if (!usable(map)) return { needsMap: true, columns: head < 0 ? blankColumns(rows) : rows[head] || [], headerRow: head ?? 0, guess: map };

  // "--" and blank cells read as empty.
  const at = (r, f) => {
    const t = map[f] == null ? '' : String(r[map[f]] ?? '').trim();
    return /^-+$/.test(t) ? '' : t;
  };
  const book = makeBook(), holdings = [], noValue = [];
  let skipped = 0;
  for (const r of rows.slice((head ?? 0) + 1)) {
    if (r.every(c => !String(c).trim())) continue;
    const symCell = at(r, 'sym'), desc0 = at(r, 'desc'), acctNo = at(r, 'acctNo'), acctName = at(r, 'acct');
    // A total line has no symbol. A line with a value but no symbol or description is a subtotal.
    if (!symCell && (isTotal([acctNo, acctName, desc0]) || !desc0)) { skipped++; continue; }
    const pending = /pending activity/i.test(symCell) || /pending activity/i.test(desc0);
    const value = money(at(r, 'value')) ?? (pending ? money(at(r, 'chg')) : null);
    const ident = identify(symCell.replace(/\*+$/, ''));
    if (value == null) {
      // Never stored as $0. A ticker or CUSIP with no value is reported; any other line is just skipped.
      if (symCell && (ident.cusip || looksLikeId(ident.sym || ''))) noValue.push({ acct: cleanName(acctName), sym: ident.sym, desc: desc0 });
      else skipped++;
      continue;
    }
    let { sym, cusip } = ident, desc = desc0, cash = /\*\*$/.test(symCell);
    if (pending) { cash = true; sym = null; desc = desc || symCell; }
    const acct = book.get(acctNo || acctName, acctName);
    holdings.push({
      id: `h${holdings.length + 1}`, acct: acct.id, sym, cusip, desc: desc || sym || cusip || '',
      value, qty: money(at(r, 'qty')), basis: money(at(r, 'basis')),
      cash, kind: null, bond: null,
    });
  }
  return { household: newHousehold(book.accounts, holdings), skipped, noValue };
}
