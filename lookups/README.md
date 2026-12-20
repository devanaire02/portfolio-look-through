# aai-lookups

A small Cloudflare Worker for the "Every dollar, traced" site (portfolio look-through). A static page
can't call OpenFIGI itself (it sends no CORS header, and the API key must never
sit in the page), so the page asks this Worker instead. The Worker also keeps a
"wanted" list of tickers the fund library doesn't have yet.

## What it stores

Only bare identifiers, and nothing about any client:

- `f:{CUSIP}`: OpenFIGI's answer for one CUSIP (sector, type, name, ticker), kept 30 days.
- `w:{TICKER}`: `{ first, last, n }`, the first and last dates a ticker was asked for and how many times, kept 90 days.

Request bodies are never logged (`observability` is off) and never stored.
Amounts, account names and household details never reach the Worker.

## Routes

| Route | Who | What |
| --- | --- | --- |
| `OPTIONS *` | the page | 204 with CORS headers, only for an allowed origin |
| `POST /figi` `{ ids: [...] }` | the page | 1 to 100 valid CUSIPs (check digit verified). Returns `{ rows: [{ id, sector, type, type2, name, ticker } or { id, none: true }] }`. Misses go to OpenFIGI; an upstream failure is 502 `{ error: "lookup unavailable" }`. |
| `POST /wanted` `{ tickers: [...] }` | the page | 1 to 50 tickers matching `^[A-Z0-9][A-Z0-9.\-]{0,9}$` (upper-cased). Counts each one. 204. |
| `GET /wanted` | the library build | Needs `Authorization: Bearer <WANTED_TOKEN>`. Returns `{ tickers: [{ t, first, last, n }] }`. |

Refusals: a POST from an origin not in `ALLOWED_ORIGINS` is 403, a body over 8 KB is 413,
anything else invalid is 400 with a short message.

## Tests

```
node --test lookups/
```

They use a fake KV store and a fake OpenFIGI, so nothing leaves the machine.

## Deploy

Run these in this folder. The owner types the secret values himself at each prompt;
they are never put in a file or a chat.

```
npx wrangler kv namespace create LOOKUPS      # prints an id; put it in wrangler.toml in place of TO_FILL
npx wrangler secret put OPENFIGI_API_KEY
npx wrangler secret put WANTED_TOKEN
npx wrangler deploy
```

`ALLOWED_ORIGINS` (in `wrangler.toml`) lists the site's origin and the local test server.
