import { Box, Paper, Stack, Typography } from "@mui/material";

import { SectionHeading } from "../components/ui";
import { LineChart } from "@mui/x-charts";
import { useCallback, useEffect, useMemo } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";

import { HistoryRangeControls } from "../components/HistoryRangeControls";
import { HeroMetricCard } from "../components/ui";
import { SkeletonCard } from "../components/SkeletonCard";
import { useDelayedLoading } from "../hooks/useDelayedLoading";
import { sliceSeriesWindow, useChartZoom } from "../hooks/useChartZoom";
import { HelpTooltip } from "../components/HelpTooltip";
import { ZoomControls } from "../components/ZoomControls";
import { ToggleableKindHistoryChart } from "../components/ToggleableKindHistoryChart";
import { ToggleablePieChart } from "../components/ToggleablePieChart";
import { usePersistedHistoryRange } from "../hooks/usePersistedHistoryRange";
import { AppDispatch, RootState } from "../store";
import { EmptyState } from "../components/EmptyState";
import { FirstTimeGuide } from "../components/FirstTimeGuide";
import { PageErrorBanner } from "../components/PageErrorBanner";
import { clearCapitalError, fetchCapitalHistory, fetchCapitalSummary } from "../store/capitalSlice";
import { formatDisplayDate, formatDisplayDateRange } from "../utils/dateFormat";
import { HISTORY_RANGE_LABELS } from "../utils/dateRange";
import { lineChartHorizontalGrid } from "../utils/chartGrid";
import { axisChartTooltip } from "../utils/chartTooltip";
import { formatAmountWithSymbol } from "../utils/currency";
import { CHART_PAPER_PADDING, PAGE_STACK_SPACING } from "../theme/layoutTokens";

export const DashboardPage = () => {
  const dispatch = useDispatch<AppDispatch>();
  const navigate = useNavigate();
  const accounts = useSelector((state: RootState) => state.accounts.items);
  const asOf = useSelector((state: RootState) => state.ui.asOf);
  const displayCurrency = useSelector((state: RootState) => state.ui.displayCurrency);
  const capital = useSelector((state: RootState) => state.capital.summary);
  const history = useSelector((state: RootState) => state.capital.history);
  const capitalStatus = useSelector((state: RootState) => state.capital.status);
  const capitalError = useSelector((state: RootState) => state.capital.error);
  const historyStatus = useSelector((state: RootState) => state.capital.historyStatus);

  const showSummaryLoading = useDelayedLoading(capitalStatus === "loading", {
    hasData: Boolean(capital),
  });
  const showHistoryLoading = useDelayedLoading(historyStatus === "loading", {
    hasData: history.length > 0,
  });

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

  const handleRetryDashboard = useCallback(() => {
    void dispatch(fetchCapitalSummary({ asOf, currency: displayCurrency }));
    void dispatch(
      fetchCapitalHistory({
        currency: displayCurrency,
        from: appliedFrom,
        to: appliedTo,
      }),
    );
  }, [appliedFrom, appliedTo, asOf, dispatch, displayCurrency]);

  useEffect(() => {
    void dispatch(fetchCapitalSummary({ asOf, currency: displayCurrency }));
  }, [asOf, dispatch, displayCurrency]);

  useEffect(() => {
    void dispatch(
      fetchCapitalHistory({
        currency: displayCurrency,
        from: appliedFrom,
        to: appliedTo,
      }),
    );
  }, [appliedFrom, appliedTo, dispatch, displayCurrency]);

  const pieData = useMemo(() => {
    if (!capital) {
      return [];
    }
    const grouped = new Map<string, { label: string; value: number }>();
    for (const component of capital.components) {
      const id = component.parent_id ?? component.account_id;
      const label = component.parent_name ?? component.name;
      const current = grouped.get(id) ?? { label, value: 0 };
      current.value += Number(component.amount_reporting);
      grouped.set(id, current);
    }
    return [...grouped.entries()].map(([id, item]) => ({
      id,
      value: item.value,
      label: item.label,
    }));
  }, [capital]);

  const historySeries = useMemo(
    () => history.map((point) => Number(point.total)),
    [history],
  );

  const historyDates = useMemo(
    () => history.map((point) => new Date(`${point.date}T00:00:00`)),
    [history],
  );

  const capitalHistoryZoom = useChartZoom(history.length);
  const zoomedHistoryDates = useMemo(
    () => sliceSeriesWindow(historyDates, capitalHistoryZoom.startIndex, capitalHistoryZoom.endIndex),
    [capitalHistoryZoom.endIndex, capitalHistoryZoom.startIndex, historyDates],
  );
  const zoomedHistorySeries = useMemo(
    () => sliceSeriesWindow(historySeries, capitalHistoryZoom.startIndex, capitalHistoryZoom.endIndex),
    [capitalHistoryZoom.endIndex, capitalHistoryZoom.startIndex, historySeries],
  );

  const rangeLabel =
    rangePreset === "custom"
      ? formatDisplayDateRange(appliedFrom, appliedTo)
      : HISTORY_RANGE_LABELS[rangePreset];

  const formatDisplay = (amount: string | number | null | undefined) =>
    formatAmountWithSymbol(amount, displayCurrency);

  const showFirstTimeGuide = accounts.length === 0 && history.length === 0 && !showSummaryLoading;

  return (
    <Stack spacing={PAGE_STACK_SPACING} data-test-id="page-dashboard">
      <FirstTimeGuide show={showFirstTimeGuide} />
      <PageErrorBanner
        error={capitalError}
        context="Failed to load dashboard data"
        onRetry={handleRetryDashboard}
        onDismiss={() => dispatch(clearCapitalError())}
        data-test-id="dashboard-error-banner"
      />
      <Typography variant="h4" sx={{ typography: { xs: "h5", sm: "h4" } }}>
        Dashboard
      </Typography>
      {showSummaryLoading ? (
        <SkeletonCard variant="kpi" data-test-id="kpi-total-capital-loading" />
      ) : (
        <HeroMetricCard
          title="Total capital"
          value={formatDisplay(capital?.total)}
          hint="Sum of every leaf account in the selected currency, after haircuts. A broker account contributes its equity: open positions plus cash."
          testId="kpi-total-capital"
          secondary={[
            `${accounts.length} ${accounts.length === 1 ? "account" : "accounts"}`,
            `as of ${formatDisplayDate(asOf)}`,
          ]}
        />
      )}

      <Box
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: { xs: "1fr", md: "1fr 1.4fr" },
        }}
      >
        <Paper sx={{ p: CHART_PAPER_PADDING, minHeight: { xs: 280, sm: 360 }, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0} data-test-id="chart-capital-composition">
          <Stack direction="row" spacing={1} sx={{ display: "inline-flex", alignItems: "center" }}>
            <SectionHeading gutterBottom>Capital composition</SectionHeading>
            <HelpTooltip
              text="Grouped capital by account or account group."
              details="Each slice is a parent account; leaf broker, cash, and other accounts roll up into total capital."
              data-test-id="help-capital-composition"
            />
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Grouped by account. A group includes its leaf accounts.
          </Typography>
          {showSummaryLoading ? null : pieData.length === 0 ? (
            <EmptyState
              title="No capital data yet"
              description="Create accounts and add balances or broker data to see how capital is distributed."
              actionLabel="Set up accounts"
              onAction={() => navigate("/capital/accounts")}
              data-test-id="pie-capital-empty"
            />
          ) : (
            <ToggleablePieChart
              data={pieData}
              height={280}
              innerRadius={50}
              isLoading={showSummaryLoading}
              testId="pie-capital-composition"
              formatValue={(amount) => formatDisplay(amount)}
            />
          )}
        </Paper>
        <Paper sx={{ p: CHART_PAPER_PADDING, minHeight: { xs: 320, sm: 420 }, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0} data-test-id="chart-capital-history">
          <Stack spacing={2} sx={{ mb: 1 }}>
            <Box>
              <SectionHeading>Capital history ({displayCurrency})</SectionHeading>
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
            {history.length > 5 ? (
              <ZoomControls
                isZoomed={capitalHistoryZoom.isZoomed}
                onZoomIn={capitalHistoryZoom.zoomIn}
                onZoomOut={capitalHistoryZoom.zoomOut}
                onReset={capitalHistoryZoom.reset}
                testId="capital-history-zoom"
              />
            ) : null}
          </Stack>
          {showHistoryLoading ? (
            <SkeletonCard variant="chart" height={280} data-test-id="capital-history-loading" />
          ) : history.length > 0 ? (
            <LineChart
              xAxis={[
                {
                  data: zoomedHistoryDates,
                  scaleType: "time",
                  valueFormatter: (value) =>
                    value instanceof Date ? value.toLocaleDateString("ru-RU") : String(value),
                },
              ]}
              series={[
                {
                  data: zoomedHistorySeries,
                  label: `Total (${displayCurrency})`,
                  showMark: false,
                  curve: "stepAfter",
                  valueFormatter: (value) => formatDisplay(value),
                },
              ]}
              height={280}
              margin={{ left: 70, right: 16, top: 24, bottom: 40 }}
              tooltip={axisChartTooltip}
              grid={lineChartHorizontalGrid}
            />
          ) : (
            <EmptyState
              title="No capital history yet"
              description="Add a broker account or manual balance snapshot to start tracking capital over time."
              actionLabel="Add account"
              onAction={() => navigate("/capital/accounts")}
              data-test-id="capital-history-empty"
            />
          )}
        </Paper>
      </Box>

      <Paper sx={{ p: CHART_PAPER_PADDING, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0} data-test-id="chart-capital-by-kind-history">
        <Stack spacing={1} sx={{ mb: 1 }}>
          <Stack direction="row" spacing={1} sx={{ display: "inline-flex", alignItems: "center" }}>
            <SectionHeading>Capital by kind over time ({displayCurrency})</SectionHeading>
            <HelpTooltip
              text="Account type classification over time."
              details="Kinds (broker, cash, crypto, etc.) are stacked to show how capital mix changes across the selected range."
              data-test-id="help-capital-by-kind"
            />
          </Stack>
          <Typography variant="body2" color="text.secondary">
            Stacked by account type for {rangeLabel}. Click a kind to exclude or include it.
          </Typography>
        </Stack>
        {!showHistoryLoading && history.length === 0 ? (
          <EmptyState
            title="No kind history yet"
            description="Kind breakdown appears after capital history data is available from balances or broker activity."
            actionLabel="Add balance"
            onAction={() => navigate("/capital/balances")}
            data-test-id="kind-history-empty"
          />
        ) : (
          <ToggleableKindHistoryChart
            history={history}
            baseCurrency={displayCurrency}
            displayCurrency={displayCurrency}
            rates={{ RUB: 1, [displayCurrency]: 1 }}
            isLoading={showHistoryLoading}
            testId="chart-capital-by-kind"
          />
        )}
      </Paper>
    </Stack>
  );
};
