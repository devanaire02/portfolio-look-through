// Sorting individual bonds and CDs by type. Order of trust: CUSIP prefix (certain), the lookup
// service's answer, words in the description, then the advisor's own correction (made elsewhere).

export const BOND_TYPES = ['muni', 'treasury', 'agency', 'corporate', 'cd', 'annuity', 'structured', 'private', 'other'];
export const BOND_LABELS = {
  muni: 'Municipal bonds', treasury: 'Treasuries', agency: 'Agency bonds', corporate: 'Corporate bonds', cd: 'CDs',
  annuity: 'Annuities', structured: 'Structured notes', private: 'Private and interval funds', other: 'Other',
};

// Standard CUSIP check digit.
export function isCusip(s) {
  if (typeof s !== 'string' || !/^[0-9A-Z*@#]{9}$/.test(s)) return false;
  const val = c => (/\d/.test(c) ? +c : c === '*' ? 36 : c === '@' ? 37 : c === '#' ? 38 : c.charCodeAt(0) - 55);
  let sum = 0;
  for (let i = 0; i < 8; i++) { let v = val(s[i]); if (i % 2) v *= 2; sum += Math.floor(v / 10) + (v % 10); }
  return (10 - (sum % 10)) % 10 === +s[8];
}

// A valid 9-character CUSIP, or null. An all-digit identifier of 6 to 8 characters is a CUSIP
// Excel turned into a number (leading zeros lost), so it is padded back; kept only if the check digit fits.
export function fixCusip(s) {
  const t = String(s ?? '').trim().toUpperCase();
  const c = /^\d{6,8}$/.test(t) ? t.padStart(9, '0') : t;
  return isCusip(c) ? c : null;
}

// 912 = U.S. Treasury. Agencies: Fannie Mae 3135 and 3136, Freddie Mac 3134 and 3137,
// Federal Home Loan Banks 3130 and 3133X, Farm Credit 3133E.
const AGENCY_PREFIXES = ['3135', '3136', '3134', '3137', '3130', '3133X', '3133E'];
export function byPrefix(cusip) {
  const c = String(cusip ?? '').toUpperCase();
  if (c.startsWith('912')) return 'treasury';
  return AGENCY_PREFIXES.some(p => c.startsWith(p)) ? 'agency' : null;
}

// Words in a description. The order matters: structured notes, CDs, Treasuries and agencies are
// settled before municipal words, and municipal before corporate.
const STATES = ['ALABAMA', 'ALASKA', 'ARIZONA', 'ARKANSAS', 'CALIFORNIA', 'COLORADO', 'CONNECTICUT', 'DELAWARE', 'FLORIDA', 'GEORGIA', 'HAWAII', 'IDAHO', 'ILLINOIS', 'INDIANA', 'IOWA', 'KANSAS', 'KENTUCKY', 'LOUISIANA', 'MAINE', 'MARYLAND', 'MASSACHUSETTS', 'MICHIGAN', 'MINNESOTA', 'MISSISSIPPI', 'MISSOURI', 'MONTANA', 'NEBRASKA', 'NEVADA', 'NEW HAMPSHIRE', 'NEW JERSEY', 'NEW MEXICO', 'NEW YORK', 'NORTH CAROLINA', 'NORTH DAKOTA', 'OHIO', 'OKLAHOMA', 'OREGON', 'PENNSYLVANIA', 'RHODE ISLAND', 'SOUTH CAROLINA', 'SOUTH DAKOTA', 'TENNESSEE', 'TEXAS', 'UTAH', 'VERMONT', 'VIRGINIA', 'WASHINGTON', 'WEST VIRGINIA', 'WISCONSIN', 'WYOMING', 'PUERTO RICO'];
const ABBR = 'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|PR|DC';
// One list of agency names, shared by the words rule and the lookup rule.
const AGENCY_NAME = /\b(FEDERAL HOME LOAN|FEDERAL HOME LN|FHLB|FHLMC|FREDDIE MAC|FEDERAL NATIONAL MORT\w*|FNMA|FANNIE( MAE)?|FEDERAL FARM CR\w*|FFCB|FARMER MAC|FEDERAL AGRICULTURAL MTG|GNMA|GOVERNMENT NATIONAL MORT\w*|TENN(ESSEE)? VALLEY( AUTH\w*)?)\b/;
const PATTERNS = [
  ['annuity', /\bANNUIT/],
  ['structured', /\b(MARKET[\s-]*LINKED|STRUCTURED|AUTO[\s-]*CALL\w*|BUFFER(ED)?|PRINCIPAL PROTECT\w*|REVERSE CONVERT\w*)\b/],
  ['private', /\b(PRIVATE (CREDIT|EQUITY|MARKETS?|REAL ESTATE)|INTERVAL FUND|TENDER OFFER FUND)\b/],
  ['cd', /\b(CD|CDS|FDIC|CTF DEP|CERT(IFICATE)? OF DEP\w*)\b/],
  ['treasury', /\b(UNITED STATES TREAS\w*|US TREAS\w*|U S TREAS\w*|T[\s-]?BILLS?|TREASURY (BILL|NOTE|BOND)S?)\b/],
  ['agency', null],
  // Municipal: words that only municipal issuers use, or a state (full name or two-letter code)
  // standing next to a municipal word. A state code alone never decides it.
  ['muni', null],
  ['corporate', null],
];
const MUNI_STRONG = /\b(GO (BDS?|BONDS?|LTD|UNLTD|REF\w*|IMPT|SER\w*)|REV|REVENUE|SCH DIST|SCHOOL DIST\w*|AUTH|AUTHORITY|MUN|MUNI|MUNICIPAL|CNTY|COUNTY|BRD ED|BOARD OF ED\w*|CITY OF|TOWN OF|VILLAGE OF|STATE OF)\b/;
const MUNI_WEAK = /\b(BDS|BD|BONDS?|TAX|TAXABLE|FGIC|AGM|AMBAC|BAM|NATL)\b/;
const STATE_NAME = new RegExp(`\\b(${STATES.join('|')})\\s+(ST|STATE)\\b`);
const STATE_ABBR = new RegExp(`\\b(${ABBR})\\b`);
const CORP_FORM = /\b(NOTES?|NTS?|BONDS?|BDS?|DEB|DEBS|DEBENTURES?)\b/;
const CORP_CO = /\b(INC|CORP|CORPORATION|CO|COMPANY|LTD|LLC|LP|PLC|NA|N A|BANK|BANCORP|HLDGS?|HOLDINGS|GROUP|FINL|FINANCIAL|CAP|CAPITAL|TR|TRUST)\b/;

export function byWords(desc) {
  const d = String(desc ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
  if (!d) return null;
  for (const [type, re] of PATTERNS) {
    if (type === 'agency') { if (AGENCY_NAME.test(d)) return type; continue; }
    if (re) { if (re.test(d)) return type; continue; }
    if (type === 'muni') {
      if (MUNI_STRONG.test(d) || STATE_NAME.test(d)) return 'muni';
      if (STATE_ABBR.test(d) && MUNI_WEAK.test(d) && !CORP_CO.test(d)) return 'muni';
    } else if (CORP_FORM.test(d) && CORP_CO.test(d)) return 'corporate';
  }
  return null;
}

// The lookup service's row: { sector, type, type2, name, ticker } (its names for OpenFIGI's
// marketSecDes, securityType and securityType2). The strings are OpenFIGI's own values,
// recorded in tests/fixtures/figi-values.json.
const FIGI_CD = new Set(['CD', 'U.S. CD', 'JUMBO CD', 'NEGOTIABLE CD', 'RETAIL CD', 'YANKEE CD', 'DEPOSIT', 'TERM DEPOSITS', 'NEG INST DEPOSIT']);
const TREASURY_NAME = /\b(TREAS\w*|U\.?S\.? GOVERNMENT|UNITED STATES GOVERNMENT)\b/;

// "DOMESTIC" and "DOMESTIC MTN" are generic strings (any country's local-market issue), so only
// "US DOMESTIC" or an agency name says agency; "US GOVERNMENT" says Treasury only with a Treasury
// name. Anything else is null and falls through to the description, then the advisor's correction.
export function fromFigi(row) {
  if (!row) return null;
  const { sector, type, type2 } = row;
  const name = `${row.name ?? ''} ${row.ticker ?? ''}`.toUpperCase();
  if (FIGI_CD.has(type) || type2 === 'CD' || type2 === 'DEPOSIT') return 'cd';
  if (sector === 'Muni') return 'muni';
  if (sector === 'Mtge') return 'agency';
  if (sector === 'Govt') {
    if (AGENCY_NAME.test(name)) return 'agency';
    if (type === 'TREASURY BILL' || type2 === 'TREASURY BILL') return 'treasury';
    if (type === 'US GOVERNMENT' && TREASURY_NAME.test(name)) return 'treasury';
    return type === 'US DOMESTIC' ? 'agency' : null;
  }
  if (sector === 'Corp') return 'corporate';
  return null;
}

// Coupon (a fraction) and maturity (ISO date) read from a description such as
// "... 0.62500% 05/15/2030". Either is null when not there.
export function couponMaturity(desc) {
  const d = String(desc ?? '');
  const c = d.match(/(\d+(?:\.\d+)?)\s*%/);
  const m = d.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/);
  const pad = n => String(n).padStart(2, '0');
  return {
    coupon: c ? Math.round(parseFloat(c[1]) / 100 * 1e8) / 1e8 : null,
    maturity: m ? `${m[3].length === 2 ? '20' + m[3] : m[3]}-${pad(m[1])}-${pad(m[2])}` : null,
  };
}
