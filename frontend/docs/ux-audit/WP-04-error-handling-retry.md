# Workplan: Add Error Handling with Retry Mechanisms

## Issue Reference
**Severity:** 4 (Critical)  
**Heuristic:** Visibility of System Status (#1), Help Users Recognize, Diagnose, and Recover From Errors (#9)

---

## What Needs to Be Done

### Implementation Steps

1. **Create `ErrorBoundary` component**
   - File: `frontend/src/components/ErrorBoundary.tsx` (new)
   - Catches React errors in component tree
   - Shows user-friendly error message with "Retry" button
   - Logs error details to console for debugging

2. **Create `ApiErrorHandler` hook**
   - File: `frontend/src/hooks/useApiError.ts` (new)
   - Wraps API calls with try/catch
   - Returns `{ data, error, retry }` tuple
   - Auto-retries failed requests once after 3 seconds

3. **Add error states to all Redux slices**
   - Files to modify:
     - `src/store/accountsSlice.ts` — add `error` field
     - `src/store/capitalSlice.ts` — add `error` field
     - `src/store/portfolioSlice.ts` — add `error` field
     - `src/store/pricesSlice.ts` — add `error` field
   - Pattern: `{ status: 'idle' | 'loading' | 'succeeded' | 'failed'; error?: string }`

4. **Add error UI components**
   - File: `frontend/src/components/ErrorBanner.tsx` (new)
   - Renders dismissible alert banner at top of page
   - Shows error message with retry button
   - Auto-dismisses after 10 seconds or on manual close

5. **Update all pages to handle errors**
   - Files to modify:
     - `src/pages/DashboardPage.tsx` — show error when capital summary fails
     - `src/pages/PortfolioPage.tsx` — show error when positions fail
     - `src/pages/CapitalPage.tsx` — show error on all fetch failures
     - `src/pages/IncomePage.tsx` — show error on income data failure
     - `src/pages/OperationsPage.tsx` — show error on operations fetch failure

6. **Add error logging service**
   - File: `frontend/src/utils/errorLogger.ts` (new)
   - Logs errors with context (page, user action, timestamp)
   - Sends to backend analytics endpoint if available
   - Falls back to console.log in development

### Technical Approach

```tsx
// ErrorBanner component
export const ErrorBanner = ({ message, onRetry, onDismiss }: Props) => (
  <Alert severity="error" variant="filled" action={
    <>
      <Button size="small" onClick={onRetry}>Retry</Button>
      <IconButton size="small" onClick={onDismiss}>✕</IconButton>
    </>
  }>
    {message}
  </Alert>
);

// In DashboardPage.tsx
const error = useSelector((state: RootState) => state.capital.error);
{error && (
  <ErrorBanner 
    message={`Failed to load capital data: ${error}`} 
    onRetry={() => dispatch(fetchCapitalSummary({ asOf, currency: 'RUB' }))}
    onDismiss={() => dispatch(resetError())}
  />
)}
```

---

## Why Change Is Needed

### User Impact
- **Current state:** Silent failures — users see blank charts or stale data with no indication of error
- **Problem:** Users can't distinguish between "no data" and "data failed to load"
- **Risk:** Users make financial decisions based on missing/stale data; lose trust in app
- **Benefit:** Clear error messages + retry options empower users to recover from failures

### Business Impact
- Reduces support tickets about "missing data" or "broken charts"
- Improves reliability perception — errors are expected, but silent failures aren't
- Critical for financial monitoring where data accuracy is paramount

---

## Risks & Mitigations

| Risk | Likelihood | Severity | Mitigation |
|------|-----------|----------|------------|
| Error banners cluttering UI | Medium | 2 | Auto-dismiss after 10s; only show one error at a time |
| Retry storms causing server overload | Low | 3 | Implement exponential backoff (3s, 6s, 12s); max 3 retries |
| Sensitive data in error messages | Medium | 4 | Sanitize error messages; never expose stack traces or internal URLs to users |
| Breaking existing Redux state shape | High | 3 | Add `error` field as optional; don't remove existing fields |

---

## Dependencies

- MUI `Alert`, `Button`, `IconButton` already installed
- Backend API must support error responses (already does via FastAPI)
- No new dependencies required

---

## Acceptance Criteria

- [ ] All pages show clear error message when API calls fail
- [ ] Error messages include retry button that re-attempts the failed action
- [ ] Errors auto-dismiss after 10 seconds or on manual close
- [ ] No sensitive data (URLs, tokens) exposed in user-facing errors
- [ ] Error banners don't overlap or stack excessively
- [ ] Existing functionality unaffected by error handling additions
- [ ] Mobile and desktop both show appropriate error states

---

## Estimated Effort

| Task | Hours |
|------|-------|
| Create `ErrorBoundary` component | 1.5 |
| Create `useApiError` hook | 2.0 |
| Add error fields to Redux slices (4 files) | 2.0 |
| Create `ErrorBanner` component | 1.5 |
| Update DashboardPage.tsx | 1.0 |
| Update PortfolioPage.tsx | 1.0 |
| Update CapitalPage.tsx | 1.5 |
| Update IncomePage.tsx + OperationsPage.tsx | 1.5 |
| Add error logging service | 1.0 |
| Testing & QA | 2.0 |
| **Total** | **~17 hours (2-3 days)** |

---

## Implementation Order

1. Create shared components (`ErrorBoundary`, `ErrorBanner`)
2. Update Redux slices to include error state
3. Add error handling to DashboardPage (most critical)
4. Update remaining pages
5. Add error logging service
6. Test with simulated API failures (network offline, 500 errors, timeouts)

---

## Success Metrics

- Zero user reports of "app shows no data" when it's actually an error
- Error retry success rate >80% on second attempt
- Average time to recover from error <15 seconds
- User testing shows clear understanding of error messages
