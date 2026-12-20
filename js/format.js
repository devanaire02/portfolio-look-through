// Number, date and text formatting shared by every view.
// An amount that isn't a number reads "unknown": unknown is never shown as $0.
const trim = s => s.replace(/\.?0+$/, '');
const isNum = v => typeof v === 'number' && Number.isFinite(v);

export function usd(v) {
  if (!isNum(v)) return 'unknown';
  const r = Math.round(Math.abs(v));
  return (v < 0 && r ? '-$' : '$') + r.toLocaleString('en-US');
}

// Short amounts: $950, $85K, $1.14M. Rounding that reaches the next unit moves into it ($999,999 is $1M).
export function kd(v) {
  if (!isNum(v)) return 'unknown';
  const a = Math.abs(v);
  let s;
  if (Math.round(a / 1e3) >= 1000) s = `$${trim((a / 1e6).toFixed(2))}M`;
  else if (Math.round(a) >= 1e3) s = `$${Math.round(a / 1e3)}K`;
  else s = `$${Math.round(a)}`;
  return (v < 0 && s !== '$0' ? '-' : '') + s;
}

export const pct = (f, dp = 1) => (isNum(f) ? (f * 100).toFixed(dp) + '%' : 'unknown');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// "Jun 30, 2026" from an ISO date or timestamp; '' for anything that isn't a real date.
export function date(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  if (!m) return '';
  const [y, mo, d] = [+m[1], +m[2], +m[3]], t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return '';
  return `${MONTHS[mo - 1]} ${d}, ${y}`;
}

export const esc = s => (s == null ? '' : String(s)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export const fit = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// A link from the data goes into an href only when it is a plain https address; otherwise null.
export function safeUrl(u) {
  if (typeof u !== 'string' || u !== u.trim()) return null;
  try { const x = new URL(u); return x.protocol === 'https:' && x.hostname ? x.href : null; } catch { return null; }
}
