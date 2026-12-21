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
  Manual["Manual refresh / stale check"] --> Engine
  Engine --> Route{"routeTickers"}
  Route -->|has "-"| Okx["OKX v5"]
  Route -->|ends _TOM| Cets["MOEX currency SELT · CETS"]
  Route -->|else| Tqbr["MOEX stock · TQBR"]
  Okx & Cets & Tqbr --> Proxy["/quotes/* proxy (dev)<br/>VITE_PROXY_URL (prod)"]
  Engine --> Prices["prices / fx_rates (Dexie)"]
  Cbr --> Prices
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
- Failures never throw: they land in `quoteResult.errors` / `cbrResult.errors` and are shown in the global amber banner (`App.vue`, hidden on Portfolio which renders the same detail inline); cached rows stay untouched
- Status banners beside it: **degraded** (`banner.moexNoProxy` + link to Settings, hidden on the Settings route) when MOEX targets exist but no proxy is configured; **stale** (`banner.stalePrices` with the newest price-row date) when that date is older than today
- The `window` "online" event re-runs whichever refresh last errored (`retryFailedSync`) — a boot while offline self-heals on reconnect

### Resilience (`frontend-vue/src/quotes/moex.ts`)

- `MAX_ATTEMPTS = 3`, 750 ms backoff, **no retry on 4xx** — MOEX edges stall connections mid-response intermittently (observed 8s+ hangs on valid requests; retries complete <1s)
- Per-attempt timeout 10 s; failures land in `errors`, never thrown

### Proxy (`quote-proxy/`)

Browsers can't validate the MOEX certificate chain (Russian Trusted Root CA), so requests go through `quote-proxy` (Node, TLS validation skipped **for the `/moex` route only**; 30 s cache, single-flight). Dev: vite proxies `/quotes/moex|okx|cbr` (`VITE_PROXY_URL=/quotes`). Production: absolute `VITE_PROXY_URL` to a deployed instance (`render.yaml`, keep-warm workflow). When no proxy is set, quotes fall back to **direct browser fetch** — works for OKX/CBR (they echo CORS), but MOEX fails certificate validation without the proxy.

**Two proxy-URL sources, runtime wins** (`frontend-vue/src/quotes/proxy.ts`):

- `VITE_PROXY_URL` — build-time env (`PROXY_URL` constant).
- Runtime URL — Dexie meta `quoteProxyUrl`, edited in Settings → Advanced («Прокси для котировок»). `initRuntimeProxyUrl()` loads it at the top of `boot()` (BootGate) before any quote fetch; a failed meta read falls back to the env URL. Saving applies immediately — `runtimeProxy` is a reactive ref, so `hasQuoteProxy()`, the degraded banner and fetch routing flip without a reload. Empty runtime value falls back to the build-time URL; invalid non-empty input in Settings surfaces an inline error instead of silently degrading. Both sources pass the same pure `normalizeProxyUrl` validator (absolute http(s) or same-origin prefix; protocol-relative and bare hosts rejected with a console warning).

### FX

CBR daily rates into `fx_rates` (`source=cbr`), synced at boot (throttled 15 min) and via the Settings button. Read precedence: latest `manual` ≤ D, else latest `cbr` ≤ D. Manual rows are never overwritten.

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
  Settings->>Backup: runBackup() / auto (30 min) / visibility
  Backup->>Backup: buildSnapshotPayload (all stores)
  Backup->>Crypto: encryptSnapshot (AES-GCM, key never leaves device)
  Backup->>Drive: resumable upload capital-<ISO>.enc
  Drive-->>Backup: file id (appProperties: counts, checksum, keyFingerprint)
  Backup->>Drive: prune to MAX_SNAPSHOTS=5 (only after verified upload)
```

| Piece | Behavior |
|---|---|
| Auth | Authorization-code flow (`access_type=offline`, refresh-token rotation handled), scope `drive.appfolder` only; client secret sent from `VITE_GOOGLE_CLIENT_SECRET` |
| Storage | Files live in the app's private `appDataFolder` — invisible elsewhere in Drive |
| Encryption | AES-GCM; key generated on-device, exportable as recovery key; `keyFingerprint` in plaintext appProperties for mismatch detection |
| Metadata | Plaintext appProperties: snapshotAt, schemaVersion, checksum (sha-256 of plaintext JSON), counts per store, appVersion, **size** (shown in Settings history) |
| Upload | Resumable upload; init **must** go to the upload host (`upload/drive/v3`); upload URL read from `Location` header |
| Prune | Keep last `MAX_SNAPSHOTS = 5`, pruned only after a verified successful upload |
| Auto-backup | Toggle in Settings; interval 30 min; also fires on tab visibility |
| Restore | Pick snapshot → download → decrypt → verify checksum → replace all stores → refresh data store |
| History UI | «Копии в Drive: N · total» + per-copy size · date · op-count; restore / delete per copy |
| Disable | `VITE_SKIP_DRIVE=1` (env) removes Drive entirely |

Known gaps: goals are not in snapshots; snapshots created in the same second can share a filename.

---

## Legacy stack (backend/ — not required by the PWA)

The old FastAPI backend pulled market data server-side via a JobManager scheduler:

- **Listing resolution:** security card `/iss/securities/{ticker}.json` → boards ranked currency-SELT-first (CETS pref) then stock boards (TQBR/TQTF/TQTY/SMAL) — the PWA replaced this with deterministic `_TOM` routing
- **Backfills:** CBR FX from oldest operation; MOEX daily history from first trade (candles-first for stocks, history-first for metals/FX); OKX daily closes; instrument details (name/ISIN/sector)
- **Write rules:** sync never overwrites `source=manual` rows
- **TLS:** Russian Trusted CA certs bundled (`backend/certs/`), merged via `http_tls.httpx_verify()`
- Config/jobs table: see git history of this file; endpoints `/api/jobs/*`