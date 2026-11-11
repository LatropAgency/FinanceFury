# Functionality

Single-user personal finance app: one broker ledger (primarily Finam) plus outside balances, valued as of a chosen date in USD or RUB.

## Global controls

| Control | Where | Effect |
|---|---|---|
| **As of** | Header | Valuation / ledger cutoff for Dashboard, Capital, Portfolio, Income |
| **Currency** | Header (Dashboard / Capital) | Reporting currency: USD or RUB |
| **Theme** | Header | Light / dark |
| Kind toggles | Dashboard / Capital | Include/exclude kinds in charts (local preference) |

## Screens

### Dashboard (`/`)

- Total capital as of header date
- Breakdown by account kind (toggleable pie)
- Capital over time (toggleable by-kind history)
- Uses the same capital engine as **Capital**

### Brokers

Per **leaf** broker account:

| Section | Route | Purpose |
|---|---|---|
| Operations | `/brokers/:id/operations` | List / filter ops; Finam CSV import; manual ops |
| Portfolio | `/brokers/:id/portfolio` | Positions, cash, equity, realized / unrealized, identity check |
| Income | `/brokers/:id/income` | Dividends, fees, deposits/withdrawals, XIRR |

Broker groups appear in the nav as expandable parents; only leaves have routes.

### Capital (`/capital`)

- Nested account tree (one level of parenting)
- Create / edit accounts: kind, currency, haircut, include-in-capital, parent, formula
- Balance snapshots on leaf non-broker accounts
- Kind filters and expandable groups (default collapsed)
- Decimal amounts (up to 8 dp; comma decimal input accepted)

### Prices & FX (`/prices`)

- Instrument catalog (MOEX metadata when synced)
- Prices summarized per ticker (points, date range, latest); click opens time×price chart + point table
- FX summarized per currency (RUB per unit); click opens time×rate chart + point table
- Manual price / FX create, edit, and delete (synced rows are read-only)
- Range sync for CBR FX and OKX coins
- Background job status + triggers (full / FX / MOEX / OKX / instrument details)

## Accounts

### Kinds

`broker`, `bank`, `cash`, `crypto`, `steam`, `receivable`, `payable`, `other`

### Nesting

- Optional `parent_id`, depth ≤ 1 (parent must be a root of the **same** kind)
- Parents are **groups** (`is_group`); they do not contribute to capital
- Only **leaves** hold operations / snapshots used for valuation
- Parents may still be edited even if they previously had data; capital ignores non-leaves

### Typical patterns

| Pattern | Example |
|---|---|
| Bank → accounts | `Тинькофф` → `Main RUB`, `USD card` |
| Broker → books | `Finam` → `Finam RUB` |
| Cash → wallets | `Cash` → `RUB wallet`, `USD wallet` |
| Crypto → coins | `OKX` → `BTC`, `ETH`, `USDT` |

### Valuation rules (leaves with `include_in_capital`)

| Kind | Native value |
|---|---|
| Broker | Live equity from ledger + prices as of date |
| Formula set | Evaluate formula at as-of (e.g. receivable FV) |
| Else | Latest `balance_snapshots.amount` on or before as-of |
| Payable | After haircut, signed **negative** |
| Haircut | `native * (1 - haircut_pct)` (Steam often `0.35`) |

### FX / crypto conversion

1. Crypto leaf → amount × OKX `COIN-USDT` close (USDT ≈ 1 USD)
2. Convert to reporting currency via CBR (manual FX wins when date ≥ CBR)

## Broker ledger

### Operation types

`buy`, `sell`, `deposit`, `withdrawal`, `dividend`, `fee`, `tax`

Amounts are stored as **positive** gross; sign comes from the type. Replay is request-time (sorted by date, time, seq) — nothing derived is persisted.

### Finam import

- UTF-8 BOM CSV; maps Russian operation labels
- Dedup: SHA-256 of normalized row fields + occurrence index (`source_hash`)
- Re-upload of the same file → 0 inserts; longer overlapping export → only new tail
- Ticker alias: `GOLDRUB_TOM` → `GLDRUB_TOM`
- Dividend issuer parsed from comment (longer names first)

### Portfolio metrics

- Average cost with partial sells (remaining lot keeps average)
- Market value from latest price ≤ as-of
- Identity ≈ 0 when prices cover open lots:

```
equity - (deposits - withdrawals) - dividends - fees_signed - realized - unrealized ≈ 0
```

### XIRR

Cashflows: deposits (−), withdrawals (+), terminal equity (+) at as-of. Dividends stay inside cash (not separate flows).

## Receivable formulas

Optional `account.formula` (Excel-like). Preview: `POST /api/accounts/formula/preview`.

Supported:

- `БС` / `FV(rate; nper; pmt; pv; type)`
- `ДНЕЙ` / `DAYS(end; start)`
- `ASOF` / `$ASOF` / `TODAY` / cell refs like `$F29` → capital as-of date
- Date literals `"YYYY.MM.DD"` / `"YYYY-MM-DD"`
- `+ - * /`, percent (`10%` → `0.1`), `;` or `,` separators

When a formula is set, snapshots are not used for that account’s native value.

## Crypto

- Leaf `currency` is the coin code (`BTC`, `ETH`, `USDT`, …)
- Prices stored on synthetic instruments `COIN-USDT` (`mic=OKX`, source `okx`)
- `USDT` has no pair — valued 1:1 as USD for FX
- Coin code editable until the leaf has operations or balance snapshots

## Data you enter vs data synced

| You enter | System syncs |
|---|---|
| Accounts, nesting, haircuts, formulas | CBR FX history |
| Finam CSV / manual operations | MOEX daily closes + security details |
| Balance snapshots | OKX daily COIN-USDT closes |
| Manual price / FX overrides | — (manual rows are protected) |

See [sync-architecture.md](sync-architecture.md) for job wiring and rate limits.
