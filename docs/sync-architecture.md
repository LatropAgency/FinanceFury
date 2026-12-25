# Sync architecture

Two independent sync systems, both fully client-side:

1. **Market data** — quotes/FX fetched from MOEX / OKX / CBR into IndexedDB
2. **Drive backups** — AES-GCM encrypted snapshots in the user's private Google Drive folder

Nothing is pushed to brokers or any database server. See [architecture.md](architecture.md) for the component map.

---

## 1. Market data (quotes & FX)

```mermaid
flowchart LR
  Boot["BootGate: data.loadAll()"] --> Throttle{"autoRefreshOnBoot:<br/>quotes & CBR each<br/>last success > 15 min?"}
  Throttle -->|yes| Engine["quotes engine"]
  Throttle -->|CBR due| Cbr["CBR daily FX sync"]
  Engine --> Backfill["price history backfill<br/>(coverage-gated, no throttle)"]
  Cbr --> Backfill
  Backfill --> FxArchive["CBR FX history archive<br/>(row-gated, proxy-only)"]
  Manual["Manual refresh / stale check"] --> Engine
  Engine --> Route{"routeTickers"}
  Route -->|has "-"| Okx["OKX v5"]
  Route -->|ends _TOM| Cets["MOEX currency SELT · CETS"]
  Route -->|else| Tqbr["MOEX stock · TQBR"]
  Okx & Cets & Tqbr --> Proxy["/quotes/* proxy (dev)<br/>VITE_PROXY_URL (prod)"]
  Engine --> Prices["prices / fx_rates (Dexie)"]
  Cbr --> Prices
  Backfill --> Prices
  FxArchive --> Prices
```

### Routing

| Family | Rule | Endpoint |
|---|---|---|
| Crypto | ticker contains `-` (`BTC-USDT`) | OKX `COIN-USDT` quote |
| FX / metals | ticker ends `_TOM` (`GLDRUB_TOM`) | `/engines/currency/markets/selt/boards/CETS/securities.json` |
| Stocks / ETFs | everything else | `/engines/stock/markets/shares/boards/TQBR/securities.json` |

Both MOEX boards request `SECID,LAST,LCLOSEPRICE,LASTCHANGEPRCNT`; CETS omits `LCLOSEPRICE` → the parser falls back to `LAST`. Quote = last close when available.

### Boot auto-refresh

- `autoRefreshOnBoot()` runs after `data.loadAll()` in `BootGate.vue`
- Refreshes **both** quotes (`refreshQuotes`) and CBR daily FX rates (`syncCbrRates`), each throttled to once per **15 minutes** via its own `meta` row — `lastQuoteAutoRefreshAt` and `lastCbrAutoSyncAt` — so a CBR success never suppresses a retry of failed quotes (MOEX fails without the proxy while CBR still works)
- Each timestamp is stamped **only on success** — an offline/stalled boot doesn't burn the window; next launch retries for free
- Age check is clock-skew safe (future stamps don't suppress refreshes forever)
- The app never requires manual price entry: every instrument with an auto source is covered on boot
- Failures never throw: they land in `quoteResult.errors` / `cbrResult.errors` / `backfillResult.errors` / `fxHistoryResult.errors` and are shown in the global amber banner (`App.vue`, hidden on Portfolio which renders the same detail inline); cached rows stay untouched
- Status banners beside it: **degraded** (`banner.moexNoProxy` + link to Settings, hidden on the Settings route) when MOEX targets exist but no proxy is configured — suppressed when `VITE_PROXY_DISABLED=1` or the runtime disable switch is on (a deliberate direct-fetch setup, not a missing config); **stale** (`banner.stalePrices` with the newest price-row date) when that date is older than today — Capital route only, where the as-of date is the point
- The `window` "online" event re-runs whichever refresh last errored (`retryFailedSync`, quotes / CBR / backfill / FX archive) — a boot while offline self-heals on reconnect

### Price history backfill (`quotes/backfill.ts`)

The quote engine writes a single row stamped `today`, so capital history before the first collection date has no prices — the replay prices positions at zero and the hero delta explodes against a cash-only base. On **every** boot (after the quotes/CBR phases, **no meta throttle**), `backfillPriceHistory()` fills the window `[firstEventDate, today]` for every valued instrument that is not covered yet:

- **Coverage gates** (`planBackfill`), same tolerance (`BACKFILL_TOLERANCE_DAYS = 7`, absorbs weekends/holidays) on both ends: **head** — the earliest auto row must reach `firstEventDate + tolerance`, else the replay has no prices at the window start → fetch the whole window; **tail** — the latest auto row must reach `today − tolerance`, else recent days are missing (app not opened for a while) → fetch only `[latest + 1, today]`. Rows dated today belong to the quote refresh and count for neither gate; manual rows never count. The gates are self-throttling: a completed backfill plans to nothing on the next boot, a failed one stays uncovered and retries — no meta stamp needed. Window start = `collectCapitalEventDates(data.readData)[0]`; nothing happens when there are no capital events or the window hasn't started yet.
- **Sources** — same routing as quotes (`routeTickers` / `isCurrencyTicker`): `BTC-USDT`-style tickers → OKX history-candles (1D bars, 100 rows/request; note the cursor params are inverted from intuition — `before` is the exclusive **lower** bound, `after` the exclusive **upper** bound, rows newest-first, so the fetch pins `before` at the window start and walks `after` backwards); `_TOM` → MOEX ISS per-security history on **CETS**; everything else → **TQBR** (100 rows/request, `start` paging). All traffic goes through the same proxy as quotes — no new proxy routes.
- **Write rules** (`buildBackfillRecords`): deterministic engine-scheme ids (`source:instrumentId:TICKER:date`) → idempotent bulkPut overwrite; rows dated `today` or later are skipped (the quote refresh owns today's row — a history close would clobber the fresher intraday quote); `(instrument, date)` pairs that already carry a `manual` row are skipped, so the backfill never overwrites a manual price. Narrow accepted race: a manual row entered *after* the backfill on a covered date coexists with the auto row (`priceAsOf` breaks the same-date tie by iteration order).
- **Failure semantics**: a failed instrument's partial rows are never persisted — a half-filled window would read as covered and strand the gap — so errors land in `backfillResult.errors` (global banner) and the whole instrument retries on the next boot / `online` event. An `upsertPrices` failure is recorded the same way (nothing lands → the gate stays open).
- FX is **not** backfilled here — past rate dates are filled by the FX history archive below (`quotes/fxArchive.ts`): before it, a chart day with no CBR row ≤ D resolved `getRate` to null and `convertAmount` collapsed the non-RUB leg to zero.

### Resilience (`frontend-vue/src/quotes/moex.ts`)

- `MAX_ATTEMPTS = 3`, 750 ms backoff, **no retry on 4xx** — MOEX edges stall connections mid-response intermittently (observed 8s+ hangs on valid requests; retries complete <1s)
- Per-attempt timeout 10 s; failures land in `errors`, never thrown

### Proxy (`quote-proxy/`)

Browsers can't validate the MOEX certificate chain (Russian Trusted Root CA), so requests go through `quote-proxy` (Node, TLS validation skipped **for the `/moex` route only**; 30 s cache, single-flight). Dev: vite proxies `/quotes/moex|okx|cbr` (`VITE_PROXY_URL=/quotes`). Production: absolute `VITE_PROXY_URL` to a deployed instance (`render.yaml`, keep-warm workflow). When no proxy is set, quotes fall back to **direct browser fetch** — works for OKX/CBR (they echo CORS), but MOEX fails certificate validation without the proxy.

**Four proxy sources, in precedence: disable wins, then runtime URL, then build env** (`frontend-vue/src/quotes/proxy.ts`):

- `VITE_PROXY_DISABLED=1` — build-time kill-switch: forces direct fetches over everything below (the proxy is optional; direct fetch works where the device trusts the Russian chain — MOEX echoes CORS, verified empirically).
- Runtime disable flag — Dexie meta `quoteProxyDisabled`, the Settings → Advanced switch («Отключить прокси»): the per-device equivalent of the kill-switch for a deployed PWA. Reactive (`runtimeProxyDisabled`), so routing and the degraded banner flip without a reload; meta write errors leave the UI untouched.
- Runtime URL — Dexie meta `quoteProxyUrl`, edited in Settings → Advanced («Прокси для котировок»). `initRuntimeProxy()` loads both at the top of `boot()` (BootGate) before any quote fetch; a failed meta read falls back to the env values. Saving applies immediately — `runtimeProxy` is a reactive ref, so `hasQuoteProxy()`, the degraded banner and fetch routing flip without a reload. Empty runtime value falls back to the build-time URL; invalid non-empty input in Settings surfaces an inline error instead of silently degrading. Both sources pass the same pure `normalizeProxyUrl` validator (absolute http(s) or same-origin prefix; protocol-relative and bare hosts rejected with a console warning).
- `VITE_PROXY_URL` — build-time env (`PROXY_URL` constant).

### FX

CBR daily rates into `fx_rates` (`source=cbr`), synced at boot (throttled 15 min) and via the Settings button. Read precedence: latest `manual` ≤ D, else latest `cbr` ≤ D. Manual rows are never overwritten.

### FX history archive (`quotes/fxArchive.ts`)

The daily CBR sync is today-only, so past chart days would resolve `getRate` to null and `convertAmount` collapse non-RUB legs to zero. `syncFxHistory()` fills the window `[firstEventDate, today]` at boot (last phase, after backfill; never blocks the UI):

- **Uncovered-date fallback** — `getRate` (`@core/domain/fx`) no longer returns null when no row exists on/before the date: it falls back to the latest known row (manual-over-cbr precedence still applies), so charts/reports convert at the best available rate instead of collapsing to zero. This matters most without a proxy, where the archive never loads and only today's row exists — historical surfaces still convert (at today's rate) rather than reading $0. Null only when the currency has no rows at all.

- **Proxy-only** — `www.cbr.ru` sends no CORS headers (verified empirically), so the run is gated on `hasQuoteProxy()`; with no proxy configured nothing is fetched. The archive endpoint `/scripts/XML_daily.asp?date_req=DD.MM.YYYY` returns the latest rate block **on-or-before** the requested date, in the same XML_daily format as the daily feed (windows-1251) → `parseCbrDaily` parses it as-is.
- **Currency gate** — `requiredFxCurrencies()` plans only currencies capital history actually consumes (leaf-account conversion legs; crypto routes through USD and never consumes its own coin rate). Empty set (RUB-only data) → skip entirely.
- **Calendar gate** — `planFxHistory()` plans Tue–Sat dates without a cached row (blocks are dated Tue–Sat; Sun/Mon `date_req` falls back to the prior Saturday, already covered). Rows are keyed by the **returned block date** (`cbr-<currency>-<ISO date>`, same scheme as the daily sync — never collides with manual rows), so holiday requests are idempotent overwrites of the prior block; a requested holiday never becomes covered and is re-requested each boot (cheap — the chart day is priced by the prior block; known per-boot tax).
- **Chunking & abort** — sequential chunks of `FX_ARCHIVE_CHUNK_SIZE = 6` (browsers cap ~6 connections per host), **newest-first** (`missing.reverse()`): a fully-failed chunk aborts the run only when even the newest dates fail (network/proxy down); a rejection at the old end (window older than the archive's coverage) just cuts the old tail, which the row-gate re-requests next boot.
- **Persist & errors** — rows persist once at the end even after an abort; a failed IndexedDB write records an error and leaves the gate open; fetch errors dedupe into `fxHistoryResult.errors` → global amber banner; the `online` event re-runs it (`retryFailedSync`).
- **Volume** — one-time: a 10-year window ≈ 2,840 Tue–Sat dates ≈ 470 sequential chunks on the first boot, after which the row-gate closes.

### Dividends & sector metadata

Not fetched from third-party feeds: the dividend calendar is derived from the user's own dividend operations (`quotes/dividends.ts`); sector comes from the ISS security card, cached in `meta` (`quotes/sectors.ts`).

### Instrument autocomplete & details (`quotes/instruments.ts`)

Same never-throw / optional-proxy / pure-parser conventions as `sectors.ts`. Two ISS endpoints, both through the quote proxy:

- **Autocomplete index** — the TQBR board `securities` listing (~30 KB, SECID/SHORTNAME/ISIN), cached in `meta` for **7 days** (`moex.secIndex`), inflight-deduped, failures uncached. ISS's dedicated `/securities/search/` endpoint returns empty rows, so the cached board list is the working source; local instruments are always merged in first.
- **Detail card** — `/securities/{SECID}.json?iss.only=description` (~3 KB) fills name / short_name / ISIN / type / reg_number / face_value / list_level into the instrument record. `data.ts` `enrichInstrument()` gates refetches on `moex_updated_at` (null or **> 30 days** old), dedupes inflight per ticker, and is fire-and-forget from `ensureInstrument` (new tickers) and the Asset page mount watch. A failed fetch leaves `moex_updated_at` null, so it retries on the next visit. Per-attempt timeout 10 s.

---

## 2. Drive backup & restore

```mermaid
sequenceDiagram
  participant Settings
  participant Backup as sync/backup.ts
  participant Crypto as snapshotCrypto
  participant Drive as Drive appDataFolder
  Settings->>Backup: runBackup() / auto (30 min) / visibility (throttled)
  Backup->>Backup: buildSnapshotPayload (all stores incl. goals)
  Backup->>Drive: list existing (filename uniqueness + prune base)
  Backup->>Crypto: encryptSnapshot (AES-GCM, key never leaves device)
  Backup->>Drive: resumable upload capital-<ISO>[-N].enc
  Drive-->>Backup: file id (appProperties: counts, checksum, keyFingerprint)
  Backup->>Drive: prune to MAX_SNAPSHOTS=5 incl. fresh copy (after verified upload)
```

| Piece | Behavior |
|---|---|
| Auth | Authorization-code flow (`access_type=offline`, refresh-token rotation handled), scope `drive.appfolder` only; client secret sent from `VITE_GOOGLE_CLIENT_SECRET` |
| Storage | Files live in the app's private `appDataFolder` — invisible elsewhere in Drive |
| Encryption | AES-GCM; key generated on-device, exportable as recovery key; `keyFingerprint` in plaintext appProperties for mismatch detection |
| Metadata | Plaintext appProperties: snapshotAt, schemaVersion, checksum (sha-256 of plaintext JSON), counts per store (incl. **goals** from v2), appVersion, **size** (shown in Settings history) |
| Upload | Resumable upload; init **must** go to the upload host (`upload/drive/v3`); upload URL read from `Location` header. Drive allows duplicate filenames, so the existing list is fetched first and a taken name gets a `-2`/`-3` suffix (`uniqueSnapshotName`) — the name is bound into the AAD, so upload and prune must agree on it |
| Prune | Keep last `MAX_SNAPSHOTS = 5` **including the fresh copy** (`[newMeta, ...oldList]`), pruned only after a verified successful upload |
| Auto-backup | Toggle in Settings; interval 30 min; also fires on tab visibility, but **throttled**: skipped when a backup succeeded within `BACKUP_THROTTLE_MS = 5 min` (rapid hide/show cycles; iOS suspends timers, so throttle-by-timestamp rather than a debounce timer). Both background triggers **skip entirely while signed out** (no Drive session → no error-meta spam) |
| Outcome meta | `runBackup` records the outcome in Dexie `meta`: success → `lastBackupAt` (and clears `lastBackupErrorAt`/`lastBackupError`, in one transaction); failure → both error keys, then rethrow. A failed *meta* write after a verified upload is not treated as a backup failure. The App banner (every route, hidden while signed out) and Settings health dot read these via the sync store (re-read on `visibilitychange → visible`, since a background backup may have failed while the app was suspended); signing out clears stale error meta so it cannot resurface on the next sign-in |
| Restore | Pick snapshot → download → decrypt → verify checksum → replace all stores → refresh data store. **Goals are version-gated**: `SNAPSHOT_VERSION = 2` adds the `goals` collection; v1 payloads carry no `goals` key and restore leaves local goals untouched (never wipes them); a v2 payload whose `goals` is not an array is malformed and `restoreLatest` falls back to the next snapshot |
| History UI | «Копии в Drive: N · total» + per-copy size · date · op-count; restore / delete per copy; per-copy diff vs current state includes a Goals row (omitted for v1 copies, which carry no goals count) |
| Health dot | Settings «Last backup» row: green when a copy is ≤ 24 h old and nothing failed, amber when stale/failed/never, gray when Drive is signed out |
| Disable | `VITE_SKIP_DRIVE=1` (env) removes Drive entirely |
| Local-only skip | BootGate «Продолжить без Drive» writes Dexie meta `driveSkipped`; while the local DB has data, later boots skip the sign-in card and enter local mode under an amber banner (no backups; Settings keeps sign-in). Empty DB → sign-in card always |

Compatibility: old v1 snapshots in Drive still restore (minus goals); after the first v2 backup the history mix is normal. Migration mapper emits `goals: []` (the legacy backend has no goals table).

---

## Legacy stack (backend/ — not required by the PWA)

The old FastAPI backend pulled market data server-side via a JobManager scheduler:

- **Listing resolution:** security card `/iss/securities/{ticker}.json` → boards ranked currency-SELT-first (CETS pref) then stock boards (TQBR/TQTF/TQTY/SMAL) — the PWA replaced this with deterministic `_TOM` routing
- **Backfills:** CBR FX from oldest operation; MOEX daily history from first trade (candles-first for stocks, history-first for metals/FX); OKX daily closes; instrument details (name/ISIN/sector)
- **Write rules:** sync never overwrites `source=manual` rows
- **TLS:** Russian Trusted CA certs bundled (`backend/certs/`), merged via `http_tls.httpx_verify()`
- Config/jobs table: see git history of this file; endpoints `/api/jobs/*`