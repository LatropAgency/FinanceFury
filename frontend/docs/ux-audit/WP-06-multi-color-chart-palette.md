# Workplan: Add Multi-Color Chart Palette for Account Types

## Issue Reference
**Severity:** 3 (Moderate)  
**Heuristic:** Recognition Rather Than Recall (#6), Match Between System and Real World (#2)

---

## What Needs to Be Done

### Implementation Steps

1. **Define color palette for account kinds**
   - File: `frontend/src/utils/chartColors.ts` — extend existing file
   - Create mapping of account kind → hex color:
     ```ts
     export const ACCOUNT_KIND_COLORS = {
       broker: '#1976D2',    // Blue
       cash: '#43A047',      // Green
       margin: '#FB8C00',    // Orange
       crypto: '#AB47BC',    // Purple
       default: '#757575',   // Grey for unknown kinds
     } as const;
     ```
   - Export function `getKindColor(kind?: string): string`

2. **Update ToggleablePieChart to use multi-color palette**
   - File: `src/components/ToggleablePieChart.tsx`
   - Assign each segment a color from `ACCOUNT_KIND_COLORS` based on account kind
   - Add legend showing color → kind mapping with percentages
   - Handle cases where segments exceed available colors (cycle through palette)

3. **Update ToggleableKindHistoryChart to use multi-color palette**
   - File: `src/components/ToggleableKindHistoryChart.tsx`
   - Each stacked area gets a distinct color from the palette
   - Legend always visible above chart, not just at bottom
   - Clicking a kind in legend toggles visibility (already implemented — keep it)

4. **Update PortfolioPage pie chart**
   - File: `src/pages/PortfolioPage.tsx`
   - Position segments colored by account type (broker, cash, etc.)
   - Add hover tooltip showing ticker + sector + color-coded kind

5. **Add persistent legend panel component**
   - File: `frontend/src/components/ChartLegend.tsx` (new)
   - Props: `{ items: Array<{ label; color; visible; onClick }> }`
   - Shows colored swatches with labels and percentages
   - Click to toggle visibility
   - Used by both pie and area charts

6. **Update CapitalPage charts**
   - File: `src/pages/CapitalPage.tsx`
   - Apply multi-color palette to all capital breakdown charts
   - Ensure colors are consistent across all pages

### Technical Approach

```tsx
// In ToggleablePieChart.tsx
import { ACCOUNT_KIND_COLORS, getKindColor } from '../utils/chartColors';

const segments = data.map((item, index) => ({
  ...item,
  color: item.kind ? getKindColor(item.kind) : palette[index % palette.length],
}));

// In ChartLegend.tsx
export const ChartLegend = ({ items }: Props) => (
  <Stack direction="row" flexWrap="wrap" gap={1.5} sx={{ mb: 2 }}>
    {items.map((item) => (
      <Box key={item.label} sx={{ display: 'flex', alignItems: 'center', gap: 0.5, opacity: item.visible ? 1 : 0.4 }}>
        <Box sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: item.color }} />
        <Typography variant="body2">{item.label} ({item.percentage}%)</Typography>
      </Box>
    ))}
  </Stack>
);
```

---

## Why Change Is Needed

### User Impact
- **Current state:** All chart segments use a single blue color — impossible to distinguish account types at a glance
- **Problem:** Users must hover every segment to identify what it represents; slow and error-prone
- **Risk:** Misinterpretation of portfolio composition; users can't quickly assess risk concentration
- **Benefit:** Instant visual differentiation of broker, cash, margin, crypto accounts across all charts

### Business Impact
- Enables multi-broker support without confusing users
- Critical for portfolio analysis where account type distribution matters
- Prepares app for future features (crypto tracking, margin monitoring)

---

## Risks & Mitigations

| Risk | Likelihood | Severity | Mitigation |
|------|-----------|----------|------------|
| Color blindness — some users can't distinguish palette colors | Medium | 3 | Add pattern overlays or labels on segments; test with color-blind simulator |
| More account kinds added later exceed palette size | Low | 2 | Implement algorithmic color generation as fallback; document max supported kinds |
| Existing single-color charts break | High | 3 | Make `getKindColor` return existing blue for undefined kind; backward compatible |

---

## Dependencies

- Existing chart components (`ToggleablePieChart`, `ToggleableKindHistoryChart`)
- Existing color utilities (`src/utils/chartColors.ts`) — extend, don't replace
- MUI components already installed

---

## Acceptance Criteria

- [ ] Each account kind has a distinct, accessible color in the palette
- [ ] All charts (pie, area, line) use consistent colors for same account kinds
- [ ] Legend always visible above/beside charts with percentages
- [ ] Hover tooltips show account kind + value + percentage
- [ ] Colors pass WCAG AA contrast ratio against dark/light backgrounds
- [ ] Existing single-kind charts still render correctly (backward compatible)
- [ ] Color-blind users can distinguish kinds via labels/patterns

---

## Estimated Effort

| Task | Hours |
|------|-------|
| Define color palette + `getKindColor` utility | 1.0 |
| Create `ChartLegend` component | 2.0 |
| Update ToggleablePieChart | 2.5 |
| Update ToggleableKindHistoryChart | 2.5 |
| Update PortfolioPage charts | 1.5 |
| Update CapitalPage charts | 1.5 |
| Accessibility testing (color-blind simulation) | 2.0 |
| **Total** | **~13 hours (1.5-2 days)** |

---

## Implementation Order

1. Define color palette in `chartColors.ts` with accessibility review
2. Create shared `ChartLegend` component
3. Update ToggleablePieChart (simplest chart to modify)
4. Update ToggleableKindHistoryChart (more complex, has toggle logic)
5. Update PortfolioPage and CapitalPage charts
6. Test with color-blind simulators; adjust palette if needed

---

## Success Metrics

- Users identify account types without hovering >90% of the time
- Zero complaints about "can't tell accounts apart" in charts
- Color palette passes WCAG AA contrast requirements
- Consistent colors across all chart components
