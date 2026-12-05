# Workplan: Add Horizontal Gridlines on Line Charts

## Issue Reference
**Severity:** 2 (Minor)  
**Heuristic:** Recognition Rather Than Recall (#6)

---

## What Needs to Be Done

### Implementation Steps

1. **Add visible gridlines to DashboardPage LineChart**
   - File: `src/pages/DashboardPage.tsx`
   - Add `sx` prop with gridline styling to LineChart
   - Show horizontal lines at round intervals ($2K, $4K, etc.)
   - Use subtle opacity (0.1) so they don't compete with data

2. **Add gridlines to PortfolioPage history chart**
   - File: `src/pages/PortfolioPage.tsx`
   - Same styling as DashboardPage for consistency
   - Ensure gridlines align with axis tick marks

3. **Create reusable GridlineConfig utility**
   - File: `frontend/src/utils/chartGridlines.ts` (new)
   - Export function `getGridlineStyle(mode: 'light' | 'dark'): SxProps`
   - Returns consistent gridline styling for all charts
   - Adjusts opacity based on theme mode

4. **Update ToggleableKindHistoryChart gridlines**
   - File: `src/components/ToggleableKindHistoryChart.tsx`
   - Add horizontal gridlines matching the stacked area chart style
   - Ensure gridlines render behind data (z-index)

### Technical Approach

```tsx
// In DashboardPage.tsx
<LineChart
  xAxis={[{
    data: historyDates,
    scaleType: 'time',
    tickInterval: () => (['start', 'middle', 'end']),
  }]}
  gridMapping={{ x: [], y: ['horizontal'] }}
  sx={{
    '& .MuiLineChart-gridLine': {
      stroke: theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)',
    },
  }}
>
```

---

## Why Change Is Needed

### User Impact
- **Current state:** No visible horizontal gridlines — users can't easily read values from chart axes
- **Problem:** Estimating values requires mental math; increases cognitive load
- **Risk:** Users mistrust approximate readings; prefer exporting to spreadsheets
- **Benefit:** Gridlines make value reading instant and accurate without leaving the dashboard

### Business Impact
- Reduces need for data export features (users get what they need inline)
- Improves chart readability for non-technical users

---

## Risks & Mitigations

| Risk | Likelihood | Severity | Mitigation |
|------|-----------|----------|------------|
| Gridlines too prominent in dark mode | Medium | 1 | Use lower opacity (0.05) in dark mode; test with both themes |
| Gridlines clutter chart with many data points | Low | 1 | Auto-disable gridlines when >200 data points; show only major intervals |

---

## Dependencies

- Existing LineChart components from `@mui/x-charts`
- Theme system already in place (`src/theme/theme.ts`)

---

## Acceptance Criteria

- [ ] All line charts show visible horizontal gridlines at round number intervals
- [ ] Gridlines are subtle (low opacity) and don't compete with data lines
- [ ] Gridlines adapt to light/dark theme automatically
- [ ] Gridlines render behind chart data (not on top)
- [ ] Mobile view maintains readability with gridlines

---

## Estimated Effort

| Task | Hours |
|------|-------|
| Create `chartGridlines.ts` utility | 0.5 |
| Add gridlines to DashboardPage LineChart | 1.0 |
| Add gridlines to PortfolioPage chart | 1.0 |
| Update ToggleableKindHistoryChart | 1.0 |
| Theme adaptation testing | 1.0 |
| **Total** | **~4.5 hours (0.5 day)** |

---

## Implementation Order

1. Create shared `chartGridlines.ts` utility
2. Apply to DashboardPage LineChart
3. Apply to PortfolioPage and ToggleableKindHistoryChart
4. Test with both light/dark themes

---

## Success Metrics

- Users can read chart values within ±5% accuracy without hovering
- Zero complaints about "hard to read chart values"
- Gridline visibility preference >80% in user testing
