# UX Audit Workplan Index — FinanceFury Dashboard

## Overview

This directory contains detailed workplans for each UX issue identified in the **FinanceFury Dashboard UX Audit**. Each workplan follows a standardized format covering implementation steps, risks, dependencies, acceptance criteria, and effort estimates.

---

## Priority Order (by severity × impact)

### 🔴 Critical (Severity 4) — Implement First

| # | Workplan File | Issue | Effort | Status |
|---|--------------|-------|--------|--------|
| 1 | [WP-01-loading-indicators.md](./WP-01-loading-indicators.md) | Add loading indicators during data fetches | ~13h (1.5–2d) | ⬜ Pending |
| 2 | [WP-02-chart-hover-tooltips.md](./WP-02-chart-hover-tooltips.md) | Add hover tooltips to all charts | ~13.5h (1.5–2d) | ⬜ Pending |
| 3 | [WP-04-error-handling-retry.md](./WP-04-error-handling-retry.md) | Add error handling with retry mechanisms | ~17h (2–3d) | ⬜ Pending |

**Total critical effort: ~43.5 hours (5–7 days)**

---

### 🟡 Moderate (Severity 3) — Implement Second

| # | Workplan File | Issue | Effort | Status |
|---|--------------|-------|--------|--------|
| 4 | [WP-03-date-format-ambiguity.md](./WP-03-date-format-ambiguity.md) | Fix ambiguous date format in picker | ~8h (1d) | ⬜ Pending |
| 5 | [WP-05-date-range-validation.md](./WP-05-date-range-validation.md) | Add date range validation | ~8h (1d) | ⬜ Pending |
| 6 | [WP-06-multi-color-chart-palette.md](./WP-06-multi-color-chart-palette.md) | Add multi-color palette for account types | ~13h (1.5–2d) | ⬜ Pending |
| 7 | [WP-07-empty-states-with-ctas.md](./WP-07-empty-states-with-ctas.md) | Improve empty states with CTAs | ~9.5h (1–1.5d) | ⬜ Pending |
| 8 | [WP-08-chart-zoom-pan.md](./WP-08-chart-zoom-pan.md) | Add chart zoom and pan functionality | ~14.5h (2d) | ⬜ Pending |
| 9 | [WP-10-contextual-help-tooltips.md](./WP-10-contextual-help-tooltips.md) | Add contextual help tooltips for financial terms | ~11h (1–1.5d) | ⬜ Pending |

**Total moderate effort: ~64 hours (8–10 days)**

---

### 🟢 Minor (Severity 2) — Implement Last

| # | Workplan File | Issue | Effort | Status |
|---|--------------|-------|--------|--------|
| 10 | [WP-09-horizontal-gridlines.md](./WP-09-horizontal-gridlines.md) | Add horizontal gridlines on line charts | ~4.5h (0.5d) | ⬜ Pending |
| 11 | [WP-11-consistent-spacing.md](./WP-11-consistent-spacing.md) | Standardize spacing across dashboard sections | ~7.5h (1d) | ⬜ Pending |

**Total minor effort: ~12 hours (1–2 days)**

---

## Grand Total

| Category | Hours | Days |
|----------|-------|------|
| Critical | ~43.5 | 5–7 |
| Moderate | ~64 | 8–10 |
| Minor | ~12 | 1–2 |
| **Total** | **~119.5 hours** | **14–19 days** |

---

## Recommended Implementation Phases

### Phase 1: Foundation (Week 1)
- WP-01 Loading indicators
- WP-04 Error handling with retry
- WP-03 Date format fix

**Goal:** Eliminate all silent failures and ambiguous UI elements. Users always know system status.

### Phase 2: Chart Experience (Week 2)
- WP-02 Chart hover tooltips
- WP-06 Multi-color chart palette
- WP-09 Horizontal gridlines

**Goal:** Charts become interactive, readable, and visually distinct for multiple data types.

### Phase 3: User Guidance (Week 3)
- WP-07 Empty states with CTAs
- WP-10 Contextual help tooltips
- WP-05 Date range validation

**Goal:** New users can self-onboard; existing users understand all terms and constraints.

### Phase 4: Polish (Week 4)
- WP-08 Chart zoom/pan
- WP-11 Consistent spacing

**Goal:** Power-user features and visual polish for production readiness.

---

## Shared Dependencies Across Workplans

| Dependency | Affected WPs | Notes |
|-----------|-------------|-------|
| MUI components | All | Already installed; no new deps needed |
| Theme system (`theme.ts`) | WP-01, WP-09, WP-11 | Spacing tokens from WP-11 used by others |
| Chart utilities (`chartColors.ts`) | WP-02, WP-06, WP-08 | Extend existing file; don't replace |
| Currency formatting (`currency.ts`) | WP-02, WP-03 | Already exists; reference only |
| Redux store slices | WP-01, WP-04 | Add `error` fields to all slices |

---

## Risk Summary Across All Workplans

| Risk Category | Count | Mitigation Strategy |
|--------------|-------|---------------------|
| Breaking existing functionality | 3 | Add new fields as optional; don't remove existing ones |
| Mobile responsiveness issues | 4 | Test at 320px, 768px, 1024px breakpoints for each WP |
| Performance degradation | 2 | Debounce hover events; viewport-based rendering for zoom |
| Accessibility concerns | 2 | WCAG AA contrast testing; screen reader verification |

---

## How to Use This Index

1. **Start with Critical WPs** (WP-01, WP-02, WP-04) — these address the most severe usability issues
2. **Read each workplan file** for detailed implementation steps, code examples, and acceptance criteria
3. **Track status** by updating the checkbox in this index as you complete each workplan
4. **Coordinate shared dependencies** — some WPs build on others (e.g., WP-11 spacing tokens → used by WP-09 gridlines)

---

## Post-Audit Recommendations

After implementing all workplans:

1. **Run Lighthouse audit** to verify performance, accessibility, and best practices scores
2. **Conduct user testing session** with 3–5 real users monitoring their actual portfolios
3. **Set up automated visual regression tests** (e.g., Chromatic) for chart components
4. **Create UX style guide document** in `/docs` for future feature development

---

*Last updated: Dec 5, 2026*  
*Audit based on: Nielsen Norman's 10 Usability Heuristics + live application review*
