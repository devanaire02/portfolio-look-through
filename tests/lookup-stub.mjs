// A stand-in for the lookup service in browser tests, so a test run never writes to the real
// wanted list. It records what each request carried and refuses anything but bare identifiers.
import { readFileSync } from 'node:fs';

const cfg = readFileSync(new URL('../js/config.js', import.meta.url), 'utf8');
const base = (cfg.match(/export const LOOKUPS\s*=\s*'([^']*)'/) || [, ''])[1];
export const LOOKUP_HOST = base ? new URL(base).hostname : null;

const TICKER = /^(?!.*\d{5})[A-Z0-9][A-Z0-9.\-]{0,9}$/;
const CUSIP = /^[0-9A-Z*@#]{8}[0-9]$/;

// Returns true when it answered the request (the caller should stop there).
export function stubLookup(route, log) {
  const req = route.request();
  const u = new URL(req.url());
  if (!LOOKUP_HOST || u.hostname !== LOOKUP_HOST) return false;
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
  if (req.method() === 'OPTIONS') { route.fulfill({ status: 204, headers: cors }); return true; }
  let body = null;
  try { body = JSON.parse(req.postData() || 'null'); } catch { /* recorded as bad below */ }
  const key = u.pathname === '/wanted' ? 'tickers' : u.pathname === '/figi' ? 'ids' : null;
  const ok = key && body && typeof body === 'object' && !Array.isArray(body)
    && Object.keys(body).length === 1 && Array.isArray(body[key])
    && body[key].every(x => typeof x === 'string' && (key === 'ids' ? CUSIP : TICKER).test(x));
  (log.lookups ||= []).push({ path: u.pathname, body });
  if (!ok) (log.lookupBad ||= []).push(u.pathname + ' ' + (req.postData() || ''));
  if (u.pathname === '/wanted') { route.fulfill({ status: 204, headers: cors }); return true; }
  // No bond answers in these tests: the page treats the lookup as unavailable.
  route.fulfill({ status: 502, headers: cors, contentType: 'application/json', body: '{"error":"lookup unavailable"}' });
  return true;
}
