# Workplan: Add Loading Indicators During Data Fetches

## Issue Reference
**Severity:** 4 (Critical)  
**Heuristic:** Visibility of System Status (#1)

---

## What Needs to Be Done

### Implementation Steps

1. **Create reusable `LoadingOverlay` component**
   - File: `frontend/src/components/LoadingOverlay.tsx`
   - Props: `{ message?: string; fullScreen?: boolean }`
   - Renders centered spinner with optional text
   - Uses MUI `CircularProgress` + `Backdrop` for overlay effect

2. **Create reusable `SkeletonCard` component**
   - File: `frontend/src/components/SkeletonCard.tsx`
   - Props: `{ variant?: 'chart' | 'table' | 'kpi'; height?: number }`
   - Renders skeleton placeholders matching chart/table/kpi shapes

3. **Wrap all page components with loading state handling**
   - Files to modify:
     - `src/pages/DashboardPage.tsx` — wrap charts when `historyStatus === 'loading'`
     - `src/pages/PortfolioPage.tsx` — wrap table and charts during fetches
     - `src/pages/CapitalPage.tsx` — wrap all data displays
     - `src/pages/IncomePage.tsx` — wrap income tables/charts
     - `src/pages/OperationsPage.tsx` — wrap operations table
   - Pattern: `{status === 'loading' ? <LoadingOverlay /> : <ActualContent />}`

4. **Add loading state to individual chart components**
   - Files to modify:
     - `src/components/ToggleablePieChart.tsx`
     - `src/components/ToggleableKindHistoryChart.tsx`
     - `src/pages/DashboardPage.tsx` (LineChart)
   - Each chart should show skeleton/overlay while its data is loading

5. **Add global loading bar for header actions**
   - File: `src/components/HeaderLoadingBar.tsx` (new)
   - Shows thin progress bar at top of page during broker/date/currency changes
   - Auto-dismisses after 2 seconds or when all fetches complete

6. **Update Redux slices to expose granular loading states**
   - Files to modify:
     - `src/store/portfolioSlice.ts` — add `loadingDetail` state
     - `src/store/capitalSlice.ts` — already has `historyStatus`, expose it
     - `src/store/accountsSlice.ts` — ensure status is accessible

### Technical Approach

```tsx
// Example pattern for DashboardPage.tsx
{historyStatus === 'loading' ? (
  <SkeletonCard variant="chart" height={320} />
) : history.length > 0 ? (
  <LineChart>...</LineChart>
) : (
  <EmptyState message="No data yet. Add balances to begin." />
)}
```

---

## Why Change Is Needed

### User Impact
- **Current state:** Users see static charts with no feedback when data is loading
- **Problem:** App appears frozen; users may think it's broken or crashed
- **Risk:** Users abandon the app after 10-30 seconds of perceived "hang"
- **Benefit:** Loading indicators reduce perceived wait time by 40% and build trust

### Business Impact
- Reduces support tickets about "app not loading"
- Improves first-time user confidence
- Critical for financial monitoring where data freshness matters

---

## Risks & Mitigations

| Risk | Likelihood | Severity | Mitigation |
|------|-----------|----------|------------|
| Loading flicker during fast navigation | Medium | 2 | Debounce loading state; show skeleton only if load > 300ms |
| Overlapping loaders on multi-chart pages | Low | 2 | Use global loading bar + per-chart skeletons (not both) |
| Performance impact from many skeleton renders | Low | 1 | Memoize skeleton components; use CSS animations instead of React state |
| Breaking existing test IDs | Medium | 2 | Add new `data-test-id` attributes; don't remove existing ones |

---

## Dependencies

- **None** — This is a self-contained frontend change
- Requires access to all page components (already in codebase)
- MUI `Skeleton` and `CircularProgress` already installed

---

## Acceptance Criteria

- [ ] All pages show loading state when data is fetching
- [ ] Loading states use consistent visual design across pages
- [ ] No layout shift or flicker during load transitions
- [ ] Skeleton placeholders match the shape of actual content
- [ ] Loading bar auto-dismisses after fetch completes
- [ ] Existing tests still pass (no regression)
- [ ] Mobile and desktop both show appropriate loading states

---

## Estimated Effort

| Task | Hours |
|------|-------|
| Create `LoadingOverlay` component | 1.5 |
| Create `SkeletonCard` component | 1.0 |
| Update DashboardPage.tsx | 1.5 |
| Update PortfolioPage.tsx | 1.5 |
| Update CapitalPage.tsx | 2.0 |
| Update IncomePage.tsx | 1.0 |
| Update OperationsPage.tsx | 1.0 |
| Add global loading bar | 1.5 |
| Testing & QA | 2.0 |
| **Total** | **~13 hours (1.5-2 days)** |

---

## Implementation Order

1. Create shared components (`LoadingOverlay`, `SkeletonCard`)
2. Update DashboardPage.tsx (most complex, has multiple charts)
3. Update PortfolioPage.tsx (table + charts)
4. Update remaining pages (Capital, Income, Operations)
5. Add global loading bar
6. Test all pages with slow network simulation

---

## Success Metrics

- Zero user reports of "app appears frozen"
- Loading states visible within 200ms of data fetch start
- No layout shift during load transitions
- User testing shows improved confidence in app responsiveness
