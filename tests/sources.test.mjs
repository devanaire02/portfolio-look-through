// The sources drawer on the Taxes & location tab: each holding's tax source and its date, the notes on how the tax
// figures are worked out, the rates line, and the tab's footer line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyOf, taxSource, taxNotes, ratesSource, taxesFootLine } from '../js/views/sources.js';
import { FIGURES } from '../js/rates.js';

test('the fund family is read from where its year-end tax document is published', () => {
  assert.equal(familyOf('https://advisors.vanguard.com/content/dam/fas/pdfs/x.pdf'), 'Vanguard');
  assert.equal(familyOf('https://www.ishares.com/us/literature/tax-information/x.pdf'), 'iShares');
  assert.equal(familyOf('https://www.ssga.com/library-content/x.pdf'), 'State Street');
  assert.equal(familyOf('https://www.capitalgroup.com/x.pdf'), 'Capital Group');
  assert.equal(familyOf('https://vanguard.com/x.pdf'), 'Vanguard', 'the bare domain too');
  assert.equal(familyOf('https://institutional.example.com/x.pdf'), null, 'a family not named here');
  assert.equal(familyOf('https://evilvanguard.com/x.pdf'), null, 'a look-alike host is not the family');
  assert.equal(familyOf('http://advisors.vanguard.com/x.pdf'), null, 'only https addresses');
  assert.equal(familyOf(undefined), null);
  assert.equal(familyOf('not a url'), null);
});

const row = o => ({ id: 'h1', sym: 'F', value: 1000, kind: 'fund', drag: 0.004, src: 'distributions', note: '', how: null, ...o });
const stand = new Map([
  ['us_stock', { yld: 0.0125, yld_asof: '2026-12-18', sym: 'VTI' }],
  ['intl_stock', { yld: 0.03, yld_asof: '2026-12-18', sym: 'VXUS' }],
  ['bond', { yld: 0.038, yld_asof: '2026-12-21', sym: 'BND' }],
  ['cash', { yld: 0.045, yld_asof: '2026-12-18', sym: 'BIL' }],
]);

test('distributions: the family’s year of tax figures, linked, and the trailing yield’s date', () => {
  const rec = { yld: 0.013, yld_asof: '2026-12-18', mix: { qdi: 0.9, ltcg: 0, stcg: 0, year: 2025, src: 'https://advisors.vanguard.com/x.pdf' } };
  assert.deepEqual(taxSource(row(), rec, stand), {
    src: 'distributions', what: 'Vanguard’s 2025 tax figures', link: 'https://advisors.vanguard.com/x.pdf', detail: 'Trailing yield as of Dec 18, 2026',
  });
  // measured on another share class; an unnamed family; no date
  const other = taxSource(row(), { ...rec, yfrom: 'C9', yld_asof: null, mix: { ...rec.mix, src: 'https://institutional.example.com/x.pdf' } }, stand);
  assert.equal(other.what, 'The fund company’s 2025 tax figures');
  assert.equal(other.link, 'https://institutional.example.com/x.pdf');
  assert.equal(other.detail, 'Trailing yield date not given, measured on another share class and adjusted for the fee difference');
  // no address that is safe to link
  assert.equal(taxSource(row(), { ...rec, mix: { ...rec.mix, src: 'javascript:alert(1)' } }, stand).link, null);
});

test('reported: the prospectus date and the period used', () => {
  const rec = { tcr: { 1: 0.02, 5: 0.015 }, d: '2026-04-28' };
  assert.deepEqual(taxSource(row({ src: 'reported', how: { years: '5', adjusted: true } }), rec, stand), {
    src: 'reported', what: 'Prospectus, Apr 28, 2026', link: null, detail: 'Its 5-year tax cost, adjusted to the rates shown',
  });
  const raw = taxSource(row({ src: 'reported', how: { years: '10', adjusted: false } }), { d: null }, stand);
  assert.equal(raw.what, 'Prospectus, date not given');
  assert.equal(raw.detail, 'Its 10-year tax cost, as reported at top rates');
});

test('estimate: the stand-in funds by ticker, and their yields’ dates', () => {
  const fund = taxSource(row({ src: 'estimate', how: { stands: ['us_stock', 'intl_stock', 'bond', 'cash'] } }), null, stand);
  assert.equal(fund.src, 'estimate');
  assert.equal(fund.what, 'Stand-in funds: VTI, VXUS, BND, BIL', 'the cash stand-in named as the one used');
  assert.equal(fund.detail, 'Weighted by what the fund holds; yields as of Dec 18, 2026 to Dec 21, 2026');
  const stock = taxSource(row({ kind: 'stock', src: 'estimate', how: { stands: ['us_stock'] } }), null, stand);
  assert.equal(stock.what, 'Stand-in fund: VTI');
  assert.equal(stock.detail, 'Yield as of Dec 18, 2026');
  // a stand-in with no record of its own still names its ticker
  assert.equal(taxSource(row({ src: 'estimate', how: { stands: ['muni'] } }), null, stand).what, 'Stand-in fund: MUB');
  // a muni bond, tax-free cash or a trust that holds the asset: the engine's note says where the zero comes from
  const muni = taxSource(row({ kind: 'bond', drag: 0, src: 'estimate', note: 'Interest on municipal bonds is generally free of federal income tax.' }), null, stand);
  assert.deepEqual(muni, { src: 'estimate', what: 'Interest on municipal bonds is generally free of federal income tax.', link: null, detail: '' });
});

test('no tax figure, and a debit, say so: never a source or a silent zero', () => {
  assert.deepEqual(taxSource(row({ drag: null, src: null, note: 'No tax figures for this holding yet.' }), null, stand),
    { src: null, what: 'No tax figures for this holding yet.', link: null, detail: '' });
  assert.equal(taxSource(row({ drag: null, src: null, note: null }), null, stand).what, 'No tax figures for this holding yet.');
  assert.deepEqual(taxSource(row({ value: -500, drag: null, src: null, note: 'A debit or pending amount; no tax on it.' }), null, stand),
    { src: null, what: 'A debit or pending amount; no tax on it.', link: null, detail: '' });
});

test('the notes: reported costs, the foreign tax credit, the payout year, the holding period with part 3, federal only', () => {
  const all = taxNotes({ sale: true }), words = all.join(' ');
  assert.match(words, /without the 3\.8% tax on investment income/);
  assert.match(words, /10 years first, then 5, then 1/);
  assert.match(words, /credit a taxable account can claim/);
  assert.match(words, /Grossing up the foreign income behind it isn’t modelled/);
  assert.match(words, /latest year-end tax document/);
  assert.match(words, /uses its reported tax cost instead/);
  assert.match(words, /purchase dates aren’t recorded here, so each gain in part 3 counts as long-term/);
  assert.equal(all.at(-1), 'Federal only; no state tax.');
  assert.equal(taxNotes().some(n => /purchase dates/.test(n)), false, 'no holding-period note without part 3');
  assert.equal(taxNotes().length, all.length - 1);
});

const RATES = { year: 2026, src: 'IRC §1(j) & §1411', lastVerified: '2026-12-19', from: 'figures' };

test('the rates line links the shared figures file and names its last-verified date', () => {
  const html = ratesSource(RATES);
  assert.ok(html.includes(`<a href="${FIGURES}" target="_blank" rel="noopener">figures file</a>`));
  assert.match(html, /^Federal rates for 2026 from the shared .*, last verified Dec 19, 2026: IRC §1\(j\) &amp; §1411\.$/, 'the statutes escaped');
  const kept = ratesSource({ ...RATES, from: 'builtin', lastVerified: 'never' });
  assert.match(kept, /^Federal rates for 2026, last verified on an unknown date: /);
  assert.match(kept, /couldn’t be read, so the copy kept with this page is used\.$/);
});

test('the footer line: the rates, the yields’ dates, where the makeup and costs come from, and the library date', () => {
  const ctx = { rates: RATES, tax: new Map([['C1', { yld_asof: '2026-12-17' }]]), stand };
  const lib = { manifest: { built: '2026-12-20' }, saved: false };
  assert.equal(taxesFootLine(ctx, lib), 'Federal rates for 2026, last verified Dec 19, 2026. Trailing yields from Tiingo (Dec 17, 2026 to Dec 21, 2026); '
    + 'tax makeup from fund companies’ year-end tax documents; reported tax costs from fund prospectuses filed with the SEC. Library built Dec 20, 2026.');
  assert.ok(taxesFootLine(ctx, lib, { rates: false }).startsWith('Trailing yields from Tiingo'), 'the drawer names the rates on their own line');
});
