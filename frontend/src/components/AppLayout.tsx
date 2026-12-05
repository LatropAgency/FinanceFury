import AccountBalanceWalletIcon from "@mui/icons-material/AccountBalanceWallet";
import DarkModeOutlinedIcon from "@mui/icons-material/DarkModeOutlined";
import LightModeOutlinedIcon from "@mui/icons-material/LightModeOutlined";
import {
  AppBar,
  Box,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  SelectChangeEvent,
  Tab,
  Tabs,
  TextField,
  Toolbar,
  Tooltip,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useEffect, useMemo } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";

import { HeaderLoadingBar } from "./HeaderLoadingBar";
import { AppDispatch, RootState } from "../store";
import { selectHeaderLoadingActive } from "../store/selectors/loadingSelectors";
import { fetchAccounts } from "../store/accountsSlice";
import { fetchFxAsOf } from "../store/pricesSlice";
import { setAsOf, setDisplayCurrency, setSelectedBrokerId, toggleThemeMode } from "../store/uiSlice";
import { DisplayCurrency } from "../utils/currency";

const mainNavItems = [
  { value: "dashboard", to: "/", label: "Dashboard", testId: "nav-dashboard" },
  { value: "brokers", to: "/brokers", label: "Brokers", testId: "nav-brokers" },
  { value: "capital", to: "/capital", label: "Capital", testId: "nav-capital" },
  { value: "prices", to: "/prices", label: "Prices & FX", testId: "nav-prices" },
] as const;

type MainNavValue = (typeof mainNavItems)[number]["value"];

const parseBrokerRoute = (
  pathname: string,
): { brokerId: string; segment: string } | null => {
  const match = pathname.match(/^\/brokers\/([^/]+)\/(operations|portfolio|income)\/?$/);
  if (!match) {
    return null;
  }
  return { brokerId: match[1], segment: match[2] };
};

export const AppLayout = () => {
  const dispatch = useDispatch<AppDispatch>();
  const location = useLocation();
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const asOf = useSelector((state: RootState) => state.ui.asOf);
  const selectedBrokerId = useSelector((state: RootState) => state.ui.selectedBrokerId);
  const themeMode = useSelector((state: RootState) => state.ui.themeMode);
  const displayCurrency = useSelector((state: RootState) => state.ui.displayCurrency);
  const asOfRates = useSelector((state: RootState) => state.prices.asOfRates);
  const accounts = useSelector((state: RootState) => state.accounts.items);
  const accountsStatus = useSelector((state: RootState) => state.accounts.status);
  const headerLoadingActive = useSelector(selectHeaderLoadingActive);
  const leafBrokers = useMemo(
    () =>
      accounts
        .filter((account) => account.kind === "broker" && !account.is_group)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [accounts],
  );

  const activeBrokerRoute = useMemo(
    () => parseBrokerRoute(location.pathname),
    [location.pathname],
  );
  const brokersSectionActive = Boolean(activeBrokerRoute) || location.pathname.startsWith("/brokers");
  const onCapital = location.pathname.startsWith("/capital");
  const showAsOf =
    location.pathname === "/" ||
    onCapital ||
    Boolean(activeBrokerRoute && ["portfolio", "income"].includes(activeBrokerRoute.segment));
  const showCurrency =
    location.pathname === "/" || onCapital || Boolean(activeBrokerRoute);
  const showBrokerSelect = brokersSectionActive;
  const showHeaderFilters = showAsOf || showCurrency || showBrokerSelect;

  const activeMainNav: MainNavValue | false = (() => {
    if (onCapital) {
      return "capital";
    }
    if (brokersSectionActive) {
      return "brokers";
    }
    if (location.pathname === "/prices") {
      return "prices";
    }
    if (location.pathname === "/") {
      return "dashboard";
    }
    return false;
  })();

  const selectedBrokerExists = selectedBrokerId
    ? leafBrokers.some((broker) => broker.id === selectedBrokerId)
    : false;
  const brokerSelectValue = selectedBrokerExists
    ? (selectedBrokerId ?? "")
    : leafBrokers[0]?.id ?? "";

  const headerBottomOffset = useMemo(() => {
    let offset = isMobile ? 56 : 64;
    if (isMobile) {
      offset += 48;
    }
    if (isMobile && showHeaderFilters) {
      const filterCount = Number(showAsOf) + Number(showCurrency) + Number(showBrokerSelect);
      offset += filterCount > 2 ? 120 : filterCount > 0 ? 64 : 0;
    }
    return offset;
  }, [isMobile, showAsOf, showBrokerSelect, showCurrency, showHeaderFilters]);

  useEffect(() => {
    void dispatch(fetchAccounts());
  }, [dispatch]);

  useEffect(() => {
    if (!showCurrency && !showAsOf) {
      return;
    }
    void dispatch(fetchFxAsOf({ date: asOf, currencies: "USD,CNY" }));
  }, [asOf, dispatch, showAsOf, showCurrency]);

  useEffect(() => {
    if (accountsStatus === "idle" || accountsStatus === "loading") {
      return;
    }
    if (leafBrokers.length === 0) {
      if (selectedBrokerId !== null) {
        dispatch(setSelectedBrokerId(null));
      }
      return;
    }
    const routeBrokerId = activeBrokerRoute?.brokerId;
    if (routeBrokerId && leafBrokers.some((broker) => broker.id === routeBrokerId)) {
      if (routeBrokerId !== selectedBrokerId) {
        dispatch(setSelectedBrokerId(routeBrokerId));
      }
      return;
    }
    if (!selectedBrokerExists) {
      dispatch(setSelectedBrokerId(leafBrokers[0].id));
    }
  }, [
    accountsStatus,
    activeBrokerRoute,
    dispatch,
    leafBrokers,
    selectedBrokerExists,
    selectedBrokerId,
  ]);

  const handleAsOfChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    dispatch(setAsOf(event.target.value));
  };

  const handleDisplayCurrencyChange = (event: SelectChangeEvent) => {
    dispatch(setDisplayCurrency(event.target.value as DisplayCurrency));
  };

  const handleBrokerChange = (event: SelectChangeEvent) => {
    const nextBrokerId = event.target.value;
    if (!nextBrokerId) {
      return;
    }
    dispatch(setSelectedBrokerId(nextBrokerId));
    const segment = activeBrokerRoute?.segment ?? "portfolio";
    navigate(`/brokers/${nextBrokerId}/${segment}`);
  };

  const handleThemeToggle = () => {
    dispatch(toggleThemeMode());
  };

  const usdRate = asOfRates.USD;
  const rateHint =
    usdRate != null
      ? `USD ${usdRate.toLocaleString("ru-RU", { maximumFractionDigits: 4 })} ₽`
      : "USD rate unavailable";

  const mainNavTabs = (
    <Tabs
      value={activeMainNav}
      variant="scrollable"
      scrollButtons="auto"
      allowScrollButtonsMobile
      aria-label="Main navigation"
      data-test-id="main-nav-tabs"
      sx={{
        minHeight: { xs: 48, md: 64 },
        flexGrow: 1,
        minWidth: 0,
        "& .MuiTabs-flexContainer": { gap: { md: 0.5 } },
      }}
    >
      {mainNavItems.map((item) => (
        <Tab
          key={item.value}
          label={item.label}
          value={item.value}
          component={NavLink}
          to={item.to}
          data-test-id={item.testId}
          sx={{
            minHeight: { xs: 48, md: 64 },
            py: 0,
            px: { xs: 1.5, md: 2 },
            textTransform: "none",
            fontWeight: 600,
          }}
        />
      ))}
    </Tabs>
  );

  const brokerSelect = (
    <FormControl
      size="small"
      sx={{ minWidth: { xs: 0, md: 200 }, width: { xs: "100%", md: "auto" } }}
      disabled={leafBrokers.length === 0}
    >
      <InputLabel id="broker-label">Broker</InputLabel>
      <Select
        labelId="broker-label"
        label="Broker"
        value={brokerSelectValue}
        onChange={handleBrokerChange}
        displayEmpty
        renderValue={(value) => {
          if (!value || leafBrokers.length === 0) {
            return "No broker accounts";
          }
          return leafBrokers.find((broker) => broker.id === value)?.name ?? "No broker accounts";
        }}
        data-test-id="broker-select"
      >
        {leafBrokers.length === 0 ? (
          <MenuItem value="" disabled>
            No broker accounts
          </MenuItem>
        ) : (
          leafBrokers.map((broker) => (
            <MenuItem key={broker.id} value={broker.id} data-test-id={`broker-option-${broker.id}`}>
              {broker.name}
            </MenuItem>
          ))
        )}
      </Select>
    </FormControl>
  );

  const currencySelect = (
    <FormControl size="small" sx={{ minWidth: { xs: 0, md: 110 }, width: { xs: "100%", md: "auto" } }}>
      <InputLabel id="currency-label">Currency</InputLabel>
      <Select
        labelId="currency-label"
        label="Currency"
        value={displayCurrency}
        onChange={handleDisplayCurrencyChange}
        data-test-id="display-currency-select"
      >
        <MenuItem value="USD">USD</MenuItem>
        <MenuItem value="RUB">RUB</MenuItem>
      </Select>
    </FormControl>
  );

  return (
    <Box sx={{ display: "flex", flexDirection: "column", minHeight: "100vh" }}>
      <HeaderLoadingBar active={headerLoadingActive} />
      <AppBar
        position="fixed"
        color="inherit"
        elevation={0}
        sx={{
          zIndex: (appTheme) => appTheme.zIndex.appBar,
          borderBottom: "1px solid",
          borderColor: "divider",
          bgcolor: "background.paper",
        }}
      >
        <Toolbar
          sx={{
            gap: 1,
            minHeight: { xs: 56, md: 64 },
            px: { xs: 1.5, md: 2 },
          }}
        >
          <AccountBalanceWalletIcon color="primary" />
          <Typography variant="h6" noWrap sx={{ mr: { md: 1 }, flexShrink: 0 }}>
            Capital
          </Typography>

          {!isMobile ? mainNavTabs : <Box sx={{ flexGrow: 1 }} />}

          {!isMobile && showBrokerSelect ? brokerSelect : null}
          {!isMobile && showAsOf ? (
            <TextField
              label="As of"
              type="date"
              size="small"
              value={asOf}
              onChange={handleAsOfChange}
              InputLabelProps={{ shrink: true }}
              sx={{ width: 160 }}
              data-test-id="asof-input"
            />
          ) : null}
          {!isMobile && showCurrency ? (
            <>
              {currencySelect}
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: { xs: "none", lg: "block" }, minWidth: 110 }}
              >
                {rateHint}
              </Typography>
            </>
          ) : null}

          <Tooltip title={themeMode === "light" ? "Switch to dark theme" : "Switch to light theme"}>
            <IconButton
              onClick={handleThemeToggle}
              color="inherit"
              aria-label={themeMode === "light" ? "Switch to dark theme" : "Switch to light theme"}
              data-test-id="theme-toggle"
            >
              {themeMode === "light" ? <DarkModeOutlinedIcon /> : <LightModeOutlinedIcon />}
            </IconButton>
          </Tooltip>
        </Toolbar>

        {isMobile ? (
          <Box sx={{ borderTop: "1px solid", borderColor: "divider", px: 0.5 }}>
            {mainNavTabs}
          </Box>
        ) : null}

        {isMobile && showHeaderFilters ? (
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: {
                xs: "1fr",
                sm: showBrokerSelect && showAsOf && showCurrency ? "1fr 1fr" : "1fr 1fr",
              },
              gap: 1.25,
              px: 1.5,
              pb: 1.25,
            }}
          >
            {showBrokerSelect ? brokerSelect : null}
            {showAsOf ? (
              <TextField
                label="As of"
                type="date"
                size="small"
                fullWidth
                value={asOf}
                onChange={handleAsOfChange}
                InputLabelProps={{ shrink: true }}
                data-test-id="asof-input"
              />
            ) : null}
            {showCurrency ? currencySelect : null}
          </Box>
        ) : null}
      </AppBar>

      <Box
        component="main"
        sx={{
          flexGrow: 1,
          width: "100%",
          minWidth: 0,
          p: { xs: 1.5, sm: 2, md: 3 },
          overflowX: "hidden",
        }}
      >
        <Box sx={{ height: headerBottomOffset }} aria-hidden />
        <Box sx={{ width: "100%", minWidth: 0, maxWidth: "100%" }}>
          <Outlet />
        </Box>
      </Box>
    </Box>
  );
};
