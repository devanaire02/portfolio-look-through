// Site settings in one place.
export const TOOL_NAME = 'Portfolio look-through';
export const LIB = 'https://devanaire02.github.io/fund-library/';
export const LOOKUPS = 'https://aai-lookups.aai-research.workers.dev/';   // the lookup service (bond numbers, wanted list)
export const TI = 'https://tickerinside.com/api/v1/fund/';

// True only when the page is served from this machine, where the test switches below are honoured.
export const isLocal = (loc = globalThis.location) => !!loc && (loc.hostname === 'localhost' || loc.hostname === '127.0.0.1');

// The library address. A ?lib= override is honoured only when the page is served from this machine.
export function libBase(loc = globalThis.location) {
  const over = isLocal(loc) ? new URLSearchParams(loc.search).get('lib') : null;
  return over || LIB;
}

// ?sample=1 opens the sample household straight into the Look-through tab, only on this machine.
export const sampleWanted = (loc = globalThis.location) => isLocal(loc) && new URLSearchParams(loc.search).get('sample') === '1';
