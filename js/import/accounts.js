// Account names, types and the household they end up in. Account numbers are never kept.

// A run of 4 or more digits, optionally led by X, x, * or #, is an account number. The masking
// characters left in front of one ("****4821", "XXXX4821") go too: any asterisks, a run of #,
// or a lone # or XX… standing as its own word ("Trust #2" and "XXL" stay).
export function cleanName(name) {
  return String(name ?? '').replace(/[Xx*#]?\d{4,}/g, '')
    .replace(/\*+|#{2,}|(?<![A-Za-z0-9])(?:#|[Xx]{2,})(?![A-Za-z0-9])/g, '').replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ').replace(/[\s\-–,:]+$/, '').trim();
}

export function guessType(name) {
  const n = String(name);
  if (/\broth\b/i.test(n)) return 'roth';
  if (/\bhsa\b|health savings/i.test(n)) return 'hsa';
  if (/\bira\b|\b40[13]\s*\(?[kb]\)?|\bsep\b|\bsimple\b|rollover|pension|traditional/i.test(n)) return 'traditional';
  return 'taxable';
}

export function newHousehold(accounts, holdings) {
  return { v: 1, label: '', accounts, holdings, settings: { growth: 0.05 } };
}

// Hands out accounts by a private key (an account number, or a name when there is no number).
// Two different keys with the same name get " (2)", " (3)" so they stay apart.
export function makeBook() {
  const byKey = new Map(), accounts = [], taken = new Map();
  return {
    accounts,
    get(key, rawName) {
      if (byKey.has(key)) return byKey.get(key);
      const base = cleanName(rawName) || `Account ${accounts.length + 1}`;
      const seen = (taken.get(base) || 0) + 1;
      taken.set(base, seen);
      const acct = { id: `a${accounts.length + 1}`, name: seen > 1 ? `${base} (${seen})` : base, type: guessType(base) };
      byKey.set(key, acct); accounts.push(acct);
      return acct;
    },
  };
}
