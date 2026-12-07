import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import AddCircleOutlineIcon from "@mui/icons-material/AddCircleOutline";
import CloseIcon from "@mui/icons-material/Close";
import RefreshIcon from "@mui/icons-material/Refresh";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  IconButton,
  LinearProgress,
  Link,
  ListSubheader,
  Menu,
  MenuItem,
  Paper,
  Snackbar,
  Stack,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
  useTheme,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";

import { CHART_PAPER_PADDING, PAGE_STACK_SPACING } from "../theme/layoutTokens";

import {
  formatMoney,
  FxCurrencySummary,
  FxRate,
  Instrument,
  JobStatus,
  Price,
  PriceTickerSummary,
} from "../api/client";
import { ScrollableTable } from "../components/ScrollableTable";
import { ResponsiveDialog } from "../components/ResponsiveDialog";
import { TableColumnsHeader } from "../components/ColumnVisibilityMenu";
import { JobStatusDialog } from "../components/JobStatusDialog";
import { SeriesChartDialog } from "../components/SeriesChartDialog";
import { SortableHeaderCell } from "../components/SortableHeaderCell";
import { TablePaginationBar } from "../components/TablePaginationBar";
import { useClientPagination } from "../hooks/useClientPagination";
import { ColumnOption, useColumnVisibility } from "../hooks/useColumnVisibility";
import { useTableSort } from "../hooks/useTableSort";
import { AppDispatch, RootState } from "../store";
import {
  clearSeries,
  clearSyncMessage,
  createFx,
  createPrice,
  deleteFx,
  deletePrice,
  fetchFxAsOf,
  fetchFxSeries,
  fetchFxSummaries,
  fetchInstruments,
  fetchJobsStatus,
  fetchPriceSeries,
  fetchPriceSummaries,
  syncFx,
  restartJob,
  stopJob,
  syncOkx,
  triggerFxBackfill,
  triggerInstrumentDetails,
  triggerMoexBackfill,
  triggerOkxBackfill,
} from "../store/pricesSlice";

const JOBS_COLUMNS: Array<ColumnOption> = [
  { id: "name", label: "Job" },
  { id: "status", label: "Status" },
  { id: "progress", label: "Progress" },
  { id: "message", label: "Message" },
  { id: "started", label: "Started" },
  { id: "finished", label: "Finished" },
];

const INSTRUMENTS_COLUMNS: Array<ColumnOption> = [
  { id: "ticker", label: "Ticker" },
  { id: "name", label: "Name" },
  { id: "sector", label: "Sector" },
  { id: "type", label: "Type" },
  { id: "isin", label: "ISIN" },
  { id: "mic", label: "MIC" },
  { id: "list", label: "List" },
];

const PRICE_SUMMARY_COLUMNS: Array<ColumnOption> = [
  { id: "ticker", label: "Ticker" },
  { id: "name", label: "Name" },
  { id: "points", label: "Points" },
  { id: "from", label: "From" },
  { id: "to", label: "To" },
  { id: "latest", label: "Latest" },
  { id: "source", label: "Source" },
];

const FX_SUMMARY_COLUMNS: Array<ColumnOption> = [
  { id: "currency", label: "Currency" },
  { id: "points", label: "Points" },
  { id: "from", label: "From" },
  { id: "to", label: "To" },
  { id: "latest", label: "Latest" },
  { id: "source", label: "Source" },
];

const SERIES_PRICE_COLUMNS: Array<ColumnOption> = [
  { id: "date", label: "Date" },
  { id: "price", label: "Price" },
  { id: "source", label: "Source" },
  { id: "actions", label: "Actions", required: true },
];

const SERIES_FX_COLUMNS: Array<ColumnOption> = [
  { id: "date", label: "Date" },
  { id: "rate", label: "Rate" },
  { id: "source", label: "Source" },
  { id: "actions", label: "Actions", required: true },
];

const isManualSource = (source: string) => source === "manual";

export const PricesFxPage = () => {
  const theme = useTheme();
  const dispatch = useDispatch<AppDispatch>();
  const asOf = useSelector((state: RootState) => state.ui.asOf);
  const {
    instruments,
    jobs,
    syncMessage,
    error,
    priceSummaries,
    fxSummaries,
    seriesPrices,
    seriesFx,
    seriesStatus,
    asOfRateDate,
  } = useSelector((state: RootState) => state.prices);
  const [priceOpen, setPriceOpen] = useState(false);
  const [fxOpen, setFxOpen] = useState(false);
  const [editingPrice, setEditingPrice] = useState<Price | null>(null);
  const [editingFx, setEditingFx] = useState<FxRate | null>(null);
  const [deletePriceId, setDeletePriceId] = useState<string | null>(null);
  const [deleteFxId, setDeleteFxId] = useState<string | null>(null);
  const [selectedTicker, setSelectedTicker] = useState<string | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState<string | null>(null);
  const [priceForm, setPriceForm] = useState({ ticker: "", date: asOf, price: "" });
  const [fxForm, setFxForm] = useState({ currency: "USD", date: asOf, rub_per_unit: "" });
  const [syncFrom, setSyncFrom] = useState(asOf);
  const [syncTo, setSyncTo] = useState(asOf);
  const [selectedJobName, setSelectedJobName] = useState<string | null>(null);

  // Confirmation dialog for heavy sync actions
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [pendingActionType, setPendingActionType] = useState<string | null>(null);

  // Toast notifications
  const [toastOpen, setToastOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState("");
  const [toastSeverity, setToastSeverity] = useState<"success" | "error" | "info">("success");

  // Busy actions tracking (prevents duplicate clicks)
  const busyActionsRef = useRef(new Set<string>());

  useEffect(() => {
    void dispatch(fetchPriceSummaries());
    void dispatch(fetchFxSummaries());
    void dispatch(fetchInstruments());
    void dispatch(fetchJobsStatus());
    void dispatch(fetchFxAsOf({ date: asOf, currencies: "USD,CNY" }));
  }, [dispatch, asOf]);

  const hasRunningJobs = Boolean(
    jobs?.jobs.some((job) => job.status === "running" || job.status === "stopping"),
  );

  useEffect(() => {
    if (!hasRunningJobs) {
      return undefined;
    }
    // Poll jobs/summaries only — do not refetch the open series (avoids chart remount flash).
    const timer = window.setInterval(() => {
      void dispatch(fetchJobsStatus());
      void dispatch(fetchPriceSummaries());
      void dispatch(fetchFxSummaries());
      void dispatch(fetchInstruments());
    }, 4000);
    return () => window.clearInterval(timer);
  }, [dispatch, hasRunningJobs]);

  const jobRows = useMemo(() => jobs?.jobs ?? [], [jobs]);
  const selectedJob = useMemo(
    () => jobRows.find((job) => job.name === selectedJobName) ?? null,
    [jobRows, selectedJobName],
  );

  const handleOpenJob = (jobName: string) => {
    setSelectedJobName(jobName);
  };

  const handleCloseJob = () => {
    setSelectedJobName(null);
  };

  const getJobValue = useCallback((row: JobStatus, key: string) => {
    switch (key) {
      case "name":
        return row.name;
      case "status":
        return row.status;
      case "message":
        return row.error ?? row.message ?? "";
      case "started":
        return row.started_at ?? "";
      case "finished":
        return row.finished_at ?? "";
      case "progress":
        return row.progress_pct ?? (row.status === "succeeded" ? 100 : 0);
      default:
        return null;
    }
  }, []);

  const getInstrumentValue = useCallback((row: Instrument, key: string) => {
    switch (key) {
      case "ticker":
        return row.ticker;
      case "name":
        return row.short_name ?? row.name ?? "";
      case "sector":
        return row.sector ?? "";
      case "type":
        return row.type_name ?? row.sec_type ?? "";
      case "isin":
        return row.isin ?? "";
      case "mic":
        return row.mic ?? "";
      case "list":
        return row.list_level;
      default:
        return null;
    }
  }, []);

  const getPriceSummaryValue = useCallback((row: PriceTickerSummary, key: string) => {
    switch (key) {
      case "ticker":
        return row.ticker;
      case "name":
        return row.name ?? "";
      case "points":
        return row.points;
      case "from":
        return row.first_date;
      case "to":
        return row.last_date;
      case "latest":
        return row.last_price;
      case "source":
        return row.last_source;
      default:
        return null;
    }
  }, []);

  const getFxSummaryValue = useCallback((row: FxCurrencySummary, key: string) => {
    switch (key) {
      case "currency":
        return row.currency;
      case "points":
        return row.points;
      case "from":
        return row.first_date;
      case "to":
        return row.last_date;
      case "latest":
        return row.last_rate;
      case "source":
        return row.last_source;
      default:
        return null;
    }
  }, []);

  const getSeriesPriceValue = useCallback((row: Price, key: string) => {
    switch (key) {
      case "date":
        return row.date;
      case "price":
        return row.price;
      case "source":
        return row.source;
      default:
        return null;
    }
  }, []);

  const getSeriesFxValue = useCallback((row: FxRate, key: string) => {
    switch (key) {
      case "date":
        return row.date;
      case "rate":
        return row.rub_per_unit;
      case "source":
        return row.source;
      default:
        return null;
    }
  }, []);

  const {
    sortedRows: sortedJobs,
    sort: jobsSort,
    handleSort: handleJobsSort,
  } = useTableSort(jobRows, getJobValue, { key: "name", direction: "asc" });

  const {
    sortedRows: sortedInstruments,
    sort: instrumentsSort,
    handleSort: handleInstrumentsSort,
  } = useTableSort(instruments, getInstrumentValue, { key: "ticker", direction: "asc" });

  const {
    sortedRows: sortedPriceSummaries,
    sort: priceSummariesSort,
    handleSort: handlePriceSummariesSort,
  } = useTableSort(priceSummaries, getPriceSummaryValue, { key: "ticker", direction: "asc" });

  const {
    sortedRows: sortedFxSummaries,
    sort: fxSummariesSort,
    handleSort: handleFxSummariesSort,
  } = useTableSort(fxSummaries, getFxSummaryValue, { key: "currency", direction: "asc" });

  const {
    sortedRows: sortedSeriesPrices,
    sort: seriesPricesSort,
    handleSort: handleSeriesPricesSort,
  } = useTableSort(seriesPrices, getSeriesPriceValue, { key: "date", direction: "desc" });

  const {
    sortedRows: sortedSeriesFx,
    sort: seriesFxSort,
    handleSort: handleSeriesFxSort,
  } = useTableSort(seriesFx, getSeriesFxValue, { key: "date", direction: "desc" });

  const {
    page: seriesPricePage,
    pageSize: seriesPricePageSize,
    pagedRows: pagedSeriesPrices,
    handlePageChange: handleSeriesPricePageChange,
    handlePageSizeChange: handleSeriesPricePageSizeChange,
  } = useClientPagination(
    sortedSeriesPrices,
    `${selectedTicker ?? ""}:${seriesPricesSort?.key ?? ""}:${seriesPricesSort?.direction ?? ""}`,
  );

  const {
    page: seriesFxPage,
    pageSize: seriesFxPageSize,
    pagedRows: pagedSeriesFx,
    handlePageChange: handleSeriesFxPageChange,
    handlePageSizeChange: handleSeriesFxPageSizeChange,
  } = useClientPagination(
    sortedSeriesFx,
    `${selectedCurrency ?? ""}:${seriesFxSort?.key ?? ""}:${seriesFxSort?.direction ?? ""}`,
  );

  const {
    visible: jobsCols,
    isVisible: isJobsColVisible,
    handleToggle: handleToggleJobsCol,
    handleReset: handleResetJobsCols,
    handleShowAll: handleShowAllJobsCols,
  } = useColumnVisibility("prices-jobs", JOBS_COLUMNS);

  const {
    visible: instrumentsCols,
    isVisible: isInstrumentsColVisible,
    handleToggle: handleToggleInstrumentsCol,
    handleReset: handleResetInstrumentsCols,
    handleShowAll: handleShowAllInstrumentsCols,
  } = useColumnVisibility("prices-instruments", INSTRUMENTS_COLUMNS);

  const {
    visible: pricesCols,
    isVisible: isPricesColVisible,
    handleToggle: handleTogglePricesCol,
    handleReset: handleResetPricesCols,
    handleShowAll: handleShowAllPricesCols,
  } = useColumnVisibility("prices-price-summaries", PRICE_SUMMARY_COLUMNS);

  const {
    visible: fxCols,
    isVisible: isFxColVisible,
    handleToggle: handleToggleFxCol,
    handleReset: handleResetFxCols,
    handleShowAll: handleShowAllFxCols,
  } = useColumnVisibility("prices-fx-summaries", FX_SUMMARY_COLUMNS);

  const {
    visible: seriesPriceCols,
    isVisible: isSeriesPriceColVisible,
    handleToggle: handleToggleSeriesPriceCol,
    handleReset: handleResetSeriesPriceCols,
    handleShowAll: handleShowAllSeriesPriceCols,
  } = useColumnVisibility("prices-series-prices", SERIES_PRICE_COLUMNS);

  const {
    visible: seriesFxCols,
    isVisible: isSeriesFxColVisible,
    handleToggle: handleToggleSeriesFxCol,
    handleReset: handleResetSeriesFxCols,
    handleShowAll: handleShowAllSeriesFxCols,
  } = useColumnVisibility("prices-series-fx", SERIES_FX_COLUMNS);

  const isJobRunning = (name: string) =>
    jobRows.some((job) => job.name === name && (job.status === "running" || job.status === "stopping"));
  const fxRunning = isJobRunning("fx_backfill") || isJobRunning("full_backfill");
  const moexRunning = isJobRunning("moex_backfill") || isJobRunning("full_backfill");
  const okxRunning = isJobRunning("okx_backfill") || isJobRunning("full_backfill");
  const instrumentsRunning =
    isJobRunning("instrument_details") || isJobRunning("full_backfill") || isJobRunning("moex_backfill");
  const fullRunning = isJobRunning("full_backfill");
  const anyRunning = jobRows.some((job) => job.status === "running" || job.status === "stopping");

  // ── Data staleness helpers ───────────────────────────────────────
  const daysAgo = (dateStr: string | null): number => {
    if (!dateStr) return Infinity;
    const from = new Date(dateStr);
    const now = new Date();
    const diff = Math.floor(
      (now.getTime() - from.getTime()) / (1000 * 60 * 60 * 24),
    );
    return Math.max(diff, 0);
  };

  // CBR FX: use asOfRateDate
  const cbrFxDays = daysAgo(asOfRateDate);
  const moexSummaries = priceSummaries.filter(
    (s) => s.last_source === "moex",
  );
  const moexLatestDate =
    moexSummaries.length > 0
      ? moexSummaries.reduce(
          (max, s) => (s.last_date > max ? s.last_date : max),
          "",
        )
      : null;
  const moexDays = daysAgo(moexLatestDate);

  // OKX crypto: find latest date among OKX-sourced summaries
  const okxSummaries = priceSummaries.filter(
    (s) => s.last_source === "okx",
  );
  const okxLatestDate =
    okxSummaries.length > 0
      ? okxSummaries.reduce(
          (max, s) => (s.last_date > max ? s.last_date : max),
          "",
        )
      : null;
  const okxDays = daysAgo(okxLatestDate);

  // Staleness classification: green=fresh (≤1 day), amber=stale (>1, ≤7), red=critical (>7)
  const staleStatus = (days: number): "fresh" | "stale" | "critical" => {
    if (days <= 1) return "fresh";
    if (days <= 7) return "stale";
    return "critical";
  };

  const cbrStatus = staleStatus(cbrFxDays);
  const moexStatus = staleStatus(moexDays);
  const okxStatus = staleStatus(okxDays);

  // Determine which sources need fixing
  const hasStaleFeeds =
    cbrStatus !== "fresh" || moexStatus !== "fresh" || okxStatus !== "fresh";

  const handleFixStaleFeeds = () => {
    const actions: Array<Promise<any>> = [];
    if (cbrStatus !== "fresh") {
      actions.push(dispatch(triggerFxBackfill()));
    }
    if (moexStatus !== "fresh") {
      actions.push(dispatch(triggerMoexBackfill()));
    }
    if (okxStatus !== "fresh") {
      actions.push(dispatch(triggerOkxBackfill()));
    }
    void Promise.all(actions);
    void dispatch(fetchJobsStatus());
  };

  // Status colors for text/borders that stay readable in both themes:
  // light variant on dark backgrounds, dark/main variant on light ones.
  const statusColor = (status: "fresh" | "stale" | "critical"): string => {
    const pal = theme.palette;
    if (theme.palette.mode === "light") {
      return status === "fresh" ? pal.success.dark : status === "stale" ? pal.warning.dark : pal.error.main;
    }
    return status === "fresh" ? pal.success.light : status === "stale" ? pal.warning.light : pal.error.light;
  };

  // Staleness badge rendering helper
  const renderStaleChip = (
    sourceLabel: string,
    status: "fresh" | "stale" | "critical",
    days: number,
  ) => {
    const dotColorMap = {
      fresh: "#4caf50",
      stale: "#ff9800",
      critical: "#f44336",
    };
    const textMap = {
      fresh: `Updated today`,
      stale: `Updated ${days}d ago`,
      critical: `Critical: ${days}d ago`,
    };
    return (
      <Stack direction="row" alignItems="center" spacing={0.75}>
        <Box
          sx={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            bgcolor: dotColorMap[status],
            boxShadow:
              status === "fresh"
                ? "0 0 3px rgba(76,175,80,0.6)"
                : status === "stale"
                  ? "0 0 3px rgba(255,152,0,0.6)"
                  : "0 0 4px rgba(244,67,54,0.7)",
          }}
        />
        <Chip
          label={textMap[status]}
          size="small"
          variant="outlined"
          sx={{
            fontSize: "0.7rem",
            fontWeight: 600,
            bgcolor: "transparent",
            color: statusColor(status),
            borderColor: statusColor(status),
          }}
        />
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ minWidth: 48 }}
        >
          {sourceLabel}
        </Typography>
      </Stack>
    );
  };

  const handleOpenCreatePrice = () => {
    setEditingPrice(null);
    setPriceForm({ ticker: "", date: asOf, price: "" });
    setPriceOpen(true);
  };

  const handleOpenEditPrice = (row: Price) => {
    setEditingPrice(row);
    setPriceForm({
      ticker: row.ticker ?? "",
      date: row.date,
      price: String(row.price),
    });
    setPriceOpen(true);
  };

  const handleClosePriceDialog = () => {
    setPriceOpen(false);
    setEditingPrice(null);
  };

  const handleSavePrice = async () => {
    const ticker = priceForm.ticker.trim().toUpperCase();
    const result = await dispatch(
      createPrice({
        ticker,
        date: priceForm.date,
        price: Number(String(priceForm.price).replace(",", ".")),
      }),
    );
    if (result.meta.requestStatus !== "fulfilled") {
      return;
    }
    if (
      editingPrice &&
      isManualSource(editingPrice.source) &&
      (editingPrice.date !== priceForm.date ||
        (editingPrice.ticker ?? "").toUpperCase() !== ticker)
    ) {
      await dispatch(deletePrice(editingPrice.id));
    }
    handleClosePriceDialog();
    void dispatch(fetchPriceSummaries());
    if (selectedTicker && (selectedTicker === ticker || selectedTicker === editingPrice?.ticker)) {
      void dispatch(fetchPriceSeries({ ticker: selectedTicker === editingPrice?.ticker ? ticker : selectedTicker }));
    }
  };

  const handleConfirmDeletePrice = async () => {
    if (!deletePriceId) {
      return;
    }
    await dispatch(deletePrice(deletePriceId));
    setDeletePriceId(null);
    void dispatch(fetchPriceSummaries());
    if (selectedTicker) {
      void dispatch(fetchPriceSeries({ ticker: selectedTicker }));
    }
  };

  const handleOpenCreateFx = () => {
    setEditingFx(null);
    setFxForm({ currency: "USD", date: asOf, rub_per_unit: "" });
    setFxOpen(true);
  };

  const handleOpenEditFx = (row: FxRate) => {
    setEditingFx(row);
    setFxForm({
      currency: row.currency,
      date: row.date,
      rub_per_unit: String(row.rub_per_unit),
    });
    setFxOpen(true);
  };

  const handleCloseFxDialog = () => {
    setFxOpen(false);
    setEditingFx(null);
  };

  const handleSaveFx = async () => {
    const currency = fxForm.currency.trim().toUpperCase();
    const result = await dispatch(
      createFx({
        currency,
        date: fxForm.date,
        rub_per_unit: Number(String(fxForm.rub_per_unit).replace(",", ".")),
      }),
    );
    if (result.meta.requestStatus !== "fulfilled") {
      return;
    }
    if (
      editingFx &&
      isManualSource(editingFx.source) &&
      (editingFx.date !== fxForm.date || editingFx.currency.toUpperCase() !== currency)
    ) {
      await dispatch(deleteFx(editingFx.id));
    }
    handleCloseFxDialog();
    void dispatch(fetchFxSummaries());
    if (selectedCurrency && (selectedCurrency === currency || selectedCurrency === editingFx?.currency)) {
      void dispatch(
        fetchFxSeries({
          currency: selectedCurrency === editingFx?.currency ? currency : selectedCurrency,
        }),
      );
    }
  };

  const handleConfirmDeleteFx = async () => {
    if (!deleteFxId) {
      return;
    }
    await dispatch(deleteFx(deleteFxId));
    setDeleteFxId(null);
    void dispatch(fetchFxSummaries());
    if (selectedCurrency) {
      void dispatch(fetchFxSeries({ currency: selectedCurrency }));
    }
  };

  const handleOpenTicker = (ticker: string) => {
    setSelectedCurrency(null);
    setSelectedTicker(ticker);
    void dispatch(fetchPriceSeries({ ticker }));
  };

  const handleOpenCurrency = (currency: string) => {
    setSelectedTicker(null);
    setSelectedCurrency(currency);
    void dispatch(fetchFxSeries({ currency }));
  };

  const handleCloseSeries = () => {
    setSelectedTicker(null);
    setSelectedCurrency(null);
    dispatch(clearSeries());
  };

  const pricePendingDelete = seriesPrices.find((row) => row.id === deletePriceId);
  const fxPendingDelete = seriesFx.find((row) => row.id === deleteFxId);

  const priceChartPoints = useMemo(
    () =>
      [...seriesPrices]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((row) => ({ date: row.date, value: Number(String(row.price).replace(",", ".")) })),
    [seriesPrices],
  );

  const fxChartPoints = useMemo(
    () =>
      [...seriesFx]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((row) => ({
          date: row.date,
          value: Number(String(row.rub_per_unit).replace(",", ".")),
        })),
    [seriesFx],
  );

  const selectedPriceSummary = useMemo(
    () => priceSummaries.find((row) => row.ticker === selectedTicker) ?? null,
    [priceSummaries, selectedTicker],
  );

  const selectedFxSummary = useMemo(
    () => fxSummaries.find((row) => row.currency === selectedCurrency) ?? null,
    [fxSummaries, selectedCurrency],
  );

  const handleSync = async () => {
    dispatch(clearSyncMessage());
    await dispatch(syncFx({ from: syncFrom, to: syncTo, currencies: "USD,CNY" }));
    void dispatch(fetchFxSummaries());
  };

  const handleSyncOkx = async () => {
    dispatch(clearSyncMessage());
    const result = await dispatch(syncOkx({ from: syncFrom, to: syncTo }));
    if (result.meta.requestStatus === "fulfilled") {
      void dispatch(fetchPriceSummaries());
      void dispatch(fetchInstruments());
    }
  };

  const handleStopJob = async (name: string) => {
    await dispatch(stopJob(name));
    void dispatch(fetchJobsStatus());
  };

  const handleRestartJob = async (name: string) => {
    await dispatch(restartJob(name));
    void dispatch(fetchJobsStatus());
  };

  // ── Toast helpers ────────────────────────────────────────────────
  const [toastCloseTimer, setToastCloseTimer] = useState<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showToast = useCallback(
    (message: string, severity: "success" | "error" | "info" = "success") => {
      setToastMessage(message);
      setToastSeverity(severity);
      setToastOpen(true);
      if (toastCloseTimer) {
        clearTimeout(toastCloseTimer);
      }
      const timer = setTimeout(() => setToastOpen(false), 4000);
      setToastCloseTimer(timer);
    },
    [toastCloseTimer],
  );

  const handleToastClose = useCallback(
    (_event: React.SyntheticEvent | Event, reason?: string) => {
      if (reason === "clickaway") return;
      setToastOpen(false);
    },
    [],
  );

  // ── Safe action dispatcher with busy tracking ────────────────────
  const dispatchAction = useCallback(
    async (actionType: string, actionPromise: Promise<any>) => {
      if (busyActionsRef.current.has(actionType)) return;
      busyActionsRef.current.add(actionType);
      try {
        const result = await actionPromise;
        if (result.meta.requestStatus === "fulfilled") {
          showToast("Job started successfully");
        } else {
          showToast(result.error?.message ?? "Failed to start job", "error");
        }
      } catch {
        showToast("Failed to start job", "error");
      } finally {
        busyActionsRef.current.delete(actionType);
      }
    },
    [showToast],
  );

  // ── Confirmation dialog for heavy actions ────────────────────────
  const openConfirmDialog = useCallback((actionType: string) => {
    setPendingActionType(actionType);
    setConfirmDialogOpen(true);
  }, []);

  const handleSyncMenuClose = () => setSyncMenuAnchor(null);

  const handleConfirmAction = useCallback(async () => {
    setConfirmDialogOpen(false);
    if (!pendingActionType) return;

    switch (pendingActionType) {
      case "fx_backfill":
        await dispatchAction("fx_backfill", dispatch(triggerFxBackfill()));
        break;
      case "moex_backfill":
        await dispatchAction("moex_backfill", dispatch(triggerMoexBackfill()));
        break;
      case "okx_backfill":
        await dispatchAction("okx_backfill", dispatch(triggerOkxBackfill()));
        break;
      case "instrument_details":
        await dispatchAction("instrument_details", dispatch(triggerInstrumentDetails()));
        break;
      case "full_backfill":
        await Promise.all([
          dispatchAction("fx_backfill", dispatch(triggerFxBackfill())),
          dispatchAction("moex_backfill", dispatch(triggerMoexBackfill())),
          dispatchAction("okx_backfill", dispatch(triggerOkxBackfill())),
          dispatchAction("instrument_details", dispatch(triggerInstrumentDetails())),
        ]);
        break;
    }

    void dispatch(fetchJobsStatus());
    handleSyncMenuClose();
    setPendingActionType(null);
  }, [pendingActionType, dispatch, dispatchAction, handleSyncMenuClose]);

  const handleCancelAction = useCallback(() => {
    setConfirmDialogOpen(false);
    setPendingActionType(null);
    handleSyncMenuClose();
  }, [handleSyncMenuClose]);

  // ── Busy state checker ───────────────────────────────────────────
  const isActionBusy = useCallback((actionType: string) => busyActionsRef.current.has(actionType), []);

  // Sync dropdown menu state
  const [syncMenuAnchor, setSyncMenuAnchor] = useState<null | HTMLElement>(null);
  const openSyncMenu = Boolean(syncMenuAnchor);
  const handleSyncMenuOpen = (event: React.MouseEvent<HTMLElement>) => setSyncMenuAnchor(event.currentTarget);

  const handleSyncAll = () => {
    openConfirmDialog("full_backfill");
  };

  const handleSyncSingle = (actionType: string) => {
    openConfirmDialog(actionType);
  };

  return (
    <Stack spacing={PAGE_STACK_SPACING} data-test-id="page-prices">
      <Typography variant="h4" sx={{ typography: { xs: "h5", sm: "h4" } }}>
        Prices & FX
      </Typography>
      {syncMessage ? <Alert severity="success">{syncMessage}</Alert> : null}
      {error ? <Alert severity="error">{error}</Alert> : null}
      {anyRunning ? (
        <Alert severity="info">Background market-data sync is running. Status refreshes automatically.</Alert>
      ) : null}

      <Stack
        direction={{ xs: "column", md: "row" }}
        spacing={2}
        alignItems={{ xs: "stretch", md: "center" }}
        flexWrap="wrap"
        useFlexGap
      >
        <TextField
          label="Sync from"
          type="date"
          size="small"
          value={syncFrom}
          onChange={(event) => setSyncFrom(event.target.value)}
          InputLabelProps={{ shrink: true }}
          sx={{ width: { xs: "100%", sm: "auto" } }}
        />
        <TextField
          label="Sync to"
          type="date"
          size="small"
          value={syncTo}
          onChange={(event) => setSyncTo(event.target.value)}
          InputLabelProps={{ shrink: true }}
          sx={{ width: { xs: "100%", sm: "auto" } }}
        />
        <Stack direction="row" spacing={1}>
          <Button variant="contained" onClick={() => void handleSync()} data-test-id="btn-sync-cbr">
            Sync CBR range
          </Button>
          <Button variant="contained" onClick={() => void handleSyncOkx()} data-test-id="btn-sync-okx">
            Sync OKX range
          </Button>
          <Button
            variant="contained"
            endIcon={isActionBusy("full_backfill") ? <CircularProgress size={18} /> : <ArrowDropDownIcon />}
            onClick={handleSyncMenuOpen}
            disabled={!anyRunning && isActionBusy("full_backfill")}
            data-test-id="btn-sync-all-dropdown"
          >
            Sync all markets
          </Button>
          <Menu
            anchorEl={syncMenuAnchor}
            open={openSyncMenu}
            onClose={handleSyncMenuClose}
            onClick={(e) => e.stopPropagation()}
            sx={{ "& .MuiPaper-root": { minWidth: 200 } }}
          >
            <ListSubheader sx={{ fontSize: "0.75rem", fontWeight: 600 }}>Market Sync</ListSubheader>
            <MenuItem
              onClick={() => void handleSyncSingle("fx_backfill")}
              disabled={fxRunning || isActionBusy("fx_backfill")}
              data-test-id="menu-sync-fx"
              sx={{ justifyContent: "space-between" }}
            >
              Backfill FX from oldest op
              {isActionBusy("fx_backfill") && <CircularProgress size={18} />}
            </MenuItem>
            <MenuItem
              onClick={() => void handleSyncSingle("moex_backfill")}
              disabled={moexRunning || isActionBusy("moex_backfill")}
              data-test-id="menu-sync-moex"
              sx={{ justifyContent: "space-between" }}
            >
              Backfill MOEX history
              {isActionBusy("moex_backfill") && <CircularProgress size={18} />}
            </MenuItem>
            <MenuItem
              onClick={() => void handleSyncSingle("okx_backfill")}
              disabled={okxRunning || isActionBusy("okx_backfill")}
              data-test-id="menu-sync-okx"
              sx={{ justifyContent: "space-between" }}
            >
              Backfill OKX crypto
              {isActionBusy("okx_backfill") && <CircularProgress size={18} />}
            </MenuItem>
            <Divider />
            <MenuItem
              onClick={() => void handleSyncSingle("instrument_details")}
              disabled={instrumentsRunning || isActionBusy("instrument_details")}
              data-test-id="menu-sync-instruments"
              sx={{ justifyContent: "space-between" }}
            >
              Sync instrument details
              {isActionBusy("instrument_details") && <CircularProgress size={18} />}
            </MenuItem>
            <Divider />
            <MenuItem
              onClick={handleSyncAll}
              disabled={fullRunning || fxRunning || moexRunning || okxRunning || instrumentsRunning || isActionBusy("full_backfill")}
              data-test-id="menu-sync-all"
              sx={{ justifyContent: "space-between" }}
            >
              Backfill all (CBR + MOEX + OKX)
              {isActionBusy("full_backfill") && <CircularProgress size={18} />}
            </MenuItem>
          </Menu>
        </Stack>
        <Button variant="outlined" onClick={handleOpenCreatePrice} data-test-id="btn-add-price">
          Add price
        </Button>
        <Button variant="outlined" onClick={handleOpenCreateFx} data-test-id="btn-add-fx">
          Add FX (manual)
        </Button>
      </Stack>

      {/* Data freshness indicators */}
      {priceSummaries.length > 0 || asOfRateDate ? (
        <Paper
          sx={{
            p: 1.5,
            bgcolor: hasStaleFeeds
              ? alpha(theme.palette.warning.main, 0.1)
              : alpha(theme.palette.success.main, 0.08),
            border: `1px solid ${
              hasStaleFeeds
                ? alpha(theme.palette.warning.main, 0.25)
                : alpha(theme.palette.success.main, 0.25)
            }`,
          }}
          elevation={0}
        >
          <Stack direction="row" spacing={2} flexWrap="wrap" alignItems={{ xs: "flex-start", md: "center" }}>
            {renderStaleChip("CBR FX", cbrStatus, cbrFxDays)}
            {moexSummaries.length > 0 && renderStaleChip("MOEX", moexStatus, moexDays)}
            {okxSummaries.length > 0 && renderStaleChip("OKX", okxStatus, okxDays)}
            <Box sx={{ width: { xs: "100%", md: "auto" }, ml: { xs: 0, md: "auto" } }}>
              {hasStaleFeeds ? (
                <Button
                  variant="outlined"
                  size="small"
                  onClick={() => void handleFixStaleFeeds()}
                  disabled={anyRunning || !hasStaleFeeds}
                  startIcon={<RefreshIcon />}
                  data-test-id="btn-fix-stale-feeds"
                  sx={{
                    color: statusColor("stale"),
                    borderColor: alpha(statusColor("stale"), 0.6),
                    "&:hover": { borderColor: statusColor("stale") },
                  }}
                >
                  Fix stale feeds
                </Button>
              ) : (
                <Chip
                  label="All sources fresh"
                  size="small"
                  variant="outlined"
                  icon={<AddCircleOutlineIcon fontSize="small" />}
                  sx={{
                    color: statusColor("fresh"),
                    borderColor: alpha(statusColor("fresh"), 0.6),
                  }}
                />
              )}
            </Box>
          </Stack>
        </Paper>
      ) : null}

      <Paper sx={{ p: CHART_PAPER_PADDING, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0}>
      <TableColumnsHeader
        title="Background jobs"
        columns={JOBS_COLUMNS}
        visible={jobsCols}
        onToggle={handleToggleJobsCol}
        onReset={handleResetJobsCols}
        onShowAll={handleShowAllJobsCols}
        testId="jobs-columns"
      />
      <ScrollableTable minWidth={800} data-test-id="jobs-table">
        <TableHead>
          <TableRow>
            {isJobsColVisible("name") ? (
              <SortableHeaderCell label="Job" sortKey="name" sort={jobsSort} onSort={handleJobsSort} />
            ) : null}
            {isJobsColVisible("status") ? (
              <SortableHeaderCell label="Status" sortKey="status" sort={jobsSort} onSort={handleJobsSort} />
            ) : null}
            {isJobsColVisible("progress") ? (
              <SortableHeaderCell label="Progress" sortKey="progress" sort={jobsSort} onSort={handleJobsSort} />
            ) : null}
            {isJobsColVisible("message") ? (
              <SortableHeaderCell label="Message" sortKey="message" sort={jobsSort} onSort={handleJobsSort} />
            ) : null}
            {isJobsColVisible("started") ? (
              <SortableHeaderCell label="Started" sortKey="started" sort={jobsSort} onSort={handleJobsSort} />
            ) : null}
            {isJobsColVisible("finished") ? (
              <SortableHeaderCell label="Finished" sortKey="finished" sort={jobsSort} onSort={handleJobsSort} />
            ) : null}
            <TableCell>Actions</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {sortedJobs.map((job) => {
            const hasTotal = job.progress_total != null && job.progress_total > 0;
            const pct =
              job.progress_pct ??
              (job.status === "succeeded" ? 100 : undefined);
            return (
              <TableRow
                key={job.name}
                hover
                selected={selectedJobName === job.name}
                onClick={() => handleOpenJob(job.name)}
                sx={{ cursor: "pointer" }}
                data-test-id={`job-row-${job.name}`}
              >
                {isJobsColVisible("name") ? <TableCell>{job.name}</TableCell> : null}
                {isJobsColVisible("status") ? (
                  <TableCell>
                    <Stack direction="row" alignItems="center" spacing={0.75}>
                      <Box
                        sx={{
                          width: 8,
                          height: 8,
                          borderRadius: "50%",
                          bgcolor:
                            job.status === "running" || job.status === "stopping"
                              ? "success.main"
                              : job.status === "failed"
                                ? "error.main"
                                : job.status === "stopped"
                                  ? "warning.main"
                                  : "text.secondary",
                          boxShadow:
                            job.status === "running" || job.status === "stopping"
                              ? "0 0 4px var(--success-main, rgba(52,199,119,0.6))"
                              : "none",
                        }}
                      />
                      <Typography
                        variant="body2"
                        sx={{
                          color: job.status === "failed" ? "error.main" : "text.secondary",
                          fontWeight: job.status === "running" || job.status === "stopping" ? 600 : 400,
                          textTransform: "capitalize",
                        }}
                      >
                        {job.status}
                      </Typography>
                    </Stack>
                  </TableCell>
                ) : null}
                {isJobsColVisible("progress") ? (
                  <TableCell sx={{ minWidth: 140 }}>
                    {job.status === "idle" && pct == null ? (
                      "—"
                    ) : (
                      <Box>
                        <LinearProgress
                          variant={pct != null ? "determinate" : "indeterminate"}
                          value={pct ?? 0}
                          color={
                            job.status === "failed"
                              ? "error"
                              : job.status === "succeeded"
                                ? "success"
                                : job.status === "stopped"
                                  ? "warning"
                                  : "primary"
                          }
                          sx={{ height: 8, borderRadius: 1 }}
                        />
                        <Typography variant="caption" color="text.secondary">
                          {hasTotal
                            ? `${job.progress_current ?? 0}/${job.progress_total}`
                            : pct != null
                              ? `${pct.toFixed(0)}%`
                              : job.status === "running"
                                ? "…"
                                : "—"}
                        </Typography>
                      </Box>
                    )}
                  </TableCell>
                ) : null}
                {isJobsColVisible("message") ? (
                  <TableCell>{job.error ?? job.message ?? "—"}</TableCell>
                ) : null}
                {isJobsColVisible("started") ? <TableCell>{job.started_at ?? "—"}</TableCell> : null}
                {isJobsColVisible("finished") ? <TableCell>{job.finished_at ?? "—"}</TableCell> : null}
                <TableCell>
                  <Stack direction="row" spacing={1}>
                    <Button
                      size="small"
                      color="warning"
                      disabled={job.status !== "running"}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleStopJob(job.name);
                      }}
                      data-test-id={`job-stop-${job.name}`}
                    >
                      Stop
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={job.status === "stopping" && (job.message ?? "").startsWith("Restarting")}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleRestartJob(job.name);
                      }}
                      data-test-id={`job-restart-${job.name}`}
                    >
                      Restart
                    </Button>
                  </Stack>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </ScrollableTable>
      </Paper>
      {jobs ? (
        <Typography variant="body2" color="text.secondary">
          Scheduler {jobs.scheduler_enabled ? "on" : "off"}; interval {jobs.backfill_interval_hours}h;
          startup backfill {jobs.backfill_on_startup ? "enabled" : "disabled"}. Click a job for details.
        </Typography>
      ) : null}

      <Paper sx={{ p: CHART_PAPER_PADDING, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0}>
      <TableColumnsHeader
        title="Instruments"
        columns={INSTRUMENTS_COLUMNS}
        visible={instrumentsCols}
        onToggle={handleToggleInstrumentsCol}
        onReset={handleResetInstrumentsCols}
        onShowAll={handleShowAllInstrumentsCols}
        testId="instruments-columns"
      />
      <ScrollableTable minWidth={800} data-test-id="instruments-table">
        <TableHead>
          <TableRow>
            {isInstrumentsColVisible("ticker") ? (
              <SortableHeaderCell label="Ticker" sortKey="ticker" sort={instrumentsSort} onSort={handleInstrumentsSort} />
            ) : null}
            {isInstrumentsColVisible("name") ? (
              <SortableHeaderCell label="Name" sortKey="name" sort={instrumentsSort} onSort={handleInstrumentsSort} />
            ) : null}
            {isInstrumentsColVisible("sector") ? (
              <SortableHeaderCell label="Sector" sortKey="sector" sort={instrumentsSort} onSort={handleInstrumentsSort} />
            ) : null}
            {isInstrumentsColVisible("type") ? (
              <SortableHeaderCell label="Type" sortKey="type" sort={instrumentsSort} onSort={handleInstrumentsSort} />
            ) : null}
            {isInstrumentsColVisible("isin") ? (
              <SortableHeaderCell label="ISIN" sortKey="isin" sort={instrumentsSort} onSort={handleInstrumentsSort} />
            ) : null}
            {isInstrumentsColVisible("mic") ? (
              <SortableHeaderCell label="MIC" sortKey="mic" sort={instrumentsSort} onSort={handleInstrumentsSort} />
            ) : null}
            {isInstrumentsColVisible("list") ? (
              <SortableHeaderCell label="List" sortKey="list" sort={instrumentsSort} onSort={handleInstrumentsSort} />
            ) : null}
          </TableRow>
        </TableHead>
        <TableBody>
          {sortedInstruments.map((row) => (
            <TableRow key={row.id}>
              {isInstrumentsColVisible("ticker") ? <TableCell>{row.ticker}</TableCell> : null}
              {isInstrumentsColVisible("name") ? (
                <TableCell>{row.short_name ?? row.name ?? "—"}</TableCell>
              ) : null}
              {isInstrumentsColVisible("sector") ? <TableCell>{row.sector ?? "—"}</TableCell> : null}
              {isInstrumentsColVisible("type") ? (
                <TableCell>{row.type_name ?? row.sec_type ?? "—"}</TableCell>
              ) : null}
              {isInstrumentsColVisible("isin") ? <TableCell>{row.isin ?? "—"}</TableCell> : null}
              {isInstrumentsColVisible("mic") ? <TableCell>{row.mic ?? "—"}</TableCell> : null}
              {isInstrumentsColVisible("list") ? <TableCell>{row.list_level ?? "—"}</TableCell> : null}
            </TableRow>
          ))}
        </TableBody>
      </ScrollableTable>
      </Paper>

      <Paper sx={{ p: CHART_PAPER_PADDING, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0}>
      <TableColumnsHeader
        title="Prices by ticker"
        columns={PRICE_SUMMARY_COLUMNS}
        visible={pricesCols}
        onToggle={handleTogglePricesCol}
        onReset={handleResetPricesCols}
        onShowAll={handleShowAllPricesCols}
        testId="prices-columns"
      />
      <Typography variant="body2" color="text.secondary">
        Click a ticker to open the price history chart.
      </Typography>
      <ScrollableTable minWidth={800} data-test-id="prices-table">
        <TableHead>
          <TableRow>
            {isPricesColVisible("ticker") ? (
              <SortableHeaderCell
                label="Ticker"
                sortKey="ticker"
                sort={priceSummariesSort}
                onSort={handlePriceSummariesSort}
              />
            ) : null}
            {isPricesColVisible("name") ? (
              <SortableHeaderCell
                label="Name"
                sortKey="name"
                sort={priceSummariesSort}
                onSort={handlePriceSummariesSort}
              />
            ) : null}
            {isPricesColVisible("points") ? (
              <SortableHeaderCell
                label="Points"
                sortKey="points"
                sort={priceSummariesSort}
                onSort={handlePriceSummariesSort}
                align="right"
              />
            ) : null}
            {isPricesColVisible("from") ? (
              <SortableHeaderCell
                label="From"
                sortKey="from"
                sort={priceSummariesSort}
                onSort={handlePriceSummariesSort}
              />
            ) : null}
            {isPricesColVisible("to") ? (
              <SortableHeaderCell
                label="To"
                sortKey="to"
                sort={priceSummariesSort}
                onSort={handlePriceSummariesSort}
              />
            ) : null}
            {isPricesColVisible("latest") ? (
              <SortableHeaderCell
                label="Latest"
                sortKey="latest"
                sort={priceSummariesSort}
                onSort={handlePriceSummariesSort}
                align="right"
              />
            ) : null}
            {isPricesColVisible("source") ? (
              <SortableHeaderCell
                label="Source"
                sortKey="source"
                sort={priceSummariesSort}
                onSort={handlePriceSummariesSort}
              />
            ) : null}
          </TableRow>
        </TableHead>
        <TableBody>
          {sortedPriceSummaries.map((row) => (
            <TableRow
              key={row.instrument_id}
              hover
              sx={{ cursor: "pointer" }}
              onClick={() => handleOpenTicker(row.ticker)}
              data-test-id={`price-summary-row-${row.ticker}`}
            >
              {isPricesColVisible("ticker") ? (
                <TableCell>
                  <Link
                    component="button"
                    type="button"
                    underline="hover"
                    onClick={(event: React.MouseEvent<HTMLElement>) => {
                      event.stopPropagation();
                      handleOpenTicker(row.ticker);
                    }}
                    data-test-id={`link-price-ticker-${row.ticker}`}
                  >
                    {row.ticker}
                  </Link>
                </TableCell>
              ) : null}
              {isPricesColVisible("name") ? <TableCell>{row.name ?? "—"}</TableCell> : null}
              {isPricesColVisible("points") ? (
                <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>{row.points}</TableCell>
              ) : null}
              {isPricesColVisible("from") ? <TableCell>{row.first_date}</TableCell> : null}
              {isPricesColVisible("to") ? <TableCell>{row.last_date}</TableCell> : null}
              {isPricesColVisible("latest") ? (
                <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>{formatMoney(row.last_price)}</TableCell>
              ) : null}
              {isPricesColVisible("source") ? <TableCell>{row.last_source}</TableCell> : null}
            </TableRow>
          ))}
        </TableBody>
      </ScrollableTable>
      </Paper>

      <Paper sx={{ p: CHART_PAPER_PADDING, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0}>
      <TableColumnsHeader
        title="FX by currency (RUB per unit)"
        columns={FX_SUMMARY_COLUMNS}
        visible={fxCols}
        onToggle={handleToggleFxCol}
        onReset={handleResetFxCols}
        onShowAll={handleShowAllFxCols}
        testId="fx-columns"
      />
      <Typography variant="body2" color="text.secondary">
        Click a currency to open the FX rate history chart.
      </Typography>
      <ScrollableTable minWidth={640} data-test-id="fx-table">
        <TableHead>
          <TableRow>
            {isFxColVisible("currency") ? (
              <SortableHeaderCell
                label="Currency"
                sortKey="currency"
                sort={fxSummariesSort}
                onSort={handleFxSummariesSort}
              />
            ) : null}
            {isFxColVisible("points") ? (
              <SortableHeaderCell
                label="Points"
                sortKey="points"
                sort={fxSummariesSort}
                onSort={handleFxSummariesSort}
                align="right"
              />
            ) : null}
            {isFxColVisible("from") ? (
              <SortableHeaderCell
                label="From"
                sortKey="from"
                sort={fxSummariesSort}
                onSort={handleFxSummariesSort}
              />
            ) : null}
            {isFxColVisible("to") ? (
              <SortableHeaderCell
                label="To"
                sortKey="to"
                sort={fxSummariesSort}
                onSort={handleFxSummariesSort}
              />
            ) : null}
            {isFxColVisible("latest") ? (
              <SortableHeaderCell
                label="Latest"
                sortKey="latest"
                sort={fxSummariesSort}
                onSort={handleFxSummariesSort}
                align="right"
              />
            ) : null}
            {isFxColVisible("source") ? (
              <SortableHeaderCell
                label="Source"
                sortKey="source"
                sort={fxSummariesSort}
                onSort={handleFxSummariesSort}
              />
            ) : null}
          </TableRow>
        </TableHead>
        <TableBody>
          {sortedFxSummaries.map((row) => (
            <TableRow
              key={row.currency}
              hover
              sx={{ cursor: "pointer" }}
              onClick={() => handleOpenCurrency(row.currency)}
              data-test-id={`fx-summary-row-${row.currency}`}
            >
              {isFxColVisible("currency") ? (
                <TableCell>
                  <Link
                    component="button"
                    type="button"
                    underline="hover"
                    onClick={(event: React.MouseEvent<HTMLElement>) => {
                      event.stopPropagation();
                      handleOpenCurrency(row.currency);
                    }}
                    data-test-id={`link-fx-currency-${row.currency}`}
                  >
                    {row.currency}
                  </Link>
                </TableCell>
              ) : null}
              {isFxColVisible("points") ? (
                <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>{row.points}</TableCell>
              ) : null}
              {isFxColVisible("from") ? <TableCell>{row.first_date}</TableCell> : null}
              {isFxColVisible("to") ? <TableCell>{row.last_date}</TableCell> : null}
              {isFxColVisible("latest") ? (
                <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>{formatMoney(row.last_rate, 4)}</TableCell>
              ) : null}
              {isFxColVisible("source") ? <TableCell>{row.last_source}</TableCell> : null}
            </TableRow>
          ))}
        </TableBody>
      </ScrollableTable>
      </Paper>

      <JobStatusDialog
        open={Boolean(selectedJobName)}
        job={selectedJob}
        onClose={handleCloseJob}
        onStop={(name) => void handleStopJob(name)}
        onRestart={(name) => void handleRestartJob(name)}
      />

      <SeriesChartDialog
        open={Boolean(selectedTicker)}
        title={selectedTicker ? `${selectedTicker} price history` : "Price history"}
        subtitle={
          selectedPriceSummary
            ? `${selectedPriceSummary.points} points · ${selectedPriceSummary.first_date} → ${selectedPriceSummary.last_date}${
                selectedPriceSummary.name ? ` · ${selectedPriceSummary.name}` : ""
              }`
            : undefined
        }
        loading={seriesStatus === "loading"}
        points={priceChartPoints}
        valueLabel="Price"
        formatValue={(value) => formatMoney(value)}
        onClose={handleCloseSeries}
        testId="price-series-dialog"
      >
        <TableColumnsHeader
          title="Price points"
          columns={SERIES_PRICE_COLUMNS}
          visible={seriesPriceCols}
          onToggle={handleToggleSeriesPriceCol}
          onReset={handleResetSeriesPriceCols}
          onShowAll={handleShowAllSeriesPriceCols}
          testId="series-prices-columns"
        />
        <ScrollableTable minWidth={720} data-test-id="series-prices-table">
          <TableHead>
            <TableRow>
              {isSeriesPriceColVisible("date") ? (
                <SortableHeaderCell
                  label="Date"
                  sortKey="date"
                  sort={seriesPricesSort}
                  onSort={handleSeriesPricesSort}
                />
              ) : null}
              {isSeriesPriceColVisible("price") ? (
                <SortableHeaderCell
                  label="Price"
                  sortKey="price"
                  sort={seriesPricesSort}
                  onSort={handleSeriesPricesSort}
                  align="right"
                />
              ) : null}
              {isSeriesPriceColVisible("source") ? (
                <SortableHeaderCell
                  label="Source"
                  sortKey="source"
                  sort={seriesPricesSort}
                  onSort={handleSeriesPricesSort}
                />
              ) : null}
              {isSeriesPriceColVisible("actions") ? (
                <SortableHeaderCell
                  label="Actions"
                  sortKey="actions"
                  sort={seriesPricesSort}
                  onSort={handleSeriesPricesSort}
                  align="right"
                  sortable={false}
                />
              ) : null}
            </TableRow>
          </TableHead>
          <TableBody>
            {pagedSeriesPrices.map((row) => {
              const canEdit = isManualSource(row.source);
              return (
                <TableRow key={row.id}>
                  {isSeriesPriceColVisible("date") ? <TableCell>{row.date}</TableCell> : null}
                  {isSeriesPriceColVisible("price") ? (
                    <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>{formatMoney(row.price)}</TableCell>
                  ) : null}
                  {isSeriesPriceColVisible("source") ? <TableCell>{row.source}</TableCell> : null}
                  {isSeriesPriceColVisible("actions") ? (
                    <TableCell align="right">
                      {canEdit ? (
                        <>
                          <Tooltip title="Edit">
                            <IconButton
                              size="small"
                              aria-label={`Edit price ${row.ticker ?? ""} ${row.date}`}
                              onClick={() => handleOpenEditPrice(row)}
                              data-test-id={`btn-edit-price-${row.id}`}
                            >
                              <EditOutlinedIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="Delete">
                            <IconButton
                              size="small"
                              aria-label={`Delete price ${row.ticker ?? ""} ${row.date}`}
                              onClick={() => setDeletePriceId(row.id)}
                              data-test-id={`btn-delete-price-${row.id}`}
                            >
                              <DeleteOutlineIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        </>
                      ) : (
                        <Typography variant="caption" color="text.secondary">
                          —
                        </Typography>
                      )}
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
        </ScrollableTable>
        <TablePaginationBar
          count={sortedSeriesPrices.length}
          page={seriesPricePage}
          pageSize={seriesPricePageSize}
          onPageChange={handleSeriesPricePageChange}
          onPageSizeChange={handleSeriesPricePageSizeChange}
          testId="series-prices-pagination"
        />
      </SeriesChartDialog>

      <SeriesChartDialog
        open={Boolean(selectedCurrency)}
        title={selectedCurrency ? `${selectedCurrency}/RUB history` : "FX history"}
        subtitle={
          selectedFxSummary
            ? `${selectedFxSummary.points} points · ${selectedFxSummary.first_date} → ${selectedFxSummary.last_date}`
            : undefined
        }
        loading={seriesStatus === "loading"}
        points={fxChartPoints}
        valueLabel="RUB per unit"
        formatValue={(value) => formatMoney(value, 4)}
        onClose={handleCloseSeries}
        testId="fx-series-dialog"
      >
        <TableColumnsHeader
          title="FX points"
          columns={SERIES_FX_COLUMNS}
          visible={seriesFxCols}
          onToggle={handleToggleSeriesFxCol}
          onReset={handleResetSeriesFxCols}
          onShowAll={handleShowAllSeriesFxCols}
          testId="series-fx-columns"
        />
        <ScrollableTable minWidth={720} data-test-id="series-fx-table">
          <TableHead>
            <TableRow>
              {isSeriesFxColVisible("date") ? (
                <SortableHeaderCell
                  label="Date"
                  sortKey="date"
                  sort={seriesFxSort}
                  onSort={handleSeriesFxSort}
                />
              ) : null}
              {isSeriesFxColVisible("rate") ? (
                <SortableHeaderCell
                  label="Rate"
                  sortKey="rate"
                  sort={seriesFxSort}
                  onSort={handleSeriesFxSort}
                  align="right"
                />
              ) : null}
              {isSeriesFxColVisible("source") ? (
                <SortableHeaderCell
                  label="Source"
                  sortKey="source"
                  sort={seriesFxSort}
                  onSort={handleSeriesFxSort}
                />
              ) : null}
              {isSeriesFxColVisible("actions") ? (
                <SortableHeaderCell
                  label="Actions"
                  sortKey="actions"
                  sort={seriesFxSort}
                  onSort={handleSeriesFxSort}
                  align="right"
                  sortable={false}
                />
              ) : null}
            </TableRow>
          </TableHead>
          <TableBody>
            {pagedSeriesFx.map((row) => {
              const canEdit = isManualSource(row.source);
              return (
                <TableRow key={row.id}>
                  {isSeriesFxColVisible("date") ? <TableCell>{row.date}</TableCell> : null}
                  {isSeriesFxColVisible("rate") ? (
                    <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>{formatMoney(row.rub_per_unit, 4)}</TableCell>
                  ) : null}
                  {isSeriesFxColVisible("source") ? <TableCell>{row.source}</TableCell> : null}
                  {isSeriesFxColVisible("actions") ? (
                    <TableCell align="right">
                      {canEdit ? (
                        <>
                          <Tooltip title="Edit">
                            <IconButton
                              size="small"
                              aria-label={`Edit FX ${row.currency} ${row.date}`}
                              onClick={() => handleOpenEditFx(row)}
                              data-test-id={`btn-edit-fx-${row.id}`}
                            >
                              <EditOutlinedIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="Delete">
                            <IconButton
                              size="small"
                              aria-label={`Delete FX ${row.currency} ${row.date}`}
                              onClick={() => setDeleteFxId(row.id)}
                              data-test-id={`btn-delete-fx-${row.id}`}
                            >
                              <DeleteOutlineIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        </>
                      ) : (
                        <Typography variant="caption" color="text.secondary">
                          —
                        </Typography>
                      )}
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
        </ScrollableTable>
        <TablePaginationBar
          count={sortedSeriesFx.length}
          page={seriesFxPage}
          pageSize={seriesFxPageSize}
          onPageChange={handleSeriesFxPageChange}
          onPageSizeChange={handleSeriesFxPageSizeChange}
          testId="series-fx-pagination"
        />
      </SeriesChartDialog>

      <ResponsiveDialog open={priceOpen} onClose={handleClosePriceDialog} fullWidth maxWidth="sm">
        <DialogTitle>{editingPrice ? "Edit manual price" : "Add price"}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label="Ticker"
              value={priceForm.ticker}
              onChange={(event) => setPriceForm((prev) => ({ ...prev, ticker: event.target.value }))}
              disabled={Boolean(editingPrice)}
              inputProps={{ "data-test-id": "price-form-ticker" }}
            />
            <TextField
              label="Date"
              type="date"
              value={priceForm.date}
              onChange={(event) => setPriceForm((prev) => ({ ...prev, date: event.target.value }))}
              InputLabelProps={{ shrink: true }}
              inputProps={{ "data-test-id": "price-form-date" }}
            />
            <TextField
              label="Price"
              value={priceForm.price}
              onChange={(event) => setPriceForm((prev) => ({ ...prev, price: event.target.value }))}
              inputProps={{ "data-test-id": "price-form-price" }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleClosePriceDialog}>Cancel</Button>
          <Button
            variant="contained"
            onClick={() => void handleSavePrice()}
            disabled={!priceForm.ticker || !priceForm.price}
            data-test-id="btn-save-price"
          >
            Save
          </Button>
        </DialogActions>
      </ResponsiveDialog>

      <ResponsiveDialog open={fxOpen} onClose={handleCloseFxDialog} fullWidth maxWidth="sm">
        <DialogTitle>{editingFx ? "Edit manual FX rate" : "Add manual FX rate"}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label="Currency"
              value={fxForm.currency}
              onChange={(event) => setFxForm((prev) => ({ ...prev, currency: event.target.value }))}
              disabled={Boolean(editingFx)}
              inputProps={{ "data-test-id": "fx-form-currency" }}
            />
            <TextField
              label="Date"
              type="date"
              value={fxForm.date}
              onChange={(event) => setFxForm((prev) => ({ ...prev, date: event.target.value }))}
              InputLabelProps={{ shrink: true }}
              inputProps={{ "data-test-id": "fx-form-date" }}
            />
            <TextField
              label="RUB per unit"
              value={fxForm.rub_per_unit}
              onChange={(event) => setFxForm((prev) => ({ ...prev, rub_per_unit: event.target.value }))}
              inputProps={{ "data-test-id": "fx-form-rate" }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCloseFxDialog}>Cancel</Button>
          <Button
            variant="contained"
            onClick={() => void handleSaveFx()}
            disabled={!fxForm.rub_per_unit}
            data-test-id="btn-save-fx"
          >
            Save
          </Button>
        </DialogActions>
      </ResponsiveDialog>

      <ResponsiveDialog open={Boolean(deletePriceId)} onClose={() => setDeletePriceId(null)} fullWidth maxWidth="xs">
        <DialogTitle>Delete manual price?</DialogTitle>
        <DialogContent>
          <Typography>
            {pricePendingDelete
              ? `${pricePendingDelete.ticker ?? "—"} on ${pricePendingDelete.date}`
              : "This price"}{" "}
            will be removed. Synced MOEX/OKX rows are not affected.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeletePriceId(null)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => void handleConfirmDeletePrice()}
            data-test-id="btn-confirm-delete-price"
          >
            Delete
          </Button>
        </DialogActions>
      </ResponsiveDialog>

      <ResponsiveDialog open={Boolean(deleteFxId)} onClose={() => setDeleteFxId(null)} fullWidth maxWidth="xs">
        <DialogTitle>Delete manual FX rate?</DialogTitle>
        <DialogContent>
          <Typography>
            {fxPendingDelete
              ? `${fxPendingDelete.currency} on ${fxPendingDelete.date}`
              : "This rate"}{" "}
            will be removed. CBR rows are not affected.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteFxId(null)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => void handleConfirmDeleteFx()}
            data-test-id="btn-confirm-delete-fx"
          >
            Delete
          </Button>
        </DialogActions>
      </ResponsiveDialog>

      {/* Confirmation dialog for heavy sync actions */}
      <Dialog
        open={confirmDialogOpen}
        onClose={handleCancelAction}
        maxWidth="sm"
        fullWidth
        data-test-id="dialog-confirm-sync"
      >
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          Confirm sync
          <IconButton
            size="small"
            aria-label="close"
            onClick={handleCancelAction}
            sx={{ color: "text.secondary" }}
          >
            <CloseIcon />
          </IconButton>
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {pendingActionType === "full_backfill" && (
              <>
                <Typography variant="body2" sx={{ mb: 1 }}>
                  This will start a full data backfill across all sources (CBR FX, MOEX prices, OKX crypto).
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Re-fetch full history? This may take ~30s.
                </Typography>
              </>
            )}
            {pendingActionType === "fx_backfill" && (
              <>
                <Typography variant="body2" sx={{ mb: 1 }}>
                  Backfill FX rates from the oldest available operation date.
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  This may take ~15s.
                </Typography>
              </>
            )}
            {pendingActionType === "moex_backfill" && (
              <>
                <Typography variant="body2" sx={{ mb: 1 }}>
                  Backfill MOEX price history from the oldest available date.
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  This may take ~20s.
                </Typography>
              </>
            )}
            {pendingActionType === "okx_backfill" && (
              <>
                <Typography variant="body2" sx={{ mb: 1 }}>
                  Backfill OKX crypto data from the oldest available date.
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  This may take ~20s.
                </Typography>
              </>
            )}
            {pendingActionType === "instrument_details" && (
              <>
                <Typography variant="body2" sx={{ mb: 1 }}>
                  Sync instrument details (name, sector, ISIN, MIC) for all instruments.
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  This may take ~5s.
                </Typography>
              </>
            )}
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 1 }}>
          <Button onClick={handleCancelAction} data-test-id="btn-cancel-sync">
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={() => void handleConfirmAction()}
            startIcon={<RefreshIcon />}
            disableElevation
            data-test-id="btn-confirm-sync"
          >
            Confirm
          </Button>
        </DialogActions>
      </Dialog>

      {/* Toast notifications for sync actions */}
      <Snackbar
        open={toastOpen}
        autoHideDuration={4000}
        onClose={handleToastClose}
        anchorOrigin={{ vertical: "top", horizontal: "center" }}
        data-test-id="toast-sync"
      >
        <Alert
          severity={toastSeverity}
          variant="filled"
          onClose={handleToastClose}
          sx={{ maxWidth: 480 }}
          action={
            <IconButton size="small" aria-label="close" onClick={handleToastClose}>
              <CloseIcon fontSize="inherit" />
            </IconButton>
          }
        >
          {toastMessage}
        </Alert>
      </Snackbar>
    </Stack>
  );
};
