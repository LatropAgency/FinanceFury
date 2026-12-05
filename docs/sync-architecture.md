# Sync architecture

Market data is pulled from public APIs into Postgres. Valuation at request time reads those tables (plus the operations ledger). Nothing is pushed to brokers.

## Overview

```mermaid
flowchart TB
  subgraph triggers [Triggers]
    Boot["API lifespan scheduler"]
    Cron["Every BACKFILL_INTERVAL_HOURS"]
    UI["Prices & FX / POST /api/jobs/*"]
    Range["POST /api/fx/sync · POST /api/prices/okx/sync"]
  end

  subgraph jobs [JobManager threads]
    Full["full_backfill"]
    FXJ["fx_backfill"]
    Det["instrument_details"]
    MoexJ["moex_backfill"]
    OkxJ["okx_backfill"]
  end

  subgraph providers [Providers]
    CBR["cbr.ru XML_daily.asp"]
    MOEX["iss.moex.com"]
    OKX["okx.com/api v5"]
  end

  subgraph db [PostgreSQL]
    FxRates["fx_rates"]
    Instruments["instruments"]
    Prices["prices"]
  end

  Boot --> Full
  Cron --> Full
  UI --> Full
  UI --> FXJ
  UI --> Det
  UI --> MoexJ
  UI --> OkxJ
  Full --> FXJ
  Full --> Det
  Full --> MoexJ
  Full --> OkxJ

  FXJ --> CBR --> FxRates
  Det --> MOEX --> Instruments
  MoexJ --> MOEX --> Prices
  MoexJ --> Instruments
  OkxJ --> OKX --> Prices
  OkxJ --> Instruments
  Range --> CBR
  Range --> OKX
```

## Job runtime

| Piece | Behavior |
|---|---|
| `JobManager` | In-process daemon threads; one run per job name at a time |
| Persistence | Status lives in memory only (lost on API restart) |
| DB sessions | Each job opens its own `SessionLocal()` |
| Scheduler | `app/jobs/scheduler.py` lifespan: optional startup delay, then interval loop |
| Full job order | FX → instrument details → MOEX prices → OKX prices |

Config (see README):

- `BACKFILL_ON_STARTUP` (default true)
- `BACKFILL_STARTUP_DELAY_SECONDS` (default 15)
- `BACKFILL_INTERVAL_HOURS` (default 24; set `0` with startup false to disable scheduler)

### Endpoints

| Method | Path | Job |
|---|---|---|
| `GET` | `/api/jobs/status` | List all + scheduler flags |
| `POST` | `/api/jobs/backfill/fx` | CBR from oldest operation |
| `POST` | `/api/jobs/backfill/instruments` | MOEX security metadata |
| `POST` | `/api/jobs/backfill/prices` | MOEX daily history from first trade |
| `POST` | `/api/jobs/backfill/okx` | OKX crypto candles |
| `POST` | `/api/jobs/backfill/all` | Full pipeline |

Synchronous range helpers (not job-manager):

- `POST /api/fx/sync?from=&to=&currencies=`
- `POST /api/prices/okx/sync?from=&to=&coins=`

## CBR (FX)

**Service:** `app/services/cbr.py`  
**Store:** `fx_rates` (`currency`, `date`, `rub_per_unit`, `source=cbr|manual`)

### Range selection (backfill)

From `resolve_fx_backfill_range`:

- **From:** oldest operation date (skip if none)
- **To:** today (UTC date)
- **Currencies:** `BACKFILL_DEFAULT_CURRENCIES` ∪ currencies on operations ∪ non-crypto account currencies  
  Minus `RUB`, `USDT`, and crypto leaf coins

### Precedence at read time

For currency C on date D:

1. Latest `manual` rate with date ≤ D
2. Else latest `cbr` rate ≤ D
3. Lazy `ensure_rate` may fetch a single missing day when CBR is enabled

Manual rows are never deleted by sync; upserts write `source=cbr`.

### Rate limiting

`CBR_MIN_INTERVAL_SECONDS` + `HTTP_MAX_ATTEMPTS` retries with backoff (`rate_limit.py`).

## MOEX (equities / FX / metals)

**Client:** `app/services/moex.py` (ISS JSON)  
**Stores:** `instruments` metadata + `prices` (`source=moex`)

### Listing resolution

Boards come from `/securities/{ticker}.json`. Preferred paths:

| Family | Engine / market | Preferred board | Example |
|---|---|---|---|
| Currency / metals | `currency` / `selt` | `CETS` | `GLDRUB_TOM` |
| Shares / ETFs | `stock` / `shares` | `TQBR` | `SBER` |

Security card URLs follow  
`/engines/{engine}/markets/{market}/boards/{board}/securities/{ticker}.json`.

### Instrument details job

For each instrument (skip OKX / `*-USDT`):

- Fetch security card → name, ISIN, sector (shares only), MIC, list level, …
- Update `moex_updated_at`

### Price backfill job

For each traded instrument (from operations with buys/sells):

1. Refresh details when available
2. Daily history from **first trade date** → today:
   - Prefer **candles** with `interval=24` + `from`/`till` (≈90-day chunks; paginate via `start`)
   - Fall back to **history** table with `from`/`till` paging
3. `bulk_upsert_moex` — **skips dates that already have `source=manual`**

### Rate limiting

`MOEX_MIN_INTERVAL_SECONDS`, `MOEX_TIMEOUT_SECONDS`, shared retry helper.

### TLS (Russian Trusted CA)

MOEX and CBR use the national **Russian Trusted** chain. It is not in default `certifi`, so unpatched httpx fails with `CERTIFICATE_VERIFY_FAILED: self-signed certificate in certificate chain` (any ticker, e.g. ALRS). The backend ships `backend/certs/*.crt` and merges them in `app.services.http_tls.httpx_verify()`. Rebuild the image after pulling updates. Optional override: `HTTP_CA_BUNDLE=/path/to.pem`.

## OKX (crypto)

**Client / service:** `app/services/okx.py`  
**Store:** instruments `COIN-USDT` (`mic=OKX`) + `prices` (`source=okx`)

### Coin discovery

Crypto leaf accounts’ `currency` codes (unless overridden by `coins=` query).  
`USDT` is a stable quote: no candles; valued 1:1 as USD in capital.

### Sync behavior

- Ensure instrument per `COIN-USDT`
- Daily confirmed closes for `[date_from, date_to]` (defaults: earliest snapshot/op need → today)
- `bulk_upsert_okx` — protects manual prices
- Quote currency: `okx_quote` (default `USDT`)

### Rate limiting

`OKX_MIN_INTERVAL_SECONDS` (default 0.2), `OKX_TIMEOUT_SECONDS`.

## Price / FX write rules

```mermaid
flowchart LR
  Sync["MOEX / OKX / CBR upsert"] --> Exists{Row exists?}
  Exists -->|no| Insert[Insert with provider source]
  Exists -->|yes manual| Keep[Skip — keep manual]
  Exists -->|yes same/other auto| Overwrite[Update price / rate]
```

| Source | Written by | Overwritten by auto sync? |
|---|---|---|
| `manual` | UI / API create | No (prices); FX manual preferred on read |
| `moex` | MOEX jobs | Yes |
| `okx` | OKX jobs / range sync | Yes |
| `cbr` | CBR jobs / range sync / lazy ensure | Yes |

## How capital consumes synced data

```mermaid
sequenceDiagram
  participant UI
  participant API
  participant Capital as capital.py
  participant Ledger as portfolio / ledger
  participant FX as CbrService
  participant Okx as OkxService
  participant DB

  UI->>API: GET /api/capital/summary?as_of=&currency=
  API->>Capital: build_capital_summary
  loop leaf accounts
    alt broker
      Capital->>Ledger: equity as of
      Ledger->>DB: operations + prices
    else formula
      Capital->>Capital: evaluate_formula
    else snapshot
      Capital->>DB: latest balance ≤ as_of
    end
    alt crypto
      Capital->>Okx: COIN-USDT price ≤ as_of
      Okx->>DB: prices
    end
    Capital->>FX: convert to reporting
    FX->>DB: fx_rates (+ lazy CBR if needed)
  end
  API-->>UI: components + totals
```

Capital history replays event dates (ops + snapshots), then adds **daily formula contributions** so FV/DAYS receivables move smoothly without replaying the full broker ledger every day.

## Failure modes

| Situation | Result |
|---|---|
| Provider disabled in env | Job returns `errors: ["… sync disabled"]` |
| No operations yet | FX backfill skips (no date range) |
| Ticker not on MOEX | Counted failed/skipped; manual price still usable |
| OKX unknown coin | Failed for that coin; others continue |
| Job already running | Second start returns current running status |
| API restart mid-job | Thread dies; re-trigger or wait for next schedule |

## Operational tips

1. After the first Finam import, wait for startup backfill (~delay + download time) or hit **Backfill all**.
2. Prefer manual prices only for gaps / corporate actions — they block MOEX/OKX for that date.
3. Watch `GET /api/jobs/status` or the Prices & FX jobs table while a run is active (UI polls ~4s).
4. For LAN phones hitting the host IP, ensure `CORS_ORIGINS` includes that origin if you call the API directly from the browser outside the Vite/nginx proxy.
