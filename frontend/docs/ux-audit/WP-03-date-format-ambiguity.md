# Workplan: Fix Date Format Ambiguity

## Issue Reference
**Severity:** 3 (Moderate)  
**Heuristic:** Match Between System and Real World (#2)

---

## What Needs to Be Done

### Implementation Steps

1. **Update date picker display format in AppLayout**
   - File: `src/components/AppLayout.tsx`
   - Change date TextField from default locale format to explicit format
   - Replace `05.12.2026` with `Dec 5, 2026` or `December 5, 2026`
   - Add tooltip explaining the format: `"Date format: Mon DD, YYYY"`

2. **Create date formatting utility**
   - File: `src/utils/dateFormat.ts` (new)
   - Export function `formatDisplayDate(dateStr: string): string`
   - Uses explicit month names to avoid ambiguity
   - Handles null/undefined gracefully

3. **Update all date displays across the app**
   - Files to modify:
     - `src/pages/DashboardPage.tsx` — history range labels
     - `src/components/HistoryRangeControls.tsx` — custom range display
     - `src/pages/PortfolioPage.tsx` — any date-related UI elements
   - Ensure consistent format everywhere

4. **Add locale detection and fallback**
   - File: `src/utils/dateFormat.ts`
   - Detect user's locale via `navigator.language`
   - Show format appropriate to locale (e.g., `5 Dec 2026` for EN-GB, `2026年12月5日` for JA)
   - Fallback to explicit English month names if locale unsupported

5. **Update Redux state for date handling**
   - File: `src/store/uiSlice.ts`
   - Ensure `asOf` field stores ISO format (`YYYY-MM-DD`) internally
   - Only format for display, never store formatted strings in state

### Technical Approach

```tsx
// src/utils/dateFormat.ts
export const formatDisplayDate = (dateStr: string | null): string => {
  if (!dateStr) return 'Select date';
  const date = new Date(`${dateStr}T00:00:00`);
  return date.toLocaleDateString('en-US', { 
    year: 'numeric', 
    month: 'short', 
    day: 'numeric' 
  }); // "Dec 5, 2026"
};

// In AppLayout.tsx
<TextField
  label="As of"
  type="date"
  value={asOf}
  InputLabelProps={{ shrink: true }}
  slotProps={{
    htmlInput: { 
      'aria-describedby': 'asof-date-format-help',
      title: `Date format: ${formatDisplayDate(asOf)}`
    }
  }}
/>
<Typography variant="caption" color="text.secondary" id="asof-date-format-help">
  Format: Mon DD, YYYY
</Typography>
```

---

## Why Change Is Needed

### User Impact
- **Current state:** Date picker shows `05.12.2026` — ambiguous (Dec 5 vs May 12)
- **Problem:** Users may select wrong dates, leading to incorrect financial analysis
- **Risk:** Misinterpretation of capital history; potential financial decision errors
- **Benefit:** Unambiguous dates prevent mistakes and build user confidence

### Business Impact
- Reduces support requests about "wrong data" caused by date confusion
- Improves international usability (app may be used by users in different regions)
- Critical for compliance/audit trails where exact dates matter

---

## Risks & Mitigations

| Risk | Likelihood | Severity | Mitigation |
|------|-----------|----------|------------|
| Breaking existing date parsing logic | Medium | 3 | Keep internal ISO format; only change display formatting |
| User confusion about new format on first view | Low | 1 | Add tooltip explaining format; use familiar month names |
| RTL language support issues | Low | 2 | Test with Arabic/Hebrew locales; ensure proper text direction |
| Performance from locale detection | Negligible | 1 | Cache locale result; only compute once on mount |

---

## Dependencies

- Existing date utilities (`src/utils/dateRange.ts`)
- Redux `uiSlice` for date state management
- No new dependencies required

---

## Acceptance Criteria

- [ ] All dates display with explicit month names (e.g., "Dec 5, 2026")
- [ ] Date picker input shows ISO format internally but displays formatted externally
- [ ] Tooltip explains date format on hover/focus
- [ ] No ambiguity for EN-US, EN-GB, RU, DE locales
- [ ] Existing date parsing functions still work (ISO format unchanged)
- [ ] Mobile and desktop both show readable formats

---

## Estimated Effort

| Task | Hours |
|------|-------|
| Create `dateFormat.ts` utility | 1.0 |
| Update AppLayout.tsx date picker | 1.5 |
| Update DashboardPage.tsx range labels | 1.0 |
| Update HistoryRangeControls.tsx | 1.0 |
| Add locale detection/fallback | 1.5 |
| Update PortfolioPage.tsx if needed | 0.5 |
| Testing across locales | 2.0 |
| **Total** | **~8 hours (1 day)** |

---

## Implementation Order

1. Create `dateFormat.ts` utility with basic formatting
2. Update AppLayout.tsx to use new formatter
3. Add locale detection and fallback logic
4. Update all other date displays in the app
5. Test with multiple locales and screen readers

---

## Success Metrics

- Zero user reports of "wrong dates" or "confusing date format"
- 100% of date displays use explicit month names
- User testing shows correct date interpretation >98% of time
- No regression in existing date parsing functionality
