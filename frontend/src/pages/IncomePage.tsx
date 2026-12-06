import {
  Alert,
  Box,
  FormControl,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
  ToggleButton,
  ToggleButtonGroup,
} from "@mui/material";
import { BarChart } from "@mui/x-charts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";

import { IncomeItem, RealizedTrade } from "../api/client";
import { ScrollableTable } from "../components/ScrollableTable";
import { SkeletonCard } from "../components/SkeletonCard";
import { useDelayedLoading } from "../hooks/useDelayedLoading";
import { BrokerSectionTabs } from "../components/BrokerSectionTabs";
import { TableColumnsHeader } from "../components/ColumnVisibilityMenu";
import { SortableHeaderCell } from "../components/SortableHeaderCell";
import { TablePaginationBar } from "../components/TablePaginationBar";
import { useBrokerId } from "../hooks/useBrokerId";
import { useClientPagination } from "../hooks/useClientPagination";
import { ColumnOption, useColumnVisibility } from "../hooks/useColumnVisibility";
import { useTableSort } from "../hooks/useTableSort";
import { AppDispatch, RootState } from "../store";
import {
  fetchBrokerSummary,
  fetchIncome,
  fetchOperationYears,
  fetchRealized,
  clearPortfolioError,
} from "../store/portfolioSlice";
import { PageErrorBanner } from "../components/PageErrorBanner";
import { formatAmount } from "../utils/currency";
import { axisBarChartTooltip } from "../utils/chartTooltip";
import { CHART_PAPER_PADDING, PAGE_STACK_SPACING } from "../theme/layoutTokens";

import { CopyCell, SearchInput, SectionHeading } from "../components/ui";

/** Positive → emerald-400; negative → rose-400 (zinc palette). */
const pnlColor = (value: number | null): string | undefined => {
  if (value === null || Number.isNaN(value) || value === 0) {
    return undefined;
  }
  return value > 0 ? "#34D399" : "#FB7185";
};

type MergedRow = { key: string; dividends: string; fees: string; realized: string };

type IncomeGroup = "ticker" | "month" | "year";

const incomeGroupLabel = (group: IncomeGroup): string => {
  if (group === "month") {
    return "Month";
  }
  if (group === "year") {
    return "Year";
  }
  return "Ticker";
};

const incomeYearLabel = (year: number, asOfYear: number): string => {
  if (year === asOfYear) {
    return `This year (${year})`;
  }
  if (year === asOfYear - 1) {
    return `Previous year (${year})`;
  }
  return String(year);
};

const INCOME_COLUMNS: Array<ColumnOption> = [
  { id: "key", label: "Ticker / Month / Year" },
  { id: "dividends", label: "Dividends" },
  { id: "fees", label: "Fees" },
  { id: "realized", label: "Realized" },
];

const REALIZED_COLUMNS: Array<ColumnOption> = [
  { id: "date", label: "Date" },
  { id: "ticker", label: "Ticker" },
  { id: "quantity", label: "Qty" },
  { id: "price", label: "Price" },
  { id: "avg_cost", label: "Avg cost" },
  { id: "realized", label: "Realized" },
];

export const IncomePage = () => {
  const dispatch = useDispatch<AppDispatch>();
  const navigate = useNavigate();
  const asOf = useSelector((state: RootState) => state.ui.asOf);
  const displayCurrency = useSelector((state: RootState) => state.ui.displayCurrency);
  const brokerId = useBrokerId();
  const income = useSelector((state: RootState) => state.portfolio.income);
  const realized = useSelector((state: RootState) => state.portfolio.realized);
  const operationYears = useSelector((state: RootState) => state.portfolio.operationYears);
  const detailStatus = useSelector((state: RootState) => state.portfolio.detailStatus);
  const portfolioError = useSelector((state: RootState) => state.portfolio.error);
  const [group, setGroup] = useState<IncomeGroup>("ticker");
  const [viewMode, setViewMode] = useState<"instrument" | "chronological">("instrument");

  // ── Keyboard table navigation ────────────────────────────────
  const [focusedIncomeRowIndex, setFocusedIncomeRowIndex] = useState<number | null>(null);

  /** Parse YYYY-MM from a key string. Returns null if not parseable. */
  const parseMonthKey = (key: string): string | null => {
    const match = key.match(/^(\d{4}-\d{2})/);
    return match ? match[1] : null;
  };

  /** Chronologically sort merged rows by period (descending). */
  const sortChronological = (a: MergedRow, b: MergedRow): number => {
    const aKey = parseMonthKey(a.key) ?? a.key;
    const bKey = parseMonthKey(b.key) ?? b.key;
    return bKey.localeCompare(aKey);
  };

  /** Aggregate income by month key (YYYY-MM). */
  const aggregateByMonth = useMemo(() => {
    const map = new Map<string, MergedRow>();
    for (const row of income) {
      const m = parseMonthKey(row.key);
      if (!m) continue;
      const existing = map.get(m);
      if (existing) {
        existing.dividends = String(Number(existing.dividends) + Number(row.dividends));
        existing.fees = String(Number(existing.fees) + Number(row.fees));
        existing.realized = String(Number(existing.realized) + Number(row.realized));
      } else {
        map.set(m, { key: m, dividends: row.dividends, fees: row.fees, realized: row.realized });
      }
    }
    return Array.from(map.values());
  }, [income]);

  /** Aggregate realized trades by month from op_date. */
  const aggregateRealizedByMonth = useMemo(() => {
    const map = new Map<string, MergedRow>();
    for (const trade of realized) {
      const m = parseMonthKey(trade.op_date);
      if (!m) continue;
      const existing = map.get(m);
      if (existing) {
        existing.realized = String(Number(existing.realized) + Number(trade.realized));
      } else {
        map.set(m, { key: m, dividends: "0", fees: "0", realized: trade.realized });
      }
    }
    return Array.from(map.values());
  }, [realized]);

  /** Merge income and realized data by month for chronological view. */
  const mergedChronological = useMemo(() => {
    const map = new Map<string, MergedRow>();
    for (const row of aggregateByMonth) {
      map.set(row.key, { ...row });
    }
    for (const row of aggregateRealizedByMonth) {
      const existing = map.get(row.key);
      if (existing) {
        existing.realized = String(Number(existing.realized) + Number(row.realized));
      } else {
        map.set(row.key, { ...row });
      }
    }
    return Array.from(map.values());
  }, [aggregateByMonth, aggregateRealizedByMonth]);

  /** Sort merged chronological data descending by period. */
  const sortedChronological = useMemo(
    () => [...mergedChronological].sort(sortChronological),
    [mergedChronological],
  );

  /** Display key for table rows in chronological mode. */
  const getChronoKey = (key: string): string => {
    const m = parseMonthKey(key);
    return m ? m : key;
  };

  const [incomeSearchQuery, setIncomeSearchQuery] = useState("");
  const [realizedSearchQuery, setRealizedSearchQuery] = useState("");

  const showIncomeLoading = useDelayedLoading(detailStatus === "loading", {
    hasData: income.length > 0 || realized.length > 0,
  });
  const [year, setYear] = useState<number | "">("");
  const [yearBrokerId, setYearBrokerId] = useState(brokerId);
  const asOfYear = Number(asOf.slice(0, 4));

  const formatDisplay = useCallback(
    (amount: string | number | null | undefined) => formatAmount(amount),
    [],
  );

  if (brokerId !== yearBrokerId) {
    setYearBrokerId(brokerId);
    setYear("");
  }

  const realizedProfitColor = "#34D399";
  const realizedLossColor = "#FB7185";

  useEffect(() => {
    if (!brokerId) {
      return;
    }
    void dispatch(fetchBrokerSummary({ accountId: brokerId, asOf, currency: displayCurrency }));
    void dispatch(fetchOperationYears({ accountId: brokerId, asOf }));
    const apiGroup = viewMode === "chronological" ? "month" : group;
    void dispatch(
      fetchIncome({
        accountId: brokerId,
        asOf,
        group: apiGroup,
        year: year === "" ? null : year,
        currency: displayCurrency,
      }),
    );
    void dispatch(
      fetchRealized({
        accountId: brokerId,
        asOf,
        year: year === "" ? null : year,
        currency: displayCurrency,
      }),
    );
  }, [asOf, brokerId, dispatch, displayCurrency, viewMode, group, year]);

  useEffect(() => {
    if (year !== "" && !operationYears.includes(year)) {
      setYear("");
    }
  }, [operationYears, year]);

  const dividendChartRows = useMemo(
    () => {
      if (viewMode === "chronological") {
        return sortedChronological
          .filter((row) => Number(row.dividends) !== 0)
          .map((row) => ({ key: getChronoKey(row.key), dividends: Number(row.dividends) }));
      }
      return income
        .filter((row) => row.key !== "_fees" && Number(row.dividends) !== 0)
        .map((row) => ({ key: row.key, dividends: Number(row.dividends) }));
    },
    [viewMode, sortedChronological, income],
  );
  const realizedChartRows = useMemo(
    () => {
      if (viewMode === "chronological") {
        return sortedChronological
          .filter((row) => Number(row.realized) !== 0)
          .map((row) => ({ key: getChronoKey(row.key), realized: Number(row.realized) }));
      }
      return income
        .filter((row) => row.key !== "_fees" && Number(row.realized) !== 0)
        .map((row) => ({ key: row.key, realized: Number(row.realized) }));
    },
    [viewMode, sortedChronological, income],
  );

  const getIncomeValue = useCallback((row: IncomeItem, key: string) => {
    switch (key) {
      case "key":
        return row.key;
      case "dividends":
        return row.dividends;
      case "fees":
        return row.fees;
      case "realized":
        return row.realized;
      default:
        return null;
    }
  }, []);

  const getRealizedValue = useCallback((row: RealizedTrade, key: string) => {
    switch (key) {
      case "date":
        return row.op_date;
      case "ticker":
        return row.ticker;
      case "quantity":
        return row.quantity;
      case "price":
        return row.price;
      case "avg_cost":
        return row.avg_cost;
      case "realized":
        return row.realized;
      default:
        return null;
    }
  }, []);

  const {
    sortedRows: sortedIncome,
    sort: incomeSort,
    handleSort: handleIncomeSort,
  } = useTableSort(income, getIncomeValue, { key: "key", direction: "asc" });

  const {
    sortedRows: sortedRealized,
    sort: realizedSort,
    handleSort: handleRealizedSort,
  } = useTableSort(realized, getRealizedValue, { key: "date", direction: "desc" });

  // ── Income table search filter ───────────────────────────────
  const filteredIncomeRows = useMemo(() => {
    let result = sortedIncome;
    if (incomeSearchQuery.trim()) {
      const q = incomeSearchQuery.toLowerCase().trim();
      result = result.filter(
        (row) =>
          row.key.toLowerCase().includes(q) ||
          (Number(row.dividends) && String(row.dividends).toLowerCase().includes(q)) ||
          (Number(row.fees) && String(row.fees).toLowerCase().includes(q)) ||
          (Number(row.realized) && String(row.realized).toLowerCase().includes(q)),
      );
    }
    return result;
  }, [sortedIncome, incomeSearchQuery]);

  // ── Realized trades table search filter ──────────────────────
  const filteredRealizedRows = useMemo(() => {
    let result = sortedRealized;
    if (realizedSearchQuery.trim()) {
      const q = realizedSearchQuery.toLowerCase().trim();
      result = result.filter(
        (trade) =>
          trade.op_date.toLowerCase().includes(q) ||
          trade.ticker.toLowerCase().includes(q) ||
          String(trade.quantity).toLowerCase().includes(q) ||
          String(trade.price).toLowerCase().includes(q) ||
          String(trade.avg_cost).toLowerCase().includes(q) ||
          String(trade.realized).toLowerCase().includes(q),
      );
    }
    return result;
  }, [sortedRealized, realizedSearchQuery]);

  // ── Keyboard nav for income table ────────────────────────────
  const handleIncomeKeyDown = useCallback(
    (event: React.KeyboardEvent, rowIndex: number) => {
      const rows = viewMode === "chronological" ? sortedChronological : filteredIncomeRows;
      if (!rows.length) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setFocusedIncomeRowIndex((prev) =>
          prev !== null ? Math.min(prev + 1, rows.length - 1) : rowIndex,
        );
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setFocusedIncomeRowIndex((prev) =>
          prev !== null ? Math.max(prev - 1, 0) : rowIndex,
        );
      }
    },
    [filteredIncomeRows, sortedChronological, viewMode],
  );

  const {
    page: realizedPage,
    pageSize: realizedPageSize,
    pagedRows: pagedRealized,
    handlePageChange: handleRealizedPageChange,
    handlePageSizeChange: handleRealizedPageSizeChange,
  } = useClientPagination(
    filteredRealizedRows,
    `${brokerId ?? ""}:${asOf}:${year}:${realizedSort?.key ?? ""}:${realizedSort?.direction ?? ""}:${realizedSearchQuery}`,
  );

  const {
    visible: incomeCols,
    isVisible: isIncomeColVisible,
    handleToggle: handleToggleIncomeCol,
    handleReset: handleResetIncomeCols,
    handleShowAll: handleShowAllIncomeCols,
  } = useColumnVisibility("income-summary", INCOME_COLUMNS);

  const {
    visible: realizedCols,
    isVisible: isRealizedColVisible,
    handleToggle: handleToggleRealizedCol,
    handleReset: handleResetRealizedCols,
    handleShowAll: handleShowAllRealizedCols,
  } = useColumnVisibility("income-realized", REALIZED_COLUMNS);

  if (!brokerId) {
    return <Alert severity="info">Select or create a broker account.</Alert>;
  }

  const handleRetryIncome = () => {
    if (!brokerId) {
      return;
    }
    void dispatch(fetchBrokerSummary({ accountId: brokerId, asOf, currency: displayCurrency }));
    void dispatch(fetchOperationYears({ accountId: brokerId, asOf }));
    const apiGroup = viewMode === "chronological" ? "month" : group;
    void dispatch(
      fetchIncome({
        accountId: brokerId,
        asOf,
        group: apiGroup,
        year: year === "" ? null : year,
        currency: displayCurrency,
      }),
    );
    void dispatch(
      fetchRealized({
        accountId: brokerId,
        asOf,
        year: year === "" ? null : year,
        currency: displayCurrency,
      }),
    );
  };

  return (
    <Stack spacing={PAGE_STACK_SPACING} data-test-id="page-income">
      <PageErrorBanner
        error={portfolioError}
        context="Failed to load income data"
        onRetry={handleRetryIncome}
        onDismiss={() => dispatch(clearPortfolioError())}
        data-test-id="income-error-banner"
      />
      <BrokerSectionTabs segment="income" />
      <Typography variant="h4" sx={{ typography: { xs: "h5", sm: "h4" } }}>
        Income
      </Typography>
      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap alignItems={{ xs: "stretch", sm: "center" }}>
        <ToggleButtonGroup
          value={viewMode}
          exclusive
          size="small"
          onChange={(_, next) => {
            if (next !== null) setViewMode(next);
          }}
          sx={{ mb: 1, alignSelf: "stretch" }}
          data-test-id="income-view-toggle"
        >
          <ToggleButton value="instrument">By Instrument</ToggleButton>
          <ToggleButton value="chronological">Chronological</ToggleButton>
        </ToggleButtonGroup>
        <FormControl size="small" sx={{ width: { xs: "100%", sm: 220 } }}>
          <InputLabel id="income-year-label" shrink>
            Year
          </InputLabel>
          <Select
            labelId="income-year-label"
            label="Year"
            displayEmpty
            value={year === "" ? "" : String(year)}
            onChange={(event) => {
              const next = event.target.value;
              setYear(next === "" ? "" : Number(next));
            }}
            data-test-id="income-year-select"
          >
            <MenuItem value="">All years</MenuItem>
            {operationYears.map((option) => (
              <MenuItem key={option} value={String(option)}>
                {incomeYearLabel(option, asOfYear)}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        <FormControl size="small" sx={{ width: { xs: "100%", sm: 200 } }}>
          <InputLabel id="income-group-label">Group</InputLabel>
          <Select
            labelId="income-group-label"
            label="Group"
            value={group}
            onChange={(event) => {
              setGroup(event.target.value as IncomeGroup);
            }}
            data-test-id="income-group-select"
          >
            <MenuItem value="ticker">By ticker</MenuItem>
            <MenuItem value="month">By month</MenuItem>
            <MenuItem value="year">By year</MenuItem>
          </Select>
        </FormControl>
      </Stack>

      <Box
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" },
        }}
      >
        <Paper sx={{ p: CHART_PAPER_PADDING, minHeight: { xs: 280, sm: 360 }, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0} data-test-id="chart-income-dividends">
          <SectionHeading gutterBottom>
            Dividends by {viewMode === "chronological" ? "month" : incomeGroupLabel(group)}
          </SectionHeading>
          {showIncomeLoading ? (
            <SkeletonCard variant="chart" height={280} data-test-id="income-dividends-chart-loading" />
          ) : dividendChartRows.length ? (
            <BarChart
              layout="horizontal"
              yAxis={[
                {
                  data: dividendChartRows.map((row) => row.key),
                  scaleType: "band",
                },
              ]}
              series={[
                {
                  data: dividendChartRows.map((row) => row.dividends),
                  label: "Dividends",
                  valueFormatter: (value) => formatDisplay(value),
                },
              ]}
              height={Math.max(280, dividendChartRows.length * 36)}
              margin={{ left: 90, right: 16 }}
              tooltip={axisBarChartTooltip}
              slotProps={{
                legend: { hidden: true },
              }}
            />
          ) : (
            <Typography color="text.secondary">No dividend data.</Typography>
          )}
        </Paper>
        <Paper sx={{ p: CHART_PAPER_PADDING, minHeight: { xs: 280, sm: 360 }, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0} data-test-id="chart-income-realized">
          <SectionHeading gutterBottom>
            Realized P&amp;L by {viewMode === "chronological" ? "month" : incomeGroupLabel(group)}
          </SectionHeading>
          {showIncomeLoading ? (
            <SkeletonCard variant="chart" height={280} data-test-id="income-realized-chart-loading" />
          ) : realizedChartRows.length ? (
            <BarChart
              layout="horizontal"
              yAxis={[
                {
                  data: realizedChartRows.map((row) => row.key),
                  scaleType: "band",
                },
              ]}
              series={[
                {
                  data: realizedChartRows.map((row) => {
                    const value = row.realized;
                    return value > 0 ? value : null;
                  }),
                  label: "Profit",
                  color: realizedProfitColor,
                  valueFormatter: (value) => formatDisplay(value),
                },
                {
                  data: realizedChartRows.map((row) => {
                    const value = row.realized;
                    return value < 0 ? value : null;
                  }),
                  label: "Loss",
                  color: realizedLossColor,
                  valueFormatter: (value) => formatDisplay(value),
                },
              ]}
              height={Math.max(280, realizedChartRows.length * 36)}
              margin={{ left: 90, right: 16 }}
              tooltip={axisBarChartTooltip}
              slotProps={{
                legend: { hidden: true },
              }}
            />
          ) : (
            <Typography color="text.secondary">No realized P&amp;L data.</Typography>
          )}
        </Paper>
      </Box>

      <Paper sx={{ p: CHART_PAPER_PADDING, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0}>
        <Stack spacing={1.5} sx={{ mb: 2 }}>
          <TableColumnsHeader
            title="Income table"
            columns={INCOME_COLUMNS}
            visible={incomeCols}
            onToggle={handleToggleIncomeCol}
            onReset={handleResetIncomeCols}
            onShowAll={handleShowAllIncomeCols}
            testId="income-columns"
          />
          <SearchInput
            value={incomeSearchQuery}
            onChange={setIncomeSearchQuery}
            placeholder="Filter by ticker or name..."
            testId="income-search"
          />
        </Stack>
        {showIncomeLoading ? (
          <SkeletonCard variant="table" height={240} data-test-id="income-table-loading" />
        ) : (
        <ScrollableTable minWidth={520} data-test-id="income-table">
          {/* Keyboard grid container */}
          <Box
            role="grid"
            aria-label="Income summary table"
            sx={{
              display: "contents",
              "& tr:focus-within": { bgcolor: "action.hover" },
            }}
          >
            <TableHead>
            <TableRow>
              {isIncomeColVisible("key") ? (
                <SortableHeaderCell
                  label={viewMode === "chronological" ? "Period" : incomeGroupLabel(group)}
                  sortKey="key"
                  sort={incomeSort}
                  onSort={handleIncomeSort}
                />
              ) : null}
              {isIncomeColVisible("dividends") ? (
                <SortableHeaderCell
                  label="Dividends"
                  sortKey="dividends"
                  sort={incomeSort}
                  onSort={handleIncomeSort}
                  align="right"
                />
              ) : null}
              {isIncomeColVisible("fees") ? (
                <SortableHeaderCell
                  label="Fees"
                  sortKey="fees"
                  sort={incomeSort}
                  onSort={handleIncomeSort}
                  align="right"
                />
              ) : null}
              {isIncomeColVisible("realized") ? (
                <SortableHeaderCell
                  label="Realized"
                  sortKey="realized"
                  sort={incomeSort}
                  onSort={handleIncomeSort}
                  align="right"
                />
              ) : null}
            </TableRow>
          </TableHead>
          <TableBody>
            {(viewMode === "chronological" ? sortedChronological : filteredIncomeRows).map((row, index) => {
              const realizedValue = Number(row.realized);
              const dividendsValue = Number(row.dividends);
              const feesValue = Number(row.fees);
              const realizedColor = pnlColor(Number.isFinite(realizedValue) ? realizedValue : null);
              const dividendsColor = pnlColor(Number.isFinite(dividendsValue) ? dividendsValue : null);
              const feesColor = pnlColor(Number.isFinite(feesValue) ? feesValue : null);
              return (
                <TableRow key={row.key} tabIndex={0} role="row" aria-selected={index === focusedIncomeRowIndex} sx={{ transition: "background-color 150ms", ...(index === focusedIncomeRowIndex ? { bgcolor: "action.hover" } : {}) }} onKeyDown={(e) => handleIncomeKeyDown(e, index)}>
                  {isIncomeColVisible("key") ? (
                    <TableCell
                      sx={{
                        color: realizedColor,
                        fontWeight: realizedColor ? 700 : undefined,
                        cursor: viewMode === "chronological" || group === "ticker" ? "pointer" : "default",
                        textDecoration: viewMode === "chronological" || group === "ticker" ? "underline" : "none",
                        "&:hover": viewMode === "chronological" || group === "ticker" ? { opacity: 0.8 } : undefined,
                      }}
                      data-test-id={`income-key-${row.key}`}
                      onClick={() => {
                        if (viewMode === "chronological") {
                          navigate(`/operations?month=${encodeURIComponent(row.key)}`);
                        } else if (group === "ticker") {
                          navigate(`/operations?ticker=${encodeURIComponent(row.key)}`);
                        }
                      }}
                    >
                      {viewMode === "chronological" ? getChronoKey(row.key) : row.key}
                    </TableCell>
                  ) : null}
                  {isIncomeColVisible("dividends") ? (
                    <TableCell
                      align="right"
                      sx={{ color: dividendsColor, fontWeight: dividendsColor ? 600 : undefined, fontVariantNumeric: "tabular-nums" }}
                      data-test-id={`income-dividends-${row.key}`}
                    >
                      <CopyCell rawValue={Number(row.dividends)} label={`Copy dividends for ${row.key}`}>
                        {formatDisplay(row.dividends)}
                      </CopyCell>
                    </TableCell>
                  ) : null}
                  {isIncomeColVisible("fees") ? (
                    <TableCell
                      align="right"
                      sx={{ color: feesColor, fontWeight: feesColor ? 600 : undefined, fontVariantNumeric: "tabular-nums" }}
                      data-test-id={`income-fees-${row.key}`}
                    >
                      <CopyCell rawValue={Number(row.fees)} label={`Copy fees for ${row.key}`}>
                        {formatDisplay(row.fees)}
                      </CopyCell>
                    </TableCell>
                  ) : null}
                  {isIncomeColVisible("realized") ? (
                    <TableCell
                      align="right"
                      sx={{ color: realizedColor, fontWeight: realizedColor ? 600 : undefined, fontVariantNumeric: "tabular-nums" }}
                      data-test-id={`income-realized-${row.key}`}
                    >
                      <CopyCell rawValue={Number(row.realized)} label={`Copy realized for ${row.key}`}>
                        {formatDisplay(row.realized)}
                      </CopyCell>
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
          </Box>
        </ScrollableTable>
        )}
      </Paper>

      <Paper sx={{ p: CHART_PAPER_PADDING, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0}>
        <Stack spacing={1.5} sx={{ mb: 2 }}>
          <TableColumnsHeader
            title="Realized trades"
            columns={REALIZED_COLUMNS}
            visible={realizedCols}
            onToggle={handleToggleRealizedCol}
            onReset={handleResetRealizedCols}
            onShowAll={handleShowAllRealizedCols}
            testId="realized-columns"
          />
          <SearchInput
            value={realizedSearchQuery}
            onChange={setRealizedSearchQuery}
            placeholder="Filter by ticker or date..."
            testId="realized-search"
          />
        </Stack>
        {showIncomeLoading ? (
          <SkeletonCard variant="table" height={240} data-test-id="realized-table-loading" />
        ) : (
        <ScrollableTable minWidth={640} data-test-id="realized-table">
          {/* Keyboard grid container */}
          <Box
            role="grid"
            aria-label="Realized trades table"
            sx={{
              display: "contents",
              "& tr:focus-within": { bgcolor: "action.hover" },
            }}
          >
            <TableHead>
            <TableRow>
              {isRealizedColVisible("date") ? (
                <SortableHeaderCell label="Date" sortKey="date" sort={realizedSort} onSort={handleRealizedSort} />
              ) : null}
              {isRealizedColVisible("ticker") ? (
                <SortableHeaderCell label="Ticker" sortKey="ticker" sort={realizedSort} onSort={handleRealizedSort} />
              ) : null}
              {isRealizedColVisible("quantity") ? (
                <SortableHeaderCell label="Qty" sortKey="quantity" sort={realizedSort} onSort={handleRealizedSort} align="right" />
              ) : null}
              {isRealizedColVisible("price") ? (
                <SortableHeaderCell label="Price" sortKey="price" sort={realizedSort} onSort={handleRealizedSort} align="right" />
              ) : null}
              {isRealizedColVisible("avg_cost") ? (
                <SortableHeaderCell label="Avg cost" sortKey="avg_cost" sort={realizedSort} onSort={handleRealizedSort} align="right" />
              ) : null}
              {isRealizedColVisible("realized") ? (
                <SortableHeaderCell label="Realized" sortKey="realized" sort={realizedSort} onSort={handleRealizedSort} align="right" />
              ) : null}
            </TableRow>
          </TableHead>
          <TableBody>
            {pagedRealized.map((trade, index) => {
              const realizedValue = Number(trade.realized);
              const realizedColor = pnlColor(Number.isFinite(realizedValue) ? realizedValue : null);
              return (
                <TableRow key={`${trade.op_date}-${trade.ticker}-${index}`} tabIndex={0} role="row" sx={{ transition: "background-color 150ms" }}>
                  {isRealizedColVisible("date") ? <TableCell>{trade.op_date}</TableCell> : null}
                  {isRealizedColVisible("ticker") ? (
                    <TableCell
                      sx={{
                        color: realizedColor,
                        fontWeight: realizedColor ? 700 : undefined,
                        cursor: "pointer",
                        textDecoration: "underline",
                        "&:hover": { opacity: 0.8 },
                      }}
                      data-test-id={`realized-ticker-${trade.ticker}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/operations?ticker=${encodeURIComponent(trade.ticker)}`);
                      }}
                    >
                      {trade.ticker}
                    </TableCell>
                  ) : null}
                  {isRealizedColVisible("quantity") ? (
                    <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>
                      <CopyCell rawValue={trade.quantity} label={`Copy quantity for ${trade.ticker}`}>
                        {trade.quantity}
                      </CopyCell>
                    </TableCell>
                  ) : null}
                  {isRealizedColVisible("price") ? (
                    <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>
                      <CopyCell rawValue={trade.price} label={`Copy price for ${trade.ticker}`}>
                        {formatDisplay(trade.price)}
                      </CopyCell>
                    </TableCell>
                  ) : null}
                  {isRealizedColVisible("avg_cost") ? (
                    <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>
                      <CopyCell rawValue={trade.avg_cost} label={`Copy avg cost for ${trade.ticker}`}>
                        {formatDisplay(trade.avg_cost)}
                      </CopyCell>
                    </TableCell>
                  ) : null}
                  {isRealizedColVisible("realized") ? (
                    <TableCell
                      align="right"
                      sx={{ color: realizedColor, fontWeight: realizedColor ? 600 : undefined, fontVariantNumeric: "tabular-nums" }}
                      data-test-id={`realized-trade-${trade.ticker}-${index}`}
                    >
                      <CopyCell rawValue={trade.realized} label={`Copy realized for ${trade.ticker}`}>
                        {formatDisplay(trade.realized)}
                      </CopyCell>
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
          </Box>
        </ScrollableTable>
        )}
        <TablePaginationBar
          count={filteredRealizedRows.length}
          page={realizedPage}
          pageSize={realizedPageSize}
          onPageChange={handleRealizedPageChange}
          onPageSizeChange={handleRealizedPageSizeChange}
          testId="realized-pagination"
        />
      </Paper>
    </Stack>
  );
};
