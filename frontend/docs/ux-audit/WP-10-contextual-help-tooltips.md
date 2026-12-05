# Workplan: Add Contextual Help Tooltips for Complex Financial Terms

## Issue Reference
**Severity:** 3 (Moderate)  
**Heuristic:** Help Users Recognize, Diagnose, and Recover From Errors (#9), Match Between System and Real World (#2)

---

## What Needs to Be Done

### Implementation Steps

1. **Create reusable `HelpTooltip` component**
   - File: `frontend/src/components/HelpTooltip.tsx` (new)
   - Props: `{ text; details; placement?: 'top' | 'bottom' | 'start' | 'end' }`
   - Renders small "ⓘ" icon with expandable tooltip showing detailed explanation
   - Uses MUI `Tooltip` + `Typography` components

2. **Identify complex terms needing explanations**
   - Terms to document:
     - **"Capital"** — What it means in this app (total net worth across all accounts)
     - **"Haircut"** — Discount applied to asset values for risk adjustment
     - **"Equity"** — Broker account value (positions + cash, minus liabilities)
     - **"As of date"** — Snapshot date for historical capital values
     - **"Kind"** — Account type classification (broker, cash, margin, crypto)
     - **"Weight"** — Portfolio allocation percentage

3. **Add tooltips to DashboardPage**
   - File: `src/pages/DashboardPage.tsx`
   - Add help icon next to "Total capital" KPI title → explains calculation method
   - Add help icon next to "Capital composition" chart title → explains grouping logic
   - Add help icon next to "Capital by kind" subtitle → explains account type classification

4. **Add tooltips to PortfolioPage**
   - File: `src/pages/PortfolioPage.tsx`
   - Add help icons next to table column headers:
     - "Avg" — Average purchase price
     - "MV" — Market value (price × quantity)
     - "P&L" — Unrealized profit/loss (market value − cost basis)
     - "Weight" — Percentage of total portfolio

5. **Add tooltips to CapitalPage**
   - File: `src/pages/CapitalPage.tsx`
   - Add help icons next to financial terms in forms and tables
   - Explain formula fields and calculation methods

6. **Create help documentation page**
   - File: `frontend/src/pages/HelpPage.tsx` (new)
   - Comprehensive reference for all financial terms, calculations, and data sources
   - Accessible from header navigation ("Help" link) or via tooltips

### Technical Approach

```tsx
// HelpTooltip component
export const HelpTooltip = ({ text, details, placement = 'start' }: Props) => (
  <Tooltip 
    title={
      <Box>
        <Typography variant="body2" sx={{ mb: 0.5 }}>{text}</Typography>
        <Typography variant="caption" color="text.secondary">{details}</Typography>
      </Box>
    }
    placement={placement}
    arrow
  >
    <InfoOutlinedIcon 
      sx={{ fontSize: 14, color: 'text.secondary', cursor: 'help', ml: 0.5 }} 
    />
  </Tooltip>
);

// In DashboardPage.tsx
<Typography variant="h6">
  Total capital
  <HelpTooltip 
    text="Total capital is the sum of all leaf account values."
    details="Includes broker equity (positions + cash), cash balances, and margin accounts. All values are converted to the selected currency using the as-of date exchange rates."
  />
</Typography>

// In PortfolioPage.tsx table header
<SortableHeaderCell label="P&L">
  <HelpTooltip 
    text="Profit/Loss"
    details="Unrealized P&L = Market Value − Cost Basis. Positive values indicate gains; negative values indicate losses."
  />
</SortableHeaderCell>
```

---

## Why Change Is Needed

### User Impact
- **Current state:** Users encounter financial terms without understanding what they mean
- **Problem:** New users mistrust the data because they don't understand calculations
- **Risk:** Users abandon the app or make incorrect financial decisions due to misunderstanding
- **Benefit:** Clear explanations build trust and enable confident decision-making

### Business Impact
- Reduces support tickets about "what does this number mean?"
- Improves onboarding experience for non-financial users
- Critical for compliance — users must understand how their data is calculated

---

## Risks & Mitigations

| Risk | Likelihood | Severity | Mitigation |
|------|-----------|----------|------------|
| Too many tooltips clutter the UI | Medium | 2 | Limit to essential terms only; use subtle icon sizing |
| Tooltip text too long or technical | Low | 1 | Keep explanations concise; link to full documentation for details |
| Mobile users can't access tooltips easily | Medium | 2 | Use tap-to-expand on mobile instead of hover-only |

---

## Dependencies

- MUI `Tooltip`, `InfoOutlinedIcon` already installed
- Existing page components where terms appear
- No new dependencies required

---

## Acceptance Criteria

- [ ] All complex financial terms have help tooltips with clear explanations
- [ ] Tooltips are concise (≤2 sentences) with optional detailed links
- [ ] Tooltips work on mobile (tap to expand, not hover-only)
- [ ] Help icons are subtle and don't distract from data
- [ ] Comprehensive help page accessible from navigation
- [ ] No tooltip overlaps or layout shifts

---

## Estimated Effort

| Task | Hours |
|------|-------|
| Create `HelpTooltip` component | 1.5 |
| Identify terms needing explanations | 0.5 |
| Add tooltips to DashboardPage | 1.5 |
| Add tooltips to PortfolioPage table headers | 2.0 |
| Add tooltips to CapitalPage | 1.5 |
| Create HelpPage documentation | 2.0 |
| Mobile responsiveness fixes | 1.0 |
| Testing & QA | 1.5 |
| **Total** | **~11 hours (1-1.5 days)** |

---

## Implementation Order

1. Create shared `HelpTooltip` component with mobile tap support
2. Add tooltips to DashboardPage (most visible terms)
3. Update PortfolioPage table headers (highest density of complex terms)
4. Update CapitalPage forms and tables
5. Create HelpPage documentation
6. Test on mobile and desktop

---

## Success Metrics

- Zero support tickets about "what does this mean?" for documented terms
- Tooltip interaction rate >30% on first visit (users actively seeking explanations)
- User testing shows correct understanding of financial terms >90% after reading tooltips
- HelpPage views per session >2 for new users
