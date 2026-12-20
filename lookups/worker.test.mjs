import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { validIds, validTickers, cors } from './worker.js';

const ORIGIN = 'https://devanaire02.github.io';
const GOOD = ['912828ZQ6', '3135G0X24', '64971XAB4', '14042RAA9'];

function fakeKV(pageSize = 1000) {
  const m = new Map();
  const puts = [];
  return {
    m, puts,
    async get(key, opts) {
      const v = m.get(key);
      if (v === undefined) return null;
      return opts && opts.type === 'json' ? JSON.parse(v) : v;
    },
    async put(key, value, opts) { puts.push({ key, value, opts }); m.set(key, value); },
    async list({ prefix = '', cursor } = {}) {
      const all = [...m.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const keys = all.slice(start, start + pageSize).map((name) => ({ name }));
      const end = start + pageSize;
      return end >= all.length
        ? { keys, list_complete: true }
        : { keys, list_complete: false, cursor: String(end) };
    },
  };
}

function fakeUpstream(answerFor) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const jobs = JSON.parse(init.body);
    const out = answerFor ? answerFor(jobs) : jobs.map((j) => ({
      data: [{ figi: 'BBG000', name: 'TEST ' + j.idValue, ticker: 'T' + j.idValue.slice(0, 3),
        exchCode: 'US', marketSector: 'Govt', securityType: 'US GOVERNMENT', securityType2: 'Treasury' }],
    }));
    return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  fn.calls = calls;
  return fn;
}

function mkEnv(over = {}) {
  return {
    LOOKUPS: fakeKV(),
    OPENFIGI_API_KEY: 'figi-test-key',
    WANTED_TOKEN: 'tok-test',
    ALLOWED_ORIGINS: `${ORIGIN},http://localhost:8137`,
    UPSTREAM_FETCH: fakeUpstream(),
    ...over,
  };
}

const post = (path, body, headers = {}) => new Request('https://w.example' + path, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

test('figi: forwards only CUSIPs and caches the answer', async () => {
  const env = mkEnv();
  const r = await worker.fetch(post('/figi', { ids: [GOOD[0], GOOD[1].toLowerCase()] }), env);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.deepEqual(j.rows.map((x) => x.id), [GOOD[0], GOOD[1]]);
  assert.deepEqual(Object.keys(j.rows[0]).sort(), ['id', 'name', 'sector', 'ticker', 'type', 'type2']);
  assert.equal(j.rows[0].sector, 'Govt');
  assert.equal(j.rows[0].type, 'US GOVERNMENT');
  assert.equal(j.rows[0].type2, 'Treasury');
  assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
  const calls = env.UPSTREAM_FETCH.calls;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.openfigi.com/v3/mapping');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['X-OPENFIGI-APIKEY'], 'figi-test-key');
  assert.deepEqual(calls[0].body, [
    { idType: 'ID_CUSIP', idValue: GOOD[0] },
    { idType: 'ID_CUSIP', idValue: GOOD[1] },
  ]);
  const put = env.LOOKUPS.puts.find((p) => p.key === 'f:' + GOOD[0]);
  assert.equal(put.opts.expirationTtl, 30 * 86400);
  const r2 = await worker.fetch(post('/figi', { ids: [GOOD[0], GOOD[1]] }), env);
  assert.deepEqual((await r2.json()).rows, j.rows);
  assert.equal(env.UPSTREAM_FETCH.calls.length, 1, 'second request is all cache hits');
});

test('figi: unknown CUSIP is { id, none: true } and is cached; upstream errors are not', async () => {
  const up = fakeUpstream((jobs) => jobs.map((j, i) => (
    i === 0 ? { warning: 'No identifier found.' }
      : i === 1 ? { error: 'Invalid idValue' }
        : { data: [{ name: 'N', ticker: 'T', marketSector: 'Corp', securityType: 'Corp', securityType2: 'Bond' }] })));
  const env = mkEnv({ UPSTREAM_FETCH: up });
  const r = await worker.fetch(post('/figi', { ids: GOOD.slice(0, 3) }), env);
  const j = await r.json();
  assert.deepEqual(j.rows[0], { id: GOOD[0], none: true });
  assert.deepEqual(j.rows[1], { id: GOOD[1], none: true });
  assert.equal(j.rows[2].sector, 'Corp');
  assert.ok(env.LOOKUPS.m.has('f:' + GOOD[0]));
  assert.ok(!env.LOOKUPS.m.has('f:' + GOOD[1]));
});

test('figi: 100 misses go upstream in one request', async () => {
  // build 150 valid CUSIPs by appending the right check digit
  const ids = [];
  for (let i = 0; ids.length < 100; i++) ids.push(mk8(String(i).padStart(8, '0')));
  const env = mkEnv();
  const r = await worker.fetch(post('/figi', { ids }), env);
  assert.equal(r.status, 200);
  assert.equal(env.UPSTREAM_FETCH.calls.length, 1);
  assert.equal(env.UPSTREAM_FETCH.calls[0].body.length, 100);
});

function mk8(base8) {
  const vals = [...base8].map((c) => (c >= '0' && c <= '9' ? +c : c.charCodeAt(0) - 55));
  let sum = 0;
  vals.forEach((v, i) => { if (i % 2) v *= 2; sum += Math.floor(v / 10) + (v % 10); });
  return base8 + ((10 - (sum % 10)) % 10);
}

test('figi: refuses anything but valid CUSIPs', async () => {
  const env = mkEnv();
  for (const ids of [['VOO'], ['912828ZQ7'], [], 'x', ['912828ZQ6', 5], undefined]) {
    const r = await worker.fetch(post('/figi', { ids }), env);
    assert.equal(r.status, 400, JSON.stringify(ids));
    assert.equal(typeof (await r.json()).error, 'string');
  }
  const many = [];
  for (let i = 0; many.length < 101; i++) many.push(mk8(String(i).padStart(8, '0')));
  assert.equal((await worker.fetch(post('/figi', { ids: many }), env)).status, 400);
  assert.equal((await worker.fetch(post('/figi', { ids: [GOOD[0]], extra: 1 }), env)).status, 400);
  assert.equal((await worker.fetch(post('/figi', 'not json'), env)).status, 400);
  assert.equal(env.UPSTREAM_FETCH.calls.length, 0);
});

test('figi: an upstream failure is a 502, not a crash, and is not cached', async () => {
  for (const up of [
    async () => new Response('boom', { status: 500 }),
    async () => new Response('slow down', { status: 429 }),
    async () => { throw new Error('network'); },
    async () => new Response('not json', { status: 200 }),
    async () => new Response('[]', { status: 200 }),
  ]) {
    const env = mkEnv({ UPSTREAM_FETCH: up });
    const r = await worker.fetch(post('/figi', { ids: [GOOD[0]] }), env);
    assert.equal(r.status, 502);
    assert.deepEqual(await r.json(), { error: 'lookup unavailable' });
    assert.equal(env.LOOKUPS.puts.length, 0);
  }
});

test('wanted: counts each ticker and never stores anything else', async () => {
  const env = mkEnv();
  let r = await worker.fetch(post('/wanted', { tickers: ['ABCDX'], value: 5 }), env);
  assert.equal(r.status, 400);
  assert.equal(env.LOOKUPS.puts.length, 0);
  r = await worker.fetch(post('/wanted', { tickers: ['abcdx'] }), env);
  assert.equal(r.status, 204);
  let v = JSON.parse(env.LOOKUPS.m.get('w:ABCDX'));
  assert.deepEqual(Object.keys(v).sort(), ['first', 'last', 'n']);
  assert.equal(v.n, 1);
  assert.match(v.first, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(env.LOOKUPS.puts[0].opts.expirationTtl, 90 * 86400);
  r = await worker.fetch(post('/wanted', { tickers: ['ABCDX', 'BRK.B'] }), env);
  assert.equal(r.status, 204);
  v = JSON.parse(env.LOOKUPS.m.get('w:ABCDX'));
  assert.equal(v.n, 2);
  assert.equal(JSON.parse(env.LOOKUPS.m.get('w:BRK.B')).n, 1);
});

test('wanted: refuses bad tickers and bad counts', async () => {
  const env = mkEnv();
  const fifty1 = Array.from({ length: 51 }, (_, i) => 'T' + i);
  for (const tickers of [[], ['-X'], ['TOOLONGTICKER'], ['A B'], ['ab$'], [5], 'ABC', fifty1]) {
    const r = await worker.fetch(post('/wanted', { tickers }), env);
    assert.equal(r.status, 400, JSON.stringify(tickers));
  }
  const fifty = Array.from({ length: 50 }, (_, i) => 'T' + i);
  assert.equal((await worker.fetch(post('/wanted', { tickers: fifty }), env)).status, 204);
  assert.equal(env.LOOKUPS.m.size, 50);
});

test('wanted: the list needs the token', async () => {
  const env = mkEnv();
  await worker.fetch(post('/wanted', { tickers: ['AAA', 'BBB', 'CCC'] }), env);
  env.LOOKUPS.m.set('f:912828ZQ6', '{}'); // other prefixes are not listed
  const get = (auth) => new Request('https://w.example/wanted', { headers: auth ? { authorization: auth } : {} });
  assert.equal((await worker.fetch(get(), env)).status, 401);
  assert.equal((await worker.fetch(get('Bearer nope'), env)).status, 401);
  assert.equal((await worker.fetch(get('tok-test'), env)).status, 401);
  assert.equal((await worker.fetch(get('Bearer tok-test'), mkEnv({ WANTED_TOKEN: undefined }))).status, 401);
  const r = await worker.fetch(get('Bearer tok-test'), env);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.deepEqual(j.tickers.map((x) => x.t), ['AAA', 'BBB', 'CCC']);
  assert.deepEqual(Object.keys(j.tickers[0]).sort(), ['first', 'last', 'n', 't']);
});

test('wanted: the list follows KV pagination', async () => {
  const env = mkEnv({ LOOKUPS: fakeKV(2) });
  await worker.fetch(post('/wanted', { tickers: ['A1', 'A2', 'A3', 'A4', 'A5'] }), env);
  const r = await worker.fetch(new Request('https://w.example/wanted', { headers: { authorization: 'Bearer tok-test' } }), env);
  assert.deepEqual((await r.json()).tickers.map((x) => x.t), ['A1', 'A2', 'A3', 'A4', 'A5']);
});

test('origins: other sites are refused; preflight answers', async () => {
  const env = mkEnv();
  let r = await worker.fetch(post('/figi', { ids: [GOOD[0]] }, { origin: 'https://evil.example' }), env);
  assert.equal(r.status, 403);
  assert.equal(r.headers.get('access-control-allow-origin'), null);
  r = await worker.fetch(new Request('https://w.example/figi', { method: 'POST', body: JSON.stringify({ ids: [GOOD[0]] }) }), env);
  assert.equal(r.status, 403, 'no origin on a POST is refused');
  assert.equal(env.UPSTREAM_FETCH.calls.length, 0);

  r = await worker.fetch(new Request('https://w.example/figi', { method: 'OPTIONS', headers: { origin: 'http://localhost:8137' } }), env);
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), 'http://localhost:8137');
  assert.equal(r.headers.get('access-control-allow-methods'), 'GET, POST, OPTIONS');
  assert.equal(r.headers.get('access-control-allow-headers'), 'content-type, authorization');
  assert.equal(r.headers.get('vary'), 'Origin');
  r = await worker.fetch(new Request('https://w.example/figi', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }), env);
  assert.equal(r.status, 403);
});

test('cors helper: echoes only allowed origins', () => {
  const env = { ALLOWED_ORIGINS: ' https://a.example , https://b.example' };
  assert.equal(cors(new Request('https://x', { headers: { origin: 'https://b.example' } }), env)['Access-Control-Allow-Origin'], 'https://b.example');
  assert.equal(cors(new Request('https://x', { headers: { origin: 'https://c.example' } }), env)['Access-Control-Allow-Origin'], undefined);
  assert.equal(cors(new Request('https://x'), {})['Access-Control-Allow-Origin'], undefined);
});

test('a body over 8 KB is refused', async () => {
  const env = mkEnv();
  const big = JSON.stringify({ ids: [GOOD[0]], pad: 'x'.repeat(9000) });
  const r = await worker.fetch(post('/figi', big), env);
  assert.equal(r.status, 413);
  assert.equal(env.UPSTREAM_FETCH.calls.length, 0);
  const r2 = await worker.fetch(post('/wanted', big), env);
  assert.equal(r2.status, 413);
});

test('unknown routes and methods', async () => {
  const env = mkEnv();
  assert.equal((await worker.fetch(post('/nope', {}), env)).status, 404);
  assert.equal((await worker.fetch(new Request('https://w.example/figi', { headers: { origin: ORIGIN } }), env)).status, 405);
});

test('validIds / validTickers', () => {
  assert.deepEqual(validIds(['912828zq6', '912828ZQ6', '3135G0X24']), ['912828ZQ6', '3135G0X24']);
  for (const id of GOOD) assert.ok(validIds([id]));
  assert.equal(validIds(['912828ZQ7']), null);
  assert.equal(validIds(['91282']), null);
  assert.equal(validIds(null), null);
  assert.deepEqual(validTickers(['abc', 'ABC', 'BRK.B', 'BF-B']), ['ABC', 'BRK.B', 'BF-B']);
  assert.equal(validTickers(['.ABC']), null);
  assert.equal(validTickers(Array(51).fill('A').map((a, i) => a + i)), null);
});

const flaky = (broken) => {
  const kv = fakeKV();
  for (const m of broken) kv[m] = async () => { throw new Error('kv down'); };
  return kv;
};
const getW = () => new Request('https://w.example/wanted', { headers: { authorization: 'Bearer tok-test' } });

test('kv: a failing put still returns the rows', async () => {
  const env = mkEnv({ LOOKUPS: flaky(['put']) });
  const r = await worker.fetch(post('/figi', { ids: [GOOD[0]] }), env);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).rows[0].id, GOOD[0]);
});

test('kv: a failing get is a miss and upstream is still called', async () => {
  const env = mkEnv({ LOOKUPS: flaky(['get']) });
  const r = await worker.fetch(post('/figi', { ids: [GOOD[0]] }), env);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).rows[0].sector, 'Govt');
  assert.equal(env.UPSTREAM_FETCH.calls.length, 1);
});

test('kv: a failing list is a 503 on GET /wanted, with CORS-safe JSON', async () => {
  const env = mkEnv({ LOOKUPS: flaky(['list']) });
  const r = await worker.fetch(getW(), env);
  assert.equal(r.status, 503);
  assert.deepEqual(await r.json(), { error: 'wanted list unavailable' });
});

test('kv: a failing write on POST /wanted is a 503 with CORS headers', async () => {
  const env = mkEnv({ LOOKUPS: flaky(['put']) });
  const r = await worker.fetch(post('/wanted', { tickers: ['ABC'] }), env);
  assert.equal(r.status, 503);
  assert.deepEqual(await r.json(), { error: 'wanted list unavailable' });
  assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
});

test('any unexpected throw is a 500 JSON with CORS and no exception text', async () => {
  const env = mkEnv({ LOOKUPS: undefined });
  const r = await worker.fetch(post('/figi', { ids: [GOOD[0]] }), mkEnv({ UPSTREAM_FETCH: async () => { throw new Error('secret detail'); }, LOOKUPS: { get: async () => null, put: async () => {} } }));
  assert.equal(r.status, 502);
  const bad = { ...env, ALLOWED_ORIGINS: ORIGIN };
  Object.defineProperty(bad, 'UPSTREAM_FETCH', { get() { throw new Error('secret detail'); } });
  bad.LOOKUPS = fakeKV();
  const r2 = await worker.fetch(post('/figi', { ids: [GOOD[0]] }), bad);
  assert.equal(r2.status, 500);
  assert.equal(r2.headers.get('access-control-allow-origin'), ORIGIN);
  const text = await r2.text();
  assert.equal(text, JSON.stringify({ error: 'lookup failed' }));
});

test('validTickers refuses anything with a run of five or more digits (an account number)', () => {
  assert.equal(validTickers(['Z12345678']), null);
  assert.equal(validTickers(['VOO', '123-456789']), null);
  assert.equal(validTickers(['12345']), null);
  assert.deepEqual(validTickers(['voo', 'BRK.B', '2800', 'A1234']), ['VOO', 'BRK.B', '2800', 'A1234']);
});

test('/wanted turns away an account-number-like ticker and stores nothing', async () => {
  const env = mkEnv();
  const res = await worker.fetch(post('/wanted', { tickers: ['Z12345678'] }), env);
  assert.equal(res.status, 400);
  assert.equal(env.LOOKUPS.puts.length, 0);
});
