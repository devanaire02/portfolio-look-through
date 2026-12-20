// The household: what the importers produce, and the saved client file. A client file holds
// names the advisor typed, never account numbers.
import { newHousehold } from './import/accounts.js';

const KINDS = new Set(['fund', 'stock', 'bond', 'cash', 'other']);
const ACCOUNT_TYPES = new Set(['taxable', 'traditional', 'roth', 'hsa']);
const LONG_DIGITS = /\d{8,}/;

export function emptyHousehold() { return newHousehold([], []); }

// Problems with a household, as plain lines. An empty list means it is fine.
export function validate(h) {
  const out = [];
  if (!h || typeof h !== 'object' || Array.isArray(h)) return ["This isn't a household."];
  if (h.v !== 1) out.push('This household is not in a format this page can read.');
  if (!Array.isArray(h.accounts)) out.push('The accounts are missing.');
  if (!Array.isArray(h.holdings)) out.push('The holdings are missing.');
  if (out.length) return out;
  if (LONG_DIGITS.test(String(h.label ?? ''))) out.push('The client label has a long run of digits, which could be an account number.');
  const ids = new Set();
  for (const a of h.accounts) {
    if (!a || typeof a.id !== 'string' || !a.id) { out.push('An account has no id.'); continue; }
    ids.add(a.id);
    if (a.type != null && !ACCOUNT_TYPES.has(a.type)) out.push(`Account "${a.name}" has an unknown type.`);
    if (LONG_DIGITS.test(String(a.name ?? ''))) out.push(`Account "${String(a.name).replace(/\d/g, '#')}" has a long run of digits, which could be an account number.`);
  }
  const seen = new Set();
  for (const x of h.holdings) {
    if (!x || typeof x.id !== 'string' || !x.id) { out.push('A holding has no id.'); continue; }
    if (seen.has(x.id)) out.push(`Holding ${x.id} appears twice.`);
    seen.add(x.id);
    if (!ids.has(x.acct)) out.push(`Holding ${x.id} is not in any account.`);
    if (typeof x.value !== 'number' || !Number.isFinite(x.value)) out.push(`Holding ${x.id} has no amount.`);
    if (x.kind != null && !KINDS.has(x.kind)) out.push(`Holding ${x.id} has an unknown kind.`);
    if (LONG_DIGITS.test(String(x.desc ?? ''))) out.push(`Holding ${x.id} has a description with a long run of digits, which could be an account number.`);
  }
  const g = h.settings?.growth;
  if (g != null && (typeof g !== 'number' || !Number.isFinite(g))) out.push('The growth setting is not a number.');
  return out;
}

// The name a saved file is given.
export function fileName(h) {
  const base = String(h?.label ?? '').trim().replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `${base || 'client'}.lookthrough.json`;
}

export function toFile(h) {
  const bad = validate(h);
  if (bad.length) throw new Error(bad[0]);
  return new Blob([JSON.stringify(h, null, 1)], { type: 'application/json' });
}

const NOT_OURS = "That isn't a saved client file from this page.";
export async function fromFile(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error(NOT_OURS); }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.accounts) || !Array.isArray(data.holdings)) throw new Error(NOT_OURS);
  if (data.v !== 1) throw new Error('That file was saved by a different version of this page, so it can’t be opened here.');
  const h = { ...data, label: typeof data.label === 'string' ? data.label : '', settings: { growth: 0.05, ...(data.settings || {}) } };
  const bad = validate(h);
  if (bad.length) throw new Error(bad[0]);
  return h;
}
