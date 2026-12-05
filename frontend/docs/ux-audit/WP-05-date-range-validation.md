# Workplan: Add Date Range Validation

## Issue Reference
**Severity:** 3 (Moderate)  
**Heuristic:** Error Prevention (#5)

---

## What Needs to Be Done

### Implementation Steps

1. **Create date range validation utility**
   - File: `frontend/src/utils/dateValidation.ts` (new)
   - Export functions:
     - `validateDateRange(from: string, to: string): ValidationResult`
     - `isDateAfterMax(date: string): boolean` — check against 10-year cap
     - `formatDateError(error: DateValidationError): string`
   - Return `{ valid: boolean; message?: string }`

2. **Update HistoryRangeControls component**
   - File: `src/components/HistoryRangeControls.tsx`
   - Add validation before applying custom date ranges
   - Disable "Apply" button when range is invalid
   - Show inline error message below inputs

3. **Add max range enforcement**
   - Cap custom range at 10 years maximum
   - Show warning: `"Maximum range is 10 years"`
   - Auto-adjust "to" date if user selects too-wide a range

4. **Update usePersistedHistoryRange hook**
   - File: `src/hooks/usePersistedHistoryRange.ts`
   - Add validation before persisting custom ranges to localStorage
   - Reject invalid ranges; fall back to default preset

5. **Add validation to all pages using date ranges**
   - Files to modify:
     - `src/pages/DashboardPage.tsx` — validate capital history range
     - `src/pages/PortfolioPage.tsx` — validate broker history range
     - `src/pages/CapitalPage.tsx` — validate capital detail range

### Technical Approach

```tsx
// src/utils/dateValidation.ts
export type DateValidationError = 
  | { type: 'TO_BEFORE_FROM'; message: string }
  | { type: 'RANGE_TOO_WIDE'; maxYears: number; actualYears: number }
  | { type: 'FUTURE_DATE'; message: string };

export const validateDateRange = (from: string, to: string): ValidationResult => {
  if (!from || !to) return { valid: true }; // Let date picker handle empty state
  
  const fromDate = new Date(from);
  const toDate = new Date(to);
  
  if (toDate < fromDate) {
    return { 
      valid: false, 
      error: { type: 'TO_BEFORE_FROM', message: '"To" date must be after "From" date' } 
    };
  }
  
  const yearsDiff = (toDate.getTime() - fromDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
  if (yearsDiff > 10) {
    return { 
      valid: false, 
      error: { type: 'RANGE_TOO_WIDE', maxYears: 10, actualYears: Math.round(yearsDiff) } 
    };
  }
  
  return { valid: true };
};

// In HistoryRangeControls.tsx
const validation = validateDateRange(customFrom, customTo);
<Button disabled={!validation.valid || isApplying} onClick={handleApply}>
  Apply
</Button>
{validation.error && (
  <Typography color="error" variant="caption">{validation.error.message}</Typography>
)}
```

---

## Why Change Is Needed

### User Impact
- **Current state:** Users can select invalid date ranges (to before from, >10 years)
- **Problem:** Causes API errors, slow responses, or unexpected behavior
- **Risk:** App may crash or return corrupted data with out-of-range queries
- **Benefit:** Prevents user errors before they happen; reduces support tickets

### Business Impact
- Reduces backend load from invalid range requests
- Improves API reliability and response times
- Prevents potential data corruption from malformed queries

---

## Risks & Mitigations

| Risk | Likelihood | Severity | Mitigation |
|------|-----------|----------|------------|
| Breaking existing date range presets (1M, 3M, 6M, etc.) | Low | 2 | Only validate custom ranges; presets are pre-validated |
| User frustration with restrictions | Medium | 1 | Explain limits clearly; offer "Contact support for wider range" link |
| Validation logic duplicated across pages | Medium | 2 | Centralize in `dateValidation.ts` utility; import everywhere |

---

## Dependencies

- Existing date utilities (`src/utils/dateRange.ts`)
- `HistoryRangeControls.tsx` component (already exists)
- No new dependencies required

---

## Acceptance Criteria

- [ ] "To" date cannot be selected before "From" date in custom range picker
- [ ] Custom ranges >10 years show warning and are disabled
- [ ] Inline error messages explain why range is invalid
- [ ] Existing presets (1M, 3M, 6M, 1Y, 2Y, 5Y, ALL) still work
- [ ] Invalid ranges are not persisted to localStorage
- [ ] All pages using date ranges show validation feedback

---

## Estimated Effort

| Task | Hours |
|------|-------|
| Create `dateValidation.ts` utility | 1.5 |
| Update HistoryRangeControls.tsx | 2.0 |
| Update usePersistedHistoryRange hook | 1.0 |
| Add validation to DashboardPage.tsx | 0.5 |
| Add validation to PortfolioPage.tsx | 0.5 |
| Add validation to CapitalPage.tsx | 0.5 |
| Testing edge cases | 2.0 |
| **Total** | **~8 hours (1 day)** |

---

## Implementation Order

1. Create `dateValidation.ts` with core validation logic
2. Update HistoryRangeControls.tsx to use validator
3. Hook into usePersistedHistoryRange for persistence validation
4. Add validation feedback to all pages
5. Test edge cases: same-day ranges, future dates, leap years

---

## Success Metrics

- Zero API errors from invalid date ranges
- <1% of users attempt to select >10 year range (after warning)
- User testing shows 100% understanding of validation rules
- No regression in preset range functionality
