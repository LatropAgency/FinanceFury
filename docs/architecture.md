# Architecture

Companion docs: [functionality.md](functionality.md) · [sync-architecture.md](sync-architecture.md)

## Components

```mermaid
flowchart LR
  Browser["React + Redux + MUI"] -->|axios JSON| Api["FastAPI /api"]
  Api --> Services["services: ledger, portfolio, capital, formulas, import, cbr, moex, okx, backfill"]
  Api --> Repos["repositories"]
  Api --> Jobs["JobManager threads"]
  Services --> Repos
  Jobs --> Services
  Repos --> Orm["SQLAlchemy 2"]
  Orm --> Pg[(PostgreSQL)]
  Services --> Cbr["cbr.ru"]
  Services --> Moex["MOEX ISS"]
  Services --> Okx["OKX API"]
```

SQL access lives in `app/repositories/`. Routers and calculation services call repositories; they do not issue ad-hoc queries.

Broker and capital calculations are **request-time replays** of the operations ledger (sorted by date, time, seq). Derived positions / P&L are not stored, so edits and deletes stay consistent.

## Domain model

```mermaid
erDiagram
  accounts ||--o{ accounts : parent_of
  accounts ||--o{ operations : has
  accounts ||--o{ balance_snapshots : has
  instruments ||--o{ operations : referenced
  instruments ||--o{ prices : has
  import_batches ||--o{ operations : produced
  accounts {
    uuid id
    string name
    enum kind
    string currency
    bool include_in_capital
    decimal haircut_pct
    text formula
    uuid parent_id
  }
  operations {
    uuid id
    date op_date
    int seq
    enum type
    decimal amount
    string source_hash
  }
  prices {
    uuid instrument_id
    date date
    decimal price
    enum source
  }
  fx_rates {
    string currency
    date date
    decimal rub_per_unit
    enum source
  }
```

**Account kinds:** `broker`, `bank`, `cash`, `crypto`, `steam`, `receivable`, `payable`, `other`.

**Nesting:** `parent_id` depth ≤ 1; parent and child share kind. Groups (`child_count > 0`) are excluded from capital; only leaves value.

**Operation types:** `buy`, `sell`, `deposit`, `withdrawal`, `dividend`, `fee`, `tax`. Amounts are **positive** gross; sign comes from the type.

**Price sources:** `manual`, `moex`, `okx`. **FX sources:** `manual`, `cbr`.

## Finam import & dedup

```mermaid
sequenceDiagram
  participant UI
  participant API
  participant Import as finam_import
  participant DB
  UI->>API: POST /api/imports/finam (multipart)
  API->>Import: parse CSV utf-8-sig
  loop each row
    Import->>Import: map type, parse dividend, normalize ticker
    Import->>Import: sha256(normalized row + occurrence)
    Import->>DB: skip if source_hash exists
    Import->>DB: insert operation + instrument if new
  end
  API-->>UI: batch summary inserted/skipped/failed
```

- Gold alias: `GOLDRUB_TOM` → `GLDRUB_TOM`
- Dividend comments: longer issuer names matched first
- `seq` preserves file order for average-cost replay

## Calculation formulas

### Average cost / realized

- **Buy:** `qty += q`, `cost += amount`, `cash -= amount`
- **Sell:** `avg = cost/qty`, `realized += amount - avg*q`, reduce qty/cost, `cash += amount`
- Partial sells keep remaining average

### Broker identity

```
equity = market_value + cash
fees_signed = -fees_expense
identity = equity - (deposits - withdrawals) - dividends - fees_signed - realized - unrealized
```

Identity ≈ 0 when prices cover all open lots.

### XIRR

Cashflows = deposits (−), withdrawals (+), terminal equity (+) at `as_of`. Newton with bisection fallback. Dividends stay inside cash.

### Capital

For each **leaf** with `include_in_capital`:

| Case | Native amount |
|---|---|
| Broker | Live equity from ledger + prices |
| `formula` set | `evaluate_formula(formula, as_of)` |
| Else | Latest balance snapshot ≤ as_of |

Then: apply `haircut_pct`; payables → negative; crypto → OKX USDT then fiat FX; convert to reporting currency.

### FX precedence

For currency C on date D: prefer latest `manual` ≤ D; else latest `cbr` ≤ D. Lazy CBR fetch when missing and enabled.

### Receivable formulas

See functionality doc. Engine: `app/services/formulas.py` (`БС`/`FV`, `ДНЕЙ`/`DAYS`, `ASOF`, arithmetic).

### Capital history performance

Event dates from broker ops + snapshots are valued with `skip_formulas`; formula accounts add a cheap **daily** contribution so long ranges stay fast.

## API surface

| Area | Endpoints |
|---|---|
| CRUD | `/api/accounts`, `/instruments`, `/operations`, `/prices`, `/fx`, `/balances` |
| Formulas | `POST /api/accounts/formula/preview` |
| Import | `POST /api/imports/finam`, `GET /api/imports` |
| Broker | `/api/broker/{id}/summary\|positions\|income\|realized\|history` |
| Capital | `/api/capital/summary`, `/api/capital/history` |
| FX sync | `POST /api/fx/sync?from=&to=&currencies=` |
| OKX sync | `POST /api/prices/okx/sync` |
| Jobs | `/api/jobs/status`, `/api/jobs/backfill/{fx\|prices\|okx\|instruments\|all}` |
| Health | `/api/health` |

Interactive docs: `/docs` (Swagger), `/redoc`.

## Frontend layout

- `AppLayout` — nav (nested brokers), as-of / currency, theme; mobile temporary drawer
- Redux slices: `accounts`, `operations`, `portfolio`, `capital`, `prices`, `ui`
- Pages: Dashboard, Operations, Portfolio, Income, Capital, PricesFx

## Known limits

- Single user, no auth
- Broker book assumed RUB trading currency for Finam-style ledgers
- Job status is in-memory (not durable across restarts)
- Non-Finam brokers usually start as balance snapshots unless you add operations
- Capital history for formula accounts is daily; broker path uses event densification + formula overlay
