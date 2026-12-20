// Site settings in one place.
export const TOOL_NAME = 'Portfolio Look-Through';
export const LIB = 'https://devanaire02.github.io/fund-library/';
export const LOOKUPS = '';   // set when the lookup service is deployed
export const TI = 'https://tickerinside.com/api/v1/fund/';

// The library address. A ?lib= override is honoured only when the page is served from this machine.
export function libBase(loc = globalThis.location) {
  const local = loc && (loc.hostname === 'localhost' || loc.hostname === '127.0.0.1');
  const over = local ? new URLSearchParams(loc.search).get('lib') : null;
  return over || LIB;
}
