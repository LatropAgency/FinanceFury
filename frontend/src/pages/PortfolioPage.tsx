import {
  Alert,
  Box,
  Paper,
  Stack,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { BarChart, LineChart } from "@mui/x-charts";
import { useTheme } from "@mui/material/styles";
import { useCallback, useEffect, useMemo } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";

import { formatPct, Position } from "../api/client";
import { BrokerSectionTabs } from "../components/BrokerSectionTabs";
import { TableColumnsHeader } from "../components/ColumnVisibilityMenu";
import { HistoryRangeControls } from "../components/HistoryRangeControls";
import { KpiCard } from "../components/KpiCard";
import { ScrollableTable } from "../components/ScrollableTable";
import { SkeletonCard } from "../components/SkeletonCard";
import { useDelayedLoading } from "../hooks/useDelayedLoading";
import { SortableHeaderCell } from "../components/SortableHeaderCell";
import { ToggleablePieChart } from "../components/ToggleablePieChart";
import { useBrokerId } from "../hooks/useBrokerId";
import { ColumnOption, useColumnVisibility } from "../hooks/useColumnVisibility";
import { usePersistedHistoryRange } from "../hooks/usePersistedHistoryRange";
import { sliceSeriesWindow, useChartZoom } from "../hooks/useChartZoom";
import { HelpTooltip } from "../components/HelpTooltip";
import { ZoomControls } from "../components/ZoomControls";
import { useTableSort } from "../hooks/useTableSort";
import { AppDispatch, RootState } from "../store";
import { EmptyState } from "../components/EmptyState";
import { PageErrorBanner } from "../components/PageErrorBanner";
import {
  clearPortfolioError,
  fetchBrokerHistory,
  fetchBrokerSummary,
  fetchPositions,
} from "../store/portfolioSlice";
import { formatAmount, formatAmountWithSymbol } from "../utils/currency";
import { CHART_PAPER_PADDING, PAGE_STACK_SPACING } from "../theme/layoutTokens";
import { formatDisplayDateRange } from "../utils/dateFormat";
import { HISTORY_RANGE_LABELS } from "../utils/dateRange";
import { lineChartHorizontalGrid } from "../utils/chartGrid";
import { axisBarChartTooltip, axisChartTooltip } from "../utils/chartTooltip";

const POSITIONS_COLUMNS: Array<ColumnOption> = [
  { id: "name", label: "Name" },
  { id: "ticker", label: "Ticker" },
  { id: "sector", label: "Sector" },
  { id: "type", label: "Type" },
  { id: "quantity", label: "Qty" },
  { id: "avg", label: "Avg" },
  { id: "price", label: "Price" },
  { id: "mv", label: "MV" },
  { id: "pnl", label: "P&L" },
  { id: "pnlPct", label: "P&L %" },
  { id: "weight", label: "Weight" },
  { id: "realized", label: "Realized" },
  { id: "dividends", label: "Dividends" },
];

/** Positive → green; negative → red. */
const pnlColor = (value: number | null): string | undefined => {
  if (value === null || Number.isNaN(value) || value === 0) {
    return undefined;
  }
  return value > 0 ? "success.main" : "error.main";
};

/** Open P&L = market value − cost. A higher price is a gain (green). */
const totalPnl = (position: Position): number | null => {
  if (position.missing_price || position.unrealized === null) {
    return null;
  }
  const value = Number(position.unrealized);
  return Number.isFinite(value) ? value : null;
};

/** P&L as a fraction of remaining cost. */
const totalPnlPct = (position: Position): number | null => {
  const pnl = totalPnl(position);
  if (pnl === null) {
    return null;
  }
  const cost = Number(position.cost);
  if (!Number.isFinite(cost) || cost === 0) {
    return null;
  }
  return pnl / cost;
};

export const PortfolioPage = () => {
  const theme = useTheme();
  const dispatch = useDispatch<AppDispatch>();
  const navigate = useNavigate();
  const asOf = useSelector((state: RootState) => state.ui.asOf);
  const displayCurrency = useSelector((state: RootState) => state.ui.displayCurrency);
  const unrealizedProfitColor = theme.palette.success.main;
  const unrealizedLossColor = theme.palette.error.main;
  const brokerId = useBrokerId();
  const summary = useSelector((state: RootState) => state.portfolio.summary);
  const positions = useSelector((state: RootState) => state.portfolio.positions);
  const history = useSelector((state: RootState) => state.portfolio.history);
  const portfolioError = useSelector((state: RootState) => state.portfolio.error);
  const portfolioStatus = useSelector((state: RootState) => state.portfolio.status);
  const historyStatus = useSelector((state: RootState) => state.portfolio.historyStatus);
  const positionsStatus = useSelector((state: RootState) => state.portfolio.positionsStatus);
  const reportingCurrency = summary?.currency ?? displayCurrency;

  const showSummaryLoading = useDelayedLoading(portfolioStatus === "loading", {
    hasData: Boolean(summary),
  });
  const showHistoryLoading = useDelayedLoading(historyStatus === "loading", {
    hasData: history.length > 0,
  });
  const showPositionsLoading = useDelayedLoading(positionsStatus === "loading", {
    hasData: positions.length > 0,
  });

  const formatDisplay = useCallback(
    (amount: string | number | null | undefined) => formatAmount(amount),
    [],
  );

  const formatDisplayWithSymbol = useCallback(
    (amount: string | number | null | undefined) =>
      formatAmountWithSymbol(amount, reportingCurrency),
    [reportingCurrency],
  );

  const toChartNumber = useCallback((amount: number) => amount, []);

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
    if (!brokerId) {
      return;
    }
    void dispatch(fetchBrokerSummary({ accountId: brokerId, asOf, currency: displayCurrency }));
    void dispatch(fetchPositions({ accountId: brokerId, asOf, currency: displayCurrency }));
  }, [asOf, brokerId, dispatch, displayCurrency]);

  useEffect(() => {
    if (!brokerId) {
      return;
    }
    void dispatch(
      fetchBrokerHistory({
        accountId: brokerId,
        from: appliedFrom,
        to: appliedTo,
        currency: displayCurrency,
      }),
    );
  }, [appliedFrom, appliedTo, brokerId, dispatch, displayCurrency]);

  const handleRetryPortfolio = useCallback(() => {
    if (!brokerId) {
      return;
    }
    void dispatch(fetchBrokerSummary({ accountId: brokerId, asOf, currency: displayCurrency }));
    void dispatch(fetchPositions({ accountId: brokerId, asOf, currency: displayCurrency }));
    void dispatch(
      fetchBrokerHistory({
        accountId: brokerId,
        from: appliedFrom,
        to: appliedTo,
        currency: displayCurrency,
      }),
    );
  }, [appliedFrom, appliedTo, asOf, brokerId, dispatch, displayCurrency]);

  const pricedPositions = useMemo(
    () =>
      [...positions]
        .filter((position) => position.market_value !== null)
        .sort((a, b) => Number(b.market_value) - Number(a.market_value)),
    [positions],
  );

  const positionLabel = (ticker: string, name: string | null) =>
    name ? `${name} (${ticker})` : ticker;

  const cashAmount = summary?.cash != null ? Number(summary.cash) : 0;
  const cashDisplay = Number.isFinite(cashAmount) && cashAmount > 0 ? toChartNumber(cashAmount) : 0;

  const tickerPieData = useMemo(() => {
    const slices = pricedPositions.map((position) => ({
      id: position.ticker,
      label: positionLabel(position.ticker, position.name),
      value: toChartNumber(Number(position.market_value)),
    }));
    if (cashDisplay > 0) {
      slices.push({ id: "cash", label: "Cash", value: cashDisplay });
    }
    return slices;
  }, [cashDisplay, toChartNumber, pricedPositions]);

  const sectorData = useMemo(() => {
    const map = new Map<string, number>();
    pricedPositions.forEach((position) => {
      const sector = position.sector || "Unknown";
      map.set(sector, (map.get(sector) ?? 0) + toChartNumber(Number(position.market_value)));
    });
    const slices = Array.from(map.entries()).map(([label, value]) => ({ id: label, label, value }));
    if (cashDisplay > 0) {
      slices.push({ id: "cash", label: "Cash", value: cashDisplay });
    }
    return slices;
  }, [cashDisplay, toChartNumber, pricedPositions]);

  const unrealizedByTicker = useMemo(
    () =>
      [...positions]
        .filter((position) => Number(position.unrealized) !== 0)
        .sort((a, b) => Number(b.unrealized) - Number(a.unrealized))
        .map((position) => ({
          ticker: position.ticker,
          unrealized: toChartNumber(Number(position.unrealized)),
        })),
    [toChartNumber, positions],
  );

  const dividendsByTicker = useMemo(
    () =>
      [...positions]
        .filter((position) => Number(position.dividends) !== 0)
        .sort((a, b) => Number(b.dividends) - Number(a.dividends))
        .map((position) => ({
          ticker: position.ticker,
          dividends: toChartNumber(Number(position.dividends)),
        })),
    [toChartNumber, positions],
  );

  const historyDataset = useMemo(
    () =>
      history.map((point) => ({
        date: point.date,
        remaining_cost: toChartNumber(Number(point.remaining_cost)),
        net_deposits: toChartNumber(Number(point.net_deposits)),
      })),
    [toChartNumber, history],
  );

  const costHistoryZoom = useChartZoom(historyDataset.length);
  const zoomedHistoryDataset = useMemo(
    () =>
      sliceSeriesWindow(historyDataset, costHistoryZoom.startIndex, costHistoryZoom.endIndex),
    [costHistoryZoom.endIndex, costHistoryZoom.startIndex, historyDataset],
  );

  const getPositionValue = useCallback((row: Position, key: string) => {
    switch (key) {
      case "name":
        return row.name ?? row.lat_name ?? "";
      case "ticker":
        return row.ticker;
      case "sector":
        return row.sector ?? "";
      case "type":
        return row.type_name ?? "";
      case "quantity":
        return row.quantity;
      case "avg":
        return row.average_price;
      case "price":
        return row.price;
      case "mv":
        return row.market_value;
      case "pnl":
        return totalPnl(row);
      case "pnlPct":
        return totalPnlPct(row);
      case "weight":
        return row.weight;
      case "realized":
        return row.realized;
      case "dividends":
        return row.dividends;
      default:
        return null;
    }
  }, []);

  const {
    sortedRows: sortedPositions,
    sort: positionsSort,
    handleSort: handlePositionsSort,
  } = useTableSort(positions, getPositionValue, { key: "mv", direction: "desc" });

  const {
    visible: positionCols,
    isVisible: isPositionColVisible,
    handleToggle: handleTogglePositionCol,
    handleReset: handleResetPositionCols,
    handleShowAll: handleShowAllPositionCols,
  } = useColumnVisibility("portfolio-positions", POSITIONS_COLUMNS);

  const historyDateLabels = useMemo(() => history.map((point) => point.date), [history]);

  const historyTickInterval = useMemo(() => {
    const count = historyDateLabels.length;
    if (count <= 31) {
      return undefined;
    }
    const step = count <= 93 ? 3 : count <= 186 ? 7 : count <= 400 ? 14 : 30;
    return (_value: string, index: number) =>
      index === 0 || index === count - 1 || index % step === 0;
  }, [historyDateLabels.length]);

  const formatHistoryDate = (value: string | Date) => {
    const iso = value instanceof Date ? value.toISOString().slice(0, 10) : value;
    const [year, month, day] = iso.split("-").map(Number);
    if (!year || !month || !day) {
      return String(value);
    }
    return new Date(year, month - 1, day).toLocaleDateString("ru-RU");
  };

  const rangeLabel =
    rangePreset === "custom"
      ? formatDisplayDateRange(appliedFrom, appliedTo)
      : HISTORY_RANGE_LABELS[rangePreset];

  if (!brokerId) {
    return <Alert severity="info">Select or create a broker account.</Alert>;
  }

  return (
    <Stack spacing={PAGE_STACK_SPACING} data-test-id="page-portfolio">
      <PageErrorBanner
        error={portfolioError}
        context="Failed to load portfolio data"
        onRetry={handleRetryPortfolio}
        onDismiss={() => dispatch(clearPortfolioError())}
        data-test-id="portfolio-error-banner"
      />
      <BrokerSectionTabs segment="portfolio" />
      <Typography variant="h4" sx={{ typography: { xs: "h5", sm: "h4" } }}>
        Portfolio
      </Typography>
      <Box
        data-test-id="portfolio-kpis"
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: {
            xs: "1fr",
            sm: "repeat(2, minmax(0, 1fr))",
            md: "repeat(3, minmax(0, 1fr))",
            lg: "repeat(4, minmax(0, 1fr))",
          },
        }}
      >
        {showSummaryLoading
          ? Array.from({ length: 8 }, (_, index) => (
              <SkeletonCard
                key={`portfolio-kpi-skeleton-${index}`}
                variant="kpi"
                data-test-id={index === 0 ? "portfolio-kpis-loading" : undefined}
              />
            ))
          : null}
        {!showSummaryLoading ? (
          <>
        <KpiCard
          title="Equity"
          value={formatDisplayWithSymbol(summary?.equity)}
          hint="Value of this broker account: market value of open positions plus cash."
          testId="kpi-equity"
        />
        <KpiCard
          title="Cash"
          value={formatDisplayWithSymbol(summary?.cash)}
          hint="Cash left on the account after deposits, withdrawals, buys, sells, dividends, and fees, as of the selected date."
          testId="kpi-cash"
        />
        <KpiCard
          title="Market value"
          value={formatDisplayWithSymbol(summary?.market_value)}
          hint="Value of open positions using the latest price on or before the selected date."
          testId="kpi-market-value"
        />
        <KpiCard
          title="Dividends"
          value={formatDisplayWithSymbol(summary?.dividends)}
          hint="Dividends received on this account up to the selected date. They remain in cash, so they are already part of equity."
          testId="kpi-dividends"
        />
        <KpiCard
          title="Fees paid"
          value={formatDisplayWithSymbol(summary?.fees == null ? null : Math.abs(Number(summary.fees)))}
          hint="Broker commissions paid on this account up to the selected date. Taxes are shown separately."
          testId="kpi-fees"
        />
        <KpiCard
          title="Taxes"
          value={formatDisplayWithSymbol(summary?.taxes == null ? null : Math.abs(Number(summary.taxes)))}
          hint="Taxes paid on this broker account up to the selected date, including tax withheld from dividends."
          testId="kpi-taxes"
        />
        <KpiCard
          title="Deposits"
          value={formatDisplayWithSymbol(summary?.deposits)}
          hint="Money deposited into this broker account up to the selected date."
          testId="kpi-deposits"
        />
        <KpiCard
          title="Withdrawals"
          value={formatDisplayWithSymbol(summary?.withdrawals)}
          hint="Money withdrawn from this broker account up to the selected date."
          testId="kpi-withdrawals"
        />
        <KpiCard
          title="Unrealized"
          value={formatDisplayWithSymbol(summary?.unrealized)}
          hint="Open profit or loss: current market value of positions minus what they cost. A higher price is a gain."
          testId="kpi-unrealized"
        />
        <KpiCard
          title="XIRR"
          value={summary?.xirr == null ? "—" : formatPct(summary.xirr)}
          hint="Annualized money-weighted return for this broker. Deposits count as money you put in, withdrawals as money you took out, and equity on the selected date is the ending value."
          testId="kpi-xirr"
        />
        <KpiCard
          title="Identity"
          value={formatDisplayWithSymbol(summary?.identity)}
          subtitle="Should be ~0"
          hint="Reconciliation check: equity minus net deposits, dividends, fees, taxes, realized P&L, and unrealized P&L. A value near zero means the ledger matches."
          testId="kpi-identity"
        />
          </>
        ) : null}
      </Box>
      {summary?.missing_prices?.length ? (
        <Alert severity="warning">Missing prices: {summary.missing_prices.join(", ")}</Alert>
      ) : null}

      <Paper sx={{ p: CHART_PAPER_PADDING, overflow: "hidden", maxWidth: "100%" }} elevation={0} data-test-id="chart-cost-over-time">
        <Stack spacing={2} sx={{ mb: 2 }}>
          <Box>
            <Typography variant="h6">Cost over time ({displayCurrency})</Typography>
            <Typography variant="body2" color="text.secondary">
              Daily remaining cost and net deposits (deposits − withdrawals) ({rangeLabel}
              {history.length ? `, ${history.length} days` : ""})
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
            testIdPrefix="cost-range"
          />
          {historyDataset.length > 5 ? (
            <ZoomControls
              isZoomed={costHistoryZoom.isZoomed}
              onZoomIn={costHistoryZoom.zoomIn}
              onZoomOut={costHistoryZoom.zoomOut}
              onReset={costHistoryZoom.reset}
              testId="cost-history-zoom"
            />
          ) : null}
        </Stack>
        {showHistoryLoading ? (
          <SkeletonCard variant="chart" height={320} data-test-id="cost-history-loading" />
        ) : history.length > 0 ? (
          <LineChart
            dataset={zoomedHistoryDataset}
            xAxis={[
              {
                dataKey: "date",
                scaleType: "point",
                tickInterval: historyTickInterval,
                valueFormatter: (value) => formatHistoryDate(String(value)),
                tickLabelStyle: {
                  angle: historyDateLabels.length > 20 ? 45 : 0,
                  textAnchor: historyDateLabels.length > 20 ? "start" : "middle",
                  fontSize: 10,
                },
              },
            ]}
            series={[
              {
                dataKey: "remaining_cost",
                label: "Remaining cost",
                valueFormatter: (value) => formatDisplay(value),
                showMark: false,
                curve: "stepAfter",
              },
              {
                dataKey: "net_deposits",
                label: "Net deposits",
                valueFormatter: (value) => formatDisplay(value),
                showMark: false,
                curve: "stepAfter",
              },
            ]}
            height={320}
            margin={{
              left: 70,
              right: 16,
              top: 24,
              bottom: historyDateLabels.length > 20 ? 64 : 40,
            }}
            tooltip={axisChartTooltip}
            grid={lineChartHorizontalGrid}
          />
        ) : (
          <EmptyState
            title="No cost history yet"
            description="Import broker operations or add trades to build cost and deposit history for this account."
            actionLabel="Import operations"
            onAction={() => navigate(`/brokers/${brokerId}/operations`)}
            data-test-id="cost-history-empty"
          />
        )}
      </Paper>

      <Box
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" },
        }}
      >
        <Paper sx={{ p: CHART_PAPER_PADDING, minHeight: { xs: 280, sm: 340 }, overflow: "hidden", maxWidth: "100%" }} elevation={0} data-test-id="chart-ticker-allocation">
          <Typography variant="h6" gutterBottom>
            Allocation by ticker
          </Typography>
          <ToggleablePieChart
            data={tickerPieData}
            height={280}
            emptyText="No priced positions or cash."
            isLoading={showPositionsLoading}
            testId="pie-ticker-allocation"
            formatValue={(amount) => formatDisplay(amount)}
          />
        </Paper>
        <Paper sx={{ p: CHART_PAPER_PADDING, minHeight: { xs: 280, sm: 340 }, overflow: "hidden", maxWidth: "100%" }} elevation={0} data-test-id="chart-sector-allocation">
          <Typography variant="h6" gutterBottom>
            Allocation by sector
          </Typography>
          <ToggleablePieChart
            data={sectorData}
            height={280}
            emptyText="No priced positions or cash."
            isLoading={showPositionsLoading}
            testId="pie-sector-allocation"
            formatValue={(amount) => formatDisplay(amount)}
          />
        </Paper>
      </Box>

      <Box
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" },
        }}
      >
        <Paper sx={{ p: CHART_PAPER_PADDING, minHeight: { xs: 280, sm: 360 }, overflow: "hidden", maxWidth: "100%" }} elevation={0} data-test-id="chart-unrealized-by-ticker">
          <Typography variant="h6" gutterBottom>
            Unrealized P&amp;L by ticker
          </Typography>
          {unrealizedByTicker.length ? (
            <BarChart
              layout="horizontal"
              yAxis={[
                {
                  data: unrealizedByTicker.map((position) => position.ticker),
                  scaleType: "band",
                },
              ]}
              series={[
                {
                  data: unrealizedByTicker.map((position) => {
                    const value = position.unrealized;
                    return value > 0 ? value : null;
                  }),
                  label: "Gain",
                  color: unrealizedProfitColor,
                  valueFormatter: (value) => formatDisplay(value),
                },
                {
                  data: unrealizedByTicker.map((position) => {
                    const value = position.unrealized;
                    return value < 0 ? value : null;
                  }),
                  label: "Loss",
                  color: unrealizedLossColor,
                  valueFormatter: (value) => formatDisplay(value),
                },
              ]}
              height={Math.max(280, unrealizedByTicker.length * 36)}
              margin={{ left: 80, right: 16 }}
              tooltip={axisBarChartTooltip}
              slotProps={{
                legend: { hidden: true },
              }}
            />
          ) : (
            <Typography color="text.secondary">No unrealized P&amp;L yet.</Typography>
          )}
        </Paper>
        <Paper sx={{ p: CHART_PAPER_PADDING, minHeight: { xs: 280, sm: 360 }, overflow: "hidden", maxWidth: "100%" }} elevation={0} data-test-id="chart-dividends-by-ticker">
          <Typography variant="h6" gutterBottom>
            Dividends by ticker
          </Typography>
          {dividendsByTicker.length ? (
            <BarChart
              layout="horizontal"
              yAxis={[
                {
                  data: dividendsByTicker.map((position) => position.ticker),
                  scaleType: "band",
                },
              ]}
              series={[
                {
                  data: dividendsByTicker.map((position) => position.dividends),
                  label: "Dividends",
                  valueFormatter: (value) => formatDisplay(value),
                },
              ]}
              height={Math.max(280, dividendsByTicker.length * 36)}
              margin={{ left: 80, right: 16 }}
              tooltip={axisBarChartTooltip}
            />
          ) : (
            <Typography color="text.secondary">No dividends recorded.</Typography>
          )}
        </Paper>
      </Box>

      <Paper sx={{ p: CHART_PAPER_PADDING, overflow: "hidden", maxWidth: "100%" }} elevation={0} data-test-id="positions-panel">
        <TableColumnsHeader
          title="Positions"
          columns={POSITIONS_COLUMNS}
          visible={positionCols}
          onToggle={handleTogglePositionCol}
          onReset={handleResetPositionCols}
          onShowAll={handleShowAllPositionCols}
          testId="positions-columns"
        />
        <Typography variant="caption" color="text.secondary" sx={{ display: "inline-flex", alignItems: "center", mb: 1 }}>
          Avg = average purchase price; MV = market value; P&amp;L = unrealized gain/loss; Weight = allocation share.
          <HelpTooltip
            text="Position column definitions."
            details="P&L compares market value to remaining cost. Weight is the position market value divided by total portfolio market value."
            data-test-id="help-positions-columns"
          />
        </Typography>
        {showPositionsLoading ? (
          <SkeletonCard variant="table" height={280} data-test-id="positions-table-loading" />
        ) : positions.length === 0 ? (
          <EmptyState
            title="No open positions"
            description="Import operations from your broker or wait for the as-of date to include open holdings."
            actionLabel="Go to operations"
            onAction={() => navigate(`/brokers/${brokerId}/operations`)}
            data-test-id="positions-empty"
          />
        ) : (
        <ScrollableTable minWidth={960} data-test-id="positions-table">
            <TableHead>
              <TableRow>
                {isPositionColVisible("name") ? (
                  <SortableHeaderCell label="Name" sortKey="name" sort={positionsSort} onSort={handlePositionsSort} />
                ) : null}
                {isPositionColVisible("ticker") ? (
                  <SortableHeaderCell label="Ticker" sortKey="ticker" sort={positionsSort} onSort={handlePositionsSort} />
                ) : null}
                {isPositionColVisible("sector") ? (
                  <SortableHeaderCell label="Sector" sortKey="sector" sort={positionsSort} onSort={handlePositionsSort} />
                ) : null}
                {isPositionColVisible("type") ? (
                  <SortableHeaderCell label="Type" sortKey="type" sort={positionsSort} onSort={handlePositionsSort} />
                ) : null}
                {isPositionColVisible("quantity") ? (
                  <SortableHeaderCell label="Qty" sortKey="quantity" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                ) : null}
                {isPositionColVisible("avg") ? (
                  <SortableHeaderCell label="Avg" sortKey="avg" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                ) : null}
                {isPositionColVisible("price") ? (
                  <SortableHeaderCell label="Price" sortKey="price" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                ) : null}
                {isPositionColVisible("mv") ? (
                  <SortableHeaderCell label="MV" sortKey="mv" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                ) : null}
                {isPositionColVisible("pnl") ? (
                  <SortableHeaderCell label="P&L" sortKey="pnl" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                ) : null}
                {isPositionColVisible("pnlPct") ? (
                  <SortableHeaderCell label="P&L %" sortKey="pnlPct" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                ) : null}
                {isPositionColVisible("weight") ? (
                  <SortableHeaderCell label="Weight" sortKey="weight" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                ) : null}
                {isPositionColVisible("realized") ? (
                  <SortableHeaderCell label="Realized" sortKey="realized" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                ) : null}
                {isPositionColVisible("dividends") ? (
                  <SortableHeaderCell label="Dividends" sortKey="dividends" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                ) : null}
              </TableRow>
            </TableHead>
            <TableBody>
              {sortedPositions.map((position) => {
                const pnl = totalPnl(position);
                const color = pnlColor(pnl);
                const realizedValue = Number(position.realized);
                const realizedColor = pnlColor(
                  Number.isFinite(realizedValue) ? realizedValue : null,
                );
                return (
                  <TableRow
                    key={position.ticker}
                    sx={{ bgcolor: position.missing_price ? "warning.light" : undefined }}
                  >
                    {isPositionColVisible("name") ? (
                      <TableCell>{position.name ?? position.lat_name ?? "—"}</TableCell>
                    ) : null}
                    {isPositionColVisible("ticker") ? (
                      <TableCell
                        sx={{
                          color,
                          fontWeight: color ? 700 : undefined,
                        }}
                        data-test-id={`position-ticker-${position.ticker}`}
                      >
                        {position.ticker}
                      </TableCell>
                    ) : null}
                    {isPositionColVisible("sector") ? (
                      <TableCell>{position.sector ?? "—"}</TableCell>
                    ) : null}
                    {isPositionColVisible("type") ? (
                      <TableCell>{position.type_name ?? "—"}</TableCell>
                    ) : null}
                    {isPositionColVisible("quantity") ? (
                      <TableCell align="right">{position.quantity}</TableCell>
                    ) : null}
                    {isPositionColVisible("avg") ? (
                      <TableCell align="right">{formatDisplay(position.average_price)}</TableCell>
                    ) : null}
                    {isPositionColVisible("price") ? (
                      <TableCell align="right">{formatDisplay(position.price)}</TableCell>
                    ) : null}
                    {isPositionColVisible("mv") ? (
                      <TableCell align="right">{formatDisplay(position.market_value)}</TableCell>
                    ) : null}
                    {isPositionColVisible("pnl") ? (
                      <TableCell
                        align="right"
                        sx={{ color, fontWeight: color ? 600 : undefined }}
                        data-test-id={`position-pnl-${position.ticker}`}
                      >
                        {formatDisplay(pnl)}
                      </TableCell>
                    ) : null}
                    {isPositionColVisible("pnlPct") ? (
                      <TableCell
                        align="right"
                        sx={{ color, fontWeight: color ? 600 : undefined }}
                        data-test-id={`position-pnl-pct-${position.ticker}`}
                      >
                        {formatPct(totalPnlPct(position))}
                      </TableCell>
                    ) : null}
                    {isPositionColVisible("weight") ? (
                      <TableCell align="right">{formatPct(position.weight)}</TableCell>
                    ) : null}
                    {isPositionColVisible("realized") ? (
                      <TableCell
                        align="right"
                        sx={{ color: realizedColor, fontWeight: realizedColor ? 600 : undefined }}
                        data-test-id={`position-realized-${position.ticker}`}
                      >
                        {formatDisplay(position.realized)}
                      </TableCell>
                    ) : null}
                    {isPositionColVisible("dividends") ? (
                      <TableCell align="right">{formatDisplay(position.dividends)}</TableCell>
                    ) : null}
                  </TableRow>
                );
              })}
            </TableBody>
        </ScrollableTable>
        )}
      </Paper>
    </Stack>
  );
};
