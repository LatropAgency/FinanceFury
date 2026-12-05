# Workplan: Add Chart Zoom and Pan Functionality

## Issue Reference
**Severity:** 3 (Moderate)  
**Heuristic:** User Control and Freedom (#3), Flexibility and Efficiency of Use (#7)

---

## What Needs to Be Done

### Implementation Steps

1. **Add zoom controls to LineChart in DashboardPage**
   - File: `src/pages/DashboardPage.tsx`
   - Add `zoom` prop to LineChart for mouse wheel / pinch-to-zoom
   - Add "Reset Zoom" button that appears when chart is zoomed
   - Store zoom state in component; reset on date range change

2. **Add pan functionality to time series charts**
   - File: `src/pages/DashboardPage.tsx` + `src/components/ToggleableKindHistoryChart.tsx`
   - Enable horizontal scrolling/panning when zoomed in
   - Show scroll indicator when content overflows container
   - Add touch support for mobile panning

3. **Add zoom to PortfolioPage history chart**
   - File: `src/pages/PortfolioPage.tsx`
   - Same zoom/pan behavior as DashboardPage
   - Ensure zoom state is independent per page (Dashboard vs Portfolio)

4. **Create reusable ZoomControls component**
   - File: `frontend/src/components/ZoomControls.tsx` (new)
   - Props: `{ onZoomIn; onZoomOut; onReset; isZoomed }`
   - Renders +/- buttons and reset link
   - Used by all charts that support zoom

5. **Add keyboard shortcuts for zoom**
   - File: `src/hooks/useChartZoom.ts` (new hook)
   - `Ctrl + Scroll` to zoom in/out
   - `Ctrl + 0` to reset zoom
   - Prevent default browser zoom when chart is focused

6. **Update ToggleableKindHistoryChart for zoom**
   - File: `src/components/ToggleableKindHistoryChart.tsx`
   - Add zoom support to stacked area chart
   - Ensure stacking behavior is preserved when zoomed

### Technical Approach

```tsx
// In DashboardPage.tsx
const [zoomLevel, setZoomLevel] = useState(1);

<LineChart
  xAxis={[{
    data: historyDates,
    scaleType: 'time',
    min: zoomLevel > 1 ? historyDates[Math.max(0, Math.floor(historyDates.length / 4))] : undefined,
    max: zoomLevel > 1 ? historyDates[Math.min(historyDates.length - 1, Math.ceil(historyDates.length * 3 / 4))] : undefined,
  }]}
  series={[{ data: historySeries }]}
  onZoomChange={(domain) => {
    if (domain) setZoomLevel(2); // Mark as zoomed
  }}
>
  {zoomLevel > 1 && (
    <ZoomControls 
      onZoomIn={() => setZoomLevel(z => z + 0.5)}
      onZoomOut={() => setZoomLevel(z => Math.max(1, z - 0.5))}
      onReset={() => setZoomLevel(1)}
      isZoomed={zoomLevel > 1}
    />
  )}
</LineChart>

// ZoomControls component
export const ZoomControls = ({ onZoomIn, onZoomOut, onReset, isZoomed }: Props) => (
  <Stack direction="row" spacing={0.5} sx={{ position: 'absolute', top: 8, right: 8 }}>
    <IconButton size="small" onClick={onZoomIn}>+</IconButton>
    <IconButton size="small" onClick={onZoomOut}>-</IconButton>
    {isZoomed && <Button size="small" onClick={onReset}>Reset</Button>}
  </Stack>
);
```

---

## Why Change Is Needed

### User Impact
- **Current state:** Users can't zoom into specific time periods or pan through history
- **Problem:** Financial monitoring requires inspecting data points closely; full-history view hides details
- **Risk:** Users export data to spreadsheets for detailed analysis instead of using the app
- **Benefit:** Inline zoom/pan enables detailed inspection without leaving the dashboard

### Business Impact
- Reduces need for separate analytics/export features
- Improves user engagement with time series data
- Critical for traders/investors who monitor short-term fluctuations

---

## Risks & Mitigations

| Risk | Likelihood | Severity | Mitigation |
|------|-----------|----------|------------|
| Zoom state conflicts with date range filters | Medium | 3 | Reset zoom when date range changes; show notification "Zoom reset due to range change" |
| Touch gestures conflict with browser scroll on mobile | High | 2 | Use passive event listeners; only capture gestures within chart bounds |
| Performance degradation with many data points while zoomed | Low | 2 | Implement viewport-based rendering; only draw visible data points |

---

## Dependencies

- MUI `@mui/x-charts` already installed (supports zoom via `zoom` prop)
- Existing chart components (`LineChart`, `ToggleableKindHistoryChart`)
- No new dependencies required

---

## Acceptance Criteria

- [ ] All time series charts support mouse wheel zoom and touch pinch-to-zoom
- [ ] Zoom controls (+/-/Reset) visible when chart is zoomed
- [ ] Panning works with mouse drag and touch swipe
- [ ] Zoom state resets automatically when date range changes
- [ ] Keyboard shortcuts (Ctrl+Scroll, Ctrl+0) work correctly
- [ ] No performance degradation with 100+ data points while zoomed
- [ ] Mobile touch gestures don't conflict with browser scrolling

---

## Estimated Effort

| Task | Hours |
|------|-------|
| Create `ZoomControls` component | 1.5 |
| Add zoom to DashboardPage LineChart | 2.0 |
| Add zoom/pan to ToggleableKindHistoryChart | 2.5 |
| Add zoom to PortfolioPage chart | 1.5 |
| Create `useChartZoom` hook for keyboard shortcuts | 1.5 |
| Mobile touch gesture fixes | 2.0 |
| Performance optimization | 1.5 |
| Testing & QA | 2.0 |
| **Total** | **~14.5 hours (2 days)** |

---

## Implementation Order

1. Create shared `ZoomControls` component
2. Add zoom to DashboardPage LineChart (most visible, highest impact)
3. Update ToggleableKindHistoryChart (more complex due to stacking)
4. Update PortfolioPage chart
5. Add keyboard shortcuts via hook
6. Test on mobile with touch gestures
7. Performance test with large datasets

---

## Success Metrics

- Users zoom into charts >50% of time when viewing detailed history
- Zero complaints about "can't see details in charts"
- Zoom/pan interaction success rate >90% in user testing
- No performance issues with 200+ data points while zoomed
