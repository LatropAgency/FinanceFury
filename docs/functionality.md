# Functionality

Single-user personal capital tracker: broker ledger (Finam CSV + manual), outside balances, dividend calendar derived from your own data, goals, and analytics — valued as of a chosen date. UI language: Russian / English (settings).

## Product requirements

Binding constraints (see also `AGENTS.md` §1); any change must either satisfy them or update this doc deliberately:

| Requirement | Explanation |
|---|---|
| **No broker API integrations** | Broker data enters only via Finam CSV export (SHA-256 dedup) or manual entry. No live positions, no credentials, no broker-hosted state. |
| **Zero-effort pricing** | The user must never have to type a price. Boot auto-refresh covers every instrument with an auto source (MOEX/OKX) and CBR daily FX rates, and a head+tail coverage-gated history backfill fills daily closes for the whole capital window (MOEX ISS history / OKX 1D candles, silent, no UI) so history deltas reflect real price movement, and a CBR FX history archive converts non-RUB holdings on every chart day (silent, proxy-gated, one-time fill); the manual price card is an escape hatch shown only when no *usable* auto quote exists (missing, manual-only, or stale > 7 days). Last-refresh failures (quotes + CBR + backfill + FX archive) surface in a global amber banner on every screen except Portfolio, which shows the same detail inline; two more status banners sit beside it — **degraded** (MOEX targets exist but no proxy is configured, links to Settings) and **stale** (newest price row older than today — Capital screen only, where the as-of date matters). The `online` event re-runs whichever refresh last errored. Backup failures get their own amber banner with a Retry button — shown on every screen including Portfolio, hidden while Drive is signed out. |
| **Dividends from own history** | The dividend calendar/forecast is derived from the user's own dividend operations. Announced-share-dividend feeds are out of scope by design. |
| **Local-first** | All data lives in IndexedDB; no server database, no account on any server. Google Drive holds only end-to-end-encrypted snapshots — the key never leaves the device. |
| **Money correctness** | Amounts are decimal strings; all arithmetic via `@core/domain/decimal`. Nothing derived is persisted — positions/P&L are replayed from the ledger on every read, so edits/deletes stay consistent. |
| **Phased parity** | Feature parity with Snowball Income is delivered in phases; the Vue PWA leads, the React mirror trails. |

## Screens

Bottom tabbar (icon + micro-label under each icon): **Портфель · Календарь · Цели · Операции · Настройки**; **Капитал** is the home screen (`/`). On desktop (≥768px) a left sidebar replaces the tabbar: the burger button beside the brand collapses it to a 4.5rem icon rail with a 200ms width animation (labels fade out, hover tooltips from the tab names, state persisted in `ui.sidebarCollapsed`, default expanded). Mobile is unchanged (sidebar hidden, bottom tabbar only).

Cross-cutting mobile/a11y behaviour: every tap target is ≥44px (segmented controls, DatePicker month arrows and day cells, the AsOfBar «Сегодня» button, Asset back button); pinch-zoom is enabled (`viewport` meta ships without `user-scalable=no`); keyboard navigation shows a 2px `#0a84ff` ring on the focused control (`:focus-visible`, invisible for pointer taps); the Asset back button falls back to `/portfolio` when there is no in-app history to go back to (deep links); every route navigation starts at the top of the page (a tap near the bottom of the long position list no longer leaves the short Asset page scrolled to its end — back/forward still restores the saved scroll position); custom-range date inputs carry a locale-aware placeholder (`picker.datePlaceholder`: «дд.мм.гггг» / «dd.mm.yyyy»). Bottom sheets move focus to the panel on open (Tab is trapped inside, `aria-labelledby` points at the sheet title) and restore focus to the trigger on close; list rows that open a detail view are keyboard-operable (`role="button"`, Enter/Space); empty screens carry a short explanation plus, where useful, a CTA (e.g. the Operations empty state links to Settings).

### Capital (`/`)

- Net-worth hero with a 650 ms count-up animation (honors `prefers-reduced-motion`); the animation starts from the total shown on the previous visit (stored in `localStorage`), so an unchanged total renders instantly instead of replaying on every open, while a changed total animates the delta. The range-delta pill (over the selected history range) is suppressed when the base ≤ 0 — same rule as the KPI deltas below — and hidden entirely on the «Всё» range (all-time % against the near-empty first point is meaningless; all-time performance lives in the Portfolio risk section)
- Day/month KPI deltas — month delta only when history spans > 31 days; percent deltas suppressed when the base ≤ 0
- History is priced across the full window: daily closes for every valued instrument are auto-backfilled at boot (MOEX ISS history / OKX 1D candles, coverage-gated and silent), so the range delta and chart measure real price movement from the first operation instead of a cash-only base; the chart line recomputes every day (`everyDay`) so price/FX movement shows between events, and non-RUB holdings convert on every chart day from the CBR FX history archive (`quotes/fxArchive.ts` — proxy-gated, silent); without a proxy the archive never loads and conversions fall back to the latest known rate (`getRate` uncovered-date fallback), so charts still show values instead of zeros — see [sync-architecture.md](sync-architecture.md)
- Capital-structure pie (7-color palette, donut 48–70% radius)
- Range segments 1м/3м/6м/1г/2г/5г/всё/свой period; custom range = two date pickers. The selected range is mirrored into the URL (`?range=…`, omitted on the 1м default) so views are bookmarkable — written via `router.replace`, never pushed

### Portfolio (`/portfolio`)

Section tabs: **Обзор · Дивиденды · Отчёт** — the active tab is mirrored into the URL (`?tab=…`, omitted on Обзор).

**Обзор**
- Stat cards: market value, profit, passive income %, XIRR — XIRR is only defined for a single-broker scope, so with all brokers in view it shows «—» with the hint «Считается по каждому брокеру»; summary rows (equity, free cash «Средства на счетах» — ledger-derived, unrealized/realized P&L, dividends). **Profit** = current value − net deposits: `(market value + cash) − (deposits − withdrawals)` over the broker scope — cash on balance counts, dividends/fees/taxes affect the value but never the deposit base; pinned by `portfolio.profit.test.ts`
- **«Фильтры · n»** trigger → bottom sheet: broker chips (the group appears only when 2+ broker accounts exist), sort chips, «Показывать проданные» toggle, «Сбросить». Active filters (broker / sort≠market value / sold) show as removable chips under the toolbar. Everything is mirrored into the URL: `?broker=`, `?sort=`, `?sold=1`. The display-currency control stays in the toolbar — it is a global setting, not a view filter
- Positions table (sorting and «показывать проданные» live in the filter sheet above); div yield 2 dp, weight 1 dp (weight = share of the scoped portfolio — all brokers or the selected broker, not per-account); currency segmented control (RUB/USD always offered, plus every account currency and the current pick — switching away never hides the way back)
- Allocation pies: ticker / account / type / sector / country / currency — a mode is offered only when it yields ≥ 2 slices (ticker always); «По вложениям» toggle switches the pie basis between market value and invested amount (position cost; accounts use remaining cost)
- Value dynamics chart vs IMOEX (dashed benchmark): both series are time-weighted index-100 (TWR) — daily returns chain-linked net of that day's buy/sell cash flow, so a trade no longer shows up as a fake jump; headline «Опережает/Отстаёт от IMOEX на Y п.п.» over the selected range: gap = |portfolio TWR − benchmark TWR| in percentage points (no money amount — under TWR a RUB difference is meaningless)
- Profit over time chart (`buildProfitHistory`, `analytics.ts`): line of profit = (market value + cash) − net deposits at each date (op dates ∪ price dates ∪ as-of, full history, range-filtered like the value chart); the final point equals the **Profit** stat card at as-of, pinned by tests — over-sold lots count with signed quantity for card parity. Segmented toggle **Σ / %** (Σ carries «Сумма»/"Sum" as its accessible name; the word is no longer shown): percent mode divides by that day's net deposits; when no deposit operations exist the base is zero and the percent view shows an explicit «Нет учтённых пополнений» note instead of an empty canvas
- Daily movers: top-10 gainers/losers from the live quote fetch (% change)
- Risk & diversification, on the TWR series (price return of the securities book; dividends are cash, excluded — IMOEX is also a price index, so alpha stays comparable): return, alpha vs IMOEX, volatility (252 trading days, needs ≥ 3 points), Sharpe (risk-free = 0), max drawdown
- Quick-add: buy / sell / dividend / deposit / withdrawal; amber «Нет цены для: …» banner — each missing ticker is a link to its Asset page, where the manual-price escape hatch lives. With no broker accounts at all, the page shows an empty state pointing to Settings / Finam import

**Дивиденды**
- Dividends received per month (last 12 months with data; display currency, tax-mode aware). Year dropdown («Все время» + years with dividends, hidden when only one year exists) scopes the monthly chart, the totals line («Получено: … · в среднем … в месяц») and the by-ticker list below
- Dividends by ticker: top-8 payers for the scoped period with amount and share of the period total (Snowball list parity)
- Dividend forecast: top-8 upcoming + by-month chart; passive-income donut (forecast share per asset, top-8 + «другое») and forecast-yield bars (forecast ÷ market value × 100); 5-dot reliability rating = `round(5 × (0.6·coverage + 0.4·trend))`, too little history → 2 dots

**Отчёт**
- Monthly report table (Snowball parity): rows = period-end value, period-start value, change, realized P&L, dividends, taxes, fees, buys, sells, deal count, deposits, withdrawals; columns = periods. Grouping **По месяцам / По кварталам / По годам** (quarter/year buckets sum flows, take first start / last end); period filter **Всё / 1 год / 3 года / С начала года**. Change & realized tinted red/green by sign; period label column sticky; empty rows → inline hint. On narrow screens the grouping/period/export controls stack vertically; a right-edge fade over the table signals further columns behind the horizontal scroll
- «Отчёт CSV» export mirrors the table exactly (grouping + period applied); filename follows grouping (`monthly_report.csv` / `quarterly_report.csv` / `yearly_report.csv`); utf-8-sig, `;` delimiter; amounts in the reporting currency via cached FX only

### Asset (`/asset/:isin`)

- ISIN-first lookup with ticker fallback; position, dividend yield vs remaining cost (2 dp)
- The quote price line is shown in the **display currency**: price rows carry no currency column (MOEX=RUB, OKX=USDT≈USD), so it is converted at the CBR rate as of the current as-of date — the same basis as the portfolio builder (`utils/quoteDisplay.ts`); manual overrides are typed against the display-currency placeholder and pass through unchanged
- Inline country editor (manual tag); sector auto-fetched from the MOEX ISS security card (12 sector indices), cached in `meta` without TTL
- Instrument details (name, ISIN, type, reg number, face value, listing level) auto-fill from the MOEX ISS description card when the record is stale (`moex_updated_at` null or > 30 days old) — background, never blocks the UI, retried on the next visit if the fetch fails; this is what makes an ISIN deep link resolve for a ticker entered without one. Header shows a tinted-initials ticker avatar (same on Portfolio position rows)
- Manual price form appears **only** when no usable auto quote exists: missing, manual-only, or older than 7 days (`QUOTE_STALE_MS`)
- Quick-add: buy / sell / dividend

### Calendar (`/calendar`)

- Tax mode: net / gross
- Year chips when more than one year of data exists
- Received vs planned cards; events grouped by month with monthly totals, newest month and newest event first
- Event kinds: **dividends** (derived from the user's own dividend operations), **coupons / amortizations / redemptions** (MOEX ISS bondization — 10 s timeout, same-day cache in `meta`)

### Goals (`/goals`)

- Goal types: capital / dividends; sorted by nearest target date, then creation; a goal past its target date gets an amber «Просрочен» chip and amber date on its card
- **Broker-account association is required** (`GoalRecord.account_id`): the editor has a mandatory account picker (save is blocked without it; new goals and legacy rows preselect the first broker; with no broker accounts the row explains to add one first). Projection baselines are scoped to that account via `goalBaselines` (`@core/domain/goals`): capital = the account's capital component, dividend forecast = that account's ops only (`buildDividendForecast` per-account scope). Legacy rows without `account_id`, or ids that no longer resolve (deleted/group/excluded accounts), fall back to total net worth and all accounts; the card shows the account name when set
- Per-goal currency (`GoalRecord.currency`; rows saved before the field existed read as RUB): the editor's picker defaults to the display currency for new goals, and switching currency converts the entered amount/top-up via CBR rates — a missing rate refuses the switch, never zeroes input; every read-out (card amount, projection top-up, dashed target line, on-track) converts goal → display currency at the as-of rate; stored amounts are never rewritten. Entry fields normalize to money precision (2 dp): stored full-precision divisions and exponent notation («0E+4») read as clean decimals («1442.11», «0»), and currency-switch conversions round the same way
- 3-scenario projection: **topup** (green) / **flat** (grey) / **reinvest** (blue), amber dashed target line; on-track indicator. When the target date has arrived or passed (months-to-target = 0) the projection collapses to a single point, so the chart is replaced by a short note instead
- Projection math: income scales with capital — `income(cap) = annualForecast × cap / C₀`, spread evenly (annual ÷ 12)
- Goals are included in Drive snapshots from snapshot version 2 on (amounts stay decimal strings); restoring an older v1 copy leaves local goals untouched instead of wiping them

### Operations (`/operations`)

- Floating «+» button above the tabbar opens the new-operation sheet (moved from the Capital screen); hidden while multiselect is active — its action bar occupies the same strip
- Segments: ledger / income / realized; page size 60 with infinite scroll (IntersectionObserver)
- Search (ticker / name / account / comment) + **«Фильтры · n»** trigger → bottom sheet: account / type («Все типы» + 10 types) / year («Все годы» + years present in the account scope) chip groups, «Сбросить». Active filters show as removable chips under the action bar. The segment and filters are mirrored into the URL (`?segment=`, `?account=`, `?type=`, `?year=` — defaults omitted) so views are bookmarkable; income grouped by month, fees under a separate «_fees» key
- Ledger rows created by hand (`source === "manual"`, i.e. not from a Finam CSV) carry a small hand icon with tooltip/aria-label «Добавлено вручную»; imported rows show nothing
- **Stats line** under the searchbar (ledger only): «Операций: N» + net cashflow — deposits and dividends are inflows, every other type is an outflow — computed over exactly the currently filtered rows (account/type/year/search/import-batch filters all apply). Each row is converted to the display currency via core `convertAmount` (rate as of the op date, latest-known fallback; a currency with no rates at all counts as 0). Net is green ≥0 / red <0 with a `+` sign; masked («•••••») while «Скрыть суммы» is on.
- **Multiselect batch delete**: «Выбрать» → row checkboxes → «Выбрать все» (all filtered rows) → «Удалить» with count confirm; selection clears on filter/segment change
- **Finam CSV import** (sheet lists broker accounts):
  - Click an account → file picker, **or drag & drop the CSV onto the account row** (row highlights on dragover; non-CSV files are rejected with an inline error)
  - SHA-256 dedup: hash of the normalized row parts + occurrence index, checked against the account's stored `source_hash` values; comment-derived dividend rows are additionally checked against the pre-fix empty-ticker hash variant, so re-importing a legacy export never duplicates rows
  - Ticker aliases (`GOLDRUB_TOM` → `GLDRUB_TOM`); dividend issuer parsed from comments — comma-form issuer names («Дивиденды по Сбербанк**,** АО, 003, RU…») are matched comma-stripped, and НоваБев Групп maps to BELU; re-entry guard prevents double-import races
  - **Orphan-dividend backfill** (at boot): finam dividend rows imported before the comma-form fix carry no `instrument_id` and vanish from the dividends tab/calendar/forecast; `orphanDividendRelinks` re-parses their comments and links them to an **existing** instrument with the same ticker (nothing is created, case-insensitive match, idempotent)
  - Result banner: inserted / skipped / failed counts; an `ImportBatch` record stores rows_total / inserted / skipped / failed / errors
- **Import history** («История» button beside «Выбрать» / «Импорт из Finam»): bottom sheet scoped to the selected account chip (all batches under «Все счета»), newest first. Each row shows filename, import timestamp, inserted/skipped/failed stats, a status badge («Активен» / «Отменён») and «Строк в учёте» — how many ledger rows still carry that batch's `import_batch_id`. «Показать строки» narrows the ledger to exactly those rows (banner with «Сбросить»; clears any multiselect selection); «Отменить» confirms via `window.confirm` and deletes only the batch's rows through core `revertImportBatch` (stamps `reverted_at`; balance snapshots are untouched — core quirk). Batches with 0 linked rows (balances imports) or already reverted have both actions disabled; deleting an account cascades its batches away and a stale batch filter clears itself. Empty state: «Импортов пока нет».

### Settings (`/settings`)

- **Data**: accounts CRUD sheet (8 kinds; currencies RUB/USD/EUR/PLN/BYN); broker accounts also store optional `commission_pct` («Комиссия брокера, %») and `tax_pct` («Налог на дивиденды, %») as decimal strings — informational for now, no calculations consume them yet; delete only root accounts, with confirm; balances CSV import per account (dedupe by date; each import records an `ImportBatch`, so it appears in Operations history with 0 linked rows and Show/Revert disabled), export sorted by date, blank template download
- **Prices & FX**: CBR sync button (rates also auto-sync at boot under the 15 min throttle); manual rate inputs for currencies missing an auto rate; manual rate list with delete (manual rows are never overwritten by sync)
- **Sync**: Drive sign-in/out; «Последняя копия» row (timestamp of the last successful backup from `meta.lastBackupAt`, «Ещё не создавалась» when none) with a health dot — green when a copy is ≤ 24 h old and nothing failed, amber when stale/failed/never, gray when Drive is signed out; «Сделать копию»; auto-backup switch (default on — 30 min interval + best-effort backup on tab hide; both triggers skip while signed out); encrypted local `.enc` export; snapshot history (collapsed by default): «Копии в Drive: N · total size» summary, rows highlight on hover, copies grouped by creation day (per-day count + size header), tap a copy → detail sheet (created date, size, per-collection counts diff vs the current local DB — the Goals row appears only for v2 copies, since v1 copies carry no goals count and restoring one never touches local goals), restore (confirm → reload) and delete. Backup failures surface in an app-wide amber banner with a Retry button (every screen including Portfolio; hidden while signed out; the outcome meta is re-read whenever the document becomes visible again)
- **Advanced** (collapsed): **quote proxy URL** — input + Save, persisted to `meta.quoteProxyUrl`, applied to quotes immediately (reactive); status line shows the effective base («Активен: …»), «Прокси отключён — запросы идут напрямую» when the disable switch is on, or «Прокси не задан»; **«Отключить прокси» switch** — persists to `meta.quoteProxyDisabled`, forces direct fetches for all quote sources over any configured URL (same effect as build-time `VITE_PROXY_DISABLED=1`), degraded banner suppressed; invalid non-empty input surfaces an inline error instead of silently falling back; empty saves fall back to the build-time `VITE_PROXY_URL`; recovery key export/import; legacy backend migration (URL + API key); **test data** — demo dataset with synthetic tickers (ids prefixed `test-`) exercising every screen with hand-computed numbers (partial sells, sold-out positions, split/spinoff/merge, net dividends, missing price, USD broker FX, crypto via USDT, payable haircut, formula account, goals); «Загрузить»/«Очистить» (clear confirms) — strictly id-scoped, real records untouched; **dev mode only** (`import.meta.env.DEV` — the row is hidden and the loader is a dynamic import, so production builds never fetch it)
- **Appearance**: theme system/light/dark; locale ru/en; display currency; «Ширина контента» content width — fixed (centered 46rem column) or «На весь экран» (full width; desktop-only — the row is hidden on mobile viewports <768px, since the 46rem cap in style.css only applies ≥768px). In full-screen mode at ≥1024px screens reflow to use the width: portfolio stat cards 4-up, chart cards pair side-by-side (capital history+pie, portfolio dividends charts, portfolio summary+pie, asset price+position), portfolio positions become aligned columns (ticker / quantity / price / weight / market value with P/L, with a header row), calendar month cards and goal cards flow two-up; Settings always stays a centered 46rem column (rows are unreadable full-width). Between 768–1024px the column merely widens; phone layouts are unchanged; «Скрыть суммы» privacy switch (masks every amount app-wide with `•••••`, persisted in localStorage `ui.hideAmounts`; percentages/yields stay visible; chart axis and tooltip numbers are masked too)
- **About**: app version

## Data entry model

| You enter | System provides |
|---|---|
| Finam CSV / manual operations | MOEX quotes (TQBR stocks, CETS `_TOM`), auto-refreshed at boot |
| Account definitions, balances CSV | OKX `COIN-USDT` quotes for crypto |
| Manual price / FX overrides | CBR daily FX rates (auto-synced at boot + manual button) |
| Goals, country tags | Dividend forecast derived from dividend ops; ISS bond schedules for bonds |

Nothing is fetched from brokers; no server database. See [sync-architecture.md](sync-architecture.md).

Free-text money inputs (operation amounts and trade qty/price, manual price overrides, manual FX rates) only accept strict decimal strings — junk like «1,5» or «abc» keeps the Save button disabled, because any other value would throw during every valuation read. Legacy trade shapes stay saveable: qty-without-price, price-without-qty, or a prefilled amount.

The operation form's ticker field is a combobox: it autocompletes from local instruments and a cached MOEX TQBR board index (exact > prefix > substring > name match; arrow keys + Enter pick, Escape dismisses — with the popup open, Escape closes only the popup, a second one closes the sheet). Typing a new ticker auto-creates the instrument record and background-fills its name/ISIN/type from the ISS card (see Asset).

## Valuation rules

Per leaf account with `include_in_capital`:

| Kind | Native value |
|---|---|
| Broker | Ledger equity (market value + ledger cash) |
| Formula set | Evaluate formula at as-of |
| Else | Latest balance snapshot ≤ as-of |
| Payable | Signed **negative** after haircut |

Crypto → OKX price × coin amount; FX converts to the reporting currency (manual rate wins over CBR at the same date).

## Money & formatting

- All amounts are decimal **strings**; math only through `@core/domain/decimal`
- Sizes formatted locale-aware (Б/КБ/МБ/ГБ); money via shared formatters (`format/money.ts`) — currency glyphs are locale-stable: RUB always renders **₽** and USD **$** wherever amounts appear (Intl's en data falls back to the code "RUB", so `CURRENCY_GLYPHS` replaces the currency part of `formatToParts` in `formatMoney`/`currencySymbol`); bare code labels (account rows, currency pickers/toggles) stay codes by design
- Every user-facing string lives in `frontend-vue/src/i18n/locales/{ru,en}.ts` — both locales are key-for-key parity (enforced by a test)

## Parameters & thresholds

| Parameter | Value | Where |
|---|---|---|
| Boot quote throttle | 15 min, stamped only on success; quotes (`lastQuoteAutoRefreshAt`) and CBR (`lastCbrAutoSyncAt`) throttled independently | `stores/prices.ts` |
| History backfill | Head+tail coverage gates, 7-day tolerance: whole window when the earliest auto row is newer than `firstEventDate + 7d`, only `[latest + 1, today]` on a tail gap (< `today − 7d`); today/manual rows never count; no meta throttle (row-gate self-throttles) | `quotes/backfill.ts` |
| FX history archive | Missing Tue–Sat CBR block dates over `[firstEventDate, today]`, chunk 6 (`FX_ARCHIVE_CHUNK_SIZE`), newest-first, proxy-only, row-gated (no meta); one-time fill, holidays re-requested each boot | `quotes/fxArchive.ts` |
| History paging | MOEX ISS 100 rows/request (`start` offset); OKX history-candles 100/request (`before`/`after` cursors inverted: lower/upper bound, newest-first) | `quotes/moex.ts`, `quotes/okx.ts` |
| MOEX chunk size | 50 tickers per request | `quotes/moex.ts` |
| Quote retries | 3 attempts, 750 ms backoff, 10 s timeout, no retry on 4xx | `quotes/moex.ts` |
| OKX / CBR timeouts | 10 s each | `quotes/okx.ts`, `quotes/cbr.ts` |
| CBR currency set | USD, EUR, PLN, BYN | `quotes/cbr.ts` |
| Manual-price staleness | > 7 days without an auto quote | `pages/AssetPage.vue` |
| Sector cache | ISS card, cached in `meta`, no TTL (null cached too) | `quotes/sectors.ts` |
| Ticker index cache | MOEX TQBR board listing, cached in `meta` (`moex.secIndex`) for 7 days | `quotes/instruments.ts` |
| Detail enrichment gate | Refetch ISS description card only when `moex_updated_at` null or > 30 days old | `stores/data.ts` |
| Bond schedule cache | Same-day, in `meta` | `quotes/dividends.ts` |
| Operations page size | 60 (infinite scroll) | `pages/OperationsPage.vue` |
| Chart/risk series | Time-weighted index (TWR): `R_d = (V_d − F_d)/V_{d−1}`, flow netted at day close; empty-book days hold flat and re-base | `@core/domain/analytics.ts` |
| Analytics annualization | 252 trading days; ≥ 3 points; risk-free = 0 | `@core/domain/analytics.ts` |
| XIRR solver | Newton + bisection, guess 0.1, needs ≥ 2 flows | `@core/domain/xirr.ts` |
| Dividend reliability | `round(5 × (0.6·coverage + 0.4·trend))` | `@core/domain/analytics.ts` |
| Snapshot retention | Last 5 copies incl. the fresh one, pruned after verified upload | `@core/sync/backup.ts` |
| Auto-backup interval | 30 min + on tab visibility, throttled: skipped if a backup succeeded within 5 min (`BACKUP_THROTTLE_MS`) | `@core/sync/backup.ts` |
| Backup health dot | Green ≤ 24 h + no error, amber stale/failed/never, gray signed out | `pages/SettingsPage.vue` |
| Snapshot format version | 2 (adds `goals`; version-gated restore) | `@core/sync/backup.ts` |
| Hide amounts (privacy) | off; mask `•••••` for all money + chart labels | `format/money.ts`, `stores/ui.ts` |
| Dexie schema version | 2 | `@core/db/schema.ts` |
| Quote proxy server | port 8787, 10 s upstream timeout, 30 s cache, 200 entries, 1 MB body cap | `quote-proxy/server.mjs` |
| Range presets | 1м/3м/6м/1г/2г/5г/всё/custom | `@core/utils/dateRange.ts` |