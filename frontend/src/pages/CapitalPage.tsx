import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import DownloadIcon from "@mui/icons-material/Download";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormGroup,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  type SelectChangeEvent,
  Stack,
  Switch,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { Navigate, useParams } from "react-router-dom";

import { Account, AccountKind, Balance, formatMoney } from "../api/client";
import {
  CapitalSectionTabs,
  capitalSectionTitle,
  isCapitalSection,
} from "../components/CapitalSectionTabs";
import { TableColumnsHeader } from "../components/ColumnVisibilityMenu";
import { ResponsiveDialog } from "../components/ResponsiveDialog";
import { ScrollableTable } from "../components/ScrollableTable";
import { SkeletonCard } from "../components/SkeletonCard";
import { useDelayedLoading } from "../hooks/useDelayedLoading";
import { SortableHeaderCell } from "../components/SortableHeaderCell";
import { TablePaginationBar } from "../components/TablePaginationBar";
import { useClientPagination } from "../hooks/useClientPagination";
import { ColumnOption, useColumnVisibility } from "../hooks/useColumnVisibility";
import { useTableSort } from "../hooks/useTableSort";
import { AppDispatch, RootState } from "../store";
import {
  clearAccountsError,
  createAccount,
  deleteAccount,
  fetchAccounts,
  updateAccount,
} from "../store/accountsSlice";
import { PageErrorBanner } from "../components/PageErrorBanner";
import {
  clearCapitalError,
  createBalance,
  deleteBalance,
  downloadExportBalances,
  exportBalances,
  fetchBalances,
  fetchCapitalSummary,
  importBalances,
  updateBalance,
} from "../store/capitalSlice";
import { formatDateValidationError, validateDateRange } from "../utils/dateValidation";
import { currencySymbol, formatAmount } from "../utils/currency";
import { isValidDecimalInput, normalizeDecimalInput } from "../utils/decimal";

const ACCOUNT_KINDS: Array<AccountKind> = [
  "broker",
  "bank",
  "cash",
  "crypto",
  "steam",
  "receivable",
  "payable",
  "other",
];

type KindFilterState = Record<AccountKind, boolean>;

const defaultKindFilters = (): KindFilterState =>
  ACCOUNT_KINDS.reduce((acc, kind) => {
    acc[kind] = true;
    return acc;
  }, {} as KindFilterState);

type BalanceFormState = {
  account_id: string;
  date: string;
  amount: string;
};

type AccountFormState = {
  name: string;
  kind: AccountKind;
  currency: string;
  include_in_capital: boolean;
  haircut_pct: number;
  note: string;
  formula: string;
  parent_id: string;
};

const emptyAccountForm = (): AccountFormState => ({
  name: "Bank cash",
  kind: "bank",
  currency: "USD",
  include_in_capital: true,
  haircut_pct: 0,
  note: "",
  formula: "",
  parent_id: "",
});

const FORMULA_KINDS: Array<AccountKind> = ["receivable", "payable"];

const accountLabel = (account: { name: string; parent_name: string | null }) =>
  account.parent_name ? `${account.parent_name} / ${account.name}` : account.name;

const COMPONENTS_COLUMNS: Array<ColumnOption> = [
  { id: "name", label: "Account" },
  { id: "kind", label: "Kind" },
  { id: "currency", label: "Currency" },
  { id: "native", label: "Native" },
  { id: "reporting", label: "Reporting" },
  { id: "haircut", label: "Haircut" },
];

const ACCOUNTS_COLUMNS: Array<ColumnOption> = [
  { id: "name", label: "Name", required: true },
  { id: "kind", label: "Kind" },
  { id: "currency", label: "Currency" },
  { id: "haircut", label: "Haircut" },
  { id: "native", label: "Native" },
  { id: "reporting", label: "Reporting" },
  { id: "ops", label: "Ops" },
  { id: "snapshots", label: "Snapshots" },
  { id: "actions", label: "Actions", required: true },
];

const BALANCES_COLUMNS: Array<ColumnOption> = [
  { id: "date", label: "Date" },
  { id: "account", label: "Account" },
  { id: "amount", label: "Amount" },
  { id: "actions", label: "Actions", required: true },
];

const accountSortValue = (row: Account, key: string): string | number | null => {
  switch (key) {
    case "name":
      return row.name;
    case "kind":
      return row.kind;
    case "currency":
      return row.is_group ? null : row.currency;
    case "haircut":
      return row.is_group ? null : Number(row.haircut_pct);
    case "native":
      return row.amount_native == null ? null : Number(row.amount_native);
    case "reporting":
      return row.amount_reporting == null ? null : Number(row.amount_reporting);
    case "ops":
      return row.operation_count;
    case "snapshots":
      return row.balance_count;
    default:
      return row.name;
  }
};

const compareAccountValues = (left: Account, right: Account, key: string, direction: "asc" | "desc") => {
  const a = accountSortValue(left, key);
  const b = accountSortValue(right, key);
  if (a === b) {
    return left.name.localeCompare(right.name);
  }
  if (a == null) {
    return 1;
  }
  if (b == null) {
    return -1;
  }
  if (typeof a === "number" && typeof b === "number") {
    return direction === "asc" ? a - b : b - a;
  }
  const cmp = String(a).localeCompare(String(b));
  return direction === "asc" ? cmp : -cmp;
};

type TreeLabelProps = {
  name: string;
  depth: number;
  isGroup: boolean;
  expanded: boolean;
  childCount: number;
  formula?: boolean;
  onToggle: () => void;
  testId: string;
};

const AccountTreeLabel = ({
  name,
  depth,
  isGroup,
  expanded,
  childCount,
  formula = false,
  onToggle,
  testId,
}: TreeLabelProps) => (
  <Stack direction="row" alignItems="center" spacing={0.5} sx={{ pl: depth * 2 }}>
    {isGroup ? (
      <IconButton
        size="small"
        aria-label={expanded ? `Collapse ${name}` : `Expand ${name}`}
        aria-expanded={expanded}
        onClick={onToggle}
        data-test-id={testId}
      >
        {expanded ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
      </IconButton>
    ) : (
      <Box sx={{ width: 34, flexShrink: 0 }} aria-hidden />
    )}
    <Typography component="span" sx={{ fontWeight: isGroup ? 600 : 400 }}>
      {isGroup ? `${name} (${childCount})` : formula ? `${name} ƒ` : name}
    </Typography>
  </Stack>
);

const buildNestedAccountRows = (
  accounts: Array<Account>,
  sortKey: string,
  direction: "asc" | "desc",
): Array<{ account: Account; depth: number }> => {
  const byParent = new Map<string | null, Array<Account>>();
  for (const account of accounts) {
    const key = account.parent_id;
    const bucket = byParent.get(key) ?? [];
    bucket.push(account);
    byParent.set(key, bucket);
  }
  for (const bucket of byParent.values()) {
    bucket.sort((left, right) => compareAccountValues(left, right, sortKey, direction));
  }

  const rows: Array<{ account: Account; depth: number }> = [];
  const roots = byParent.get(null) ?? [];
  const visited = new Set<string>();

  const appendBranch = (account: Account, depth: number) => {
    if (visited.has(account.id)) {
      return;
    }
    visited.add(account.id);
    rows.push({ account, depth });
    for (const child of byParent.get(account.id) ?? []) {
      appendBranch(child, depth + 1);
    }
  };

  for (const root of roots) {
    appendBranch(root, 0);
  }
  for (const account of accounts) {
    if (!visited.has(account.id)) {
      appendBranch(account, 0);
    }
  }
  return rows;
};

export const CapitalPage = () => {
  const { section: sectionParam } = useParams();
  const dispatch = useDispatch<AppDispatch>();
  const asOf = useSelector((state: RootState) => state.ui.asOf);
  const displayCurrency = useSelector((state: RootState) => state.ui.displayCurrency);
  const accounts = useSelector((state: RootState) => state.accounts.items);
  const summary = useSelector((state: RootState) => state.capital.summary);
  const balances = useSelector((state: RootState) => state.capital.balances);
  const capitalStatus = useSelector((state: RootState) => state.capital.status);
  const balancesStatus = useSelector((state: RootState) => state.capital.balancesStatus);
  const accountsStatus = useSelector((state: RootState) => state.accounts.status);
  const accountsError = useSelector((state: RootState) => state.accounts.error);
  const capitalError = useSelector((state: RootState) => state.capital.error);

  const showCapitalLoading = useDelayedLoading(
    capitalStatus === "loading" || accountsStatus === "loading",
    { hasData: Boolean(summary) || accounts.length > 0 },
  );
  const showBalancesLoading = useDelayedLoading(balancesStatus === "loading", {
    hasData: balances.length > 0,
  });

  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const [accountOpen, setAccountOpen] = useState(false);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [deleteAccountId, setDeleteAccountId] = useState<string | null>(null);
  const [accountForm, setAccountForm] = useState<AccountFormState>(emptyAccountForm());
  const [expandedGroupIds, setExpandedGroupIds] = useState<Array<string>>([]);
  const [kindFilters, setKindFilters] = useState<KindFilterState>(defaultKindFilters);
  const [balanceFrom, setBalanceFrom] = useState("");
  const [balanceTo, setBalanceTo] = useState("");
  const [balanceAccountIds, setBalanceAccountIds] = useState<Array<string>>([]);

  const handleExport = async () => {
    const result = await dispatch(exportBalances(undefined));
    if (result.meta.requestStatus === "fulfilled") {
      const data = result.payload as { blob: Blob; accountId?: string };
      downloadExportBalances(data.blob, data.accountId);
    }
  };

  // ── Balance import state ─────────────────────────────────────
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importFileError, setImportFileError] = useState<string | null>(null);
  const [importSelectedAccountId, setImportSelectedAccountId] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const acceptCsvFile = (next: File | null) => {
    if (!next) return;
    const isCsv = next.name.toLowerCase().endsWith(".csv") || next.type === "text/csv";
    if (!isCsv) {
      setImportFileError("Choose a .csv file");
      return;
    }
    setImportFileError(null);
    setImportFile(next);
  };

  const handleImportFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    acceptCsvFile(event.target.files?.[0] ?? null);
    event.target.value = "";
  };

  const handleCloseImport = () => {
    setImportOpen(false);
    setImportFileError(null);
    setImportFile(null);
  };

  const handleImport = async () => {
    if (!importFile || !importSelectedAccountId) return;
    const result = await dispatch(importBalances({ accountId: importSelectedAccountId, file: importFile }));
    if (result.meta.requestStatus !== "fulfilled") return;
    handleCloseImport();
  };

  const handleToggleKind = (kind: AccountKind) => {
    setKindFilters((prev) => ({ ...prev, [kind]: !prev[kind] }));
  };

  const handleEnableAllKinds = () => {
    setKindFilters(defaultKindFilters());
  };

  const [form, setForm] = useState<BalanceFormState>({
    account_id: "",
    date: asOf,
    amount: "",
  });

  useEffect(() => {
    void dispatch(fetchAccounts({ asOf, currency: displayCurrency }));
    void dispatch(fetchBalances());
    void dispatch(fetchCapitalSummary({ asOf, currency: displayCurrency }));
  }, [asOf, dispatch, displayCurrency]);

  const capitalAccounts = accounts.filter(
    (account) => account.kind !== "broker" && !account.is_group,
  );
  const editingAccount = accounts.find((account) => account.id === editingAccountId) ?? null;
  const accountLocked = Boolean(
    editingAccount && (editingAccount.operation_count > 0 || editingAccount.balance_count > 0),
  );
  const parentOptions = accounts.filter(
    (account) =>
      account.kind === accountForm.kind &&
      !account.parent_id &&
      account.id !== editingAccountId,
  );

  const handleOpenCreate = () => {
    setEditingId(null);
    setForm({
      account_id: capitalAccounts[0]?.id ?? "",
      date: asOf,
      amount: "",
    });
    setOpen(true);
  };

  const handleOpenEdit = (balance: Balance) => {
    setEditingId(balance.id);
    setForm({
      account_id: balance.account_id,
      date: balance.date,
      amount: String(balance.amount),
    });
    setOpen(true);
  };

  const handleCloseBalanceDialog = () => {
    setOpen(false);
    setEditingId(null);
  };

  const handleSaveBalance = async () => {
    if (!isValidDecimalInput(form.amount)) {
      return;
    }
    const amount = normalizeDecimalInput(form.amount);
    const result = editingId
      ? await dispatch(
          updateBalance({
            id: editingId,
            account_id: form.account_id,
            date: form.date,
            amount,
          }),
        )
      : await dispatch(
          createBalance({
            account_id: form.account_id,
            date: form.date,
            amount,
          }),
        );
    if (result.meta.requestStatus !== "fulfilled") {
      return;
    }
    handleCloseBalanceDialog();
  };

  const handleConfirmDelete = async () => {
    if (!deleteId) {
      return;
    }
    const result = await dispatch(deleteBalance(deleteId));
    if (result.meta.requestStatus !== "fulfilled") {
      return;
    }
    setDeleteId(null);
  };

  const handleOpenCreateAccount = () => {
    setEditingAccountId(null);
    setAccountForm(emptyAccountForm());
    setAccountOpen(true);
  };

  const handleOpenEditAccount = (account: Account) => {
    setEditingAccountId(account.id);
    setAccountForm({
      name: account.name,
      kind: account.kind,
      currency: account.currency,
      include_in_capital: account.include_in_capital,
      haircut_pct: Number(account.haircut_pct),
      note: account.note ?? "",
      formula: account.formula ?? "",
      parent_id: account.parent_id ?? "",
    });
    setAccountOpen(true);
  };

  const handleCloseAccountDialog = () => {
    setAccountOpen(false);
    setEditingAccountId(null);
  };

  const handleSaveAccount = async () => {
    const parentId = accountForm.parent_id || null;
    const formula = FORMULA_KINDS.includes(accountForm.kind)
      ? accountForm.formula.trim() || null
      : null;
    const result = editingAccountId
      ? await dispatch(
          updateAccount({
            id: editingAccountId,
            name: accountForm.name,
            kind: accountForm.kind,
            currency: accountForm.currency,
            include_in_capital: accountForm.include_in_capital,
            haircut_pct: accountForm.haircut_pct,
            note: accountForm.note || null,
            formula,
            parent_id: parentId,
          }),
        )
      : await dispatch(
          createAccount({
            name: accountForm.name,
            kind: accountForm.kind,
            currency: accountForm.currency,
            include_in_capital: accountForm.include_in_capital,
            haircut_pct: accountForm.haircut_pct,
            note: accountForm.note || undefined,
            formula,
            parent_id: parentId,
          }),
        );
    if (result.meta.requestStatus !== "fulfilled") {
      return;
    }
    handleCloseAccountDialog();
  };

  const handleConfirmDeleteAccount = async () => {
    if (!deleteAccountId) {
      return;
    }
    const result = await dispatch(deleteAccount(deleteAccountId));
    if (result.meta.requestStatus !== "fulfilled") {
      return;
    }
    setDeleteAccountId(null);
  };

  const components = summary?.components ?? [];
  const filteredComponents = useMemo(
    () => components.filter((component) => kindFilters[component.kind]),
    [components, kindFilters],
  );
  const componentAmounts = useMemo(() => {
    const amounts = new Map<string, { native: number | null; reporting: number; currency: string | null }>();
    const byParent = new Map<string, Array<(typeof filteredComponents)[number]>>();
    for (const component of filteredComponents) {
      amounts.set(component.account_id, {
        native: Number(component.amount_native),
        reporting: Number(component.amount_reporting),
        currency: component.currency,
      });
      if (!component.parent_id) {
        continue;
      }
      const bucket = byParent.get(component.parent_id) ?? [];
      bucket.push(component);
      byParent.set(component.parent_id, bucket);
    }
    for (const [parentId, children] of byParent) {
      const currencies = new Set(children.map((child) => child.currency));
      amounts.set(parentId, {
        reporting: children.reduce((sum, child) => sum + Number(child.amount_reporting), 0),
        native:
          currencies.size === 1
            ? children.reduce((sum, child) => sum + Number(child.amount_native), 0)
            : null,
        currency: currencies.size === 1 ? (children[0]?.currency ?? null) : null,
      });
    }
    return amounts;
  }, [filteredComponents]);
  const filteredTotal = useMemo(
    () =>
      filteredComponents.reduce((sum, component) => sum + Number(component.amount_reporting), 0),
    [filteredComponents],
  );
  const totalDisplay = formatAmount(filteredTotal);

  const balanceAccountOptions = useMemo(() => {
    const withSnapshots = new Set(balances.map((balance) => balance.account_id));
    return accounts
      .filter((account) => {
        if (!kindFilters[account.kind]) {
          return false;
        }
        if (withSnapshots.has(account.id)) {
          return true;
        }
        return account.kind !== "broker" && !account.is_group;
      })
      .sort((left, right) => accountLabel(left).localeCompare(accountLabel(right)));
  }, [accounts, balances, kindFilters]);

  const kindVisibleBalanceCount = useMemo(
    () =>
      balances.filter((balance) => {
        const account = accounts.find((item) => item.id === balance.account_id);
        return !account || kindFilters[account.kind];
      }).length,
    [accounts, balances, kindFilters],
  );
  const balanceFiltersActive = Boolean(balanceFrom || balanceTo || balanceAccountIds.length > 0);
  const balanceRangeValidation = useMemo(
    () => validateDateRange(balanceFrom, balanceTo),
    [balanceFrom, balanceTo],
  );
  const balanceRangeInvalid = !balanceRangeValidation.valid;
  const balanceRangeError = balanceRangeValidation.valid
    ? undefined
    : formatDateValidationError(balanceRangeValidation.error);

  const handleBalanceFromChange = (event: ChangeEvent<HTMLInputElement>) => {
    setBalanceFrom(event.target.value);
  };

  const handleBalanceToChange = (event: ChangeEvent<HTMLInputElement>) => {
    setBalanceTo(event.target.value);
  };

  const handleBalanceAccountsChange = (event: SelectChangeEvent<Array<string>>) => {
    const value = event.target.value;
    setBalanceAccountIds(typeof value === "string" ? value.split(",") : value);
  };

  const handleClearBalanceFilters = () => {
    setBalanceFrom("");
    setBalanceTo("");
    setBalanceAccountIds([]);
  };

  const balanceRows = useMemo(
    () =>
      balances
        .map((balance) => {
          const account = accounts.find((item) => item.id === balance.account_id);
          if (account && !kindFilters[account.kind]) {
            return null;
          }
          if (balanceFrom && balance.date < balanceFrom) {
            return null;
          }
          if (balanceTo && balance.date > balanceTo) {
            return null;
          }
          if (balanceAccountIds.length > 0 && !balanceAccountIds.includes(balance.account_id)) {
            return null;
          }
          const accountName = account ? accountLabel(account) : balance.account_id;
          return {
            ...balance,
            account_name: accountName,
          };
        })
        .filter((row): row is NonNullable<typeof row> => row !== null),
    [accounts, balanceAccountIds, balanceFrom, balanceTo, balances, kindFilters],
  );

  const getBalanceValue = useCallback((row: (typeof balanceRows)[number], key: string) => {
    switch (key) {
      case "date":
        return row.date;
      case "account":
        return row.account_name;
      case "amount":
        return row.amount;
      default:
        return null;
    }
  }, []);

  const [componentsSort, setComponentsSort] = useState<{ key: string; direction: "asc" | "desc" }>({
    key: "reporting",
    direction: "desc",
  });
  const handleComponentsSort = (key: string) => {
    setComponentsSort((prev) =>
      prev.key === key
        ? { key, direction: prev.direction === "asc" ? "desc" : "asc" }
        : { key, direction: "asc" },
    );
  };
  const accountsWithComponents = useMemo(
    () =>
      accounts.map((account) => {
        const amounts = componentAmounts.get(account.id);
        if (!amounts) {
          return account;
        }
        return {
          ...account,
          amount_native: amounts.native == null ? null : String(amounts.native),
          amount_reporting: String(amounts.reporting),
        };
      }),
    [accounts, componentAmounts],
  );
  const componentAccounts = useMemo(
    () =>
      accountsWithComponents.filter(
        (account) => kindFilters[account.kind] && componentAmounts.has(account.id),
      ),
    [accountsWithComponents, componentAmounts, kindFilters],
  );
  const nestedComponents = useMemo(
    () => buildNestedAccountRows(componentAccounts, componentsSort.key, componentsSort.direction),
    [componentAccounts, componentsSort.direction, componentsSort.key],
  );
  const visibleComponents = useMemo(
    () =>
      nestedComponents.filter(({ account, depth }) => {
        if (depth === 0 || !account.parent_id) {
          return true;
        }
        return expandedGroupIds.includes(account.parent_id);
      }),
    [expandedGroupIds, nestedComponents],
  );

  const [accountsSort, setAccountsSort] = useState<{ key: string; direction: "asc" | "desc" }>({
    key: "name",
    direction: "asc",
  });
  const handleAccountsSort = (key: string) => {
    setAccountsSort((prev) =>
      prev.key === key
        ? { key, direction: prev.direction === "asc" ? "desc" : "asc" }
        : { key, direction: "asc" },
    );
  };
  const filteredAccounts = useMemo(
    () => accountsWithComponents.filter((account) => kindFilters[account.kind]),
    [accountsWithComponents, kindFilters],
  );
  const nestedAccounts = useMemo(
    () => buildNestedAccountRows(filteredAccounts, accountsSort.key, accountsSort.direction),
    [filteredAccounts, accountsSort.direction, accountsSort.key],
  );
  const visibleAccounts = useMemo(
    () =>
      nestedAccounts.filter(({ account, depth }) => {
        if (depth === 0 || !account.parent_id) {
          return true;
        }
        return expandedGroupIds.includes(account.parent_id);
      }),
    [expandedGroupIds, nestedAccounts],
  );
  const allKindsEnabled = ACCOUNT_KINDS.every((kind) => kindFilters[kind]);

  const handleToggleGroup = (groupId: string) => {
    setExpandedGroupIds((current) =>
      current.includes(groupId)
        ? current.filter((id) => id !== groupId)
        : [...current, groupId],
    );
  };

  const {
    sortedRows: sortedBalances,
    sort: balancesSort,
    handleSort: handleBalancesSort,
  } = useTableSort(balanceRows, getBalanceValue, { key: "date", direction: "desc" });

  const enabledKinds = ACCOUNT_KINDS.filter((kind) => kindFilters[kind]).join(",");
  const {
    page: balancePage,
    pageSize: balancePageSize,
    pagedRows: pagedBalances,
    handlePageChange: handleBalancePageChange,
    handlePageSizeChange: handleBalancePageSizeChange,
  } = useClientPagination(
    sortedBalances,
    `${balanceFrom}:${balanceTo}:${balanceAccountIds.join(",")}:${enabledKinds}:${balancesSort?.key ?? ""}:${balancesSort?.direction ?? ""}`,
  );

  const {
    visible: componentCols,
    isVisible: isComponentColVisible,
    handleToggle: handleToggleComponentCol,
    handleReset: handleResetComponentCols,
    handleShowAll: handleShowAllComponentCols,
  } = useColumnVisibility("capital-components", COMPONENTS_COLUMNS);

  const {
    visible: accountCols,
    isVisible: isAccountColVisible,
    handleToggle: handleToggleAccountCol,
    handleReset: handleResetAccountCols,
    handleShowAll: handleShowAllAccountCols,
  } = useColumnVisibility("capital-accounts", ACCOUNTS_COLUMNS);

  const {
    visible: balanceCols,
    isVisible: isBalanceColVisible,
    handleToggle: handleToggleBalanceCol,
    handleReset: handleResetBalanceCols,
    handleShowAll: handleShowAllBalanceCols,
  } = useColumnVisibility("capital-balances", BALANCES_COLUMNS);

  const balancePendingDelete = balances.find((item) => item.id === deleteId);
  const deleteAccountName =
    accounts.find((item) => item.id === balancePendingDelete?.account_id)?.name ??
    balancePendingDelete?.account_id;
  const accountPendingDelete = accounts.find((item) => item.id === deleteAccountId);

  if (!isCapitalSection(sectionParam)) {
    return <Navigate to="/capital/components" replace />;
  }
  const section = sectionParam;

  const pageError = capitalError ?? accountsError;

  const handleRetryCapital = () => {
    void dispatch(fetchAccounts({ asOf, currency: displayCurrency }));
    void dispatch(fetchBalances());
    void dispatch(fetchCapitalSummary({ asOf, currency: displayCurrency }));
  };

  const handleDismissCapitalError = () => {
    dispatch(clearCapitalError());
    dispatch(clearAccountsError());
  };

  return (
    <Stack spacing={3} data-test-id="page-capital">
      <PageErrorBanner
        error={pageError}
        context="Failed to load capital data"
        onRetry={handleRetryCapital}
        onDismiss={handleDismissCapitalError}
        data-test-id="capital-error-banner"
      />
      <CapitalSectionTabs section={section} />
      <Stack
        direction={{ xs: "column", sm: "row" }}
        justifyContent="space-between"
        alignItems={{ xs: "stretch", sm: "center" }}
        spacing={1.5}
      >
        <Typography variant="h4" sx={{ typography: { xs: "h5", sm: "h4" } }}>
          {capitalSectionTitle(section)}
        </Typography>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
          {section === "accounts" ? (
            <Button
              variant="outlined"
              onClick={handleOpenCreateAccount}
              data-test-id="btn-new-account"
            >
              New account
            </Button>
          ) : null}
          {section === "balances" ? (
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
              <Button variant="contained" onClick={handleOpenCreate} data-test-id="btn-add-balance">
                Add balance snapshot
              </Button>
              <Button variant="outlined" onClick={() => void handleExport()} data-test-id="btn-export-balances">
                Export CSV
              </Button>
              <Button variant="outlined" onClick={() => setImportOpen(true)} data-test-id="btn-import-balances">
                Import CSV
              </Button>
            </Stack>
          ) : null}
        </Stack>
      </Stack>

      <Stack spacing={1} data-test-id="capital-kind-filters">
        <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1}>
          <Typography variant="subtitle1">Account types</Typography>
          <Button
            size="small"
            onClick={handleEnableAllKinds}
            disabled={allKindsEnabled}
            data-test-id="btn-enable-all-kinds"
          >
            Enable all
          </Button>
        </Stack>
        <FormGroup row sx={{ flexWrap: "wrap", columnGap: 1, rowGap: 0.5 }}>
          {ACCOUNT_KINDS.map((kind) => (
            <FormControlLabel
              key={kind}
              control={
                <Checkbox
                  size="small"
                  checked={kindFilters[kind]}
                  onChange={() => handleToggleKind(kind)}
                  inputProps={{ "aria-label": `Show ${kind} accounts` }}
                  data-test-id={`filter-kind-${kind}`}
                />
              }
              label={kind}
            />
          ))}
        </FormGroup>
      </Stack>

      {section === "components" ? (
        <>
      <Typography variant="h6" data-test-id="capital-total">
        Total: {totalDisplay === "—" ? "—" : `${totalDisplay} ${currencySymbol(displayCurrency)}`}
        {!allKindsEnabled ? (
          <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>
            (filtered)
          </Typography>
        ) : null}
      </Typography>

      <TableColumnsHeader
        title="Components"
        columns={COMPONENTS_COLUMNS}
        visible={componentCols}
        onToggle={handleToggleComponentCol}
        onReset={handleResetComponentCols}
        onShowAll={handleShowAllComponentCols}
        testId="capital-components-columns"
      />
      {showCapitalLoading ? (
        <SkeletonCard variant="table" height={320} data-test-id="capital-components-table-loading" />
      ) : (
      <ScrollableTable minWidth={720} data-test-id="capital-components-table">
        <TableHead>
          <TableRow>
            {isComponentColVisible("name") ? (
              <SortableHeaderCell label="Account" sortKey="name" sort={componentsSort} onSort={handleComponentsSort} />
            ) : null}
            {isComponentColVisible("kind") ? (
              <SortableHeaderCell label="Kind" sortKey="kind" sort={componentsSort} onSort={handleComponentsSort} />
            ) : null}
            {isComponentColVisible("currency") ? (
              <SortableHeaderCell label="Currency" sortKey="currency" sort={componentsSort} onSort={handleComponentsSort} />
            ) : null}
            {isComponentColVisible("native") ? (
              <SortableHeaderCell label="Native" sortKey="native" sort={componentsSort} onSort={handleComponentsSort} align="right" />
            ) : null}
            {isComponentColVisible("reporting") ? (
              <SortableHeaderCell label={displayCurrency} sortKey="reporting" sort={componentsSort} onSort={handleComponentsSort} align="right" />
            ) : null}
            {isComponentColVisible("haircut") ? (
              <SortableHeaderCell label="Haircut" sortKey="haircut" sort={componentsSort} onSort={handleComponentsSort} align="right" />
            ) : null}
          </TableRow>
        </TableHead>
        <TableBody>
          {visibleComponents.map(({ account, depth }) => {
            const amounts = componentAmounts.get(account.id);
            const isExpanded = expandedGroupIds.includes(account.id);
            return (
              <TableRow key={account.id} data-test-id={`capital-component-${account.id}`}>
                {isComponentColVisible("name") ? (
                  <TableCell>
                    <AccountTreeLabel
                      name={account.name}
                      depth={depth}
                      isGroup={account.is_group}
                      expanded={isExpanded}
                      childCount={
                        componentAccounts.filter((child) => child.parent_id === account.id).length
                      }
                      formula={Boolean(account.formula)}
                      onToggle={() => handleToggleGroup(account.id)}
                      testId={`btn-toggle-component-${account.id}`}
                    />
                  </TableCell>
                ) : null}
                {isComponentColVisible("kind") ? <TableCell>{account.kind}</TableCell> : null}
                {isComponentColVisible("currency") ? (
                  <TableCell>{amounts?.currency ?? "—"}</TableCell>
                ) : null}
                {isComponentColVisible("native") ? (
                  <TableCell align="right">{formatMoney(account.amount_native)}</TableCell>
                ) : null}
                {isComponentColVisible("reporting") ? (
                  <TableCell align="right" data-test-id={`component-reporting-${account.id}`}>
                    {formatAmount(account.amount_reporting)}
                  </TableCell>
                ) : null}
                {isComponentColVisible("haircut") ? (
                  <TableCell align="right">{account.is_group ? "—" : account.haircut_pct}</TableCell>
                ) : null}
              </TableRow>
            );
          })}
        </TableBody>
      </ScrollableTable>
      )}
        </>
      ) : null}

      {section === "accounts" ? (
        <>
      <TableColumnsHeader
        title="Accounts"
        columns={ACCOUNTS_COLUMNS}
        visible={accountCols}
        onToggle={handleToggleAccountCol}
        onReset={handleResetAccountCols}
        onShowAll={handleShowAllAccountCols}
        testId="accounts-columns"
      />
      <ScrollableTable minWidth={800} data-test-id="accounts-table">
        <TableHead>
          <TableRow>
            {isAccountColVisible("name") ? (
              <SortableHeaderCell label="Name" sortKey="name" sort={accountsSort} onSort={handleAccountsSort} />
            ) : null}
            {isAccountColVisible("kind") ? (
              <SortableHeaderCell label="Kind" sortKey="kind" sort={accountsSort} onSort={handleAccountsSort} />
            ) : null}
            {isAccountColVisible("currency") ? (
              <SortableHeaderCell label="Currency" sortKey="currency" sort={accountsSort} onSort={handleAccountsSort} />
            ) : null}
            {isAccountColVisible("haircut") ? (
              <SortableHeaderCell label="Haircut" sortKey="haircut" sort={accountsSort} onSort={handleAccountsSort} align="right" />
            ) : null}
            {isAccountColVisible("native") ? (
              <SortableHeaderCell label="Native" sortKey="native" sort={accountsSort} onSort={handleAccountsSort} align="right" />
            ) : null}
            {isAccountColVisible("reporting") ? (
              <SortableHeaderCell label={displayCurrency} sortKey="reporting" sort={accountsSort} onSort={handleAccountsSort} align="right" />
            ) : null}
            {isAccountColVisible("ops") ? (
              <SortableHeaderCell label="Ops" sortKey="ops" sort={accountsSort} onSort={handleAccountsSort} align="right" />
            ) : null}
            {isAccountColVisible("snapshots") ? (
              <SortableHeaderCell label="Snapshots" sortKey="snapshots" sort={accountsSort} onSort={handleAccountsSort} align="right" />
            ) : null}
            {isAccountColVisible("actions") ? (
              <SortableHeaderCell label="Actions" sortKey="actions" sort={accountsSort} onSort={handleAccountsSort} align="right" sortable={false} />
            ) : null}
          </TableRow>
        </TableHead>
        <TableBody>
          {visibleAccounts.map(({ account, depth }) => {
            const deleteDisabledReason = account.can_delete
              ? ""
              : account.child_count > 0
                ? "Remove child accounts first"
                : "Remove operations and balance snapshots first";
            const isExpanded = expandedGroupIds.includes(account.id);
            return (
              <TableRow key={account.id}>
                {isAccountColVisible("name") ? (
                  <TableCell>
                    <AccountTreeLabel
                      name={account.name}
                      depth={depth}
                      isGroup={account.is_group}
                      expanded={isExpanded}
                      childCount={account.child_count}
                      formula={Boolean(account.formula)}
                      onToggle={() => handleToggleGroup(account.id)}
                      testId={`btn-toggle-account-${account.id}`}
                    />
                  </TableCell>
                ) : null}
                {isAccountColVisible("kind") ? <TableCell>{account.kind}</TableCell> : null}
                {isAccountColVisible("currency") ? (
                  <TableCell>{account.is_group ? "—" : account.currency}</TableCell>
                ) : null}
                {isAccountColVisible("haircut") ? (
                  <TableCell align="right">{account.is_group ? "—" : account.haircut_pct}</TableCell>
                ) : null}
                {isAccountColVisible("native") ? (
                  <TableCell align="right">{formatMoney(account.amount_native)}</TableCell>
                ) : null}
                {isAccountColVisible("reporting") ? (
                  <TableCell align="right" data-test-id={`account-reporting-${account.id}`}>
                    {formatAmount(account.amount_reporting)}
                  </TableCell>
                ) : null}
                {isAccountColVisible("ops") ? (
                  <TableCell align="right">{account.operation_count}</TableCell>
                ) : null}
                {isAccountColVisible("snapshots") ? (
                  <TableCell align="right">{account.balance_count}</TableCell>
                ) : null}
                {isAccountColVisible("actions") ? (
                  <TableCell align="right">
                    <Tooltip title="Edit">
                      <IconButton
                        size="small"
                        aria-label={`Edit account ${account.name}`}
                        onClick={() => handleOpenEditAccount(account)}
                        data-test-id={`btn-edit-account-${account.id}`}
                      >
                        <EditOutlinedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title={account.can_delete ? "Delete" : deleteDisabledReason}>
                      <span>
                        <IconButton
                          size="small"
                          aria-label={`Delete account ${account.name}`}
                          disabled={!account.can_delete}
                          onClick={() => setDeleteAccountId(account.id)}
                          data-test-id={`btn-delete-account-${account.id}`}
                        >
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      </span>
                    </Tooltip>
                  </TableCell>
                ) : null}
              </TableRow>
            );
          })}
        </TableBody>
      </ScrollableTable>
        </>
      ) : null}

      {section === "balances" ? (
        <>
      <TableColumnsHeader
        title="Balance snapshots"
        columns={BALANCES_COLUMNS}
        visible={balanceCols}
        onToggle={handleToggleBalanceCol}
        onReset={handleResetBalanceCols}
        onShowAll={handleShowAllBalanceCols}
        testId="balances-columns"
      />
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1}
        alignItems={{ sm: "center" }}
        sx={{ mb: 1 }}
        data-test-id="balance-filters"
      >
        <TextField
          label="From"
          type="date"
          size="small"
          value={balanceFrom}
          onChange={handleBalanceFromChange}
          InputLabelProps={{ shrink: true }}
          error={balanceRangeInvalid}
          data-test-id="balance-filter-from"
        />
        <TextField
          label="To"
          type="date"
          size="small"
          value={balanceTo}
          onChange={handleBalanceToChange}
          InputLabelProps={{ shrink: true }}
          error={balanceRangeInvalid}
          helperText={balanceRangeError}
          data-test-id="balance-filter-to"
        />
        <FormControl size="small" sx={{ minWidth: 260 }}>
          <InputLabel id="balance-account-filter-label" shrink>
            Accounts
          </InputLabel>
          <Select
            labelId="balance-account-filter-label"
            multiple
            displayEmpty
            value={balanceAccountIds}
            label="Accounts"
            onChange={handleBalanceAccountsChange}
            renderValue={(selected) => {
              if (selected.length === 0) {
                return "All accounts";
              }
              return selected
                .map((id) => {
                  const account = balanceAccountOptions.find((item) => item.id === id);
                  return account ? accountLabel(account) : id;
                })
                .join(", ");
            }}
            data-test-id="balance-account-filter"
          >
            {balanceAccountOptions.map((account) => (
              <MenuItem key={account.id} value={account.id}>
                <Checkbox
                  size="small"
                  checked={balanceAccountIds.includes(account.id)}
                  tabIndex={-1}
                  disableRipple
                  sx={{ pointerEvents: "none", py: 0 }}
                />
                {accountLabel(account)}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        {balanceFiltersActive ? (
          <Button
            size="small"
            onClick={handleClearBalanceFilters}
            data-test-id="btn-clear-balance-filters"
          >
            Clear
          </Button>
        ) : null}
      </Stack>
      {balanceFiltersActive ? (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }} data-test-id="balance-filter-count">
          Showing {sortedBalances.length} of {kindVisibleBalanceCount}
        </Typography>
      ) : null}
      {showBalancesLoading ? (
        <SkeletonCard variant="table" height={280} data-test-id="balances-table-loading" />
      ) : (
      <ScrollableTable minWidth={720} data-test-id="balances-table">
        <TableHead>
          <TableRow>
            {isBalanceColVisible("date") ? (
              <SortableHeaderCell label="Date" sortKey="date" sort={balancesSort} onSort={handleBalancesSort} />
            ) : null}
            {isBalanceColVisible("account") ? (
              <SortableHeaderCell label="Account" sortKey="account" sort={balancesSort} onSort={handleBalancesSort} />
            ) : null}
            {isBalanceColVisible("amount") ? (
              <SortableHeaderCell label="Amount" sortKey="amount" sort={balancesSort} onSort={handleBalancesSort} align="right" />
            ) : null}
            {isBalanceColVisible("actions") ? (
              <SortableHeaderCell label="Actions" sortKey="actions" sort={balancesSort} onSort={handleBalancesSort} align="right" sortable={false} />
            ) : null}
          </TableRow>
        </TableHead>
        <TableBody>
          {sortedBalances.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={BALANCES_COLUMNS.filter((column) => isBalanceColVisible(column.id)).length}
                data-test-id="balances-empty"
              >
                {balances.length === 0
                  ? "No balance snapshots yet."
                  : "No balance snapshots match these filters."}
              </TableCell>
            </TableRow>
          ) : null}
          {pagedBalances.map((balance) => (
              <TableRow key={balance.id}>
                {isBalanceColVisible("date") ? <TableCell>{balance.date}</TableCell> : null}
                {isBalanceColVisible("account") ? <TableCell>{balance.account_name}</TableCell> : null}
                {isBalanceColVisible("amount") ? (
                  <TableCell align="right">{formatMoney(balance.amount)}</TableCell>
                ) : null}
                {isBalanceColVisible("actions") ? (
                  <TableCell align="right">
                    <Tooltip title="Edit">
                      <IconButton
                        size="small"
                        aria-label={`Edit balance ${balance.date}`}
                        onClick={() => handleOpenEdit(balance)}
                        data-test-id={`btn-edit-balance-${balance.id}`}
                      >
                        <EditOutlinedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Delete">
                      <IconButton
                        size="small"
                        aria-label={`Delete balance ${balance.date}`}
                        onClick={() => setDeleteId(balance.id)}
                        data-test-id={`btn-delete-balance-${balance.id}`}
                      >
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
        </TableBody>
      </ScrollableTable>
      )}
      <TablePaginationBar
        count={sortedBalances.length}
        page={balancePage}
        pageSize={balancePageSize}
        onPageChange={handleBalancePageChange}
        onPageSizeChange={handleBalancePageSizeChange}
        testId="balances-pagination"
      />
        </>
      ) : null}

      <ResponsiveDialog open={open} onClose={handleCloseBalanceDialog} fullWidth maxWidth="sm">
        <DialogTitle>{editingId ? "Edit balance snapshot" : "Add balance snapshot"}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <FormControl fullWidth>
              <InputLabel id="balance-account-label">Account</InputLabel>
              <Select
                labelId="balance-account-label"
                label="Account"
                value={form.account_id}
                onChange={(event) => setForm((prev) => ({ ...prev, account_id: event.target.value }))}
                data-test-id="balance-account-select"
              >
                {capitalAccounts.map((account) => (
                  <MenuItem key={account.id} value={account.id}>
                    {account.parent_name
                      ? `${account.parent_name} / ${account.name}`
                      : account.name}{" "}
                    ({account.kind})
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <TextField
              label="Date"
              type="date"
              value={form.date}
              onChange={(event) => setForm((prev) => ({ ...prev, date: event.target.value }))}
              InputLabelProps={{ shrink: true }}
              data-test-id="balance-date-input"
            />
            <TextField
              label="Amount"
              value={form.amount}
              onChange={(event) => setForm((prev) => ({ ...prev, amount: event.target.value }))}
              helperText="Decimal value (dot or comma), e.g. 0.01010807"
              inputProps={{ inputMode: "decimal" }}
              data-test-id="balance-amount-input"
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCloseBalanceDialog}>Cancel</Button>
          <Button
            variant="contained"
            onClick={() => void handleSaveBalance()}
            disabled={!form.account_id || !isValidDecimalInput(form.amount)}
            data-test-id="btn-save-balance"
          >
            Save
          </Button>
        </DialogActions>
      </ResponsiveDialog>

      <ResponsiveDialog open={Boolean(deleteId)} onClose={() => setDeleteId(null)} fullWidth maxWidth="xs">
        <DialogTitle>Delete balance snapshot?</DialogTitle>
        <DialogContent>
          <Typography>
            Delete {balancePendingDelete?.date ?? ""} / {deleteAccountName ?? ""} (
            {formatMoney(balancePendingDelete?.amount)})?
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteId(null)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => void handleConfirmDelete()}
            data-test-id="btn-confirm-delete-balance"
          >
            Delete
          </Button>
        </DialogActions>
      </ResponsiveDialog>

      <ResponsiveDialog open={accountOpen} onClose={handleCloseAccountDialog} fullWidth maxWidth="sm">
        <DialogTitle>{editingAccountId ? "Edit account" : "New account"}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label="Name"
              value={accountForm.name}
              onChange={(event) => setAccountForm((prev) => ({ ...prev, name: event.target.value }))}
              data-test-id="account-name-input"
            />
            <FormControl fullWidth>
              <InputLabel id="account-kind-label">Kind</InputLabel>
              <Select
                labelId="account-kind-label"
                label="Kind"
                value={accountForm.kind}
                disabled={accountLocked}
                onChange={(event) =>
                  setAccountForm((prev) => ({
                    ...prev,
                    kind: event.target.value as AccountKind,
                    parent_id: "",
                  }))
                }
                data-test-id="account-kind-select"
              >
                {ACCOUNT_KINDS.map((kind) => (
                  <MenuItem key={kind} value={kind}>
                    {kind}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <FormControl fullWidth>
              <InputLabel id="account-parent-label">Parent</InputLabel>
              <Select
                labelId="account-parent-label"
                label="Parent"
                value={accountForm.parent_id}
                disabled={Boolean(editingAccount?.is_group)}
                onChange={(event) =>
                  setAccountForm((prev) => ({ ...prev, parent_id: event.target.value }))
                }
                data-test-id="account-parent-select"
              >
                <MenuItem value="">None (top-level / group)</MenuItem>
                {parentOptions.map((account) => (
                  <MenuItem key={account.id} value={account.id}>
                    {account.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <TextField
              label={accountForm.kind === "crypto" ? "Coin" : "Currency"}
              value={accountForm.currency}
              disabled={accountLocked}
              onChange={(event) =>
                setAccountForm((prev) => ({
                  ...prev,
                  currency: event.target.value.toUpperCase(),
                }))
              }
              helperText={
                accountForm.kind === "crypto"
                  ? "USDT needs no OKX pair; BTC/ETH/etc. use COIN-USDT prices"
                  : undefined
              }
              data-test-id="account-currency-input"
            />
            <TextField
              label="Haircut fraction"
              type="number"
              value={accountForm.haircut_pct}
              onChange={(event) =>
                setAccountForm((prev) => ({ ...prev, haircut_pct: Number(event.target.value) }))
              }
              helperText="0.35 = 35% Steam haircut"
              data-test-id="account-haircut-input"
            />
            <FormControlLabel
              control={
                <Switch
                  checked={accountForm.include_in_capital}
                  onChange={(event) =>
                    setAccountForm((prev) => ({
                      ...prev,
                      include_in_capital: event.target.checked,
                    }))
                  }
                  data-test-id="account-include-switch"
                />
              }
              label="Include in capital"
            />
            {FORMULA_KINDS.includes(accountForm.kind) ? (
              <TextField
                label="Formula"
                value={accountForm.formula}
                onChange={(event) =>
                  setAccountForm((prev) => ({ ...prev, formula: event.target.value }))
                }
                multiline
                minRows={2}
                placeholder={'БС(10%/365; DAYS($F29; "2024.02.13"); 0; -8000; 0)'}
                helperText="Excel-like: БС/FV, DAYS. $F29/ASOF = capital As of date. Uses formula instead of balance snapshots."
                data-test-id="account-formula-input"
              />
            ) : null}
            <TextField
              label="Note"
              value={accountForm.note}
              onChange={(event) => setAccountForm((prev) => ({ ...prev, note: event.target.value }))}
              multiline
              minRows={2}
              data-test-id="account-note-input"
            />
            <Typography variant="body2" color="text.secondary">
              Nesting is one level: bank → account, broker → account, cash → currency, crypto exchange →
              coin. Capital values leaf accounts only; a parent’s own balances/ops are ignored once it has
              children.
            </Typography>
            {accountLocked ? (
              <Typography variant="body2" color="text.secondary">
                Kind and {accountForm.kind === "crypto" ? "coin" : "currency"} are locked while this
                account has operations or snapshots.
              </Typography>
            ) : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCloseAccountDialog}>Cancel</Button>
          <Button
            variant="contained"
            onClick={() => void handleSaveAccount()}
            disabled={!accountForm.name.trim()}
            data-test-id="btn-save-account"
          >
            Save
          </Button>
        </DialogActions>
      </ResponsiveDialog>

      <ResponsiveDialog
        open={Boolean(deleteAccountId)}
        onClose={() => setDeleteAccountId(null)}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>Delete account?</DialogTitle>
        <DialogContent>
          <Typography>
            Delete {accountPendingDelete?.name ?? ""} ({accountPendingDelete?.kind ?? ""})?
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteAccountId(null)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => void handleConfirmDeleteAccount()}
            data-test-id="btn-confirm-delete-account"
          >
            Delete
          </Button>
        </DialogActions>
      </ResponsiveDialog>

      <ResponsiveDialog open={importOpen} onClose={handleCloseImport} fullWidth maxWidth="sm">
        <DialogTitle>Import Balance Snapshots CSV</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2">
              Upload a semicolon-delimited CSV with columns <strong>date;amount</strong>.
              Existing snapshots for the same date will be updated.
            </Typography>
            <Button
              size="small"
              startIcon={<DownloadIcon />}
              onClick={() => {
                fetch("/api/imports/balances/template")
                  .then((res) => res.blob())
                  .then((blob) => {
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = "balance_import_template.csv";
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                    URL.revokeObjectURL(url);
                  });
              }}
            >
              Download template CSV
            </Button>
            <FormControl fullWidth>
              <InputLabel id="import-account-label">Account</InputLabel>
              <Select
                labelId="import-account-label"
                label="Account"
                value={importSelectedAccountId}
                onChange={(event) => setImportSelectedAccountId(event.target.value)}
                data-test-id="import-account-select"
              >
                {capitalAccounts.map((account) => (
                  <MenuItem key={account.id} value={account.id}>
                    {account.parent_name
                      ? `${account.parent_name} / ${account.name}`
                      : account.name}{" "}
                    ({account.kind})
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <Box
              component="label"
              data-test-id="input-balance-import-file"
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                minHeight: 100,
                px: 2,
                textAlign: "center",
                border: "1px dashed",
                borderRadius: 1,
                borderColor: importFile ? "primary.main" : "divider",
                cursor: "pointer",
              }}
            >
              <input
                ref={fileInputRef}
                hidden
                type="file"
                accept=".csv,text/csv"
                onChange={handleImportFileChange}
              />
              <Typography variant="body2" color={importFile ? "text.primary" : "text.secondary"}>
                {importFile ? importFile.name : "Drop a CSV here, or click to choose a file"}
              </Typography>
            </Box>
            {importFileError ? (
              <Alert severity="warning" data-test-id="import-file-error">
                {importFileError}
              </Alert>
            ) : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCloseImport}>Cancel</Button>
          <Button
            variant="contained"
            onClick={() => void handleImport()}
            disabled={!importFile || !importSelectedAccountId}
          >
            Upload
          </Button>
        </DialogActions>
      </ResponsiveDialog>
    </Stack>
  );
};
