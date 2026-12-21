# Capital (FinanceFury)

Single-user personal capital tracker. Finam CSV / manual operations feed a broker ledger; MOEX, OKX and CBR quotes are fetched **client-side**; all data lives locally in the browser (IndexedDB/Dexie) with optional end-to-end-encrypted Google Drive backups. No server-side database, no broker API integrations.

**Current app: `frontend-vue/`** — a Vue 3 PWA (Konsta UI + Tailwind). `frontend/` (React) and `backend/` (FastAPI/Postgres) are kept as a **legacy mirror**; `frontend/src` is still shared with the Vue app via the `@core` alias.

## Stack

| Layer | Tech |
|---|---|
| App | Vue 3, Pinia stores, vue-router, Konsta UI, Tailwind, vue-i18n (ru/en) |
| Shared core | `frontend/src` (`@core`): Dexie schema, domain math (decimal.js), Drive sync, snapshot crypto |
| Storage | IndexedDB via Dexie (`capital-app` database), Google Drive `appDataFolder` |
| Market data | MOEX ISS (TQBR stocks, CETS `_TOM` FX/metals), OKX v5, CBR — through the quote proxy |
| Proxy | `quote-proxy/` — dependency-free Node passthrough (fixes MOEX TLS) |

## Quick start (Vue PWA)

```bash
cd frontend-vue
npm install
npm run dev        # http://localhost:5174
```

Dev environment lives in `frontend-vue/.env.local` (gitignored):

| Variable | Dev value | Purpose |
|---|---|---|
| `VITE_GOOGLE_CLIENT_ID` | (OAuth client) | Drive backup sign-in |
| `VITE_GOOGLE_CLIENT_SECRET` | (OAuth secret) | Drive backup sign-in |
| `VITE_SKIP_DRIVE=0` | `0` | `1` disables Drive entirely (dev builds only) |
| `VITE_PROXY_URL=/quotes` | `/quotes` | Same-origin quote routes via the vite dev proxy (`vite.config.ts` → `/quotes/moex\|okx\|cbr`) |
| `VITE_PROXY_DISABLED=` | (unset) | `1` forces direct quote fetches even when a proxy URL is configured — the proxy is optional; direct fetch works where the device trusts the Russian Trusted Root CA |

Dev/testing origin is **port 5174** (registered in the Google OAuth client).

Production builds need an **absolute** `VITE_PROXY_URL` pointing at a deployed `quote-proxy` (see `render.yaml` + the Deployed demo section below). A **runtime URL** (Settings → Advanced «Прокси для котировок», persisted in Dexie meta `quoteProxyUrl`) wins over this env var — a deployed PWA can point at any proxy without a rebuild; empty there falls back to the build-time value. A **runtime disable switch** (Settings → Advanced «Отключить прокси», Dexie meta `quoteProxyDisabled`) and `VITE_PROXY_DISABLED=1` both force direct fetches over every source (degraded banner suppressed) — use either when the device trusts the MOEX certificate chain.

### Checks

```bash
cd frontend-vue
npx vue-tsc --noEmit    # typecheck
npx vitest run          # unit tests (pure parsers, routing, retry policy)
```

## Deployed demo (GitHub Pages)

Live build: **https://latropagency.github.io/FinanceFury/** — the same client-only app served under base path `/FinanceFury/`. Data lives in the visitor's browser (IndexedDB) and their own Drive; nothing is stored server-side, so it's a demo of the app, not a shared instance.

Deploys are GitHub Actions workflows (`build_type: workflow` — Pages serves the uploaded build artifact, not a static branch checkout):

| Workflow | Trigger | Google OAuth credentials |
|---|---|---|
| `.github/workflows/deploy-dev.yml` | push to `dev` touching `frontend-vue/**` (or manual `workflow_dispatch`) | `dev` environment vars/secrets (Settings → Environments → dev) |
| `.github/workflows/deploy.yml` | push to `main` touching `frontend-vue/**` (or manual) | repo-level vars/secrets (client ID: variable, falling back to secret) |

Both share the `pages` concurrency group — deploys never race, last push wins. Each run gates on `npm test -- --run`, builds, and uploads `frontend-vue/dist` as the Pages artifact. **Gotcha:** the paths filter is `frontend-vue/**` only — a `dev` push touching just the shared core (`frontend/src/**`) does *not* redeploy the demo; touch a `frontend-vue/` file or dispatch manually. Docs-only pushes never deploy.

Build-time env (baked into the bundle):

| Variable | Source | Notes |
|---|---|---|
| `VITE_BASE_PATH` | workflow | `/FinanceFury/` — routes and assets live under that prefix |
| `VITE_GOOGLE_CLIENT_ID` / `VITE_GOOGLE_CLIENT_SECRET` | CI vars/secrets per channel | Drive sign-in only works on origins authorized in the OAuth client |
| `VITE_PROXY_URL` | repo variable | Absolute URL of the deployed `quote-proxy` (Render `capital-quote-proxy`, see `render.yaml`). **Currently unset** → direct fetches: OKX/CBR work (they echo CORS), but MOEX fails where the browser doesn't trust the Russian Trusted Root CA. Set the variable and redeploy to enable MOEX on the demo |

The app registers a service worker (`registerType: autoUpdate`), so the deployed site picks up new builds on the next visit. `.github/workflows/keep-warm.yml` pings the proxy every 10 minutes to absorb Render free-tier cold starts (~50s) — no-op while `VITE_PROXY_URL` is unset (its scheduled runs are skipped).

## What you can do

- **Capital** (`/`, home) — total capital as-of date, by-kind breakdown, history
- **Portfolio** (`/portfolio`) — broker equity, positions, free cash, daily movers, risk & diversification analytics
- **Calendar** (`/calendar`) — dividend calendar derived from your own dividend operations
- **Goals** (`/goals`) — savings goals + 3-scenario projection
- **Operations** (`/operations`) — ledger with Finam CSV import (SHA-256 dedup), manual ops, multiselect batch delete
- **Settings** (`/settings`) — accounts, balances CSV import, Drive backup/restore with size stats, recovery key, balances export

Details: [docs/functionality.md](docs/functionality.md).

## Data & sync

- Everything is stored in IndexedDB; nothing is pushed to brokers or a database server.
- Prices/FX refresh automatically on boot (15-minute throttle, stamped only on success) — manual price entry is only an escape hatch for instruments no auto source covers.
- Drive backups are AES-GCM encrypted snapshots (`capital-<timestamp>.enc`) in the app's private Drive folder; the encryption key never leaves the device.

Details: [docs/sync-architecture.md](docs/sync-architecture.md).

## Repository layout

| Path | Role |
|---|---|
| `frontend-vue/` | **Current app** (Vue PWA) |
| `frontend/src/` | Shared core (`@core`): db schema, domain math, drive/sync, snapshot crypto — plus the legacy React app |
| `quote-proxy/` | MOEX/OKX/CBR passthrough proxy (TLS workaround + caching) |
| `.github/workflows/` | CI: Pages deploy (dev/main channels) + proxy keep-warm ping |
| `backend/` | Legacy FastAPI/Postgres API (not required by the PWA) |
| `docs/` | Architecture, functionality, sync docs |

## Docs

| Doc | Contents |
|---|---|
| [docs/functionality.md](docs/functionality.md) | Product features per screen/domain |
| [docs/sync-architecture.md](docs/sync-architecture.md) | Quote fetching, Drive backup/restore |
| [docs/architecture.md](docs/architecture.md) | Components, data model, formulas |
| [AGENTS.md](AGENTS.md) | Project rules & conventions for contributors/agents |