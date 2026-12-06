import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import SearchIcon from "@mui/icons-material/Search";
import FileDownloadIcon from "@mui/icons-material/FileDownload";
import CloseIcon from "@mui/icons-material/Close";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import {
  Alert,
  Box,
  Button,
  Chip,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Drawer,
  FormControl,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate, useSearchParams } from "react-router-dom";

import { ImportBatch, Operation, OperationType } from "../api/client";
import { ScrollableTable } from "../components/ScrollableTable";
import { SkeletonCard } from "../components/SkeletonCard";
import { useDelayedLoading } from "../hooks/useDelayedLoading";
import { ResponsiveDialog } from "../components/ResponsiveDialog";
import { BrokerSectionTabs } from "../components/BrokerSectionTabs";
import { ColumnVisibilityMenu } from "../components/ColumnVisibilityMenu";
import { SortableHeaderCell } from "../components/SortableHeaderCell";
import { TablePaginationBar } from "../components/TablePaginationBar";
import { useBrokerId } from "../hooks/useBrokerId";
import { useClientPagination } from "../hooks/useClientPagination";
import { ColumnOption, useColumnVisibility } from "../hooks/useColumnVisibility";
import { useTableSort } from "../hooks/useTableSort";
import { AppDispatch, RootState } from "../store";
import {
  clearLastImport,
  createOperation,
  deleteOperation,
  fetchImports,
  fetchOperations,
  importFinam,
  revertImport,
  updateOperation,
  clearOperationsError,
} from "../store/operationsSlice";
import { EmptyState } from "../components/EmptyState";
import { PageErrorBanner } from "../components/PageErrorBanner";
import { SectionHeading } from "../components/ui";
import { CopyCell } from "../components/ui";
import { formatDateValidationError, validateDateRange } from "../utils/dateValidation";
import { formatAmount } from "../utils/currency";
import { FilterPill, ClearFilterButton } from "../components/ui";
import { CHART_PAPER_PADDING, PAGE_STACK_SPACING } from "../theme/layoutTokens";

const operationTypes: Array<OperationType> = [
  "buy",
  "sell",
  "deposit",
  "withdrawal",
  "dividend",
  "fee",
  "tax",
];

const operationTypeChipProps = (type: OperationType): React.ComponentProps<typeof Chip> => {
  const green = ["buy", "dividend", "deposit"];
  const red = ["sell", "withdrawal"];
  const purple = ["fee", "tax"];
  if (green.includes(type)) return { label: type, color: "success", variant: "outlined" } as const;
  if (red.includes(type)) return { label: type, color: "error", variant: "outlined" } as const;
  if (purple.includes(type)) return { label: type, color: "warning", variant: "outlined" } as const;
  return { label: type, color: "default", variant: "outlined" } as const;
};

const OPERATIONS_COLUMNS: Array<ColumnOption> = [
  { id: "date", label: "Date" },
  { id: "type", label: "Type" },
  { id: "ticker", label: "Ticker" },
  { id: "quantity", label: "Qty" },
  { id: "price", label: "Price" },
  { id: "amount", label: "Amount" },
  { id: "source", label: "Source" },
  { id: "import", label: "Import" },
  { id: "comment", label: "Comment" },
  { id: "actions", label: "Actions", required: true },
];

export const OperationsPage = () => {
  const dispatch = useDispatch<AppDispatch>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const brokerId = useBrokerId();
  const displayCurrency = useSelector((state: RootState) => state.ui.displayCurrency);
  const accounts = useSelector((state: RootState) => state.accounts.items);
  const { items, total, lastImport, status, imports, importsStatus, error } = useSelector(
    (state: RootState) => state.operations,
  );

  const showOperationsLoading = useDelayedLoading(status === "loading", {
    hasData: items.length > 0,
  });

  const formatDisplay = useCallback(
    (amount: string | number | null | undefined) => formatAmount(amount),
    [],
  );
  const [importOpen, setImportOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingOperation, setEditingOperation] = useState<Operation | null>(null);
  const [deletingOperation, setDeletingOperation] = useState<Operation | null>(null);
  const [revertBatch, setRevertBatch] = useState<ImportBatch | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileDragOver, setFileDragOver] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<OperationType | "">("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [importBatchId, setImportBatchId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [urlTickerFilter, setUrlTickerFilter] = useState<string | null>(null);
  const [drawerOp, setDrawerOp] = useState<Operation | null>(null);
  const [datePreset] = useState<string>("");

  // ── Keyboard table navigation ────────────────────────────────
  const [focusedOperationsRowIndex, setFocusedOperationsRowIndex] = useState<number | null>(null);

  // CSV Export handler
  const handleExportCsv = useCallback(() => {
    const headers = ["Date", "Type", "Ticker", "Quantity", "Price", "Amount", "FX Rate", "Source", "Import", "Comment"];
    let filtered = items.filter((operation) => {
      if (importBatchId && operation.import_batch_id !== importBatchId) return false;
      if (dateFrom && operation.op_date < dateFrom) return false;
      if (dateTo && operation.op_date > dateTo) return false;
      return true;
    });
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      filtered = filtered.filter(
        (op) =>
          op.ticker?.toLowerCase().includes(q) ||
          op.comment?.toLowerCase().includes(q) ||
          op.id.toLowerCase().includes(q),
      );
    }
    const rows = filtered.map((op) => [
      op.op_date,
      op.type,
      op.ticker ?? "",
      op.quantity ?? "",
      op.price ?? "",
      op.amount ?? "",
      op.fx_rate ?? "",
      op.source ?? "",
      op.import_filename ?? "",
      (op.comment ?? "").replace(/"/g, '""'), // escape quotes for CSV
    ]);
    const csvContent = [headers.join(","), ...rows.map((r) => r.map((c) => `"${c}"`).join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `operations_${new Date().toISOString().split("T")[0]}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }, [items, importBatchId, dateFrom, dateTo, searchQuery]);

  const handleExportJson = useCallback(() => {
    let filtered = items.filter((operation) => {
      if (importBatchId && operation.import_batch_id !== importBatchId) return false;
      if (dateFrom && operation.op_date < dateFrom) return false;
      if (dateTo && operation.op_date > dateTo) return false;
      return true;
    });
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      filtered = filtered.filter(
        (op) =>
          op.ticker?.toLowerCase().includes(q) ||
          op.comment?.toLowerCase().includes(q) ||
          op.id.toLowerCase().includes(q),
      );
    }
    const jsonContent = JSON.stringify(filtered, null, 2);
    const blob = new Blob([jsonContent], { type: "application/json;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `operations_${new Date().toISOString().split("T")[0]}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }, [items, importBatchId, dateFrom, dateTo, searchQuery]);
  const operationsAnchorRef = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState({
    type: "buy" as OperationType,
    op_date: new Date().toISOString().slice(0, 10),
    ticker: "",
    quantity: "",
    price: "",
    amount: "",
    comment: "",
  });

  useEffect(() => {
    void dispatch(
      fetchOperations({
        account_id: brokerId ?? undefined,
        type: typeFilter || undefined,
        currency: displayCurrency,
      }),
    );
  }, [brokerId, dispatch, displayCurrency, typeFilter, lastImport]);

  useEffect(() => {
    setImportBatchId(null);
    setDateFrom("");
    setDateTo("");
  }, [brokerId]);

  useEffect(() => {
    if (!brokerId) {
      return;
    }
    void dispatch(fetchImports(brokerId));
  }, [brokerId, dispatch, lastImport]);

  // ── URL ticker filter: read ?ticker= on mount ────────────────
  useEffect(() => {
    const tickerParam = searchParams.get("ticker");
    if (tickerParam) {
      setUrlTickerFilter(tickerParam);
      setSearchQuery(tickerParam);
    }
  }, [searchParams]);

  const acceptCsvFile = (next: File | null) => {
    if (!next) {
      return;
    }
    const isCsv = next.name.toLowerCase().endsWith(".csv") || next.type === "text/csv";
    if (!isCsv) {
      setFileError("Choose a .csv file");
      return;
    }
    setFileError(null);
    setFile(next);
  };

  const handleImportFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    acceptCsvFile(event.target.files?.[0] ?? null);
    event.target.value = "";
  };

  const handleImportDragOver = (event: React.DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setFileDragOver(true);
  };

  const handleImportDrop = (event: React.DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setFileDragOver(false);
    acceptCsvFile(event.dataTransfer.files?.[0] ?? null);
  };

  const handleCloseImport = () => {
    setImportOpen(false);
    setFileDragOver(false);
    setFileError(null);
  };

  const handleImport = async () => {
    if (!brokerId || !file) {
      return;
    }
    const result = await dispatch(importFinam({ accountId: brokerId, file }));
    if (result.meta.requestStatus !== "fulfilled") {
      return;
    }
    setImportOpen(false);
    setFile(null);
  };

  const emptyOperationForm = () => ({
    type: "buy" as OperationType,
    op_date: new Date().toISOString().slice(0, 10),
    ticker: "",
    quantity: "",
    price: "",
    amount: "",
    comment: "",
  });

  const handleOpenCreate = () => {
    setEditingOperation(null);
    setForm(emptyOperationForm());
    setCreateOpen(true);
  };

  const handleOpenEdit = (operation: Operation) => {
    setEditingOperation(operation);
    setForm({
      type: operation.type,
      op_date: operation.op_date,
      ticker: operation.ticker ?? "",
      quantity: operation.quantity ?? "",
      price: operation.price ?? "",
      amount: operation.amount,
      comment: operation.comment ?? "",
    });
    setCreateOpen(true);
  };

  const handleCloseOperationDialog = () => {
    setCreateOpen(false);
    setEditingOperation(null);
  };

  const operationPayload = () => ({
    op_date: form.op_date,
    ticker: form.ticker || null,
    quantity: form.quantity ? Number(form.quantity) : null,
    price: form.price ? Number(form.price) : null,
    amount: Number(form.amount),
    comment: form.comment || null,
  });

  const handleSaveOperation = async () => {
    if (editingOperation) {
      const result = await dispatch(
        updateOperation({
          id: editingOperation.id,
          ...operationPayload(),
        }),
      );
      if (result.meta.requestStatus !== "fulfilled") {
        return;
      }
      handleCloseOperationDialog();
      return;
    }
    if (!brokerId) {
      return;
    }
    const result = await dispatch(
      createOperation({
        account_id: brokerId,
        type: form.type,
        ...operationPayload(),
      }),
    );
    if (result.meta.requestStatus !== "fulfilled") {
      return;
    }
    handleCloseOperationDialog();
  };

  const handleDeleteOperation = async () => {
    if (!deletingOperation) {
      return;
    }
    const result = await dispatch(deleteOperation(deletingOperation.id));
    if (result.meta.requestStatus !== "fulfilled") {
      return;
    }
    setDeletingOperation(null);
  };

  const handleRevertImport = async () => {
    if (!revertBatch) {
      return;
    }
    const result = await dispatch(revertImport(revertBatch.id));
    if (result.meta.requestStatus !== "fulfilled") {
      return;
    }
    setRevertBatch(null);
  };

  const getOperationValue = useCallback((row: Operation, key: string) => {
    switch (key) {
      case "date":
        return row.op_date;
      case "type":
        return row.type;
      case "ticker":
        return row.ticker ?? "";
      case "quantity":
        return row.quantity;
      case "price":
        return row.price;
      case "amount":
        return row.amount;
      case "source":
        return row.source;
      case "import":
        return row.import_filename ?? "";
      case "comment":
        return row.comment ?? "";
      default:
        return null;
    }
  }, []);

  const importBatch = imports.find((batch) => batch.id === importBatchId) ?? null;
  const dateRangeValidation = useMemo(
    () => validateDateRange(dateFrom, dateTo),
    [dateFrom, dateTo],
  );
  const dateRangeInvalid = !dateRangeValidation.valid;
  const dateRangeError = dateRangeValidation.valid
    ? undefined
    : formatDateValidationError(dateRangeValidation.error);
  const dateFilterActive = Boolean(dateFrom || dateTo);
  const tickerFilterActive = Boolean(urlTickerFilter);
  const operationsForTable = useMemo(() => {
    if (dateRangeInvalid) {
      return [];
    }
    let filtered = items.filter((operation) => {
      if (importBatchId && operation.import_batch_id !== importBatchId) {
        return false;
      }
      if (dateFrom && operation.op_date < dateFrom) {
        return false;
      }
      if (dateTo && operation.op_date > dateTo) {
        return false;
      }
      return true;
    });
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      filtered = filtered.filter(
        (op) =>
          op.ticker?.toLowerCase().includes(q) ||
          op.comment?.toLowerCase().includes(q) ||
          op.id.toLowerCase().includes(q),
      );
    }
    return filtered;
  }, [dateFrom, dateRangeInvalid, dateTo, importBatchId, items, searchQuery]);

  const summaryData = useMemo(() => {
    const count = operationsForTable.length;
    const netCashflow = operationsForTable.reduce(
      (sum, op) => sum + Number(op.type === "deposit" || op.type === "dividend" ? op.amount : -op.amount),
      0,
    );
    return { count, netCashflow };
  }, [operationsForTable]);

  const {
    sortedRows: sortedOperations,
    sort: operationsSort,
    handleSort: handleOperationsSort,
  } = useTableSort(operationsForTable, getOperationValue, { key: "date", direction: "desc" });

  const {
    page: operationsPage,
    pageSize: operationsPageSize,
    pagedRows: pagedOperations,
    handlePageChange: handleOperationsPageChange,
    handlePageSizeChange: handleOperationsPageSizeChange,
  } = useClientPagination(
    sortedOperations,
    `${brokerId ?? ""}:${typeFilter}:${dateFrom}:${dateTo}:${importBatchId ?? ""}:${operationsSort?.key ?? ""}:${operationsSort?.direction ?? ""}`,
  );

  const {
    visible: operationCols,
    isVisible: isOpColVisible,
    handleToggle: handleToggleOpCol,
    handleReset: handleResetOpCols,
    handleShowAll: handleShowAllOpCols,
  } = useColumnVisibility("operations", OPERATIONS_COLUMNS);

  const handleToggleImportFilter = (batch: ImportBatch) => {
    if (batch.linked_operations === 0 && importBatchId !== batch.id) {
      return;
    }
    const next = importBatchId === batch.id ? null : batch.id;
    setImportBatchId(next);
    if (next) {
      window.requestAnimationFrame(() => {
        operationsAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  };

  const handleClearImportFilter = () => {
    setImportBatchId(null);
  };

  const handleDateFromChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setDateFrom(event.target.value);
  };

  const handleDateToChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setDateTo(event.target.value);
  };

  const handleClearDateFilter = () => {
    setDateFrom("");
    setDateTo("");
  };

  const handleClearAllFilters = () => {
    setSearchQuery("");
    setUrlTickerFilter(null);
    setTypeFilter("");
    setDateFrom("");
    setDateTo("");
    setImportBatchId(null);
  };

  const handleImportRowKeyDown = (event: React.KeyboardEvent<HTMLTableRowElement>, batch: ImportBatch) => {
    if (event.target !== event.currentTarget) {
      return;
    }
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }
    event.preventDefault();
    handleToggleImportFilter(batch);
  };

  // ── Keyboard nav for operations table ────────────────────────
  const handleOperationsKeyDown = useCallback(
    (event: React.KeyboardEvent, rowIndex: number) => {
      if (!pagedOperations.length) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setFocusedOperationsRowIndex((prev) =>
          prev !== null ? Math.min(prev + 1, pagedOperations.length - 1) : rowIndex,
        );
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setFocusedOperationsRowIndex((prev) =>
          prev !== null ? Math.max(prev - 1, 0) : rowIndex,
        );
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        setDrawerOp(pagedOperations[rowIndex]);
      }
    },
    [pagedOperations],
  );

  const operationCountLabel = (() => {
    if (showOperationsLoading) {
      return "Loading…";
    }
    if (importBatch && dateFilterActive) {
      return `${sortedOperations.length} operations from ${importBatch.filename} in this range`;
    }
    if (importBatch) {
      return `${sortedOperations.length} operations from ${importBatch.filename}`;
    }
    if (dateFilterActive) {
      return `Showing ${sortedOperations.length} of ${total}`;
    }
    return `${total} operations`;
  })();

  const handleRetryOperations = () => {
    void dispatch(
      fetchOperations({
        account_id: brokerId ?? undefined,
        type: typeFilter || undefined,
        currency: displayCurrency,
      }),
    );
  };

  return (
    <Stack spacing={PAGE_STACK_SPACING} data-test-id="page-operations">
      <PageErrorBanner
        error={error}
        context="Failed to load operations"
        onRetry={handleRetryOperations}
        onDismiss={() => dispatch(clearOperationsError())}
        data-test-id="operations-error-banner"
      />
      <BrokerSectionTabs segment="operations" />
      <Stack
        direction={{ xs: "column", sm: "row" }}
        justifyContent="space-between"
        alignItems={{ xs: "stretch", sm: "center" }}
        spacing={1.5}
      >
        <Typography variant="h4" sx={{ typography: { xs: "h5", sm: "h4" } }}>
          Operations
        </Typography>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
          <Button variant="outlined" onClick={handleOpenCreate} disabled={!brokerId} data-test-id="btn-add-operation">
            Add operation
          </Button>
          <Button
            variant="contained"
            onClick={() => {
              dispatch(clearLastImport());
              setFile(null);
              setFileError(null);
              setImportOpen(true);
            }}
            disabled={!brokerId}
            data-test-id="btn-import-finam"
          >
            Import Finam CSV
          </Button>
        </Stack>
      </Stack>

      {lastImport ? (
        <Alert
          severity={lastImport.reverted_at ? "info" : lastImport.rows_failed ? "warning" : "success"}
          data-test-id="import-result"
        >
          {lastImport.reverted_at ? "Reverted" : "Import"} {lastImport.filename}: inserted{" "}
          {lastImport.rows_inserted}, skipped {lastImport.rows_skipped}, failed {lastImport.rows_failed} (total{" "}
          {lastImport.rows_total})
        </Alert>
      ) : null}

      <Paper sx={{ p: CHART_PAPER_PADDING, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0}>
        <SectionHeading>Import history</SectionHeading>
        <Typography variant="body2" color="text.secondary">
          Click a row, or Show rows, to list only the operations added by that import.
        </Typography>
        <ScrollableTable minWidth={720} data-test-id="import-history-table">
        <TableHead>
          <TableRow>
            <TableCell>File</TableCell>
            <TableCell>Imported</TableCell>
            <TableCell align="right">Inserted</TableCell>
            <TableCell align="right">Skipped</TableCell>
            <TableCell align="right">Failed</TableCell>
            <TableCell align="right">Linked</TableCell>
            <TableCell>Status</TableCell>
            <TableCell align="right">Actions</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {imports.length === 0 ? (
            <TableRow>
              <TableCell colSpan={8}>
                {importsStatus === "loading" ? "Loading imports…" : "No CSV imports for this broker."}
              </TableCell>
            </TableRow>
          ) : (
            imports.map((batch) => {
              const selected = importBatchId === batch.id;
              const canShow = batch.linked_operations > 0 || selected;
              return (
              <TableRow
                key={batch.id}
                hover={canShow}
                selected={selected}
                tabIndex={canShow ? 0 : undefined}
                aria-selected={selected}
                aria-label={`${batch.filename}, ${batch.linked_operations} operations`}
                onClick={() => handleToggleImportFilter(batch)}
                onKeyDown={(event) => handleImportRowKeyDown(event, batch)}
                data-test-id={`import-batch-${batch.id}`}
                sx={{ cursor: canShow ? "pointer" : "default" }}
              >
                <TableCell>
                  <Tooltip title="Copy filename" arrow>
                    <Typography
                      variant="body2"
                      sx={{
                        cursor: "pointer",
                        fontFamily: "monospace",
                        fontSize: "0.8rem",
                        color: "text.secondary",
                        "&:hover": { color: "text.primary" },
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        navigator.clipboard.writeText(batch.filename);
                      }}
                    >
                      {batch.filename}
                    </Typography>
                  </Tooltip>
                </TableCell>
                <TableCell>{new Date(batch.created_at).toLocaleString()}</TableCell>
                <TableCell align="right">{batch.rows_inserted}</TableCell>
                <TableCell align="right">{batch.rows_skipped}</TableCell>
                <TableCell align="right">{batch.rows_failed}</TableCell>
                <TableCell align="right">{batch.linked_operations}</TableCell>
                <TableCell>{batch.reverted_at ? "reverted" : "active"}</TableCell>
                <TableCell align="right">
                  <Tooltip
                    title={
                      batch.linked_operations === 0
                        ? "No operations left from this import"
                        : selected
                          ? "Clear this import filter"
                          : "Show operations from this import"
                    }
                  >
                    <span>
                      <Button
                        size="small"
                        variant={selected ? "contained" : "outlined"}
                        disabled={!canShow}
                        onClick={(event) => {
                          event.stopPropagation();
                          handleToggleImportFilter(batch);
                        }}
                        data-test-id={`btn-show-import-${batch.id}`}
                      >
                        {selected ? "Showing" : "Show rows"}
                      </Button>
                    </span>
                  </Tooltip>
                  <Button
                    size="small"
                    color="error"
                    disabled={Boolean(batch.reverted_at) || batch.linked_operations === 0}
                    onClick={(event) => {
                      event.stopPropagation();
                      setRevertBatch(batch);
                    }}
                    data-test-id={`btn-revert-import-${batch.id}`}
                    sx={{ ml: 1 }}
                  >
                    Revert
                  </Button>
                </TableCell>
              </TableRow>
              );
            })
          )}
        </TableBody>
      </ScrollableTable>
      </Paper>

      {!accounts.length ? (
        <Alert severity="info">Create a broker account first, then import your Finam CSV.</Alert>
      ) : null}

      <Stack
        ref={operationsAnchorRef}
        direction="column"
        spacing={1.5}
        alignItems={{ xs: "stretch", sm: "center" }}
        flexWrap="wrap"
        useFlexGap
        sx={{ mb: 2 }}
      >
        {/* Search + Type Pills Row */}
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
          <TextField
            placeholder="Search tickers, comments, or IDs…"
            size="small"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" sx={{ color: "text.secondary" }} />
                </InputAdornment>
              ),
              endAdornment: searchQuery ? (
                <InputAdornment position="end">
                  <IconButton size="small" onClick={() => setSearchQuery("")} edge="end">
                    <CloseIcon fontSize="small" />
                  </IconButton>
                </InputAdornment>
              ) : undefined,
            }}
            sx={{ minWidth: { xs: "100%", sm: 280 } }}
            data-test-id="operations-search"
          />
          <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
            {["All", "buy", "sell", "deposit", "withdrawal", "dividend", "fee", "tax"].map((t) => (
              <Chip
                key={t}
                label={t === "All" ? "All" : t.charAt(0).toUpperCase() + t.slice(1)}
                size="small"
                onClick={() => setTypeFilter(t === "All" ? "" : t as OperationType)}
                sx={{
                  cursor: "pointer",
                  border: "1px solid",
                  borderColor: typeFilter === (t === "All" ? "" : t) ? "primary.main" : "transparent",
                  bgcolor: typeFilter === (t === "All" ? "" : t) ? "primary.light" : "transparent",
                  color: typeFilter === (t === "All" ? "" : t) ? "primary.contrastText" : "text.secondary",
                  "&:hover": {
                    bgcolor: typeFilter === (t === "All" ? "" : t) ? "primary.main" : "action.hover",
                    borderColor: typeFilter === (t === "All" ? "" : t) ? "primary.main" : "divider",
                  },
                }}
                data-test-id={`type-pill-${t.toLowerCase()}`}
              />
            ))}
          </Stack>
        </Stack>

        {/* Date Presets + Manual Dates Row */}
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 500 }}>Date:</Typography>
          {[
            { label: "7D", days: 7 },
            { label: "30D", days: 30 },
            { label: "YTD", isYtd: true },
            { label: "All", clear: true },
          ].map((preset) => (
            <Button
              key={preset.label}
              size="small"
              variant={datePreset === preset.label ? "contained" : "outlined"}
              onClick={() => {
                if (preset.clear) {
                  setDateFrom("");
                  setDateTo("");
                } else if (preset.isYtd) {
                  const now = new Date();
                  const ytdStart = new Date(now.getFullYear(), 0, 1);
                  setDateFrom(ytdStart.toISOString().split("T")[0]);
                  setDateTo(now.toISOString().split("T")[0]);
                } else {
                  const now = new Date();
                  const from = new Date(now.getTime() - (preset.days ?? 0) * 86400000);
                  setDateFrom(from.toISOString().split("T")[0]);
                  setDateTo(now.toISOString().split("T")[0]);
                }
              }}
              sx={{ minWidth: 48 }}
              data-test-id={`date-preset-${preset.label.toLowerCase()}`}
            >
              {preset.label}
            </Button>
          ))}
          <TextField
            label="From"
            type="date"
            size="small"
            value={dateFrom}
            onChange={handleDateFromChange}
            InputLabelProps={{ shrink: true }}
            error={dateRangeInvalid}
            sx={{ width: { xs: "100%", sm: 140 } }}
            data-test-id="operations-filter-from"
          />
          <TextField
            label="To"
            type="date"
            size="small"
            value={dateTo}
            onChange={handleDateToChange}
            InputLabelProps={{ shrink: true }}
            error={dateRangeInvalid}
            helperText={dateRangeError}
            sx={{ width: { xs: "100%", sm: 140 } }}
            data-test-id="operations-filter-to"
          />
          {dateFilterActive ? (
            <ClearFilterButton onClick={handleClearDateFilter} testId="btn-clear-operation-dates" />
          ) : null}
          {tickerFilterActive && urlTickerFilter ? (
            <FilterPill
              label={`Ticker: ${urlTickerFilter}`}
              onClear={() => {
                setUrlTickerFilter(null);
                setSearchQuery("");
              }}
              testId="ticker-filter-chip"
            />
          ) : null}
          {importBatch ? (
            <FilterPill
              label={`Import: ${importBatch.filename}`}
              onClear={handleClearImportFilter}
              testId="import-filter-chip"
            />
          ) : null}
        </Stack>

        {/* Live Summary Bar */}
        {(searchQuery || typeFilter || dateFilterActive || importBatch) && (
          <Stack direction="row" spacing={2} alignItems="center" sx={{ pt: 0.5 }}>
            <Typography variant="body2" color="text.secondary" data-test-id="operations-summary">
              Showing {summaryData.count} operations
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Net cashflow:{" "}
              <span style={{ color: summaryData.netCashflow >= 0 ? "success.main" : "error.main", fontWeight: 600 }}>
                {summaryData.netCashflow >= 0 ? "+" : ""}${formatAmount(summaryData.netCashflow)}
              </span>
            </Typography>
          </Stack>
        )}

        {/* Actions Row */}
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Typography variant="body2" color="text.secondary" data-test-id="operations-count">
            {operationCountLabel}
          </Typography>
          <Stack direction="row" spacing={1} alignItems="center">
            {(searchQuery || typeFilter || dateFilterActive || importBatch) && (
              <ClearFilterButton onClick={handleClearAllFilters} testId="btn-clear-all-filters" />
            )}
            <Button
              size="small"
              startIcon={<FileDownloadIcon fontSize="small" />}
              onClick={handleExportCsv}
              data-test-id="btn-export-csv"
            >
              Export CSV
            </Button>
            <Button
              size="small"
              variant="outlined"
              onClick={handleExportJson}
              sx={{ bgcolor: "white/[0.04]", "&:hover": { bgcolor: "white/[0.08]" } }}
              data-test-id="btn-export-json"
            >
              Export JSON
            </Button>
            <ColumnVisibilityMenu
              columns={OPERATIONS_COLUMNS}
              visible={operationCols}
              onToggle={handleToggleOpCol}
              onReset={handleResetOpCols}
              onShowAll={handleShowAllOpCols}
              testId="operations-columns"
            />
          </Stack>
        </Stack>
      </Stack>

      {/* Detail Drawer */}
      <Drawer
        anchor="right"
        open={!!drawerOp}
        onClose={() => setDrawerOp(null)}
        sx={{
          "& .MuiDrawer-paper": { width: 400, minWidth: 320 },
        }}
      >
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ p: 2 }}>
          <Typography variant="h6" component="h2">Operation Details</Typography>
          <IconButton onClick={() => setDrawerOp(null)} edge="end">
            <CloseIcon />
          </IconButton>
        </Stack>
        <Divider />
        <Stack spacing={2} sx={{ p: 2, overflow: "auto" }}>
          {drawerOp && (
            <>
              {/* UUID with 1-click copy */}
              <Stack direction="row" alignItems="center" justifyContent="space-between">
                <Typography variant="subtitle2" color="text.secondary">ID</Typography>
                <Stack direction="row" alignItems="center" spacing={0.5}>
                  <Tooltip title="Copy to clipboard">
                    <Typography
                      variant="body2"
                      fontFamily="monospace"
                      sx={{ fontSize: "0.85rem", cursor: "pointer", "&:hover": { color: "primary.main" } }}
                      onClick={() => navigator.clipboard.writeText(drawerOp.id)}
                    >
                      {drawerOp.id}
                    </Typography>
                  </Tooltip>
                  <Tooltip title="Copy">
                    <IconButton size="small" onClick={() => navigator.clipboard.writeText(drawerOp.id)}>
                      <ContentCopyIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Stack>
              </Stack>

              {/* Type + Date */}
              <Stack direction="row" alignItems="center" justifyContent="space-between">
                <Typography variant="subtitle2" color="text.secondary">Type</Typography>
                <Chip {...operationTypeChipProps(drawerOp.type)} />
              </Stack>
              <Stack direction="row" alignItems="center" justifyContent="space-between">
                <Typography variant="subtitle2" color="text.secondary">Date</Typography>
                <Typography variant="body2">{drawerOp.op_date}</Typography>
              </Stack>

              {/* Ticker */}
              {drawerOp.ticker && (
                <Stack direction="row" alignItems="center" justifyContent="space-between">
                  <Typography variant="subtitle2" color="text.secondary">Ticker</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600, color: "primary.main" }}>
                    {drawerOp.ticker}
                  </Typography>
                </Stack>
              )}

              {/* Quantity + Price */}
              {(drawerOp.quantity || drawerOp.price) && (
                <Stack direction="row" alignItems="center" justifyContent="space-between">
                  <Typography variant="subtitle2" color="text.secondary">Quantity × Price</Typography>
                  <Typography variant="body2" className="tabular-nums">
                    {drawerOp.quantity ?? "—"} × {formatDisplay(drawerOp.price)}
                  </Typography>
                </Stack>
              )}

              {/* Amount + Currency */}
              <Stack direction="row" alignItems="center" justifyContent="space-between">
                <Typography variant="subtitle2" color="text.secondary">Amount</Typography>
                <Typography variant="body2" align="right" className="tabular-nums" sx={{ fontWeight: 600 }}>
                  {formatDisplay(drawerOp.amount)}
                </Typography>
              </Stack>
              {drawerOp.currency && (
                <Stack direction="row" alignItems="center" justifyContent="space-between">
                  <Typography variant="subtitle2" color="text.secondary">Currency</Typography>
                  <Chip size="small" label={drawerOp.currency} />
                </Stack>
              )}

              {/* Raw FX conversion math */}
              {drawerOp.fx_rate && drawerOp.amount && (
                <Stack direction="row" alignItems="center" justifyContent="space-between">
                  <Typography variant="subtitle2" color="text.secondary">FX Conversion</Typography>
                  <Typography variant="body2" className="tabular-nums" sx={{ fontSize: "0.85rem", color: "text.secondary" }}>
                    {(() => {
                      const isRub = drawerOp.currency === "RUB";
                      if (isRub) {
                        const rubAmount = Number(drawerOp.amount);
                        const rate = Number(drawerOp.fx_rate);
                        if (!Number.isNaN(rubAmount) && !Number.isNaN(rate) && rate > 0) {
                          const usd = rubAmount / rate;
                          return `${formatAmount(rubAmount)} ₽ → ${formatAmount(usd)} $ (rate: ${rate})`;
                        }
                      } else if (drawerOp.currency === "USD") {
                        const usdAmount = Number(drawerOp.amount);
                        const rate = Number(drawerOp.fx_rate);
                        if (!Number.isNaN(usdAmount) && !Number.isNaN(rate) && rate > 0) {
                          const rub = usdAmount * rate;
                          return `${formatAmount(usdAmount)} $ → ${formatAmount(rub)} ₽ (rate: ${rate})`;
                        }
                      }
                      return null;
                    })()}
                  </Typography>
                </Stack>
              )}

              {/* Comment — full un-truncated text, scrollable if long */}
              {drawerOp.comment && (
                <Stack>
                  <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 0.5 }}>Comment</Typography>
                  <Typography
                    variant="body2"
                    sx={{
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      maxHeight: 200,
                      overflowY: "auto",
                      pr: 1,
                    }}
                  >
                    {drawerOp.comment}
                  </Typography>
                </Stack>
              )}

              {/* Import batch metadata */}
              {drawerOp.import_batch_id && (
                <Stack>
                  <Divider sx={{ my: 0.5 }} />
                  <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 1 }}>Import Batch</Typography>
                  <Stack spacing={0.75}>
                    {drawerOp.import_filename && (
                      <Stack direction="row" alignItems="center" justifyContent="space-between">
                        <Typography variant="body2" color="text.secondary" sx={{ fontSize: "0.8rem" }}>File</Typography>
                        <Tooltip title="Copy filename" arrow>
                          <Typography
                            variant="body2"
                            fontFamily="monospace"
                            sx={{ fontSize: "0.8rem", cursor: "pointer", "&:hover": { color: "primary.main" } }}
                            onClick={() => navigator.clipboard.writeText(drawerOp.import_filename!)}
                          >
                            {drawerOp.import_filename}
                          </Typography>
                        </Tooltip>
                      </Stack>
                    )}
                    {/* Look up the full batch from imports list for metadata */}
                    {(() => {
                      const batch = drawerOp.import_batch_id
                        ? imports.find((b) => b.id === drawerOp.import_batch_id) ?? null
                        : null;
                      if (!batch) return null;
                      return (
                        <>
                          <Stack direction="row" alignItems="center" justifyContent="space-between">
                            <Typography variant="body2" color="text.secondary" sx={{ fontSize: "0.8rem" }}>Imported</Typography>
                            <Typography variant="body2" className="tabular-nums" sx={{ fontSize: "0.85rem" }}>
                              {new Date(batch.created_at).toLocaleString()}
                            </Typography>
                          </Stack>
                          <Stack direction="row" alignItems="center" justifyContent="space-between">
                            <Typography variant="body2" color="text.secondary" sx={{ fontSize: "0.8rem" }}>Status</Typography>
                            {batch.reverted_at ? (
                              <Chip label="Reverted" size="small" color="default" />
                            ) : batch.rows_failed ? (
                              <Chip label={`Completed (${batch.rows_failed} failed)`} size="small" color="warning" />
                            ) : (
                              <Chip label="Active" size="small" color="success" />
                            )}
                          </Stack>
                          <Stack direction="row" alignItems="center" justifyContent="space-between">
                            <Typography variant="body2" color="text.secondary" sx={{ fontSize: "0.8rem" }}>Linked operations</Typography>
                            <Chip label={`${batch.linked_operations}`} size="small" />
                          </Stack>
                          <Divider sx={{ my: 0.5 }} />
                          <Stack direction="row" alignItems="center" justifyContent="space-between">
                            <Typography variant="body2" color="text.secondary" sx={{ fontSize: "0.8rem" }}>Rows inserted</Typography>
                            <Chip label={batch.rows_inserted} size="small" color="success" />
                          </Stack>
                          <Stack direction="row" alignItems="center" justifyContent="space-between">
                            <Typography variant="body2" color="text.secondary" sx={{ fontSize: "0.8rem" }}>Rows skipped</Typography>
                            <Chip label={batch.rows_skipped} size="small" />
                          </Stack>
                          {batch.rows_failed ? (
                            <Stack direction="row" alignItems="center" justifyContent="space-between">
                              <Typography variant="body2" color="text.secondary" sx={{ fontSize: "0.8rem" }}>Rows failed</Typography>
                              <Chip label={batch.rows_failed} size="small" color="error" />
                            </Stack>
                          ) : null}
                        </>
                      );
                    })()}
                  </Stack>
                </Stack>
              )}

              {/* Source */}
              {drawerOp.source && (
                <Stack direction="row" alignItems="center" justifyContent="space-between">
                  <Typography variant="subtitle2" color="text.secondary">Source</Typography>
                  <Typography variant="body2">{drawerOp.source}</Typography>
                </Stack>
              )}
            </>
          )}
        </Stack>
      </Drawer>

      {showOperationsLoading ? (
        <SkeletonCard variant="table" height={320} data-test-id="operations-table-loading" />
      ) : items.length === 0 ? (
        <EmptyState
          title="No operations yet"
          description="Add operations manually or import a Finam CSV to build this broker ledger."
          actionLabel="Import Finam CSV"
          onAction={() => {
            dispatch(clearLastImport());
            setFile(null);
            setFileError(null);
            setImportOpen(true);
          }}
          data-test-id="operations-empty-state"
        />
      ) : (
      <Paper sx={{ p: CHART_PAPER_PADDING, overflow: "hidden", maxWidth: "100%", bgcolor: "var(--bg-elevated)" }} elevation={0}>
      <ScrollableTable minWidth={900} data-test-id="operations-table">
        {/* Keyboard grid container */}
        <Box
          role="grid"
          aria-label="Operations table"
          sx={{
            display: "contents",
            "& tr:focus-within": { bgcolor: "action.hover" },
          }}
        >
          <TableHead>
          <TableRow>
            {isOpColVisible("date") ? (
              <SortableHeaderCell label="Date" sortKey="date" sort={operationsSort} onSort={handleOperationsSort} />
            ) : null}
            {isOpColVisible("type") ? (
              <SortableHeaderCell label="Type" sortKey="type" sort={operationsSort} onSort={handleOperationsSort} />
            ) : null}
            {isOpColVisible("ticker") ? (
              <SortableHeaderCell label="Ticker" sortKey="ticker" sort={operationsSort} onSort={handleOperationsSort} />
            ) : null}
            {isOpColVisible("quantity") ? (
              <SortableHeaderCell label="Qty" sortKey="quantity" sort={operationsSort} onSort={handleOperationsSort} align="right" />
            ) : null}
            {isOpColVisible("price") ? (
              <SortableHeaderCell label="Price" sortKey="price" sort={operationsSort} onSort={handleOperationsSort} align="right" />
            ) : null}
            {isOpColVisible("amount") ? (
              <SortableHeaderCell label="Amount" sortKey="amount" sort={operationsSort} onSort={handleOperationsSort} align="right" />
            ) : null}
            {isOpColVisible("source") ? (
              <SortableHeaderCell label="Source" sortKey="source" sort={operationsSort} onSort={handleOperationsSort} />
            ) : null}
            {isOpColVisible("import") ? (
              <SortableHeaderCell label="Import" sortKey="import" sort={operationsSort} onSort={handleOperationsSort} />
            ) : null}
            {isOpColVisible("comment") ? (
              <SortableHeaderCell label="Comment" sortKey="comment" sort={operationsSort} onSort={handleOperationsSort} />
            ) : null}
            {isOpColVisible("actions") ? (
              <SortableHeaderCell
                label="Actions"
                sortKey="actions"
                sort={operationsSort}
                onSort={handleOperationsSort}
                align="right"
                sortable={false}
              />
            ) : null}
          </TableRow>
        </TableHead>
        <TableBody>
          {pagedOperations.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={OPERATIONS_COLUMNS.filter((column) => isOpColVisible(column.id)).length}
                data-test-id="operations-empty"
              >
                {dateRangeInvalid
                  ? dateRangeError
                  : importBatch
                    ? "No operations remain from this import."
                    : dateFilterActive
                      ? "No operations in this date range."
                      : status === "loading"
                        ? "Loading…"
                        : "No operations."}
              </TableCell>
            </TableRow>
          ) : null}
          {pagedOperations.map((op, index) => (
            <TableRow
              key={op.id}
              tabIndex={0}
              role="row"
              aria-selected={index === focusedOperationsRowIndex}
              onClick={() => setDrawerOp(op)}
              onKeyDown={(e) => handleOperationsKeyDown(e, index)}
              sx={{ cursor: "pointer", "&:hover": { bgcolor: "action.hover" }, ...(index === focusedOperationsRowIndex ? { bgcolor: "action.hover" } : {}) }}
            >
              {isOpColVisible("date") ? <TableCell>{op.op_date}</TableCell> : null}
              {isOpColVisible("type") ? (
                <TableCell data-test-id={`operation-type-${op.id}`}>
                  <Chip {...operationTypeChipProps(op.type)} />
                </TableCell>
              ) : null}
              {isOpColVisible("ticker") ? (
                <TableCell
                  component="th"
                  scope="row"
                  sx={{
                    cursor: op.ticker ? "pointer" : "default",
                    color: op.ticker ? "primary.main" : "inherit",
                    textDecoration: op.ticker ? "underline" : "none",
                    "&:hover": op.ticker ? { opacity: 0.8 } : undefined,
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (op.ticker) {
                      navigate(`?ticker=${encodeURIComponent(op.ticker)}`, { replace: true });
                    }
                  }}
                  data-test-id={`operation-ticker-${op.id}`}
                >
                  {op.ticker ?? ""}
                </TableCell>
              ) : null}
              {isOpColVisible("quantity") ? (
                <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>
                  <CopyCell rawValue={String(op.quantity ?? "")} label={`Copy quantity for ${op.ticker}`}>
                    {op.quantity ?? ""}
                  </CopyCell>
                </TableCell>
              ) : null}
              {isOpColVisible("price") ? (
                <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>
                  <CopyCell rawValue={String(op.price)} label={`Copy price for ${op.ticker}`}>
                    {formatDisplay(op.price)}
                  </CopyCell>
                </TableCell>
              ) : null}
              {isOpColVisible("amount") ? (
                <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>
                  <CopyCell rawValue={String(op.amount)} label={`Copy amount for ${op.ticker}`}>
                    {formatDisplay(op.amount)}
                  </CopyCell>
                </TableCell>
              ) : null}
              {isOpColVisible("source") ? <TableCell>{op.source}</TableCell> : null}
              {isOpColVisible("import") ? (
                <TableCell>
                  {op.import_filename ? (
                    <Tooltip title="Copy filename" arrow>
                      <Typography
                        variant="body2"
                        sx={{
                          cursor: "pointer",
                          fontFamily: "monospace",
                          fontSize: "0.8rem",
                          color: "text.secondary",
                          "&:hover": { color: "text.primary" },
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          navigator.clipboard.writeText(op.import_filename!);
                        }}
                      >
                        {op.import_filename}
                      </Typography>
                    </Tooltip>
                  ) : (
                    <span>—</span>
                  )}
                </TableCell>
              ) : null}
              {isOpColVisible("comment") ? (
                <TableCell sx={{ maxWidth: 120, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <Tooltip title={op.comment ?? ""} placement="top">
                    <span>{op.comment ?? ""}</span>
                  </Tooltip>
                </TableCell>
              ) : null}
              {isOpColVisible("actions") ? (
                <TableCell align="right">
                  <Tooltip title="Edit">
                    <IconButton
                      size="small"
                      aria-label={`Edit ${op.type} ${op.op_date}`}
                      onClick={(e) => { e.stopPropagation(); handleOpenEdit(op); }}
                      data-test-id={`btn-edit-operation-${op.id}`}
                    >
                      <EditOutlinedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title="Delete">
                    <IconButton
                      size="small"
                      aria-label={`Delete ${op.type} ${op.op_date}`}
                      onClick={(e) => { e.stopPropagation(); setDeletingOperation(op); }}
                      data-test-id={`btn-delete-operation-${op.id}`}
                    >
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Box>
      </ScrollableTable>
      </Paper>
      )}
      <TablePaginationBar
        count={sortedOperations.length}
        page={operationsPage}
        pageSize={operationsPageSize}
        onPageChange={handleOperationsPageChange}
        onPageSizeChange={handleOperationsPageSizeChange}
        testId="operations-pagination"
      />

      <ResponsiveDialog open={importOpen} onClose={handleCloseImport} fullWidth maxWidth="sm">
        <DialogTitle>Import Finam CSV</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2">
              Re-importing skips rows that already exist (hash dedup). New rows are inserted.
            </Typography>
            <Box
              component="label"
              onDragEnter={handleImportDragOver}
              onDragOver={handleImportDragOver}
              onDragLeave={() => setFileDragOver(false)}
              onDrop={handleImportDrop}
              data-test-id="input-finam-file"
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                minHeight: 140,
                px: 2,
                textAlign: "center",
                border: "1px dashed",
                borderRadius: 1,
                borderColor: fileDragOver ? "primary.main" : "divider",
                bgcolor: fileDragOver ? "action.hover" : "background.default",
                cursor: "pointer",
              }}
            >
              <input
                hidden
                type="file"
                accept=".csv,text/csv"
                onChange={handleImportFileChange}
              />
              <Typography variant="body2" color={file ? "text.primary" : "text.secondary"}>
                {file ? file.name : "Drop a CSV here, or click to choose a file"}
              </Typography>
            </Box>
            {fileError ? (
              <Alert severity="warning" data-test-id="import-file-error">
                {fileError}
              </Alert>
            ) : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCloseImport}>Cancel</Button>
          <Button variant="contained" onClick={() => void handleImport()} disabled={!file}>
            Upload
          </Button>
        </DialogActions>
      </ResponsiveDialog>

      <ResponsiveDialog open={createOpen} onClose={handleCloseOperationDialog} fullWidth maxWidth="sm" data-test-id="operation-dialog">
        <DialogTitle>{editingOperation ? "Edit operation" : "Add operation"}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <FormControl fullWidth>
              <InputLabel id="op-type-label">Type</InputLabel>
              <Select
                labelId="op-type-label"
                label="Type"
                value={form.type}
                disabled={Boolean(editingOperation)}
                onChange={(event) => setForm((prev) => ({ ...prev, type: event.target.value as OperationType }))}
                data-test-id="operation-type"
              >
                {operationTypes.map((type) => (
                  <MenuItem key={type} value={type}>
                    {type}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <TextField
              label="Date"
              type="date"
              value={form.op_date}
              onChange={(event) => setForm((prev) => ({ ...prev, op_date: event.target.value }))}
              InputLabelProps={{ shrink: true }}
            />
            <TextField
              label="Ticker"
              value={form.ticker}
              onChange={(event) => setForm((prev) => ({ ...prev, ticker: event.target.value }))}
            />
            <TextField
              label="Quantity"
              value={form.quantity}
              onChange={(event) => setForm((prev) => ({ ...prev, quantity: event.target.value }))}
            />
            <TextField
              label="Price"
              value={form.price}
              onChange={(event) => setForm((prev) => ({ ...prev, price: event.target.value }))}
            />
            <TextField
              label="Amount"
              required
              value={form.amount}
              onChange={(event) => setForm((prev) => ({ ...prev, amount: event.target.value }))}
            />
            <TextField
              label="Comment"
              value={form.comment}
              onChange={(event) => setForm((prev) => ({ ...prev, comment: event.target.value }))}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCloseOperationDialog}>Cancel</Button>
          <Button variant="contained" onClick={() => void handleSaveOperation()} disabled={!form.amount} data-test-id="btn-save-operation">
            Save
          </Button>
        </DialogActions>
      </ResponsiveDialog>

      <ResponsiveDialog open={Boolean(deletingOperation)} onClose={() => setDeletingOperation(null)} fullWidth maxWidth="xs">
        <DialogTitle>Delete operation</DialogTitle>
        <DialogContent>
          <Typography sx={{ mt: 1 }}>
            Delete this {deletingOperation?.type} on {deletingOperation?.op_date}
            {deletingOperation?.ticker ? ` (${deletingOperation.ticker})` : ""}?
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeletingOperation(null)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => void handleDeleteOperation()}
            data-test-id="btn-confirm-delete-operation"
          >
            Delete
          </Button>
        </DialogActions>
      </ResponsiveDialog>

      <ResponsiveDialog open={Boolean(revertBatch)} onClose={() => setRevertBatch(null)} fullWidth maxWidth="xs">
        <DialogTitle>Revert import</DialogTitle>
        <DialogContent>
          <Typography sx={{ mt: 1 }}>
            Delete {revertBatch?.linked_operations ?? 0} operations imported from {revertBatch?.filename}? Skipped
            rows from earlier imports stay in place.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRevertBatch(null)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={() => void handleRevertImport()} data-test-id="btn-confirm-revert-import">
            Revert
          </Button>
        </DialogActions>
      </ResponsiveDialog>
    </Stack>
  );
};
