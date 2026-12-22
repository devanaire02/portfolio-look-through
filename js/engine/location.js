// The same holdings placed differently across the household's accounts: the holdings that gain the most from shelter
// go to the sheltered accounts first, and within them the most stock goes to Roth and HSA room. Each account type
// keeps its size. A dollar costs its tax drag in a taxable account, and in a sheltered one the foreign tax credit it
// gives up there; so `today` differs from taxes().taxableUsd by the credit sheltered holdings give up now.
// An illustration only. Pure: no fetching, no DOM.
export const RESEARCH_RANGE = { lo: 0.0005, hi: 0.0030 };   // a year, as a fraction of the household

const TYPES = ['taxable', 'traditional', 'roth', 'hsa'];
const SHELTERED_FILL = ['roth', 'hsa', 'traditional'];   // the order stock-heavy holdings fill sheltered room
const MUNI_SHARE = 0.5;   // at least this much tax-free and the holding stays where it is
const DUST = 0.005;       // under half a cent is float noise, not money
const NO_TAX = 'No tax figures for this holding yet.';
const ACCOUNT = { taxable: 'taxable account', traditional: 'traditional account', roth: 'Roth account', hsa: 'HSA' };

const sum = list => list.reduce((t, v) => t + v, 0);
const zeros = () => Object.fromEntries(TYPES.map(t => [t, 0]));

// Why a holding stays in its own account; null if it can be placed anywhere.
function fixedWhy(r, type) {
  if (r.drag === null) return NO_TAX;
  if ((r.exempt ?? 0) >= MUNI_SHARE) return `Municipal income is generally tax-free, so it stays in the ${ACCOUNT[type]}.`;
  return null;
}

// What a dollar of a holding costs a year in each kind of account.
const costIn = (r, type) => (type === 'taxable' ? r.drag : r.ftc ?? 0);
const benefit = r => r.drag - (r.ftc ?? 0);   // what sheltering a dollar of it saves a year

// The yearly cost of dollars by account type, over the holdings with a tax figure; `ftc` is the sheltered part.
function costOf(held, dollars) {
  let all = 0, ftc = 0;
  for (const h of held) {
    if (h.r.drag === null) continue;
    for (const type of TYPES) {
      const usd = dollars(h, type) * costIn(h.r, type);
      all += usd;
      if (type !== 'taxable') ftc += usd;
    }
  }
  return { all, ftc };
}

// Most benefit first; ties go larger value first, then id, so the result never depends on input order.
const byBenefit = (a, b) => benefit(b.r) - benefit(a.r) || b.r.value - a.r.value || (String(a.r.id) < String(b.r.id) ? -1 : 1);

// Puts up to `usd` of a holding into `type`, out of the room left there; returns what did not fit.
function pour(h, type, usd, room) {
  const take = Math.min(usd, room[type]);
  if (take > DUST) { h.at[type] += take; room[type] -= take; return usd - take; }
  return usd;
}

// Fills `room` (dollars left by account type) with the movable holdings, writing where each one lands in `at`.
function fill(movable, room) {
  let open = sum(SHELTERED_FILL.map(t => room[t]));
  const inside = [];
  for (const h of [...movable].sort(byBenefit)) {
    let usd = Math.min(h.r.value, open);
    if (usd <= DUST) usd = 0;
    open -= usd;
    if (usd > 0) inside.push({ h, usd });
    if (h.r.value - usd > DUST) h.at.taxable += h.r.value - usd;
  }
  // A stable sort: equal stock shares keep their benefit order.
  inside.sort((a, b) => (b.h.r.stock ?? 0) - (a.h.r.stock ?? 0));
  for (const { h, usd } of inside) SHELTERED_FILL.reduce((left, type) => pour(h, type, left, room), usd);
}

export function place(rows, accounts) {
  const types = new Map((accounts || []).map(a => [a.id, a.type]));
  const held = rows.filter(r => r.value > 0).map(r => {
    const t = types.get(r.acctId) ?? r.acctType;
    const type = TYPES.includes(t) ? t : 'taxable';
    return { r, type, why: fixedWhy(r, type), at: zeros() };
  });
  const room = zeros(), capacity = zeros();
  for (const h of held) {
    capacity[h.type] += h.r.value;
    if (h.why) h.at[h.type] = h.r.value;
    else room[h.type] += h.r.value;
  }
  fill(held.filter(h => !h.why), room);

  const now = costOf(held, (h, type) => (type === h.type ? h.r.value : 0));
  const then = costOf(held, (h, type) => h.at[type]);
  const today = now.all, illustrated = then.all;
  const moves = held.filter(h => TYPES.some(t => t !== h.type && h.at[t] > DUST))
    .map(h => ({ id: h.r.id, from: h.type, to: TYPES.filter(t => h.at[t] > DUST).map(type => ({ type, usd: h.at[type] })) }));
  const nothing = SHELTERED_FILL.every(t => capacity[t] === 0) ? 'no-sheltered'
    : capacity.taxable === 0 ? 'no-taxable'
      : moves.length === 0 ? 'nothing-moves' : null;
  const saved = nothing ? 0 : Math.max(0, today - illustrated);
  const total = sum(held.map(h => h.r.value));
  return { today, illustrated, ftcToday: now.ftc, ftcIllustrated: then.ftc, saved, savedBps: total > 0 ? saved / total * 10000 : null,
    moves: nothing ? [] : moves,
    fixed: held.filter(h => h.why).map(h => ({ id: h.r.id, why: h.why })), nothing };
}
