# FinanceFury ("Capital") — UX Review & Change Plan

> **Historical document.** This review covered the legacy React app (`frontend/`,
> Dashboard/Brokers/Capital/Prices&FX IA). The current Vue PWA (`frontend-vue/`)
> has its own IA (Capital/Portfolio/Calendar/Goals/Operations/Settings); most
> findings below were addressed during the rebuild. Kept for reference only.

**Date:** 2026-12-07 · **Reviewer:** senior UX review (source + live browser) · **Status:** findings verified, changes not yet implemented

---

## 1. Scope & Method

| Pass | Environment | Coverage |
|---|---|---|
| Source inspection | `frontend/src` — IA (`App.tsx`, `AppLayout.tsx`), all pages/tabs, theme (`theme/theme.ts`, `styles/tokens.css`) | Full |
| Dark mode — desktop walkthrough | Live app at `:5173` (Docker nginx build) | Dashboard, Portfolio (+ cost chart), Income, Operations, Capital ×3 sub-tabs |
| Mobile validation — **both themes** | 390×844 iframe harness (`frontend/public/mobile-preview.html`) served by Vite dev server on `:5199` (proxies `/api` → `:8000`) | All routes: `/`, `/brokers`, portfolio/income/operations, `/capital/*`, `/prices`, `/help` — per-screen horizontal-overflow measurement + screenshots |
| Light mode — mobile | Same harness with `localStorage['capital.themeMode'] = 'light'` | Dashboard deep-dived; other screens captured |

**Harness note:** the in-app browser has no device emulation, so responsive breakpoints were forced via a same-origin 390px-wide iframe. Page-level horizontal overflow was measured as `scrollWidth − 390` on every screen. A one-off "4161 px tall blank zone" observed during light-mode dashboard capture **was proven to be an artifact of the harness resize loop** (fresh load measures 1747 px, identical to dark mode) — not an app bug.

### Verified strengths
- **Zero page-level horizontal overflow** at 390px on all 9 screens in both themes.
- IA is sound: Dashboard / Brokers / Capital / Prices & FX / Help map cleanly to the mental model; broker-scoped screens under `/brokers/:id/*`; URL↔Redux filter sync works.
- Token discipline is mostly good: `tokens.css` defines proper light-mode variants including a **deeper chart palette** for contrast (`--chart-*`), and light body/paper backgrounds render correctly (`#f5f7f6` / `#FFFFFF`).
- Tables, checkbox grids (account types), KPI cards and dialogs stack correctly on mobile in both themes.

---

## 2. Findings Summary

| # | Severity | Finding | Theme(s) | Status |
|---|---|---|---|---|
| F1 | 🔴 P0 | **Active nav tab invisible** — selected pill renders white-on-white; user loses "where am I" indicator | Light | Verified (computed style + screenshot) |
| F2 | 🔴 P1 | **"Fix stale feeds" action unreachable on mobile** — clipped out of the sync-status banner, not scrollable/clickable | Both (mobile width) | Verified (button at x≈452 in a 390px viewport; container `overflow-x: hidden`, no scroll) |
| F3 | ~~🟠 P1~~ **Retracted** | ~~Chart gridlines invisible~~ — library already mode-aware (`palette.divider`) | Light | Investigated: not a bug; no change needed |
| F4 | 🟡 P2 | Header form controls lose affordance in light mode (broker select, currency select, CommandPalette rows use `rgba(255,255,255,…)` backgrounds → near-invisible on white) | Light | Verified in source grep + screenshots |
| F5 | 🟡 P2 | **Mobile header chrome ≈ 230px** of an 844px viewport (nav pills wrap "Prices & FX" to two lines; broker select, As-of date, currency stack vertically before content) | Both | Verified via captures |
| F6 | 🟢 P3 | Wide tables scroll horizontally with **no affordance** (positions table: 1427px content in 342px viewport) — right-side data undiscoverable on phones | Both | Verified via measurement |

### Detailed findings

#### F1 — Active nav tab invisible in light mode (P0)
`AppLayout.tsx` hardcodes dark-mode styling for the main nav:

- L263: container `bgcolor: "rgba(255,255,255,0.04)"` → near-transparent on white header
- **L284:** active tab `color: … ? "white" : "text.secondary"` → white label
- **L285:** active tab `bgcolor: … ? "rgba(255,255,255,0.12)"` → ~12% white over white = invisible

Computed style confirmed on the live light-mode dashboard: `color: rgb(255, 255, 255)` on `background-color: rgba(255, 255, 255, 0.12)`. In screenshots the "Dashboard" tab is **entirely absent** from the nav row while all other tabs show as gray text. This affects every screen (the active pill differs per route).

#### F2 — "Fix stale feeds" clipped on mobile (P1)
`PricesFxPage.tsx` L988–1026: freshness banner is a single non-wrapping `<Stack direction="row">` with chips + `ml:"auto"` action button. Measured inside the 390px iframe: Paper visible width **366px**, content scrollWidth **440px**; ancestor chain has `overflow-x: hidden/visible`, element is not scrollable (`scrollLeft` stays 0 after programmatic scroll attempt). The contained warning Button sits at right edge ≈452px — off-screen and unclickable. This is the one action a user needs precisely when data *is* stale, so functional loss on phones.

#### F3 — ~~Chart gridlines invisible in light mode~~ **RETRACTED after investigation**

Original finding: `theme.ts` L64–67 appeared to apply an unconditional white 4% stroke to chart gridlines, which would be invisible on the light plot background.

Investigation result (during implementation): **not a bug.** MUI X Charts' `GridLine` already strokes with `theme.palette.divider`, which is mode-aware (`rgba(0,0,0,0.06)` in light / `rgba(255,255,255,0.06)` in dark) — and the library's emotion-generated class wins over any custom rule by specificity anyway. Light-mode gridlines render correctly today; no code change is needed or was kept (the exploratory commit was dropped from the stack via rebase).

#### F4 — Header controls lack light-mode affordance (P2)
Same hardcoded-white pattern as F1, lower impact because text remains readable:
- `AppLayout.tsx` L308/L311 (broker select), L360/L364 (currency/as-of controls): `rgba(255,255,255,0.04/0.08)` backgrounds → fields look flat/unstyled on white; hover states invisible.
- `CommandPalette.tsx` L252: row highlight `rgba(255,255,255,0.04)`.

A source scan for white-based hardcoding (`rgba(255,255,255`, `"white"`) found no other offenders beyond these files; chart and card surfaces correctly use CSS-variable tokens with light variants.

#### F5 — Mobile header density (P2)
On Capital/Portfolio routes the nav + broker select + As-of picker + currency select stack vertically (~230px before first content card at 390×844 ≈ 27% of viewport). Nav pills also wrap awkwardly ("Prices & FX" breaks across two lines). Not broken — just expensive.

#### F6 — Table scroll affordance (P3)
`MuiTableContainer` horizontal scrolling works but nothing signals it. On desktop wide columns make overflow self-evident; on phones users may not discover hidden columns/numbers.

---

## 3. Change Plan

Ordering rationale: correctness first (F1/F2/F3), then polish (F4), then layout redesigns that need more validation (F5/F6). Suggested split into three PRs.

### PR 1 — Light-mode correctness (F1 + F3 + F4) · ~M effort

**C1. Theme-aware header surfaces (`AppLayout.tsx`, `CommandPalette.tsx`)**
Add mode-agnostic surface tokens to `tokens.css`:

```css
:root {                       /* dark */
  --surface-chip: rgba(255,255,255,0.04);
  --surface-chip-hover: rgba(255,255,255,0.08);
  --surface-active-bg: rgba(255,255,255,0.12);
  --surface-active-bg-hover: rgba(255,255,255,0.16);
}
[data-theme-mode="light"] {
  --surface-chip: rgba(9,9,11,0.04);
  --surface-chip-hover: rgba(9,9,11,0.08);
  --surface-active-bg: #09090B;        /* accent pill */
  --surface-active-bg-hover: #27272a;
}
```

Then in `AppLayout.tsx`:
- L263 → `bgcolor: "var(--surface-chip)"`
- L284 → active color: `"var(--accent-text)"` (white on dark accent pill) — or keep `text.primary` if a tinted (non-solid) light-mode pill is preferred; solid accent matches MUI selected-tab conventions and guarantees contrast.
- L285/L288 → the two new tokens above.
- L308/311, L360/364 → `var(--surface-chip)` / `var(--surface-chip-hover)`.
- `CommandPalette.tsx` L252 → same token swap.

**C2. ~~Mode-aware chart gridlines~~ — DROPPED (see F3 retraction above)**

Investigated and found unnecessary: MUI X Charts' `GridLine` already strokes with the mode-aware `palette.divider`, so light-mode gridlines were never broken. No change shipped; the exploratory commit was rebased out of the stack.

**Acceptance criteria (PR 1)**
- Active tab clearly visible on every route in light mode; label/background contrast ≥ 4.5:1.
- Hover states visible on nav pills and header selects in both modes.
- Chart gridlines visible in light mode, unchanged subtlety in dark.
- `tsc --noEmit` clean; existing frontend tests pass.

### PR 2 — Mobile functional fixes (F2 + F6) · ~M effort

**C3. Wrap the freshness banner (`PricesFxPage.tsx` L988–1026)**

```tsx
<Stack direction="row" spacing={2} alignItems={{ xs: "flex-start", md: "center" }} flexWrap="wrap">
  {chips…}
  <Box sx={{ ml: { xs: 0, md: "auto" }, width: { xs: "100%", md: "auto" } }}>
    …button / chip…
  </Box>
</Stack>
```

Action drops to its own full-width row at `xs`; stays inline on desktop. Audit the same pattern for any sibling banners (e.g., other status strips using non-wrapping rows with trailing actions).

**C4. Table scroll affordance (shared table wrapper / PortfolioPage positions, OperationsPage)**
- Add an edge-fade cue when content overflows: measure `scrollWidth > clientWidth` and overlay a right-side gradient (`linear-gradient(90deg, transparent, var(--bg-surface))`, ~24px) or apply a CSS mask; hide the fade once scrolled to end.
- Optional (recommended): at `xs` via `useMediaQuery('(max-width:600px)')`, demote low-priority columns (e.g., secondary currency, weight %) into an expandable row detail instead of hiding data outright.

**Acceptance criteria (PR 2)**
- At 390px: "Fix stale feeds" fully visible and clickable when feeds are stale; no horizontal overflow introduced (`scrollWidth − 390 === 0` on `/prices`).
- Overflowing tables show a visual scroll cue in both themes.

### PR 3 — Mobile header density (F5) · ~L effort, needs design sign-off

**C5. Collapsible filter bar at `xs`**
Options (pick one with product):
1. **Expandable row:** keep nav pills; move broker select + As-of + currency behind a "filters" toggle button (icon + active-filter count badge), expanded as a sheet/popover on mobile. Target chrome ≤ ~120px at 390×844.
2. **Compact sticky toolbar:** single row — logo, nav overflow menu ("⋯"), theme toggle, filter icon; filters in a bottom-sheet.
Either way: prevent "Prices & FX" label wrapping (`whiteSpace: 'nowrap'` + horizontal-scrollable pill strip or an overflow Menu at `xs`).

**Acceptance criteria (PR 3)**
- First content card visible within the top ~50% of viewport on Capital/Portfolio routes.
- No regression on desktop layout; URL↔Redux filter sync untouched.

---

## 4. Verification Checklist (post-change)

Re-run against the Vite dev server (`npx vite --port 5199`) + `mobile-preview.html` harness:

| Check | Dark | Light |
|---|---|---|
| All routes at 390×844 — screenshots + overflow = 0px | ☐ | ☐ |
| Active nav pill visible on every route (desktop too) | ☐ | ☐ |
| `/prices` stale-feed state: "Fix stale feeds" clickable at 390px | ☐ | ☐ |
| Chart gridlines visible; charts legible | ☐ | ☐ |
| Header selects show container affordance + hover | ☐ | ☐ |
| CommandPalette opens, rows highlight correctly | ☐ | ☐ |
| Dialogs/drawers (add price/FX/balance snapshot) at 390px | ☐ | ☐ *(not yet captured — open item)* |

Also: real-device spot check on one Android phone + iPhone Safari (iframe harness approximates but doesn't emulate touch/target sizes); `tsc --noEmit` + frontend tests; visual diff of dark mode to confirm PR 1 token swap is pixel-neutral there.

## 5. Open Items / Follow-ups

- **Light-mode desktop pass not yet screenshotted** (mobile-only so far) — quick win: widen the preview iframe to ~1280px and repeat captures; expected issues limited to F4-class styling.
- **Dialogs/drawers unverified in light mode at 390px** (add-price, add-FX, balance-snapshot forms).
- **Observability gap:** no global data-freshness indicator outside `/prices`; consider a subtle "stale" dot on the Prices tab or header when any feed is behind.
- **Test infrastructure:** promote `mobile-preview.html` into an automated visual-regression step (Playwright with viewport matrix 390×844 / 1280×800 × both themes), or delete it as a one-off artifact — decide before next commit. Note: files under `frontend/public/` require an image rebuild to be served by the Docker nginx at :5173.
- **Housekeeping:** `mobile-preview.html` is currently untracked; Vite dev server on :5199 still running in background session.

## 6. Evidence Index (how each finding was verified)

| Finding | Method |
|---|---|
| F1 | Computed style probe inside iframe (`color: rgb(255,255,255)` on `rgba(255,255,255,0.12)`) + light-mode dashboard screenshot showing missing "Dashboard" tab; source at `AppLayout.tsx` L263–288 |
| F2 | Geometry probe: Paper `clientWidth 366 / scrollWidth 440`; button right edge ≈452px vs 390px viewport; programmatic scroll attempt failed (`scrollLeft` stays 0); source at `PricesFxPage.tsx` L988–1026 |
| F3 | Source: unconditional white stroke in `theme.ts` shared components; light-mode chart screenshots show missing gridlines |
| F4 | Repo-wide grep for `rgba(255,255,255` / `"white"` → 9 hits, all catalogued above |
| F5 | Full-page mobile captures: nav + filters occupy top ~230px before first card; pill label wraps to two lines |
| F6 | `MuiTableContainer` measurement: positions table `scrollWidth 1427 / clientWidth 342`, no visual cue |