import { Paper, Stack, Typography } from "@mui/material";

import { CHART_PAPER_PADDING, PAGE_STACK_SPACING } from "../theme/layoutTokens";

const TERMS: Array<{ term: string; description: string }> = [
  {
    term: "Capital",
    description:
      "Sum of leaf account values in the selected display currency, after haircuts. Broker accounts contribute equity (positions plus cash).",
  },
  {
    term: "Haircut",
    description: "Risk discount applied to an account value before it contributes to total capital.",
  },
  {
    term: "Equity",
    description: "Broker account net value: market value of open positions plus cash on the as-of date.",
  },
  {
    term: "As of date",
    description: "Snapshot date used for balances, prices, FX rates, and historical charts.",
  },
  {
    term: "Kind",
    description: "Account classification such as broker, bank, cash, crypto, or steam.",
  },
  {
    term: "Weight",
    description: "Position market value divided by total portfolio market value.",
  },
  {
    term: "P&L",
    description: "Unrealized profit or loss: market value minus remaining cost for open positions.",
  },
];

export const HelpPage = () => {
  return (
    <Stack spacing={PAGE_STACK_SPACING} data-test-id="page-help">
      <Typography variant="h4" sx={{ typography: { xs: "h5", sm: "h4" } }}>
        Financial terms
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Quick reference for labels used across the dashboard, portfolio, and capital pages.
      </Typography>
      <Stack spacing={1.5}>
        {TERMS.map((item) => (
          <Paper key={item.term} sx={{ p: CHART_PAPER_PADDING, bgcolor: "var(--bg-elevated)" }} elevation={0}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              {item.term}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {item.description}
            </Typography>
          </Paper>
        ))}
      </Stack>
    </Stack>
  );
};