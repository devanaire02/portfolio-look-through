// aai-lookups: a small Cloudflare Worker.
// It forwards bare CUSIPs to OpenFIGI (the page can't: no CORS header, and the
// API key must stay out of the page) and keeps a "wanted" list of tickers the
// fund library lacks. Only bare identifiers ever pass through. Nothing else is
// stored, and no request body is ever logged.

const FIGI_URL = 'https://api.openfigi.com/v3/mapping';
const MAX_BODY = 8 * 1024;
const MAX_IDS = 100;
const MAX_TICKERS = 50;
const FIGI_TTL = 30 * 86400;
const WANTED_TTL = 90 * 86400;
const TICKER_RE = /^(?!.*\d{5})[A-Z0-9][A-Z0-9.\-]{0,9}$/;   // no run of five digits: that is an account number
const CUSIP_RE = /^[0-9A-Z*@#]{8}[0-9]$/;

// Standard CUSIP check digit over the first 8 characters.
function cusipOk(id) {
  if (!CUSIP_RE.test(id)) return false;
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    const c = id[i];
    let v;
    if (c >= '0' && c <= '9') v = c.charCodeAt(0) - 48;
    else if (c >= 'A' && c <= 'Z') v = c.charCodeAt(0) - 55;
    else v = c === '*' ? 36 : c === '@' ? 37 : 38;
    if (i % 2 === 1) v *= 2;
    sum += Math.floor(v / 10) + (v % 10);
  }
  return (10 - (sum % 10)) % 10 === Number(id[8]);
}

// Returns the de-duplicated, uppercased ids, or null when anything is invalid.
export function validIds(ids) {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_IDS) return null;
  const out = [];
  for (const raw of ids) {
    if (typeof raw !== 'string') return null;
    const id = raw.toUpperCase();
    if (!cusipOk(id)) return null;
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

export function validTickers(tickers) {
  if (!Array.isArray(tickers) || tickers.length < 1 || tickers.length > MAX_TICKERS) return null;
  const out = [];
  for (const raw of tickers) {
    if (typeof raw !== 'string') return null;
    const t = raw.toUpperCase();
    if (!TICKER_RE.test(t)) return null;
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

function allowedOrigin(request, env) {
  const origin = request.headers.get('origin');
  if (!origin) return null;
  const list = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return list.includes(origin) ? origin : null;
}

export function cors(request, env) {
  const origin = allowedOrigin(request, env);
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, authorization',
    Vary: 'Origin',
  };
}

function reply(request, env, status, body) {
  const headers = { ...cors(request, env) };
  let payload = null;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  return new Response(status === 204 ? null : payload, { status, headers });
}

const fail = (request, env, status, error) => reply(request, env, status, { error });

// Constant-time token check: compare SHA-256 digests byte by byte.
async function tokenOk(header, token) {
  if (!token || typeof header !== 'string') return false;
  const m = /^Bearer (.+)$/.exec(header);
  if (!m) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(m[1])),
    crypto.subtle.digest('SHA-256', enc.encode(token)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// Reads the body as text, refusing anything over 8 KB. Returns { text } or { status }.
async function readBody(request) {
  const declared = Number(request.headers.get('content-length'));
  if (declared > MAX_BODY) return { status: 413 };
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY) return { status: 413 };
  return { text };
}

async function readJson(request, env, onlyKey) {
  const b = await readBody(request);
  if (b.status) return { res: fail(request, env, 413, 'body too large') };
  let data;
  try { data = JSON.parse(b.text); } catch { return { res: fail(request, env, 400, 'invalid body') }; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { res: fail(request, env, 400, 'invalid body') };
  const keys = Object.keys(data);
  if (keys.length !== 1 || keys[0] !== onlyKey) return { res: fail(request, env, 400, 'invalid body') };
  return { data };
}

function rowFrom(id, el) {
  const d = el && Array.isArray(el.data) && el.data[0];
  if (!d) return null;
  return {
    id,
    sector: d.marketSector ?? null,
    type: d.securityType ?? null,
    type2: d.securityType2 ?? null,
    name: d.name ?? null,
    ticker: d.ticker ?? null,
  };
}

// The cache is best-effort: a failed read is a miss, a failed write is ignored.
async function cacheGet(env, key) {
  try { return await env.LOOKUPS.get(key, { type: 'json' }); } catch { return null; }
}
async function cachePut(env, key, value) {
  try { await env.LOOKUPS.put(key, JSON.stringify(value), { expirationTtl: FIGI_TTL }); } catch { /* ignore */ }
}

async function handleFigi(request, env) {
  const { data, res } = await readJson(request, env, 'ids');
  if (res) return res;
  const ids = validIds(data.ids);
  if (!ids) return fail(request, env, 400, 'ids must be 1 to 100 valid CUSIPs');

  const found = new Map();
  const misses = [];
  for (const id of ids) {
    const hit = await cacheGet(env, 'f:' + id);
    if (hit) found.set(id, hit); else misses.push(id);
  }

  const upstream = env.UPSTREAM_FETCH || fetch;
  for (let i = 0; i < misses.length; i += MAX_IDS) {
    const batch = misses.slice(i, i + MAX_IDS);
    let answers;
    try {
      const r = await upstream(FIGI_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-OPENFIGI-APIKEY': env.OPENFIGI_API_KEY },
        body: JSON.stringify(batch.map((idValue) => ({ idType: 'ID_CUSIP', idValue }))),
      });
      if (!r.ok) throw new Error('upstream ' + r.status);
      answers = await r.json();
      if (!Array.isArray(answers) || answers.length !== batch.length) throw new Error('shape');
    } catch {
      return fail(request, env, 502, 'lookup unavailable');
    }
    for (let k = 0; k < batch.length; k++) {
      const id = batch[k];
      const el = answers[k];
      const row = rowFrom(id, el);
      if (row) {
        found.set(id, row);
        await cachePut(env, 'f:' + id, row);
      } else {
        const none = { id, none: true };
        found.set(id, none);
        // Only a real "not found" answer is cached; an error element is not.
        if (el && el.warning === 'No identifier found.') {
          await cachePut(env, 'f:' + id, none);
        }
      }
    }
  }
  return reply(request, env, 200, { rows: ids.map((id) => found.get(id)) });
}

async function handleWantedPost(request, env) {
  const { data, res } = await readJson(request, env, 'tickers');
  if (res) return res;
  const tickers = validTickers(data.tickers);
  if (!tickers) return fail(request, env, 400, 'tickers must be 1 to 50 valid tickers');
  const today = new Date().toISOString().slice(0, 10);
  try {
    for (const t of tickers) {
      const prev = await env.LOOKUPS.get('w:' + t, { type: 'json' });
      const next = prev && typeof prev.n === 'number'
        ? { first: prev.first, last: today, n: prev.n + 1 }
        : { first: today, last: today, n: 1 };
      await env.LOOKUPS.put('w:' + t, JSON.stringify(next), { expirationTtl: WANTED_TTL });
    }
  } catch {
    return fail(request, env, 503, 'wanted list unavailable');
  }
  return reply(request, env, 204);
}

async function handleWantedGet(request, env) {
  if (!(await tokenOk(request.headers.get('authorization'), env.WANTED_TOKEN))) {
    return fail(request, env, 401, 'unauthorized');
  }
  const out = [];
  try {
    let cursor;
    for (;;) {
      const page = await env.LOOKUPS.list({ prefix: 'w:', cursor });
      for (const { name } of page.keys) {
        const v = await env.LOOKUPS.get(name, { type: 'json' });
        if (v) out.push({ t: name.slice(2), first: v.first, last: v.last, n: v.n });
      }
      if (page.list_complete) break;
      cursor = page.cursor;
    }
  } catch {
    return fail(request, env, 503, 'wanted list unavailable');
  }
  out.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  return reply(request, env, 200, { tickers: out });
}

async function route(request, env) {
    const path = new URL(request.url).pathname;
    const method = request.method;

    if (method === 'OPTIONS') {
      return allowedOrigin(request, env)
        ? reply(request, env, 204)
        : fail(request, env, 403, 'origin not allowed');
    }
    if (path === '/wanted' && method === 'GET') return handleWantedGet(request, env);
    if (path !== '/figi' && path !== '/wanted') return fail(request, env, 404, 'not found');
    if (method !== 'POST') return fail(request, env, 405, 'method not allowed');
    if (!allowedOrigin(request, env)) return fail(request, env, 403, 'origin not allowed');
    return path === '/figi' ? handleFigi(request, env) : handleWantedPost(request, env);
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch {
      // Never echo the exception or the request body.
      return fail(request, env, 500, 'lookup failed');
    }
  },
};
