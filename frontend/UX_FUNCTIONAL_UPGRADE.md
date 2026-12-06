# Functional UI/UX Upgrade Specification (Beyond CSS)

Improve user workflows, navigation speed, data exploration, and error prevention across all views—inspired by **Snowball Analytics**, **Perplexity**, and **Linear/Cursor**.

## 1. Global Navigation & State Persistence
1. **Sync Global Filters to URL Query Params:**
   - Persist `broker`, `asOf`, `currency`, and active sub-tabs in the URL (`?broker=finam&currency=USD&tab=portfolio`).
   - Users must be able to refresh the page, bookmark a specific view, or use browser Back/Forward without losing their selected broker or currency.
2. **Command Palette (`Cmd+K` / `Ctrl+K`):**
   - Add a lightweight modal search shortcut (`Cmd+K`) accessible from anywhere to jump instantly to any page (`Operations`, `Prices & FX`), switch active currency (`USD`, `RUB`, `EUR`), or filter directly to a specific ticker/instrument.
3. **Interactive Breadcrumbs & Cross-Page Deep Links:**
   - Clicking any ticker/instrument name anywhere in **Dashboard**, **Portfolio**, or **Income** must navigate directly to **Operations** pre-filtered by that ticker (`?ticker=SBER`).

---

## 2. Portfolio & Dashboard Usability
1. **Interactive Chart ↔ Table Filtering:**
   - Clicking a slice in **Capital composition** (Donut) or a bar in **Capital by kind** filters the holdings/components table below to that asset class, displaying a removable filter chip (`Filter: Equities ×`).
2. **Column Sorting & Quick Search on Holdings/Components:**
   - Every table must support instant client-side column sorting (click header to toggle `asc / desc / default`) and a fast inline search input (`Filter by ticker or name...`).
3. **Privacy / Hide Balances Mode (`Eye` Toggle):**
   - Add an eye icon in the top header next to Currency that masks all monetary figures (`••••••`) while keeping percentages (`+12.4%`) visible—essential for fintech dashboards used in public or screen-shared.

---

## 3. Operations Page Usability
1. **Instant Multi-Facet Filter Bar + Reset:**
   - Replace static browsing with fast inline filters: Search (`ticker / comment / UUID`), Operation Type multi-select pills (`All`, `Buy`, `Sell`, `Dividend`, `Fee`, `Deposit`), and Date Range presets (`7D`, `30D`, `YTD`, `All`).
   - Show a `Clear filters` button whenever any filter is active, plus a live summary strip of the filtered subset (`Showing 24 operations · Net cashflow: -$1,420.00`).
2. **Slide-Over Operation Inspector Drawer:**
   - Clicking any row opens a clean right-hand detail drawer showing the full un-truncated UUID (with 1-click copy), complete broker comment text, raw FX conversion math, and import batch metadata—keeping the main table scannable without losing detail.
3. **CSV / JSON Export of Filtered View:**
   - Add a subtle `Export CSV` button that downloads the currently filtered rows immediately.

---

## 4. Prices & FX Page Usability (Workflow & Safety)
1. **Unified Sync & Backfill Workflow:**
   - Group the 10 individual sync actions into a primary `Sync Missing Data` button plus a structured dropdown (`Sync CBR FX`, `Sync MOEX`, `Sync OKX`, `Full Backfill`).
2. **Confirmation & Progress Feedback for Destructive/Heavy Jobs:**
   - Full historical backfills must trigger a lightweight confirmation popover (`"Re-fetch full history? This may take ~30s"`).
   - Display inline non-blocking toast notifications (`Synced 142 FX rates · 1.2s`) and disable active job buttons with a spinner to prevent duplicate clicks.
3. **Data Health / Staleness Indicator:**
   - Highlight stale price feeds with a clear warning badge (`Updated 4d ago`) vs fresh feeds (`Updated today`), and add a `"Fix stale feeds"` 1-click action if any source is behind.

---

## 5. Income & Analytics Usability
1. **Dividend & P&L Grouping Toggle:**
   - Let users toggle the Income view between **By Instrument** (aggregated dividends + realized P&L per ticker) and **Chronological Payouts** (month-by-month cashflow).
2. **Smart Empty & Zero-Data States:**
   - Whenever a filter or date range returns 0 results, render a helpful empty state with the exact reason and a 1-click `"Reset filters"` button instead of an empty table.
3. **Keyboard Table Navigation & Copy Feedback:**
   - Clicking any monetary figure or UUID copies the raw unformatted number/ID to clipboard with a brief `"Copied"` tooltip confirmation.

