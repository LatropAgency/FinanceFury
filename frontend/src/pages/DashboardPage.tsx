import { Box, Paper, Stack, Typography } from "@mui/material";
import { LineChart } from "@mui/x-charts";
import { useEffect, useMemo } from "react";
import { useDispatch, useSelector } from "react-redux";

import { HistoryRangeControls } from "../components/HistoryRangeControls";
import { KpiCard } from "../components/KpiCard";
import { ToggleableKindHistoryChart } from "../components/ToggleableKindHistoryChart";
import { ToggleablePieChart } from "../components/ToggleablePieChart";
import { usePersistedHistoryRange } from "../hooks/usePersistedHistoryRange";
import { AppDispatch, RootState } from "../store";
import { fetchCapitalHistory, fetchCapitalSummary } from "../store/capitalSlice";
import { HISTORY_RANGE_LABELS } from "../utils/dateRange";
import { convertAmount, formatConvertedMoney, formatMoneyWithSymbol } from "../utils/currency";

const CAPITAL_BASE = "RUB";

export const DashboardPage = () => {
  const dispatch = useDispatch<AppDispatch>();
  const asOf = useSelector((state: RootState) => state.ui.asOf);
  const displayCurrency = useSelector((state: RootState) => state.ui.displayCurrency);
  const asOfRates = useSelector((state: RootState) => state.prices.asOfRates);
  const capital = useSelector((state: RootState) => state.capital.summary);
  const history = useSelector((state: RootState) => state.capital.history);
  const historyStatus = useSelector((state: RootState) => state.capital.historyStatus);

  const {
    rangePreset,
    customFrom,
    customTo,
    appliedFrom,
    appliedTo,
    setCustomFrom,
    setCustomTo,
    handlePresetChange,
    handleApplyCustomRange,
  } = usePersistedHistoryRange(asOf);

  useEffect(() => {
    void dispatch(fetchCapitalSummary({ asOf, currency: CAPITAL_BASE }));
  }, [asOf, dispatch]);

  useEffect(() => {
    void dispatch(
      fetchCapitalHistory({
        currency: CAPITAL_BASE,
        from: appliedFrom,
        to: appliedTo,
      }),
    );
  }, [appliedFrom, appliedTo, dispatch]);

  const pieData = useMemo(() => {
    if (!capital) {
      return [];
    }
    const grouped = new Map<string, { label: string; value: number }>();
    for (const component of capital.components) {
      const id = component.parent_id ?? component.account_id;
      const label = component.parent_name ?? component.name;
      const converted = convertAmount(
        Number(component.amount_reporting),
        CAPITAL_BASE,
        displayCurrency,
        asOfRates,
      );
      const current = grouped.get(id) ?? { label, value: 0 };
      current.value += converted ?? Number(component.amount_reporting);
      grouped.set(id, current);
    }
    return [...grouped.entries()].map(([id, item]) => ({
      id,
      value: item.value,
      label: item.label,
    }));
  }, [asOfRates, capital, displayCurrency]);

  const historySeries = useMemo(
    () =>
      history.map((point) => {
        const converted = convertAmount(Number(point.total), CAPITAL_BASE, displayCurrency, asOfRates);
        return converted ?? Number(point.total);
      }),
    [asOfRates, displayCurrency, history],
  );

  const historyDates = useMemo(
    () => history.map((point) => new Date(`${point.date}T00:00:00`)),
    [history],
  );

  const rangeLabel =
    rangePreset === "custom"
      ? `${appliedFrom ?? "start"} → ${appliedTo ?? "end"}`
      : HISTORY_RANGE_LABELS[rangePreset];

  const formatDisplay = (amount: string | number | null | undefined, fromCurrency: string) =>
    formatMoneyWithSymbol(amount, fromCurrency, displayCurrency, asOfRates);

  return (
    <Stack spacing={3} data-test-id="page-dashboard">
      <Typography variant="h4" sx={{ typography: { xs: "h5", sm: "h4" } }}>
        Dashboard
      </Typography>
      <Box sx={{ maxWidth: { md: 360 } }}>
        <KpiCard
          title="Total capital"
          value={formatDisplay(capital?.total, CAPITAL_BASE)}
          hint="Sum of every leaf account in the selected currency, after haircuts. A broker account contributes its equity: open positions plus cash."
          testId="kpi-total-capital"
        />
      </Box>

      <Box
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: { xs: "1fr", md: "1fr 1.4fr" },
        }}
      >
        <Paper sx={{ p: { xs: 1.5, sm: 2 }, minHeight: { xs: 280, sm: 360 }, overflow: "hidden", maxWidth: "100%" }} elevation={0} data-test-id="chart-capital-composition">
          <Typography variant="h6" gutterBottom>
            Capital composition
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Grouped by account. A group includes its leaf accounts.
          </Typography>
          <ToggleablePieChart
            data={pieData}
            height={280}
            innerRadius={50}
            emptyText="No capital data yet."
            testId="pie-capital-composition"
            formatValue={(amount) =>
              formatConvertedMoney(amount, displayCurrency, displayCurrency, asOfRates)
            }
          />
        </Paper>
        <Paper sx={{ p: { xs: 1.5, sm: 2 }, minHeight: { xs: 320, sm: 420 }, overflow: "hidden", maxWidth: "100%" }} elevation={0} data-test-id="chart-capital-history">
          <Stack spacing={2} sx={{ mb: 1 }}>
            <Box>
              <Typography variant="h6">Capital history ({displayCurrency})</Typography>
              <Typography variant="body2" color="text.secondary">
                Total across accounts ({rangeLabel})
              </Typography>
            </Box>
            <HistoryRangeControls
              preset={rangePreset}
              customFrom={customFrom}
              customTo={customTo}
              onPresetChange={handlePresetChange}
              onCustomFromChange={setCustomFrom}
              onCustomToChange={setCustomTo}
              onApplyCustom={handleApplyCustomRange}
              testIdPrefix="capital-range"
            />
          </Stack>
          {historyStatus === "loading" ? (
            <Typography color="text.secondary">Loading capital history…</Typography>
          ) : history.length > 0 ? (
            <LineChart
              xAxis={[
                {
                  data: historyDates,
                  scaleType: "time",
                  valueFormatter: (value) =>
                    value instanceof Date ? value.toLocaleDateString("ru-RU") : String(value),
                },
              ]}
              series={[
                {
                  data: historySeries,
                  label: `Total (${displayCurrency})`,
                  showMark: false,
                  curve: "stepAfter",
                  valueFormatter: (value) =>
                    formatConvertedMoney(value, displayCurrency, displayCurrency, asOfRates),
                },
              ]}
              height={280}
              margin={{ left: 70, right: 16, top: 24, bottom: 40 }}
            />
          ) : (
            <Typography color="text.secondary">
              Add balances or broker operations to see history.
            </Typography>
          )}
        </Paper>
      </Box>

      <Paper sx={{ p: { xs: 1.5, sm: 2 }, overflow: "hidden", maxWidth: "100%" }} elevation={0} data-test-id="chart-capital-by-kind-history">
        <Stack spacing={1} sx={{ mb: 1 }}>
          <Typography variant="h6">Capital by kind over time ({displayCurrency})</Typography>
          <Typography variant="body2" color="text.secondary">
            Stacked by account type for {rangeLabel}. Click a kind to exclude or include it.
          </Typography>
        </Stack>
        {historyStatus === "loading" ? (
          <Typography color="text.secondary">Loading capital history…</Typography>
        ) : (
          <ToggleableKindHistoryChart
            history={history}
            baseCurrency={CAPITAL_BASE}
            displayCurrency={displayCurrency}
            rates={asOfRates}
            height={320}
            testId="chart-capital-by-kind"
            emptyText="Add balances or broker operations to see kind history."
          />
        )}
      </Paper>
    </Stack>
  );
};
