import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BOND_TYPES, BOND_LABELS, isCusip, fixCusip, byPrefix, byWords, fromFigi, couponMaturity } from '../js/import/bonds.js';

const FIGI = JSON.parse(readFileSync(new URL('./fixtures/figi-values.json', import.meta.url), 'utf8'));

test('types and labels', () => {
  assert.deepEqual(BOND_TYPES, ['muni', 'treasury', 'agency', 'corporate', 'cd', 'annuity', 'structured', 'private', 'other']);
  assert.deepEqual(BOND_TYPES.map(t => BOND_LABELS[t]), ['Municipal bonds', 'Treasuries', 'Agency bonds', 'Corporate bonds', 'CDs', 'Annuities', 'Structured notes', 'Private and interval funds', 'Other']);
});

test('check digit', () => {
  assert.ok(isCusip('912828ZQ6')); assert.ok(!isCusip('912828ZQ7')); assert.ok(!isCusip('VOO'));
  assert.equal(fixCusip('42712349'), '042712349'); assert.equal(fixCusip('9876541'), '009876541');
  assert.equal(fixCusip('12345'), null); assert.equal(fixCusip('912828zq6'), '912828ZQ6'); assert.equal(fixCusip('42712340'), null);
});

test('prefixes', () => {
  assert.equal(byPrefix('912828ZQ6'), 'treasury'); assert.equal(byPrefix('912797LB1'), 'treasury');
  for (const c of ['3135G0X24', '3136AQ5Z9', '3134GXYZ1', '3137EAEX3', '3130AKFA9', '3133XAB14', '3133EMAB8']) assert.equal(byPrefix(c), 'agency');
  assert.equal(byPrefix('64971XAB4'), null); assert.equal(byPrefix('3133YAB14'), null); assert.equal(byPrefix(null), null);
});

test('words', () => {
  assert.equal(byWords('NEW YORK CITY N Y GO BDS 5.00000% 08/01/2034'), 'muni');
  assert.equal(byWords('ILLINOIS ST SALES TAX REV BDS'), 'muni'); assert.equal(byWords('CHICAGO IL BRD ED SCH DIST'), 'muni');
  assert.equal(byWords('CAPITAL ONE NA CD 4.15000% 03/15/2027 FDIC INS'), 'cd'); assert.equal(byWords('UNITED STATES TREAS NTS'), 'treasury');
  assert.equal(byWords('APPLE INC NOTE 3.25000% 02/23/2026'), 'corporate'); assert.equal(byWords('XYZ VARIABLE ANNUITY'), 'annuity');
  assert.equal(byWords('MARKET LINKED NOTE S&P 500'), 'structured'); assert.equal(byWords('SOMETHING ELSE'), null);
  assert.equal(byWords('FEDERAL HOME LN BKS CONS BD'), 'agency'); assert.equal(byWords('US TREASURY BILL'), 'treasury');
  assert.equal(byWords('FEDERAL AGRICULTURAL MTG CORP NOTE'), 'agency'); assert.equal(byWords('TENNESSEE VALLEY AUTH PWR BD'), 'agency');
  assert.equal(byWords('EXAMPLE BANK AUTOCALLABLE NOTE'), 'structured'); assert.equal(byWords('XYZ PRIVATE CREDIT INTERVAL FUND'), 'private');
  assert.equal(byWords('CALIFORNIA ST GO BDS'), 'muni'); assert.equal(byWords(''), null); assert.equal(byWords(null), null);
});

test('conservative abbreviations: ordinary corporate names stay corporate', () => {
  assert.equal(byWords('APPLE INC NOTE 3.25000% 02/23/2026'), 'corporate');
  assert.equal(byWords('OHIO NATIONAL FINANCIAL CORP NOTE'), 'corporate');
  assert.equal(byWords('WALT DISNEY CO NOTE 02/15/2030'), 'corporate');
  assert.equal(byWords('ME INC NOTE'), 'corporate'); // "ME" is a state code but no muni word beside it
});

test('coupon and maturity', () => {
  assert.deepEqual(couponMaturity('UNITED STATES TREAS NTS 0.62500% 05/15/2030'), { coupon: 0.00625, maturity: '2030-05-15' });
  assert.deepEqual(couponMaturity('NO NUMBERS'), { coupon: null, maturity: null });
  assert.deepEqual(couponMaturity('X CORP 4.15000% 3/5/2027'), { coupon: 0.0415, maturity: '2027-03-05' });
  assert.deepEqual(couponMaturity(null), { coupon: null, maturity: null });
});

test('recorded OpenFIGI value lists contain every string the rules use', () => {
  for (const s of ['Muni', 'Govt', 'Mtge', 'Corp']) assert.ok(FIGI.marketSecDes.includes(s), s);
  for (const s of ['US GOVERNMENT', 'TREASURY BILL', 'US DOMESTIC', 'DOMESTIC', 'DOMESTIC MTN', 'CD', 'U.S. CD', 'JUMBO CD', 'NEGOTIABLE CD', 'RETAIL CD', 'YANKEE CD', 'DEPOSIT', 'TERM DEPOSITS', 'NEG INST DEPOSIT']) assert.ok(FIGI.securityType.includes(s), s);
  for (const s of ['TREASURY BILL', 'CD', 'DEPOSIT']) assert.ok(FIGI.securityType2.includes(s), s);
});

test('lookup rows (service shape: sector, type, type2, name, ticker)', () => {
  const r = (sector, type, type2, name = '', ticker = '') => fromFigi({ sector, type, type2, name, ticker });
  assert.equal(r('Muni', 'US DOMESTIC', 'Muni', 'NYC'), 'muni');
  assert.equal(r('Govt', 'US GOVERNMENT', 'Note', 'US TREASURY N/B', 'T'), 'treasury');
  assert.equal(r('Govt', 'TREASURY BILL', 'TREASURY BILL', 'TREASURY BILL', 'B'), 'treasury');
  assert.equal(r('Govt', 'US DOMESTIC', 'Bond', 'FEDERAL HOME LOAN BANK', 'FHLB'), 'agency');
  assert.equal(r('Govt', 'US GOVERNMENT', 'Note', 'FANNIE MAE', 'FNMA'), 'agency');
  assert.equal(r('Govt', 'DOMESTIC MTN', 'MTN', 'FREDDIE MAC', 'FHLMC'), 'agency');
  assert.equal(r('Govt', 'US DOMESTIC', 'Bond', 'SOMETHING', 'XYZ'), 'agency');
  assert.equal(r('Govt', 'DOMESTIC', 'Bond', 'REPUBLIC OF ITALY', 'ITALY'), null);
  assert.equal(r('Govt', 'DOMESTIC MTN', 'MTN', 'REPUBLIC OF ITALY', 'ITALY'), null);
  assert.equal(r('Govt', 'US GOVERNMENT', 'Bond', 'TENNESSEE VALLEY AUTHORITY', 'TVA'), 'agency');
  assert.equal(r('Govt', 'US GOVERNMENT', 'Note', 'US TREASURY N/B', 'T'), 'treasury');
  assert.equal(r('Govt', 'US GOVERNMENT', 'Note', 'SOME OTHER ISSUER', 'XYZ'), null);
  assert.equal(r('Govt', 'US GOVERNMENT', 'Bond', 'FEDERAL AGRICULTURAL MTG CORP', 'FAMC'), 'agency');
  assert.equal(r('Govt', 'SOMETHING ELSE', 'Bond', 'X', 'X'), null);
  assert.equal(r('Mtge', 'FNMA', 'Pool', 'FN AB1234', 'FN'), 'agency');
  assert.equal(r('Corp', 'CD', 'CD', 'CAPITAL ONE', 'COF'), 'cd');
  assert.equal(r('Corp', 'JUMBO CD', 'CD', 'X BANK', 'X'), 'cd');
  assert.equal(r('Corp', 'DEPOSIT', 'DEPOSIT', 'X BANK', 'X'), 'cd');
  assert.equal(r('Corp', 'Bond', 'Bond', 'APPLE INC', 'AAPL'), 'corporate');
  assert.equal(r('Equity', 'Common Stock', 'Common Stock', 'APPLE', 'AAPL'), null);
  assert.equal(r('Comdty', 'Future', null), null);
  assert.equal(fromFigi(null), null);
});
