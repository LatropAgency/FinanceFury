# quote-proxy

Tiny dependency-free passthrough proxy that fixes the MOEX TLS problem.

## Why

`iss.moex.com` serves a certificate chain rooted at the **Russian Trusted Root
CA** (Минцифры). No browser and no standard server trust store ships that root,
so a client-only PWA fails the TLS handshake on any device without it installed
(e.g. iPhone). Public CORS proxies are dead for MOEX (corsproxy.io now requires
a paid key, allorigins can't validate the chain, codetabs is down), and standard
edge runtimes (Cloudflare Workers / Vercel Edge / Deno) also can't validate it.

This service fetches MOEX server-side with **TLS validation disabled for the
`/moex` route only** and returns the raw upstream body, so the PWA's existing
parsers work unchanged. OKX and CBR routes keep normal TLS validation.

## Trade-off (accepted decision)

Skipping validation means a MITM could alter MOEX prices in transit. Prices are
informational portfolio inputs, not trade instructions — the risk is accepted.
If stricter security is ever needed, deploy this same server on a host that can
bundle the Russian root (see `live-serverless-frontend/certs/`) and flip
`insecure` to `false` for the moex route.

## Routes

| Route     | Upstream                          | TLS validation |
|-----------|-----------------------------------|----------------|
| `/moex/*` | `https://iss.moex.com/iss/*`      | **skipped**    |
| `/okx/*`  | `https://www.okx.com/*`           | normal         |
| `/cbr/*`  | `https://www.cbr.ru/*`            | normal         |

Query strings are forwarded verbatim; responses are cached 30s; CORS `*` for
GET/OPTIONS. Example:

```
GET http://localhost:8787/moex/engines/stock/markets/shares/boards/TQBR/securities.json?iss.only=marketdata&...
```

## Run

```bash
node server.mjs                 # listens on :8787
docker build -t quote-proxy .
docker run -p 8787:8787 quote-proxy
```

Env: `PORT`, `UPSTREAM_TIMEOUT_MS`, `CACHE_TTL_MS`, `MAX_CACHE_ENTRIES`.

## Wire into the PWA

Set `VITE_PROXY_URL` to the deployed base URL (e.g. `https://quote.example.com`)
at build time:

- **Local dev:** `frontend-vue/.env.local` → `VITE_PROXY_URL=http://localhost:8787`
  (restart the dev container to pick it up).
- **CI deploys:** repository/environment variable `VITE_PROXY_URL` consumed by
  `.github/workflows/deploy.yml` / `deploy-dev.yml`.

When `VITE_PROXY_URL` is unset the PWA fetches MOEX/OKX directly (works on
devices that trust the chain); MOEX always prefers the proxy when it's set,
because direct attempts fail TLS on untrusted devices.