# Workplan: Add Chart Hover Tooltips

## Issue Reference
**Severity:** 4 (Critical)  
**Heuristic:** User Control and Freedom (#3), Recognition Rather Than Recall (#6)

---

## What Needs to Be Done

### Implementation Steps

1. **Create reusable `ChartTooltip` component**
   - File: `frontend/src/components/ChartTooltip.tsx`
   - Props: `{ xLabel?: string; yLabel?: string; valueFormatter?: (value: number) => string }`
   - Renders floating tooltip with formatted values, date labels, and currency symbols
   - Uses MUI `Paper` + custom CSS for positioning

2. **Add hover tooltips to LineChart in DashboardPage**
   - File: `src/pages/DashboardPage.tsx`
   - Add `onValueChange` callback to LineChart
   - Show tooltip with exact date and USD amount on hover
   - Format values using existing `formatConvertedMoney` utility

3. **Add hover tooltips to ToggleablePieChart**
   - File: `src/components/ToggleablePieChart.tsx`
   - Add segment hover state showing label, value, and percentage
   - Tooltip appears near hovered segment with formatted currency

4. **Add hover tooltips to ToggleableKindHistoryChart**
   - File: `src/components/ToggleableKindHistoryChart.tsx`
   - Show stacked tooltip with each kind's contribution at hovered date
   - Display total + breakdown by account type (broker, cash, margin)

5. **Add hover tooltips to PortfolioPage charts**
   - File: `src/pages/PortfolioPage.tsx`
   - Add tooltips to position pie chart and history line chart
   - Show ticker name, quantity, price, P&L on hover

6. **Ensure tooltip accessibility**
   - Add `role="tooltip"` attributes
   - Ensure keyboard users can access values via table alternative
   - Test with screen reader (tooltips should not interfere)

### Technical Approach

```tsx
// LineChart with tooltip
const [hoveredValue, setHoveredValue] = useState<number | null>(null);

<LineChart
  series={[{
    data: historySeries,
    onValueChange: (value) => setHoveredValue(value),
  }]}
>
  {hoveredValue != null && (
    <ChartTooltip 
      xLabel={currentDate} 
      yLabel="Total" 
      valueFormatter={(v) => formatConvertedMoney(v, displayCurrency)} 
    />
  )}
</LineChart>
```

---

## Why Change Is Needed

### User Impact
- **Current state:** Users can only estimate values from chart axes
- **Problem:** Financial decisions require precise numbers; estimates cause mistrust
- **Risk:** Users export data to spreadsheets instead of using the app for analysis
- **Benefit:** Instant value access without leaving the dashboard; builds confidence in displayed numbers

### Business Impact
- Reduces need for data export features (users get what they need inline)
- Improves decision-making speed during market hours
- Critical for P&L monitoring where exact amounts matter

---

## Risks & Mitigations

| Risk | Likelihood | Severity | Mitigation |
|------|-----------|----------|------------|
| Tooltip overlaps chart data on small screens | Medium | 2 | Position tooltip above/below based on viewport; add scroll container |
| Performance degradation with many data points | Low | 2 | Debounce hover events; only render tooltip for visible range |
| Touch devices show persistent tooltips | Medium | 1 | Hide tooltip after tap; use `onPress` to toggle visibility |
| Tooltip text truncation on narrow viewports | Low | 1 | Use responsive font sizing; wrap long labels |

---

## Dependencies

- Existing chart components (`LineChart`, `ToggleablePieChart`, `ToggleableKindHistoryChart`)
- Currency formatting utilities (`src/utils/currency.ts`)
- MUI components already installed

---

## Acceptance Criteria

- [ ] All charts show hover tooltips with exact values and dates
- [ ] Tooltips are readable on mobile (320px width) and desktop
- [ ] Tooltips don't overlap or obscure chart data
- [ ] Currency formatting matches existing app standards
- [ ] Tooltip appears within 100ms of hover
- [ ] No tooltip on empty/zero-value data points
- [ ] Screen readers are not confused by tooltips

---

## Estimated Effort

| Task | Hours |
|------|-------|
| Create `ChartTooltip` component | 2.0 |
| Add tooltips to DashboardPage LineChart | 1.5 |
| Add tooltips to ToggleablePieChart | 2.0 |
| Add tooltips to ToggleableKindHistoryChart | 2.5 |
| Add tooltips to PortfolioPage charts | 2.0 |
| Mobile responsiveness fixes | 1.5 |
| Testing & QA | 2.0 |
| **Total** | **~13.5 hours (1.5-2 days)** |

---

## Implementation Order

1. Create shared `ChartTooltip` component with responsive positioning
2. Add tooltips to DashboardPage charts (most visible, highest impact)
3. Update ToggleablePieChart and ToggleableKindHistoryChart
4. Update PortfolioPage charts
5. Test on mobile, tablet, desktop
6. Performance test with 100+ data points

---

## Success Metrics

- Users access chart values without exporting to spreadsheets
- Tooltip interaction success rate >95% in user testing
- Zero complaints about "can't read exact numbers"
- Average hover-to-value time <2 seconds
