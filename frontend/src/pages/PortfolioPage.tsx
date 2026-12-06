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
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";

import { formatPct, Position } from "../api/client";
import { BrokerSectionTabs } from "../components/BrokerSectionTabs";
import { TableColumnsHeader } from "../components/ColumnVisibilityMenu";
import { HistoryRangeControls } from "../components/HistoryRangeControls";
import { ScrollableTable } from "../components/ScrollableTable";
import { SkeletonCard } from "../components/SkeletonCard";
import { ToggleablePieChart } from "../components/ToggleablePieChart";
import { useDelayedLoading } from "../hooks/useDelayedLoading";
import { SortableHeaderCell } from "../components/SortableHeaderCell";
import { HelpTooltip } from "../components/HelpTooltip";
import { ZoomControls } from "../components/ZoomControls";
import { useTableSort } from "../hooks/useTableSort";
import { useBrokerId } from "../hooks/useBrokerId";
import { ColumnOption, useColumnVisibility } from "../hooks/useColumnVisibility";
import { usePersistedHistoryRange } from "../hooks/usePersistedHistoryRange";
import { sliceSeriesWindow, useChartZoom } from "../hooks/useChartZoom";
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

import { SectionHeading } from "../components/ui";

// ── UI primitives ──────────────────────────────────────────────
import {
  HeroMetricCard,
  CompactMetricStrip,
  FilterPill,
  ClearFilterButton,
  SearchInput,
  AssetTypePill,
  WeightProgressBar,
  PositionInspectorDrawer,
  HideBalancesToggle,
  CopyCell,
} from "../components/ui";

// ── Column definitions ─────────────────────────────────────────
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

// ── P&L helpers ────────────────────────────────────────────────
/** Positive → emerald-400; negative → rose-400 (zinc palette). */
const pnlColor = (value: number | null): string | undefined => {
  if (value === null || Number.isNaN(value) || value === 0) return undefined;
  return value > 0 ? "#34D399" : "#FB7185";
};

const totalPnl = (position: Position): number | null => {
  if (position.missing_price || position.unrealized === null) return null;
  const value = Number(position.unrealized);
  return Number.isFinite(value) ? value : null;
};

const totalPnlPct = (position: Position): number | null => {
  const pnl = totalPnl(position);
  if (pnl === null) return null;
  const cost = Number(position.cost);
  if (!Number.isFinite(cost) || cost === 0) return null;
  return pnl / cost;
};

// ── Page component ─────────────────────────────────────────────
export const PortfolioPage = () => {
  const dispatch = useDispatch<AppDispatch>();
  const navigate = useNavigate();
  const asOf = useSelector((state: RootState) => state.ui.asOf);
  const displayCurrency = useSelector((state: RootState) => state.ui.displayCurrency);
  const unrealizedProfitColor = "#34D399";
  const unrealizedLossColor = "#FB7185";
  const brokerId = useBrokerId();
  const summary = useSelector((state: RootState) => state.portfolio.summary);
  const positions = useSelector((state: RootState) => state.portfolio.positions);
  const history = useSelector((state: RootState) => state.portfolio.history);
  const portfolioError = useSelector((state: RootState) => state.portfolio.error);
  const portfolioStatus = useSelector((state: RootState) => state.portfolio.status);
  const historyStatus = useSelector((state: RootState) => state.portfolio.historyStatus);
  const positionsStatus = useSelector((state: RootState) => state.portfolio.positionsStatus);
  const reportingCurrency = summary?.currency ?? displayCurrency;

  // ── Local UI state ───────────────────────────────────────────
  const [hideBalances, setHideBalances] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeAssetType, setActiveAssetType] = useState<string | null>(null);
  const [chartFilterTicker, setChartFilterTicker] = useState<string | null>(null);
  const [selectedPosition, setSelectedPosition] = useState<Record<string, unknown> | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // ── Keyboard table navigation ────────────────────────────────
  const [focusedRowIndex, setFocusedRowIndex] = useState<number | null>(null);

  // ── Loading states ───────────────────────────────────────────
  const showSummaryLoading = useDelayedLoading(portfolioStatus === "loading", {
    hasData: Boolean(summary),
  });
  const showHistoryLoading = useDelayedLoading(historyStatus === "loading", {
    hasData: history.length > 0,
  });
  const showPositionsLoading = useDelayedLoading(positionsStatus === "loading", {
    hasData: positions.length > 0,
  });

  // ── Formatting ───────────────────────────────────────────────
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

  // ── History range ────────────────────────────────────────────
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

  // ── Data fetches (preserved) ─────────────────────────────────
  useEffect(() => {
    if (!brokerId) return;
    void dispatch(fetchBrokerSummary({ accountId: brokerId, asOf, currency: displayCurrency }));
    void dispatch(fetchPositions({ accountId: brokerId, asOf, currency: displayCurrency }));
  }, [asOf, brokerId, dispatch, displayCurrency]);

  useEffect(() => {
    if (!brokerId) return;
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
    if (!brokerId) return;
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

  // ── Derived data ─────────────────────────────────────────────
  const pricedPositions = useMemo(
    () =>
      [...positions]
        .filter((p) => p.market_value !== null)
        .sort((a, b) => Number(b.market_value) - Number(a.market_value)),
    [positions],
  );

  const positionLabel = (ticker: string, name: string | null) =>
    name ? `${name} (${ticker})` : ticker;

  const cashAmount = summary?.cash != null ? Number(summary.cash) : 0;
  const cashDisplay = Number.isFinite(cashAmount) && cashAmount > 0 ? toChartNumber(cashAmount) : 0;

  // ── Chart data (preserved) ───────────────────────────────────
  const tickerPieData = useMemo(() => {
    const slices = pricedPositions.map((p) => ({
      id: p.ticker,
      label: positionLabel(p.ticker, p.name),
      value: toChartNumber(Number(p.market_value)),
    }));
    if (cashDisplay > 0) slices.push({ id: "cash", label: "Cash", value: cashDisplay });
    return slices;
  }, [cashDisplay, toChartNumber, pricedPositions]);

  const sectorData = useMemo(() => {
    const map = new Map<string, number>();
    pricedPositions.forEach((p) => {
      const sector = p.sector || "Unknown";
      map.set(sector, (map.get(sector) ?? 0) + toChartNumber(Number(p.market_value)));
    });
    const slices = Array.from(map.entries()).map(([label, value]) => ({ id: label, label, value }));
    if (cashDisplay > 0) slices.push({ id: "cash", label: "Cash", value: cashDisplay });
    return slices;
  }, [cashDisplay, toChartNumber, pricedPositions]);

  const unrealizedByTicker = useMemo(
    () =>
      [...positions]
        .filter((p) => Number(p.unrealized) !== 0)
        .sort((a, b) => Number(b.unrealized) - Number(a.unrealized))
        .map((p) => ({ ticker: p.ticker, unrealized: toChartNumber(Number(p.unrealized)) })),
    [toChartNumber, positions],
  );

  const dividendsByTicker = useMemo(
    () =>
      [...positions]
        .filter((p) => Number(p.dividends) !== 0)
        .sort((a, b) => Number(b.dividends) - Number(a.dividends))
        .map((p) => ({ ticker: p.ticker, dividends: toChartNumber(Number(p.dividends)) })),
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
    () => sliceSeriesWindow(historyDataset, costHistoryZoom.startIndex, costHistoryZoom.endIndex),
    [costHistoryZoom.endIndex, costHistoryZoom.startIndex, historyDataset],
  );

  // ── Table sort (preserved) ───────────────────────────────────
  const getPositionValue = useCallback((row: Position, key: string) => {
    switch (key) {
      case "name": return row.name ?? row.lat_name ?? "";
      case "ticker": return row.ticker;
      case "sector": return row.sector ?? "";
      case "type": return row.type_name ?? "";
      case "quantity": return row.quantity;
      case "avg": return row.average_price;
      case "price": return row.price;
      case "mv": return row.market_value;
      case "pnl": return totalPnl(row);
      case "pnlPct": return totalPnlPct(row);
      case "weight": return row.weight;
      case "realized": return row.realized;
      case "dividends": return row.dividends;
      default: return null;
    }
  }, []);

  const { sortedRows: sortedPositions, sort: positionsSort, handleSort: handlePositionsSort } =
    useTableSort(positions, getPositionValue, { key: "mv", direction: "desc" });

  // ── Column visibility (preserved) ────────────────────────────
  const {
    visible: positionCols,
    isVisible: isPositionColVisible,
    handleToggle: handleTogglePositionCol,
    handleReset: handleResetPositionCols,
    handleShowAll: handleShowAllPositionCols,
  } = useColumnVisibility("portfolio-positions", POSITIONS_COLUMNS);

  // ── History chart helpers (preserved) ────────────────────────
  const historyDateLabels = useMemo(() => history.map((point) => point.date), [history]);
  const historyTickInterval = useMemo(() => {
    const count = historyDateLabels.length;
    if (count <= 31) return undefined;
    const step = count <= 93 ? 3 : count <= 186 ? 7 : count <= 400 ? 14 : 30;
    return (_value: string, index: number) =>
      index === 0 || index === count - 1 || index % step === 0;
  }, [historyDateLabels.length]);

  const formatHistoryDate = (value: string | Date) => {
    const iso = value instanceof Date ? value.toISOString().slice(0, 10) : value;
    const [year, month, day] = iso.split("-").map(Number);
    if (!year || !month || !day) return String(value);
    return new Date(year, month - 1, day).toLocaleDateString("ru-RU");
  };

  const rangeLabel =
    rangePreset === "custom" ? formatDisplayDateRange(appliedFrom, appliedTo) : HISTORY_RANGE_LABELS[rangePreset];

  // ── Filtering logic ──────────────────────────────────────────
  const assetTypes = useMemo(() => {
    const map = new Map<string, number>();
    pricedPositions.forEach((p) => {
      const type = p.type_name || "Unknown";
      map.set(type, (map.get(type) ?? 0) + 1);
    });
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([label, count]) => ({ label, count }));
  }, [pricedPositions]);

  const filteredPositions = useMemo(() => {
    let result = sortedPositions;

    // Search filter
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter(
        (p) =>
          p.ticker.toLowerCase().includes(q) ||
          (p.name && p.name.toLowerCase().includes(q)) ||
          (p.lat_name && p.lat_name.toLowerCase().includes(q)),
      );
    }

    // Asset type filter
    if (activeAssetType) {
      result = result.filter((p) => p.type_name === activeAssetType);
    }

    // Chart-to-table filter
    if (chartFilterTicker) {
      result = result.filter((p) => p.ticker === chartFilterTicker);
    }

    return result;
  }, [sortedPositions, searchQuery, activeAssetType, chartFilterTicker]);

  const hasActiveFilters = !!(searchQuery.trim() || activeAssetType || chartFilterTicker);

  // ── Clear all filters ────────────────────────────────────────
  const clearAllFilters = useCallback(() => {
    setSearchQuery("");
    setActiveAssetType(null);
    setChartFilterTicker(null);
  }, []);

  // ── Position row click → drawer ──────────────────────────────
  const handlePositionClick = useCallback(
    (position: Position) => {
      setSelectedPosition(position);
      setDrawerOpen(true);
    },
    [],
  );

  const handleDrawerClose = useCallback(() => {
    setDrawerOpen(false);
    setTimeout(() => setSelectedPosition(null), 300);
  }, []);

  // ── Keyboard nav for positions table ─────────────────────────
  const handlePositionsKeyDown = useCallback(
    (event: React.KeyboardEvent, rowIndex: number) => {
      if (!filteredPositions.length) return;
      const rowCount = filteredPositions.length;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setFocusedRowIndex((prev) =>
          prev !== null ? Math.min(prev + 1, rowCount - 1) : rowIndex,
        );
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setFocusedRowIndex((prev) =>
          prev !== null ? Math.max(prev - 1, 0) : rowIndex,
        );
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        handlePositionClick(filteredPositions[rowIndex]);
      }
    },
    [filteredPositions, handlePositionClick],
  );

  // ── Chart slice click → table filter ─────────────────────────
  const handleChartSliceClick = useCallback((id: string | number) => {
    if (typeof id !== "string") return;
    if (id === "cash") return;
    setChartFilterTicker((prev) => (prev === id ? null : id));
  }, []);

  // ── No broker guard ──────────────────────────────────────────
  if (!brokerId) {
    return <Alert severity="info">Select or create a broker account.</Alert>;
  }

  // ── Hero KPI values ──────────────────────────────────────────
  const equityValue = hideBalances ? "" : formatDisplayWithSymbol(summary?.equity);
  const cashValue = hideBalances ? "" : formatDisplayWithSymbol(summary?.cash);
  const mvValue = hideBalances ? "" : formatDisplayWithSymbol(summary?.market_value);
  const pnlValue = hideBalances ? "" : formatDisplayWithSymbol(summary?.unrealized);

  // ── Secondary KPI values ─────────────────────────────────────
  const secondaryMetrics: Array<{ label: string; value: string; hint?: string }> = [];
  if (summary) {
    secondaryMetrics.push({
      label: "Dividends",
      value: hideBalances ? "" : formatDisplayWithSymbol(summary.dividends),
      hint: "Dividends received on this account.",
    });
    secondaryMetrics.push({
      label: "Fees",
      value: hideBalances ? "" : formatDisplayWithSymbol(
        summary.fees == null ? null : Math.abs(Number(summary.fees)),
      ),
      hint: "Broker commissions paid.",
    });
    secondaryMetrics.push({
      label: "Taxes",
      value: hideBalances ? "" : formatDisplayWithSymbol(
        summary.taxes == null ? null : Math.abs(Number(summary.taxes)),
      ),
      hint: "Taxes paid on this broker account.",
    });
    secondaryMetrics.push({
      label: "Deposits",
      value: hideBalances ? "" : formatDisplayWithSymbol(summary.deposits),
      hint: "Money deposited into this broker account.",
    });
    secondaryMetrics.push({
      label: "Withdrawals",
      value: hideBalances ? "" : formatDisplayWithSymbol(summary.withdrawals),
      hint: "Money withdrawn from this broker account.",
    });
    secondaryMetrics.push({
      label: "XIRR",
      value: summary.xirr == null ? "—" : formatPct(summary.xirr),
      hint: "Annualized money-weighted return.",
    });
  }

  return (
    <Stack spacing={PAGE_STACK_SPACING} data-test-id="page-portfolio">
      {/* Error banner */}
      <PageErrorBanner
        error={portfolioError}
        context="Failed to load portfolio data"
        onRetry={handleRetryPortfolio}
        onDismiss={() => dispatch(clearPortfolioError())}
        data-test-id="portfolio-error-banner"
      />

      {/* Broker tabs */}
      <BrokerSectionTabs segment="portfolio" />

      {/* Page title + hide balances toggle */}
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}>
        <Typography variant="h4" sx={{ typography: { xs: "h5", sm: "h4" } }}>
          Portfolio
        </Typography>
        <HideBalancesToggle hidden={hideBalances} onToggle={() => setHideBalances((v) => !v)} />
      </Box>

      {/* ── Hero KPI Grid (4-column) ───────────────────────────── */}
      <Box
        data-test-id="portfolio-kpis"
        sx={{
          display: "grid",
          gap: 1.5,
          gridTemplateColumns: {
            xs: "repeat(2, minmax(0, 1fr))",
            sm: "repeat(4, minmax(0, 1fr))",
          },
        }}
      >
        {showSummaryLoading ? (
          Array.from({ length: 4 }, (_, i) => (
            <SkeletonCard key={`hero-kpi-skel-${i}`} variant="kpi" data-test-id={i === 0 ? "portfolio-kpis-loading" : undefined} />
          ))
        ) : (
          <>
            <HeroMetricCard
              title="Total equity"
              value={equityValue}
              hint="Market value of positions plus cash."
              testId="kpi-equity"
              masked={hideBalances}
            />
            <HeroMetricCard
              title="Cash balance"
              value={cashValue}
              hint="Remaining cash on the account."
              testId="kpi-cash"
              masked={hideBalances}
            />
            <HeroMetricCard
              title="Market value"
              value={mvValue}
              hint="Value of open positions at latest price."
              testId="kpi-market-value"
              masked={hideBalances}
            />
            <HeroMetricCard
              title="Unrealized P&L"
              value={pnlValue}
              hint="Current market value minus cost basis."
              testId="kpi-unrealized"
              masked={hideBalances}
            />
          </>
        )}
      </Box>

      {/* ── Secondary Metrics Strip ────────────────────────────── */}
      {!showSummaryLoading && secondaryMetrics.length > 0 ? (
        <CompactMetricStrip
          metrics={secondaryMetrics}
          testId="compact-metrics-strip"
          masked={hideBalances}
        />
      ) : null}

      {/* Missing prices warning */}
      {summary?.missing_prices?.length ? (
        <Alert severity="warning">Missing prices: {summary.missing_prices.join(", ")}</Alert>
      ) : null}

      {/* ── Cost over time chart ───────────────────────────────── */}
      <Paper sx={{ p: CHART_PAPER_PADDING, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0} data-test-id="chart-cost-over-time">
        <Stack spacing={2} sx={{ mb: 2 }}>
          <Box>
            <SectionHeading>Cost over time ({displayCurrency})</SectionHeading>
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
            margin={{ left: 70, right: 16, top: 24, bottom: historyDateLabels.length > 20 ? 64 : 40 }}
            tooltip={axisChartTooltip}
            grid={lineChartHorizontalGrid}
          />
        ) : (
          <EmptyState
            title="No cost history yet"
            description="Import broker operations or add trades to build cost and deposit history."
            actionLabel="Import operations"
            onAction={() => navigate(`/brokers/${brokerId}/operations`)}
            data-test-id="cost-history-empty"
          />
        )}
      </Paper>

      {/* ── Allocation charts (2-col grid) ─────────────────────── */}
      <Box
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" },
        }}
      >
        <Paper
          sx={{ p: CHART_PAPER_PADDING, minHeight: { xs: 280, sm: 340 }, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }}
          elevation={0}
          data-test-id="chart-ticker-allocation"
        >
          <SectionHeading gutterBottom>Allocation by ticker</SectionHeading>
          <ToggleablePieChart
            data={tickerPieData}
            height={280}
            emptyText="No priced positions or cash."
            isLoading={showPositionsLoading}
            testId="pie-ticker-allocation"
            formatValue={(amount) => formatDisplay(amount)}
            onSliceClick={handleChartSliceClick}
          />
        </Paper>
        <Paper
          sx={{ p: CHART_PAPER_PADDING, minHeight: { xs: 280, sm: 340 }, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }}
          elevation={0}
          data-test-id="chart-sector-allocation"
        >
          <SectionHeading gutterBottom>Allocation by sector</SectionHeading>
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

      {/* ── P&L & Dividends bar charts (2-col grid) ────────────── */}
      <Box
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" },
        }}
      >
        <Paper sx={{ p: CHART_PAPER_PADDING, minHeight: { xs: 280, sm: 360 }, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0} data-test-id="chart-unrealized-by-ticker">
          <SectionHeading gutterBottom>Unrealized P&amp;L by ticker</SectionHeading>
          {unrealizedByTicker.length ? (
            <BarChart
              layout="horizontal"
              yAxis={[{ data: unrealizedByTicker.map((p) => p.ticker), scaleType: "band" }]}
              series={[
                {
                  data: unrealizedByTicker.map((p) => { const v = p.unrealized; return v > 0 ? v : null; }),
                  label: "Gain",
                  color: unrealizedProfitColor,
                  valueFormatter: (value) => formatDisplay(value),
                },
                {
                  data: unrealizedByTicker.map((p) => { const v = p.unrealized; return v < 0 ? v : null; }),
                  label: "Loss",
                  color: unrealizedLossColor,
                  valueFormatter: (value) => formatDisplay(value),
                },
              ]}
              height={Math.max(280, unrealizedByTicker.length * 36)}
              margin={{ left: 80, right: 16 }}
              tooltip={axisBarChartTooltip}
              slotProps={{ legend: { hidden: true } }}
            />
          ) : (
            <Typography color="text.secondary">No unrealized P&amp;L yet.</Typography>
          )}
        </Paper>
        <Paper sx={{ p: CHART_PAPER_PADDING, minHeight: { xs: 280, sm: 360 }, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0} data-test-id="chart-dividends-by-ticker">
          <SectionHeading gutterBottom>Dividends by ticker</SectionHeading>
          {dividendsByTicker.length ? (
            <BarChart
              layout="horizontal"
              yAxis={[{ data: dividendsByTicker.map((p) => p.ticker), scaleType: "band" }]}
              series={[
                {
                  data: dividendsByTicker.map((p) => p.dividends),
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

      {/* ── Positions table with controls ──────────────────────── */}
      <Paper sx={{ p: CHART_PAPER_PADDING, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0} data-test-id="positions-panel">
        {/* Table header + filters row */}
        <Stack spacing={1.5} sx={{ mb: 2 }}>
          <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}>
            <TableColumnsHeader
              title="Positions"
              columns={POSITIONS_COLUMNS}
              visible={positionCols}
              onToggle={handleTogglePositionCol}
              onReset={handleResetPositionCols}
              onShowAll={handleShowAllPositionCols}
              testId="positions-columns"
            />
          </Box>

          {/* Search + asset type pills row */}
          <Stack direction="row" alignItems="center" spacing={1.5} sx={{ flexWrap: "wrap", gap: 1 }}>
            <SearchInput
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Filter ticker or name..."
              testId="positions-search"
            />

            {/* Asset type pills */}
            {assetTypes.length > 0 && (
              <Stack direction="row" spacing={0.75} alignItems="center">
                {activeAssetType ? (
                  <ClearFilterButton onClick={() => setActiveAssetType(null)} testId="clear-asset-filter" />
                ) : null}
                {assetTypes.map((type) => (
                  <AssetTypePill
                    key={type.label}
                    label={type.label}
                    count={type.count}
                    active={activeAssetType === type.label}
                    onClick={() => setActiveAssetType(activeAssetType === type.label ? null : type.label)}
                    testId={`asset-pill-${type.label}`}
                  />
                ))}
              </Stack>
            )}

            {/* Chart filter pill */}
            {chartFilterTicker && (
              <FilterPill
                label={chartFilterTicker}
                onClear={() => setChartFilterTicker(null)}
                testId="chart-filter-pill"
              />
            )}
          </Stack>

          {/* Active filters summary + clear all */}
          {hasActiveFilters ? (
            <Typography variant="caption" color="text.secondary">
              Showing {filteredPositions.length} of {positions.length} positions.{" "}
              <ClearFilterButton onClick={clearAllFilters} testId="clear-all-filters" />
            </Typography>
          ) : (
            <Typography variant="caption" color="text.secondary">
              Avg = average purchase price; MV = market value; P&amp;L = unrealized gain/loss; Weight = allocation share.
              <HelpTooltip
                text="Position column definitions."
                details="P&L compares market value to remaining cost. Weight is the position market value divided by total portfolio market value."
                data-test-id="help-positions-columns"
              />
            </Typography>
          )}
        </Stack>

        {/* Table loading / empty / data */}
        {showPositionsLoading ? (
          <SkeletonCard variant="table" height={280} data-test-id="positions-table-loading" />
        ) : filteredPositions.length === 0 ? (
          <EmptyState
            title={hasActiveFilters ? "No positions match filters" : "No open positions"}
            description={
              hasActiveFilters
                ? "Try adjusting or clearing your filters."
                : "Import operations from your broker or wait for the as-of date to include open holdings."
            }
            actionLabel={hasActiveFilters ? undefined : "Go to operations"}
            onAction={hasActiveFilters ? undefined : () => navigate(`/brokers/${brokerId}/operations`)}
            data-test-id="positions-empty"
          />
        ) : (
          <ScrollableTable minWidth={960} data-test-id="positions-table">
            {/* Keyboard grid container */}
            <Box
              role="grid"
              aria-label="Portfolio positions table"
              sx={{
                display: "contents",
                "& tr:focus-within": { bgcolor: "action.hover" },
              }}
            >
              <TableHead>
              <TableRow>
                {isPositionColVisible("name") && (
                  <SortableHeaderCell label="Name" sortKey="name" sort={positionsSort} onSort={handlePositionsSort} />
                )}
                {isPositionColVisible("ticker") && (
                  <SortableHeaderCell label="Ticker" sortKey="ticker" sort={positionsSort} onSort={handlePositionsSort} />
                )}
                {isPositionColVisible("sector") && (
                  <SortableHeaderCell label="Sector" sortKey="sector" sort={positionsSort} onSort={handlePositionsSort} />
                )}
                {isPositionColVisible("type") && (
                  <SortableHeaderCell label="Type" sortKey="type" sort={positionsSort} onSort={handlePositionsSort} />
                )}
                {isPositionColVisible("quantity") && (
                  <SortableHeaderCell label="Qty" sortKey="quantity" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                )}
                {isPositionColVisible("avg") && (
                  <SortableHeaderCell label="Avg" sortKey="avg" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                )}
                {isPositionColVisible("price") && (
                  <SortableHeaderCell label="Price" sortKey="price" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                )}
                {isPositionColVisible("mv") && (
                  <SortableHeaderCell label="MV" sortKey="mv" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                )}
                {isPositionColVisible("pnl") && (
                  <SortableHeaderCell label="P&L" sortKey="pnl" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                )}
                {isPositionColVisible("pnlPct") && (
                  <SortableHeaderCell label="P&L %" sortKey="pnlPct" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                )}
                {isPositionColVisible("weight") && (
                  <SortableHeaderCell label="Weight" sortKey="weight" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                )}
                {isPositionColVisible("realized") && (
                  <SortableHeaderCell label="Realized" sortKey="realized" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                )}
                {isPositionColVisible("dividends") && (
                  <SortableHeaderCell label="Dividends" sortKey="dividends" sort={positionsSort} onSort={handlePositionsSort} align="right" />
                )}
              </TableRow>
            </TableHead>
            <TableBody>
              {filteredPositions.map((position, index) => {
                const pnl = totalPnl(position);
                const color = pnlColor(pnl);
                const realizedValue = Number(position.realized);
                const realizedColor = pnlColor(Number.isFinite(realizedValue) ? realizedValue : null);

                return (
                  <TableRow
                    key={position.ticker}
                    tabIndex={0}
                    role="row"
                    aria-selected={index === focusedRowIndex}
                    sx={{
                      bgcolor: position.missing_price ? "warning.light" : undefined,
                      cursor: "pointer",
                      transition: "background-color 150ms",
                      "&:hover": { bgcolor: "rgba(61, 220, 151, 0.08)" },
                      ...(index === focusedRowIndex ? { bgcolor: "action.hover" } : {}),
                    }}
                    onClick={() => handlePositionClick(position)}
                    onKeyDown={(e) => handlePositionsKeyDown(e, index)}
                  >
                    {isPositionColVisible("name") && (
                      <TableCell>{position.name ?? position.lat_name ?? "—"}</TableCell>
                    )}
                    {isPositionColVisible("ticker") && (
                      <TableCell
                        sx={{
                          color,
                          fontWeight: color ? 700 : undefined,
                          cursor: "pointer",
                          textDecoration: "underline",
                          "&:hover": { opacity: 0.8 },
                        }}
                        data-test-id={`position-ticker-${position.ticker}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate(`/operations?ticker=${encodeURIComponent(position.ticker)}`);
                        }}
                      >
                        {position.ticker}
                      </TableCell>
                    )}
                    {isPositionColVisible("sector") && (
                      <TableCell>{position.sector ?? "—"}</TableCell>
                    )}
                    {isPositionColVisible("type") && (
                      <TableCell>{position.type_name ?? "—"}</TableCell>
                    )}
                    {isPositionColVisible("quantity") && (
                      <TableCell align="right">
                        <CopyCell rawValue={position.quantity} label={`Copy quantity for ${position.ticker}`}>
                          {position.quantity}
                        </CopyCell>
                      </TableCell>
                    )}
                    {isPositionColVisible("avg") && (
                      <TableCell align="right">
                        <CopyCell rawValue={position.average_price} label={`Copy avg price for ${position.ticker}`}>
                          {formatDisplay(position.average_price)}
                        </CopyCell>
                      </TableCell>
                    )}
                    {isPositionColVisible("price") && (
                      <TableCell align="right">
                        <CopyCell rawValue={position.price} label={`Copy price for ${position.ticker}`}>
                          {formatDisplay(position.price)}
                        </CopyCell>
                      </TableCell>
                    )}
                    {isPositionColVisible("mv") && (
                      <TableCell align="right">
                        <CopyCell rawValue={position.market_value} label={`Copy market value for ${position.ticker}`}>
                          {formatDisplay(position.market_value)}
                        </CopyCell>
                      </TableCell>
                    )}
                    {isPositionColVisible("pnl") && (
                      <TableCell
                        align="right"
                        sx={{ color, fontWeight: color ? 600 : undefined }}
                        data-test-id={`position-pnl-${position.ticker}`}
                      >
                        <CopyCell rawValue={pnl} label={`Copy P&L for ${position.ticker}`}>
                          {formatDisplay(pnl)}
                        </CopyCell>
                      </TableCell>
                    )}
                    {isPositionColVisible("pnlPct") && (
                      <TableCell
                        align="right"
                        sx={{ color, fontWeight: color ? 600 : undefined }}
                        data-test-id={`position-pnl-pct-${position.ticker}`}
                      >
                        {formatPct(totalPnlPct(position))}
                      </TableCell>
                    )}
                    {isPositionColVisible("weight") && (
                      <TableCell align="right">
                        <Stack direction="row" alignItems="center" spacing={1}>
                          <WeightProgressBar weight={position.weight != null ? Number(position.weight) : null} />
                          <Typography variant="caption" sx={{ fontVariantNumeric: "tabular-nums", color: hideBalances ? undefined : "var(--text-primary)", minWidth: 36, textAlign: "right" }}>
                            {hideBalances && position.weight != null ? "" : formatPct(position.weight)}
                          </Typography>
                        </Stack>
                      </TableCell>
                    )}
                    {isPositionColVisible("realized") && (
                      <TableCell
                        align="right"
                        sx={{ color: realizedColor, fontWeight: realizedColor ? 600 : undefined }}
                        data-test-id={`position-realized-${position.ticker}`}
                      >
                        <CopyCell rawValue={position.realized} label={`Copy realized P&L for ${position.ticker}`}>
                          {formatDisplay(position.realized)}
                        </CopyCell>
                      </TableCell>
                    )}
                    {isPositionColVisible("dividends") && (
                      <TableCell align="right">
                        <CopyCell rawValue={position.dividends} label={`Copy dividends for ${position.ticker}`}>
                          {formatDisplay(position.dividends)}
                        </CopyCell>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
            </Box>
          </ScrollableTable>
        )}
      </Paper>

      {/* ── Position Inspector Drawer ──────────────────────────── */}
      <PositionInspectorDrawer
        open={drawerOpen}
        onClose={handleDrawerClose}
        position={selectedPosition}
      />
    </Stack>
  );
};
