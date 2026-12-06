# UI/UX Minimalist Refactoring Plan

## 1. Design Philosophy & Visual Direction
Transform the current high-contrast dark interface into a refined, minimalist, data-first workspace inspired by **Cursor**, **Perplexity**, and **Snowball Analytics**.

### Core Design Rules (Strict Enforcement)
- **Color Palette (No Pure Black or Neon):**
  - App Canvas: `#09090B` (`bg-zinc-950`)
  - Card Surface: `#111113` (`bg-[#111113]`)
  - Elevated / Hover Surface: `#18181B` (`bg-zinc-900`)
  - Hairline Borders: `rgba(255, 255, 255, 0.06)` (`border-white/[0.06]`)
  - Primary Text: `#F4F4F5` (`text-zinc-100`)
  - Muted Labels: `#A1A1AA` (`text-zinc-400`)
  - Semantic Positive: `#34D399` (`text-emerald-400`)
  - Semantic Negative: `#FB7185` (`text-rose-400`)
- **Typography & Numbers:**
  - Apply `tabular-nums` (`font-variant-numeric: tabular-nums`) to ALL financial values, quantities, percentages, and dates.
  - Metric Labels: `text-xs font-medium text-zinc-400`
  - Hero Values: `text-2xl font-semibold tracking-tight text-zinc-100 tabular-nums`
- **Layout & Spacing:**
  - Constrain all page content inside a centered container: `max-w-7xl mx-auto px-6 py-8 space-y-6`.
  - Use `rounded-xl` (`12px`) for cards and `rounded-lg` (`8px`) for buttons, inputs, and badges.
- **Anti-Clutter Rules:**
  - Never alter existing state management, API calls, hooks, or TypeScript data models.
  - Replace solid green/cyan action buttons with monochrome primary (`bg-zinc-100 text-zinc-950 hover:bg-white`) and subtle ghost secondary (`bg-white/[0.04] hover:bg-white/[0.08] text-zinc-200`).
  - Never render vertical gridlines in charts or inner cell borders in tables.

---

## 2. Phased Execution Roadmap

### Phase 1: Design System & Global App Shell
**Objective:** Establish layered dark-slate depth, centered layout bounds, and clean top-bar controls.

- **Target Files:** `src/index.css` (or global stylesheet), main layout/navbar component (`AppLayout.tsx` / `Header.tsx`).
- **Implementation Steps:**
  1. Set `body` background to `#09090B` and default text to `#F4F4F5` with `-webkit-font-smoothing: antialiased`.
  2. Add utility class `.tabular-nums { font-variant-numeric: tabular-nums; }`.
  3. Wrap main route content in `<main className="max-w-7xl mx-auto px-6 py-8 space-y-6">`.
  4. Restyle top-right global filters (`Broker`, `As of`, `Currency`, `FX rate`) into borderless, low-profile pills (`bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] rounded-lg px-3 py-1.5 text-xs`).
  5. Convert uppercase sub-navigation links (`PORTFOLIO`, `INCOME`, `OPERATIONS`) into a segmented pill control (`inline-flex bg-zinc-900/90 p-1 rounded-lg border border-white/[0.06]`).
- **Acceptance Criteria:**
  - [ ] No pure `#000000` backgrounds remain in the shell.
  - [ ] Content does not stretch edge-to-edge on ultrawide screens.
  - [ ] Global filters and sub-tabs look cohesive and lightweight.

---

### Phase 2: Reusable UI Primitives
**Objective:** Create standardized components so all pages share identical spacing, typography, and interaction patterns.

- **Target Files:** `src/components/ui/MetricCard.tsx`, `src/components/ui/Button.tsx`, `src/components/ui/DataTable.tsx`
- **Implementation Steps:**
  1. **`HeroMetricCard`:** Renders a `#111113` card (`border border-white/[0.06] rounded-xl p-5`) with a muted top label, optional hover info tooltip, large `tabular-nums` value, and optional trend badge.
  2. **`CompactMetricStrip`:** Renders a single horizontal card (`bg-[#111113]/60 border border-white/[0.05] rounded-xl px-5 py-3`) displaying secondary key-value pairs inline.
  3. **`Button`:** Supports `variant="primary"` (`bg-zinc-100 text-zinc-950 font-medium`), `variant="secondary"` (`bg-white/[0.05] text-zinc-200 border border-white/[0.06]`), and `variant="ghost"` (`text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]`).
  4. **`DataTable`:** Standardizes table styling with `text-xs uppercase tracking-wider text-zinc-500` headers, `h-11` (`44px`) row height, `divide-y divide-white/[0.04]`, and `hover:bg-white/[0.02]` row highlight.
- **Acceptance Criteria:**
  - [ ] All primitives compile cleanly in TypeScript with strict prop types.

---

### Phase 3: Portfolio & Dashboard Hierarchy
**Objective:** Eliminate visual overload on the Portfolio and Dashboard views by separating primary KPIs from secondary metrics.

- **Target Files:** Portfolio page (`Portfolio.tsx`), Dashboard page (`Dashboard.tsx`).
- **Implementation Steps:**
  1. On **Portfolio**, group the 4 primary metrics (**Equity**, **Market Value**, **Cash**, **Unrealized P&L**) into a 4-column `HeroMetricCard` grid (`grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4`).
  2. Move the remaining 7 secondary metrics (**Dividends**, **Fees paid**, **Taxes**, **Deposits**, **Withdrawals**, **IRR**, **Identity**) into a single `CompactMetricStrip` directly beneath the hero grid.
  3. On **Dashboard**, align the `Total capital` KPI, `Capital composition` donut card, and `Capital history` chart card using matching `#111113` surfaces and `gap-4` spacing.
- **Acceptance Criteria:**
  - [ ] Primary portfolio metrics stand out immediately without competing with secondary accounting figures.

---

### Phase 4: High-Density Tables & Toolbars (`Operations`, `Income`, `Prices & FX`)
**Objective:** Remove horizontal clutter, truncate verbose strings, and simplify multi-button toolbars.

- **Target Files:** `Operations.tsx`, `Income.tsx`, `PricesFx.tsx`, `Components.tsx`
- **Implementation Steps:**
  1. **Operations Page:**
     - Truncate long UUIDs in the `Import` column (`bb6f...67cc`) with a click-to-copy button.
     - Replace long Russian broker comment strings in the `Comment` column with a compact `Info` icon that reveals the full comment on hover/tooltip.
     - Style operation `Type` badges (`buy`, `sell`, `dividend`, `fee`, `deposit`) as subtle tinted pills (`bg-emerald-500/10 text-emerald-400`, `bg-rose-500/10 text-rose-400`, `bg-zinc-500/10 text-zinc-400`).
  2. **Prices & FX Page:**
     - Consolidate the row of 10 bright green action buttons into **one** primary button (`Backfill all (CBR + MOEX + OKX)`) and a `Sync / Backfill ▾` dropdown menu containing the granular sync actions.
     - Style job status values (`succeeded`, `idle`) as clean status dots + muted text.
  3. **Income Page:**
     - Align all numeric columns (`Dividends`, `Fees`, `Realized`, `Qty`, `Price`, `Avg cost`) to the right with `tabular-nums`.
     - Replace harsh red/green text with `text-emerald-400` and `text-rose-400`.
- **Acceptance Criteria:**
  - [ ] Operations table fits comfortably on standard desktop viewports without horizontal overflow.
  - [ ] Prices & FX toolbar has only 1 primary visual focal point.

---

### Phase 5: Minimalist Chart Polish
**Objective:** Give all charts a clean, modern Snowball/Perplexity visual treatment.

- **Target Files:** All chart components (`CostOverTimeChart`, `CapitalHistoryChart`, `CapitalByKindChart`, `AllocationDonut`, `DividendsBarChart`, `RealizedPnlChart`).
- **Implementation Steps:**
  1. Replace saturated cyan/blue/red chart fills with a cohesive, desaturated palette:
     - Primary Series: `#38BDF8` (Soft Sky) or `#818CF8` (Muted Indigo)
     - Secondary Series: `#34D399` (Muted Emerald)
     - Negative Series: `#FB7185` (Soft Rose)
     - Neutral / Cost Basis: `#71717A` (Zinc 500)
  2. Add subtle vertical linear gradients (`opacity: 0.18` fading to `0.0`) under area/line charts.
  3. Disable vertical gridlines; set horizontal gridlines to `stroke="rgba(255,255,255,0.04)"`.
  4. Reduce X-axis date tick density so labels never crowd or overlap.
  5. Style hover tooltips as floating dark glass cards (`bg-zinc-900/95 border border-white/10 rounded-lg px-3 py-2 text-xs shadow-xl`).
- **Acceptance Criteria:**
  - [ ] Charts contain zero heavy gridlines or neon fills.
  - [ ] Hover tooltips display crisp, tabular-aligned values.

---

## 3. Prompt Template for Local Qwen 3.6 (VS Code)
Copy and paste this prompt for each phase:

> Read `UI_REFACTOR_PLAN.md`. Execute **Phase [X] only**. Keep all existing React state, hooks, API calls, and TypeScript interfaces intact. Focus strictly on layout, Tailwind styling, visual hierarchy, and clean component structure as specified in the plan.
