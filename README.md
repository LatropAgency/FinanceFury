# Capital

Single-user local app for broker P&L and total personal capital. Import Finam CSVs, value open positions from MOEX, convert FX via CBR, price crypto via OKX, and roll bank / cash / crypto / Steam / receivables into one as-of total (USD or RUB).

## Stack

| Layer | Tech |
|---|---|
| Frontend | React 18, Redux Toolkit, MUI, Vite |
| Backend | FastAPI, SQLAlchemy 2, Alembic, httpx |
| Data | PostgreSQL 16 |
| Ops | Docker Compose |

## Quick start

```bash
cp .env.example .env
docker compose up --build
```

| Service | URL |
|---|---|
| App | http://localhost:5173 |
| API docs | http://localhost:8000/docs |
| Health | http://localhost:8000/api/health |

Backend runs migrations on start (`alembic upgrade head`), then starts a background market-data scheduler (CBR + MOEX + OKX).

## What you can do

- **Dashboard** — total capital, by-kind breakdown, history with toggleable series
- **Brokers** — Finam CSV import (deduped), operations, portfolio, income / XIRR
- **Capital** — nested accounts (group → leaf), balance snapshots, haircuts, receivable formulas
- **Prices & FX** — manual prices/rates, range sync, and background backfill job status

Details: [docs/functionality.md](docs/functionality.md).

## First-use checklist

1. Open **Capital** → create a broker leaf (or a broker group + children).
2. **Brokers → Operations** → **Import Finam CSV**. Re-imports skip existing rows (SHA-256 dedup).
3. Add outside leaves (bank, cash, crypto, steam, receivable, …) and balance snapshots (or formulas).
4. Wait for startup backfill, or open **Prices & FX** → **Backfill all**.
5. Set **As of** and **Currency** in the header — Dashboard / Portfolio / Income / Capital use them.

## Monthly routine

1. Export Finam CSV → import (new rows only).
2. Confirm MOEX/OKX/CBR jobs succeeded on **Prices & FX** (or run **Backfill all**).
3. Snapshot outside balances (Steam haircut is `haircut_pct`; crypto coins sync as `COIN-USDT`).
4. Review Dashboard identity / KPIs and capital history.

## Local development

```bash
# Database only
docker compose up -d db

# Backend (uv creates .venv)
cd backend
uv sync
export DATABASE_URL=postgresql+psycopg://capital:capital@localhost:5433/capital
uv run alembic upgrade head
uv run uvicorn app.main:app --reload --port 8000

# Frontend (separate terminal)
cd frontend
npm install
npm run dev
```

Vite proxies `/api` to the backend in local mode; Compose serves the built SPA via nginx.

### Tests and checks

```bash
cd backend
uv sync
uv run pytest
uv run ruff check app tests
uv run mypy app
uv run pylint app
uv run liccheck
```

## Configuration

Copy `.env.example` → `.env`. Compose passes these into the backend:

| Variable | Default | Purpose |
|---|---|---|
| `POSTGRES_*` | `capital` | DB credentials / name |
| `REPORTING_CURRENCY` | `USD` | Default capital reporting currency |
| `CORS_ORIGINS` | localhost:5173,3000 | Allowed browser origins |
| `CBR_ENABLED` | `true` | CBR FX sync |
| `CBR_MIN_INTERVAL_SECONDS` | `0.75` | Rate limit between CBR calls |
| `MOEX_ENABLED` | `true` | MOEX ISS prices + instrument details |
| `MOEX_MIN_INTERVAL_SECONDS` | `1.0` | Rate limit between MOEX calls |
| `OKX_ENABLED` | `true` | OKX crypto→USDT candles |
| `HTTP_MAX_ATTEMPTS` | `5` | Retries for outbound HTTP |
| `BACKFILL_ON_STARTUP` | `true` | Kick full backfill after boot delay |
| `BACKFILL_STARTUP_DELAY_SECONDS` | `15` | Wait before startup job |
| `BACKFILL_INTERVAL_HOURS` | `24` | Periodic full backfill |

OKX quote currency defaults to `USDT` (`okx_quote` in settings).

## Maintenance

### Restart / rebuild

```bash
docker compose up --build -d
docker compose logs -f backend
```

### Database migrations

Compose applies migrations automatically. Locally:

```bash
cd backend
alembic upgrade head
alembic revision -m "describe_change"   # after model edits
```

### Market-data jobs

Jobs are in-process threads (survive only while the API process is up). Status and triggers:

| Action | Endpoint |
|---|---|
| Status | `GET /api/jobs/status` |
| FX from oldest op | `POST /api/jobs/backfill/fx` |
| MOEX prices | `POST /api/jobs/backfill/prices` |
| OKX crypto | `POST /api/jobs/backfill/okx` |
| Instrument details | `POST /api/jobs/backfill/instruments` |
| All of the above | `POST /api/jobs/backfill/all` |

Same controls are on **Prices & FX**. Sync design: [docs/sync-architecture.md](docs/sync-architecture.md).

### Disable a provider

Set `CBR_ENABLED=false`, `MOEX_ENABLED=false`, or `OKX_ENABLED=false` and recreate the backend container. Manual prices/FX still work; synced rows with `source=manual` are never overwritten by MOEX/OKX.

### Backup / restore Postgres

```bash
docker compose exec db pg_dump -U capital capital > capital-$(date +%F).sql
docker compose exec -T db psql -U capital capital < capital-YYYY-MM-DD.sql
```

Volume: `pgdata` (see `docker-compose.yml`).

### Common issues

| Symptom | Check |
|---|---|
| Frontend up, API errors | `docker compose ps`, `curl localhost:8000/api/health` |
| Empty FX / prices | Jobs status; CBR/MOEX/OKX enabled; oldest operation date exists |
| Crypto valued at 0 | Leaf crypto currency code matches OKX base (e.g. `BTC`); USDT is treated as 1:1 → USD |
| Capital ignores a parent | Only **leaf** accounts contribute; groups are containers |
| Re-import inserts 0 | Expected when all `source_hash` values already exist |

## Docs

| Doc | Contents |
|---|---|
| [docs/functionality.md](docs/functionality.md) | Product features by screen / domain |
| [docs/sync-architecture.md](docs/sync-architecture.md) | CBR / MOEX / OKX sync & jobs |
| [docs/architecture.md](docs/architecture.md) | Components, ER, formulas, API map |
