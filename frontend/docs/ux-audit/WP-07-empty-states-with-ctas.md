# Workplan: Improve Empty States with Call-to-Action Buttons

## Issue Reference
**Severity:** 3 (Moderate)  
**Heuristic:** Help and Documentation (#10), Match Between System and Real World (#2)

---

## What Needs to Be Done

### Implementation Steps

1. **Create `EmptyState` component**
   - File: `frontend/src/components/EmptyState.tsx` (new)
   - Props: `{ title; description; actionLabel?; onAction?; icon? }`
   - Renders centered empty state with optional CTA button
   - Uses MUI `Box`, `Typography`, `Button` components

2. **Update DashboardPage empty states**
   - File: `src/pages/DashboardPage.tsx`
   - Replace "No capital data yet." with actionable empty state
   - Add CTA: "Add Your First Account" → navigates to broker setup flow
   - Add descriptive text explaining what data is needed

3. **Update PortfolioPage empty states**
   - File: `src/pages/PortfolioPage.tsx`
   - Replace generic empty messages with specific CTAs
   - If no positions: "Import positions from your broker" or "Add manual balance"
   - Link to relevant documentation or import flow

4. **Update CapitalPage empty states**
   - File: `src/pages/CapitalPage.tsx`
   - Replace passive messages with guided CTAs
   - Show step-by-step onboarding if no accounts exist
   - "Step 1: Add a broker account" → link to accounts setup

5. **Update IncomePage and OperationsPage**
   - Files: `src/pages/IncomePage.tsx`, `src/pages/OperationsPage.tsx`
   - Show relevant empty states based on what data is missing
   - Provide direct links to import or add operations

6. **Add first-time user guidance**
   - File: `frontend/src/components/FirstTimeGuide.tsx` (new)
   - Detects if user has zero accounts and zero history
   - Shows inline guide: "Welcome! Here's how to get started:"
   - Step 1 → Add broker account, Step 2 → Import balances, Step 3 → View dashboard

### Technical Approach

```tsx
// EmptyState component
export const EmptyState = ({ title, description, actionLabel, onAction, icon }: Props) => (
  <Box textAlign="center" py={4}>
    {icon && <Box sx={{ mb: 2 }}>{icon}</Box>}
    <Typography variant="h6" gutterBottom>{title}</Typography>
    <Typography variant="body2" color="text.secondary" sx={{ mb: 3, maxWidth: 400, mx: 'auto' }}>
      {description}
    </Typography>
    {actionLabel && onAction && (
      <Button variant="contained" onClick={onAction}>
        {actionLabel}
      </Button>
    )}
  </Box>
);

// In DashboardPage.tsx
{history.length === 0 ? (
  <EmptyState
    title="No capital data yet"
    description="Add a broker account or manual balance to start tracking your capital over time."
    actionLabel="Add First Account"
    onAction={() => navigate('/brokers')}
  />
) : (
  <LineChart>...</LineChart>
)}
```

---

## Why Change Is Needed

### User Impact
- **Current state:** Empty states show passive messages like "No capital data yet" with no next steps
- **Problem:** New users don't know what to do; may think app is broken or useless
- **Risk:** Users abandon the app within first 5 minutes due to confusion about how to add data
- **Benefit:** Clear CTAs guide users to their first value quickly; reduces time-to-first-action

### Business Impact
- Improves activation rate (users who add at least one account)
- Reduces support tickets about "how do I get started?"
- Critical for self-hosted financial apps where users set up their own data

---

## Risks & Mitigations

| Risk | Likelihood | Severity | Mitigation |
|------|-----------|----------|------------|
| CTAs lead to dead ends if no setup flow exists | Medium | 3 | Ensure all CTA targets exist; add placeholder pages if needed |
| Empty states clutter dashboard for experienced users | Low | 1 | Only show empty states when data is truly missing; hide after first action |
| Onboarding guide annoys returning users | Medium | 2 | Show only on first visit (use localStorage flag); provide dismiss button |

---

## Dependencies

- Existing page components with empty state checks
- Router for navigation to setup/import flows
- No new dependencies required

---

## Acceptance Criteria

- [ ] All pages show actionable empty states when data is missing
- [ ] Empty states include clear CTA buttons linking to relevant setup/import flows
- [ ] First-time user guide appears only on initial visit (persisted in localStorage)
- [ ] Empty states are responsive and readable on mobile
- [ ] No empty state shown for users with existing data
- [ ] CTAs lead to working pages/flows (no 404s)

---

## Estimated Effort

| Task | Hours |
|------|-------|
| Create `EmptyState` component | 1.5 |
| Update DashboardPage.tsx empty state | 1.0 |
| Update PortfolioPage.tsx empty states | 1.0 |
| Update CapitalPage.tsx empty states | 1.5 |
| Update IncomePage + OperationsPage | 1.0 |
| Create `FirstTimeGuide` component | 2.0 |
| Testing across pages and devices | 1.5 |
| **Total** | **~9.5 hours (1-1.5 days)** |

---

## Implementation Order

1. Create shared `EmptyState` component
2. Update DashboardPage (highest impact — first page users see)
3. Update PortfolioPage and CapitalPage
4. Update IncomePage and OperationsPage
5. Create `FirstTimeGuide` for new user onboarding
6. Test all empty states with fresh install scenario

---

## Success Metrics

- First-time users add at least one account within 10 minutes >70% of time
- Zero support tickets about "how do I get started?"
- User testing shows clear understanding of next steps from empty states
- CTA click-through rate >40% on first visit
