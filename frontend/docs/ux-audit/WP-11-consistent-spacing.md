# Workplan: Standardize Spacing Across Dashboard Sections

## Issue Reference
**Severity:** 2 (Minor)  
**Heuristic:** Consistency and Standards (#4), Aesthetic and Minimalist Design (#8)

---

## What Needs to Be Done

### Implementation Steps

1. **Define spacing tokens in theme.ts**
   - File: `src/theme/theme.ts`
   - Add custom spacing scale to MUI theme:
     ```ts
     spacing: {
       xs: 4,    // 0.25rem
       sm: 8,    // 0.5rem
       md: 12,   // 0.75rem (existing spacing={3})
       lg: 16,   // 1rem
       xl: 24,   // 1.5rem
     }
     ```

2. **Create `SectionSpacing` component**
   - File: `frontend/src/components/SectionSpacing.tsx` (new)
   - Props: `{ size?: 'sm' | 'md' | 'lg'; children }`
   - Renders `<Box sx={{ mb: token }} />` for consistent vertical spacing
   - Replaces hardcoded `spacing={3}` and inline `sx={{ mb: X }}` patterns

3. **Audit all pages for inconsistent spacing**
   - Files to review:
     - `src/pages/DashboardPage.tsx` — currently uses `spacing={3}` in Stack, but varies elsewhere
     - `src/pages/PortfolioPage.tsx` — check Paper padding and section gaps
     - `src/pages/CapitalPage.tsx` — verify consistent spacing between sections
     - `src/components/AppLayout.tsx` — ensure header/footer spacing matches

4. **Standardize Paper/Card padding**
   - Ensure all chart containers use consistent padding: `p={{ xs: 1.5, sm: 2 }}`
   - Verify KPI cards have matching internal spacing
   - Check that empty states have appropriate vertical padding

5. **Update DashboardPage to use standardized spacing**
   - Replace all inline `sx={{ mb: X }}` with `<SectionSpacing size="md" />`
   - Ensure consistent gap between KPI card, pie chart, line chart, and area chart
   - Target: uniform 24px (spacing.md) gaps between major sections

### Technical Approach

```tsx
// SectionSpacing component
export const SectionSpacing = ({ size = 'md', children }: Props) => {
  const spacingMap = { sm: 'spacing.sm', md: 'spacing.md', lg: 'spacing.lg' };
  return <Box sx={{ mb: theme => theme.spacing(spacingMap[size]) }}>{children}</Box>;
};

// In DashboardPage.tsx — before (inconsistent)
<Stack spacing={3}>
  <KpiCard />
</Stack>
<Box sx={{ display: 'grid', gap: 2 }}> {/* pie + line charts */}
  <Paper sx={{ p: { xs: 1.5, sm: 2 } }}><PieChart /></Paper>
  <Paper sx={{ p: { xs: 2, sm: 3 } }}><LineChart /></Paper> {/* different padding! */}
</Box>

// In DashboardPage.tsx — after (consistent)
<Stack spacing={0}>
  <SectionSpacing size="md">
    <KpiCard />
  </SectionSpacing>
  <SectionSpacing size="lg">
    <Paper sx={{ p: 'spacing.md' }}><PieChart /></Paper>
  </SectionSpacing>
  <SectionSpacing size="lg">
    <Paper sx={{ p: 'spacing.md' }}><LineChart /></Paper>
  </SectionSpacing>
</Stack>
```

---

## Why Change Is Needed

### User Impact
- **Current state:** Inconsistent vertical spacing between sections creates visual rhythm disruption
- **Problem:** Users find it harder to scan and parse information when spacing varies unpredictably
- **Risk:** Professional appearance suffers; app feels unfinished or hastily assembled
- **Benefit:** Consistent spacing improves readability, reduces cognitive load, and creates a polished feel

### Business Impact
- Improves perceived quality of the application
- Reduces need for pixel-pushing design reviews
- Sets foundation for future UI consistency improvements

---

## Risks & Mitigations

| Risk | Likelihood | Severity | Mitigation |
|------|-----------|----------|------------|
| Spacing changes affect layout on mobile | Medium | 2 | Test all pages at 320px, 768px, 1024px breakpoints after changes |
| Existing tests check exact pixel values | Low | 1 | Update test assertions if spacing is hardcoded in selectors |

---

## Dependencies

- MUI theme system already in place (`src/theme/theme.ts`)
- No new dependencies required

---

## Acceptance Criteria

- [ ] All pages use consistent vertical spacing between major sections (24px target)
- [ ] All Paper/Card components use identical padding values across pages
- [ ] Spacing tokens defined in theme.ts and referenced consistently
- [ ] No layout shifts or content overflow at any breakpoint
- [ ] Mobile view maintains readability with standardized spacing

---

## Estimated Effort

| Task | Hours |
|------|-------|
| Define spacing tokens in theme.ts | 0.5 |
| Create `SectionSpacing` component | 1.0 |
| Audit all pages for spacing inconsistencies | 1.0 |
| Update DashboardPage spacing | 1.5 |
| Update PortfolioPage spacing | 1.0 |
| Update CapitalPage spacing | 1.0 |
| Mobile responsiveness testing | 1.5 |
| **Total** | **~7.5 hours (1 day)** |

---

## Implementation Order

1. Define spacing tokens in theme.ts
2. Create shared `SectionSpacing` component
3. Update DashboardPage (most visible, highest impact)
4. Update remaining pages
5. Test across all breakpoints
6. Document spacing conventions in README

---

## Success Metrics

- Zero design review comments about "spacing inconsistency"
- User testing shows improved scan speed (>20% faster than before)
- Consistent visual rhythm across all dashboard sections
