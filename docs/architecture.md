# Architecture

Current app: **Vue 3 PWA** (`frontend-vue/`), local-first. Companion docs: [functionality.md](functionality.md) · [sync-architecture.md](sync-architecture.md)

## Components

```mermaid
flowchart LR
  subgraph browser [Browser (PWA)]
    Vue["Vue 3 + Pinia + Konsta"] --> Core["@core shared domain<br/>decimal math · portfolio · capital"]
    Core --> Dexie["Dexie (IndexedDB 'capital-app')"]
    Core --> Crypto["snapshotCrypto (AES-GCM)"]
    Crypto --> Drive["Google Drive appDataFolder"]
    Vue --> Quotes["quotes engine (moex/okx/cbr)"]
  end
  Quotes -->|"/quotes/* dev proxy<br/>or VITE_PROXY_URL"| Proxy["quote-proxy (Node)"]
  Proxy --> Moex["MOEX ISS"]
  Proxy --> Okx["OKX v5"]
  Proxy --> Cbr["cbr.ru"]
```

No database server, no API server: all state is in the browser; Drive holds encrypted snapshots. The legacy FastAPI/Postgres stack (`backend/`, `frontend/`) is kept for reference only — see [Legacy stack](#legacy-stack) below.

## Shared core (`@core`)

`frontend/src` is aliased as `@core` (`frontend-vue/vite.config.ts`, `tsconfig.json`) and holds everything stack-agnostic:

| Module | Role |
|---|---|
| `db/schema.ts`, `db/records.ts` | Dexie schema + record types (single source of truth) |
| `domain/decimal.ts` | decimal.js helpers — **all money math** |
| `domain/ledger.ts`, `portfolio.ts`, `capital.ts` | Replay engine: positions, P&L, XIRR, capital totals |
| `domain/finam.ts` | Finam CSV parsing, ticker aliases, SHA-256 dedup, dividend issuer matching (comma-form comments, НоваБев→BELU) + `orphanDividendRelinks` backfill candidates |
| `domain/balancesCsv.ts` | `date;amount` balance CSV import/export |
| `domain/reportCsv.ts` | Monthly report rows + CSV export: per-month op aggregates (incl. net dividends), carried-forward period values, month/quarter/year grouping + period filter; CSV mirrors the on-screen report table |
| `drive/*` | Google Identity auth, Drive v3 API (resumable uploads) |
| `crypto/snapshotCrypto.ts` | AES-GCM snapshot encryption, key fingerprint |
| `sync/backup.ts`, `restore.ts`, `autoBackup.ts` | Snapshot build/restore (v2 format incl. `goals`, version-gated restore), auto-backup toggle + 5-min visibility throttle, outcome meta for the retry banner |

## Data model (Dexie `capital-app`)

```mermaid
erDiagram
  accounts ||--o{ accounts : parent_of
  accounts ||--o{ operations : has
  accounts ||--o{ balance_snapshots : has
  instruments ||--o{ operations : referenced
  instruments ||--o{ prices : has
  import_batches ||--o{ operations : produced
  accounts {
    string id
    string name
    string kind
    string currency
    bool include_in_capital
    string haircut_pct
    string commission_pct
    string tax_pct
    string formula
    string parent_id
  }
  operations {
    string id
    string account_id
    date op_date
    string type
    string amount
    string source_hash
    string import_batch_id
  }
  prices {
    string instrument_id
    date date
    string price
    string source
  }
```

Stores: `accounts`, `instruments` (unique ticker), `operations`, `import_batches`, `prices`, `fx_rates`, `balance_snapshots`, `goals`, `meta`.

**Goal amounts carry their own currency** (`GoalRecord.currency`, optional — rows created before the field existed read as RUB); `convertGoalAmount` (`@core/domain/goals`) converts at the as-of rate, decimal string in/out (a missing rate converts to zero — entry sites must check `getRate` first and never zero user input). **Goals carry a required broker-account link** (`GoalRecord.account_id`, optional on legacy rows): `goalBaselines` scopes the projection capital to that account's capital component and the dividend forecast to its ops; unresolvable ids fall back to total capital (all accounts).

**Money-as-string invariant:** every amount is a decimal **string** (`"533.00"`); arithmetic goes through `@core/domain/decimal` helpers only — never `Number` math on money. The UI trust boundary enforces it: every free-text money input (operation amounts, trade qty/price, manual price override, manual FX rate) is gated by `isValidDecimal` (`frontend-vue/src/utils/decimal.ts`, sharing the core `STRICT_DEC` grammar), so junk (`"1,5"`, `"abc"`) can never reach storage — it would throw during every replay/valuation read.

**Account kinds:** `broker`, `bank`, `cash`, `crypto`, `steam`, `receivable`, `payable`, `other`. Nesting depth ≤ 1; groups are containers, only leaves value.

**Operation types:** `buy`, `sell`, `deposit`, `withdrawal`, `dividend`, `fee`, `tax`, plus front-end-only corp actions `split` / `spinoff` / `merge` (quantity credited/debited at zero cost, cash untouched; split/spinoff must be positive, merge cancels and may be negative). Amounts are positive gross; sign comes from the type. Replay is request-time (sorted by date/time/seq) — nothing derived is persisted.

**Import batches:** `import_batches` records each CSV import (filename, rows_total/inserted/skipped/failed, errors, `reverted_at`); operations carry `import_batch_id`. Revert (`revertImportBatch`, `@core/db/balances`) deletes only the batch's operations and stamps `reverted_at` — `balance_snapshots` has no batch link, so reverting a balances import never removes snapshots (backend-parity quirk). Vue store actions `revertImport` / `importBalances` (`stores/data.ts`) wrap the core `revertImportBatch` / `importBalancesCsv` and reload the affected tables; `utils/import-batches.ts` derives per-batch linked-row counts and scopes batches to an account chip for the Operations history sheet.

**Orphan-dividend backfill:** finam dividend ops imported before the comma-form issuer fix carry `instrument_id: null` and vanish from the dividends tab/calendar/forecast; `loadAll` (`stores/data.ts`) runs `orphanDividendRelinks` (`@core/domain/finam`) once per boot and relinks such ops to an **existing** instrument with the same ticker (case-insensitive, nothing created, idempotent).

**Ledger stats:** `frontend-vue/src/utils/operation-stats.ts` (display-only, tested) aggregates the filtered ledger rows — count plus net cashflow (deposits/dividends in, every other type out) — converting each row through core `convertAmount` to `ui.displayCurrency`; the ledger segment renders it under the searchbar.

## Frontend layout (`frontend-vue/src`)

| Piece | Contents |
|---|---|
| `router` | `/` capital · `/portfolio` · `/asset/:isin` · `/calendar` · `/goals` · `/operations` · `/settings` |
| `stores` | Pinia: `data` (CRUD over Dexie — incl. `revertImport` / `importBalances` wrapping `@core/db/balances`), `capital`, `portfolio`, `operations`, `calendar`, `prices`, `ui` |
| `pages` | Capital, Portfolio (Обзор/Дивиденды/Отчёт tabs — local state), Asset, Calendar, Goals, Operations, Settings |
| `quotes` | `engine.ts` (routing), `moex.ts`, `okx.ts`, `cbr.ts`, `backfill.ts` (historical price backfill), `fxArchive.ts` (CBR FX history archive), `dividends.ts`, `sectors.ts`, `instruments.ts`, `proxy.ts` |
| `i18n` | ru / en locale files — **every user-facing string** goes through `t()` |
| `demo` | Dev-only demo dataset (`testData.ts`) — synthetic tickers, all ids `test-`-prefixed; id-scoped `loadTestData`/`clearTestData` over Dexie (Settings → Advanced), numbers pinned by `__tests__/testData.test.ts` |
| `app/BootGate.vue` | Boot sequence: Drive sign-in card when signed out — «Войти через Google» or «Продолжить без Drive» (local-only, no backup). The skip choice persists (Dexie meta `driveSkipped`): later boots go straight into local mode while the local DB has data, under an amber «Локальный режим» banner (no backup created; Drive still connectable from Settings); an empty DB always shows the sign-in card. Then load all data → `autoRefreshOnBoot()` (quotes + CBR rates + price history backfill + CBR FX history archive) |

View-state URL sync: Capital (`?range=`), Portfolio (`?tab=`, `?sort=`, `?broker=`, `?sold=1`) and Operations (`?segment=`, `?account=`, `?type=`, `?year=`) mirror view state into the query string via `router.replace` (no history entries); params are validated against known values on load and defaults are omitted, so views are bookmarkable. Helpers: `utils/view-query.ts` (`qStr`, `mergeQuery`), pinned by `__tests__/view-query.test.ts`.

Styling: Konsta components + Tailwind utility classes; accent blue-600; fixed bottom tabbar (~5rem + safe-area inset, icon + micro-label per tab); bottom sheets for editors (focus moves to the panel on open, Tab is trapped, `aria-labelledby` points at the title, focus restores to the trigger on close); active filters render as removable chips through the shared `components/ActiveFilterChip.vue` (Operations + Portfolio filter sheets); AsOfBar is a plain chrome-less control row (non-sticky — Konsta's navbar can't host the wide right slot without colliding with the centered iOS title); `window.confirm` for destructive actions.

PWA chrome sync (`useUiStore`): `document.documentElement.lang` follows the locale (set at boot and on every switch), and the `theme-color` meta follows the resolved dark mode (`#000000` dark / `#ffffff` light — Konsta paints `html` black in dark mode), so browser/PWA chrome matches the canvas. `index.html` ships `viewport-fit=cover` without `user-scalable=no` (pinch-zoom is a deliberate a11y choice).

Desktop sidebar (App.vue `<aside class="sidebar">`, ≥768px): the burger button toggles `ui.sidebarCollapsed` (persistedRef, default false). Collapsed, `.sidebar-collapsed` animates the rail width to 4.5rem over 200ms (unlayered width beats `md:w-60`): brand hides, link labels stay in the DOM and fade via `.sidebar-label` opacity — each link is `overflow: hidden`, so the invisible label is clipped and the 20px glyph lands exactly centered (4.5rem = nav `px-3` + link `px` + icon; no per-state padding overrides). `.sidebar-top` reproduces the original brand-row padding (`1.5rem 1.25rem 1rem` = `px-5 pb-4 pt-6`) as a flex row holding brand + burger, its padding transitioning alongside. Tooltips via each link's `title`; the global `prefers-reduced-motion` block flattens the animation. The aside is `hidden md:flex`, so the control never appears on mobile.

Full-screen content width («На весь экран», Settings → Appearance, desktop-only): `main.full-width` drops the 46rem column cap (style.css, ≥768px), and at ≥1024px screens reflow: portfolio stat cards 4-up (`.stats-grid`), chart cards pair side-by-side (`.chart-row` wrappers on Capital history+pie, Portfolio dividends charts and summary+pie, Asset price+position), positions become aligned columns (`.pos-grid`: ticker / qty / price / weight / value+P/L, with `.pos-head` header and `.pos-col` cells shown only in full-screen, compact subline `.pos-sub` hidden), calendar month cards two-up (`.cal-months-grid`), goal cards two-up (`.goals-list`). Settings stays capped at 46rem (`div.settings-root` exception) — settings rows are unreadable full-width. Between 768–1024px the column merely widens; phone layouts are untouched (the `.full-width` class exists on mobile too, so every rule is media-gated).

## Quote routing

`routeTickers` (engine.ts) splits instrument tickers:

| Family | Rule | Source |
|---|---|---|
| Crypto | ticker contains `-` (`BTC-USDT`) | OKX v5 |
| FX / metals | uppercase ticker ends with `_TOM` (`GLDRUB_TOM`) | MOEX currency SELT, board **CETS** |
| Stocks / ETFs | everything else | MOEX stock board **TQBR** |

Both MOEX boards use the same marketdata columns (`SECID,LAST,LCLOSEPRICE,LASTCHANGEPRCNT`); CETS omits `LCLOSEPRICE`, so those quotes fall back to `LAST`. Fetches retry up to 3 attempts (750 ms backoff, no retry on 4xx) because MOEX edges stall intermittently. All traffic goes through `/quotes/*` (dev proxy) or `VITE_PROXY_URL` (production).

**Instrument metadata** bypasses price routing: `quotes/instruments.ts` fetches the cached TQBR board listing (autocomplete index) and per-security ISS description cards (name/ISIN/type enrichment) through the same proxy; `data.ts` `enrichInstrument()` merges cards into instrument records gated on `moex_updated_at`. Details and TTLs in [sync-architecture.md](sync-architecture.md).

## Calculation formulas

### Average cost / realized

- **Buy:** `qty += q`, `cost += amount`, `cash -= amount`
- **Sell:** `avg = cost/qty`, `realized += amount - avg*q`, reduce qty/cost, `cash += amount`

### Time-weighted return (chart & risk)

`buildValueHistory` emits per day: `value` (Σ securities market value in the reporting currency, cash excluded) and `flow` (net buy/sell cash that day — buys +, sells −, FX-converted at the op date; only tickers with a price row ≤ as-of contribute, so a flow never appears without a matching value contribution). `twrIndex` chain-links daily returns `R_d = (V_d − F_d)/V_{d−1} − 1` into an index-100 series: a buy/sell no longer masquerades as investment return. A full liquidation keeps the realized gain (sell proceeds make `V − F` positive); days with an empty book hold flat and re-base at the next value. Deposits/withdrawals/dividends/fees never enter the securities-only series, so they don't affect TWR. The value chart, `buildRiskMetrics` and the IMOEX gap all consume this series.

`buildProfitHistory` (profit-over-time chart) is a different series: it consumes the full `replaySeries` walk (every op type, including corporate actions) and reports per date `profit = (MV + cash) − netDeposits`, where deposits/withdrawals are converted at the op date (sumOpsConverted convention) and cash/MV at the output date — so the final point equals the «Прибыль» stat card at as-of by design (over-sold lots count with signed quantity, matching `buildPositions` mvTotal, unlike `buildValueHistory`). Dates = op dates ∪ price dates ∪ as-of; leading all-zero points are trimmed. Percent mode (display-level) divides by that day's net deposits; zero base → the UI shows a note instead of a chart.

### Broker identity

```
equity = market_value + cash        # cash comes from deposit/withdrawal/buy/sell ops
identity = equity - (deposits - withdrawals) - dividends - fees_signed - realized - unrealized
```

Identity ≈ 0 when prices cover all open lots. Finam CSV carries **no balances** — free cash is only as accurate as the ledger's deposit operations.

### Capital

Per leaf with `include_in_capital`: broker → live ledger equity; `formula` set → evaluate; else → latest `balance_snapshots` ≤ as-of. Then `haircut_pct`, payables negative, crypto via OKX `COIN-USDT` + FX → reporting currency.

**History replay:** `replaySeries` (`@core/domain/ledger.ts`) walks the sorted operation list once and snapshots `cash` + deep-copied position lots at each requested date (same transitions as `replay()`, no per-date re-sort). `buildCapitalHistory` consumes it for broker leaf accounts, forward-fills non-broker balances and steps only on balance/broker event days (the Vue Capital chart opts into `everyDay` — recompute every spine day so price/FX movement shows on the chart line; the parity port keeps the stepwise default); `buildAccountSeries` (`analytics.ts`) uses the same helper for the value/TWR timeline. Both advance per-instrument price cursors over ascending price rows instead of rescanning all prices per date. Golden read-model fixtures stay byte-identical. The window is only as old as the earliest price row — `quotes/backfill.ts` fills it on boot with daily closes (MOEX ISS history / OKX 1D candles) for every uncovered instrument, so history deltas and the hero range delta reflect real price movement instead of a cash-only base; the CBR FX history archive (`quotes/fxArchive.ts`) fills past rate dates the same way — row-gated, proxy-only — so non-RUB legs convert on every chart day instead of collapsing to zero (see [sync-architecture.md](sync-architecture.md)).

### FX precedence

Latest `manual` ≤ D, else latest `cbr` ≤ D. Past CBR dates are filled by the FX history archive (`quotes/fxArchive.ts`) — block-dated `cbr` rows — so `getRate` resolves for every chart day in the cached window; when no row covers D, the latest known row wins (client-side fallback — charts and reports convert at the best available rate instead of collapsing to zero; null only when the currency has no rows at all).

## Known limits

- Single user, no auth (Drive sign-in only for backups)
- Broker free cash depends on ledger deposits; broker accounts ignore balance snapshots
- Account-currency dropdown has no coin options (no BTC-denominated account yet)
- No live broker API integrations — Finam CSV + manual entry only

## Legacy stack

`backend/` (FastAPI, SQLAlchemy 2, Alembic, PostgreSQL 16, job-manager scheduler, Russian Trusted CA certs in `backend/certs/`) and `frontend/` (React 18 + Redux + MUI). The Python service layer remains the reference implementation for listing resolution and backfill semantics; `docs/sync-architecture.md` § Legacy describes its jobs.