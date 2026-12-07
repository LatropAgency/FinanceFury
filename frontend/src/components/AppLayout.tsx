import AccountBalanceWalletIcon from "@mui/icons-material/AccountBalanceWallet";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import DarkModeOutlinedIcon from "@mui/icons-material/DarkModeOutlined";
import LightModeOutlinedIcon from "@mui/icons-material/LightModeOutlined";
import SearchOutlinedIcon from "@mui/icons-material/SearchOutlined";
import TuneIcon from "@mui/icons-material/Tune";
import {
  AppBar,
  Badge,
  Box,
  Button,
  FormControl,
  IconButton,
  MenuItem,
  Select,
  SelectChangeEvent,
  Toolbar,
  Tooltip,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";

import { AsOfDateInput } from "./AsOfDateInput";
import { CommandPalette } from "./ui/CommandPalette";
import { HeaderLoadingBar } from "./HeaderLoadingBar";
import { AppDispatch, RootState } from "../store";
import { selectHeaderLoadingActive } from "../store/selectors/loadingSelectors";
import { fetchAccounts } from "../store/accountsSlice";
import { fetchFxAsOf } from "../store/pricesSlice";
import { setAsOf, setDisplayCurrency, setSelectedBrokerId, toggleThemeMode } from "../store/uiSlice";
import { PAGE_MAIN_PADDING } from "../theme/layoutTokens";

const mainNavItems = [
  { value: "dashboard", to: "/", label: "Dashboard", testId: "nav-dashboard" },
  { value: "brokers", to: "/brokers", label: "Brokers", testId: "nav-brokers" },
  { value: "capital", to: "/capital", label: "Capital", testId: "nav-capital" },
  { value: "prices", to: "/prices", label: "Prices & FX", testId: "nav-prices" },
  { value: "sync", to: "/sync", label: "Sync", testId: "nav-sync" },
  { value: "help", to: "/help", label: "Help", testId: "nav-help" },
] as const;

type MainNavValue = (typeof mainNavItems)[number]["value"];

// Estimated per-row height of the expanded mobile filter panel, used to keep
// headerBottomOffset in sync while the panel is open. Sized for the tallest
// row (the fullWidth As-of date input with its helper caption) so content can
// never be hidden under the AppBar; over-estimation only adds a little slack.
const MOBILE_FILTER_ROW_OFFSET = 52;
const MOBILE_FILTER_PANEL_PADDING = 16;

// Right-edge fade used as a scroll affordance on the mobile nav pill strip: pills
// dissolve into transparency while more items remain to the right (mirrors the
// edge-fade cue in ScrollableTable, but via mask so it costs no layout space).
const NAV_FADE_GRADIENT = "linear-gradient(to right, black calc(100% - 2rem), transparent)";
// Sub-pixel rounding tolerance for measuring remaining content to the right.
const NAV_SCROLL_EPSILON_PX = 1;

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
  const [searchParams, setSearchParams] = useSearchParams();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));

  // ── Global filter state (must be declared before sync effects) ──────
  const asOf = useSelector((state: RootState) => state.ui.asOf);
  const selectedBrokerId = useSelector((state: RootState) => state.ui.selectedBrokerId);
  const displayCurrency = useSelector((state: RootState) => state.ui.displayCurrency);
  const themeMode = useSelector((state: RootState) => state.ui.themeMode);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  // Collapsible filter area on mobile (F5): filters live behind a toggle so the
  // header chrome stays compact until the user opts in.
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  // Global Cmd+K / Ctrl+K shortcut to toggle the command palette
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // ── URL ↔ Redux bidirectional sync refs ──────────────────────────────
  // Prevents infinite dispatch↔URL loops by tracking who initiated the change.
  const urlToReduxRef = useRef(true);
  const reduxToUrlRef = useRef(false);

  // On mount, seed Redux from URL params (one-shot)
  useEffect(() => {
    const broker = searchParams.get("broker");
    const currency = searchParams.get("currency");
    const asOfParam = searchParams.get("asOf");
    if (broker) dispatch(setSelectedBrokerId(broker));
    if (currency) dispatch(setDisplayCurrency(currency as "USD" | "RUB"));
    if (asOfParam) dispatch(setAsOf(asOfParam));
    urlToReduxRef.current = false;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Push Redux state → URL whenever it changes (triggered by user actions)
  useEffect(() => {
    if (!urlToReduxRef.current) {
      reduxToUrlRef.current = true;
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("broker", selectedBrokerId ?? "");
        next.set("currency", displayCurrency);
        next.set("asOf", asOf);
        return next;
      });
      reduxToUrlRef.current = false;
    }
  }, [selectedBrokerId, displayCurrency, asOf]);

  // Listen for external URL changes (browser back/forward, manual edit)
  useEffect(() => {
    if (!reduxToUrlRef.current && urlToReduxRef.current === false) {
      const broker = searchParams.get("broker");
      const currency = searchParams.get("currency");
      const asOfParam = searchParams.get("asOf");
      let changed = false;
      if (broker !== null && broker !== selectedBrokerId) { dispatch(setSelectedBrokerId(broker)); changed = true; }
      if (currency !== null && currency !== displayCurrency) { dispatch(setDisplayCurrency(currency as "USD" | "RUB")); changed = true; }
      if (asOfParam !== null && asOfParam !== asOf) { dispatch(setAsOf(asOfParam)); changed = true; }
      if (changed) urlToReduxRef.current = true; // mark so the next Redux→URL effect skips
    }
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps
  const asOfRates = useSelector((state: RootState) => state.prices.asOfRates);
  const accounts = useSelector((state: RootState) => state.accounts.items);
  const accountsStatus = useSelector((state: RootState) => state.accounts.status);
  const headerLoadingActive = useSelector(selectHeaderLoadingActive);
  const instruments = useSelector((state: RootState) => state.prices.instruments);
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
    if (location.pathname === "/help") {
      return "help";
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
      // Nav strip row below the toolbar (taller pills at xs, plus padding).
      offset += 56;
      if (showHeaderFilters && mobileFiltersOpen) {
        const filterCount = Number(showAsOf) + Number(showCurrency) + Number(showBrokerSelect);
        offset += MOBILE_FILTER_ROW_OFFSET * filterCount + MOBILE_FILTER_PANEL_PADDING;
      }
    }
    return offset;
  }, [isMobile, showAsOf, showBrokerSelect, showCurrency, showHeaderFilters, mobileFiltersOpen]);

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

  const handleDisplayCurrencyToggle = () => {
    dispatch(setDisplayCurrency(displayCurrency === "USD" ? "RUB" : "USD"));
  };

  const handleBrokerChange = (_event: SelectChangeEvent<string>) => {
    const nextBrokerId = _event.target.value;
    if (!nextBrokerId) return;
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

  // ── Mobile nav strip scroll affordance ────────────────────────────────
  // The pill strip scrolls horizontally on narrow screens, but the scrollbar is
  // hidden — track whether more pills remain to the right so a mask fade can cue
  // that fact. The last pill stays fully visible once scrolled to the end (or when
  // there's no overflow at all), since the fade is only applied while scrollable.
  const navScrollRef = useRef<HTMLDivElement | null>(null);
  const [navCanScrollRight, setNavCanScrollRight] = useState(false);

  useEffect(() => {
    const el = navScrollRef.current;
    if (!el) return undefined;

    // Show the fade only while content remains to the right of the viewport.
    const updateFadeVisibility = () => {
      const remainingRight = el.scrollWidth - el.clientWidth - el.scrollLeft;
      setNavCanScrollRight(remainingRight > NAV_SCROLL_EPSILON_PX);
    };

    // Re-measure on scroll and container/content size changes (viewport or
    // breakpoint changes). The inner strip is observed because its width can
    // change without the scrolling container resizing.
    const handleResize = () => updateFadeVisibility();
    el.addEventListener("scroll", handleResize, { passive: true });

    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(el);
      const stripRoot = el.firstElementChild;
      if (stripRoot) resizeObserver.observe(stripRoot);
    }

    updateFadeVisibility();

    return () => {
      el.removeEventListener("scroll", handleResize);
      resizeObserver?.disconnect();
    };
  }, [isMobile]);

  // ── Mobile auto-hide header ────────────────────────────────────────────
  // On narrow screens the fixed header costs ~108px of viewport before any
  // content. Slide it off-screen while scrolling down and bring it back on an
  // upward scroll (iOS Safari's address-bar pattern) so charts/tables reclaim
  // the space. Never hides while the filter panel is open, never hides near
  // the top of a page, and resets to visible after navigation. Transform-only
  // (no layout reflow), so headerBottomOffset stays correct either way.
  const [headerHidden, setHeaderHidden] = useState(false);

  useEffect(() => {
    if (!isMobile) return undefined;

    let lastY = window.scrollY;
    const handleScroll = () => {
      const y = window.scrollY;
      const delta = y - lastY;
      lastY = y;
      // Filter controls must stay reachable — force the header back.
      if (showHeaderFilters && mobileFiltersOpen) {
        setHeaderHidden(false);
        return;
      }
      // Ignore finger micro-jitter and momentum settle frames.
      if (Math.abs(delta) < 8) return;
      // Keep the header anchored while at/near the top of a page.
      const canHide = y > 96;
      setHeaderHidden(delta > 0 && canHide);
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, [isMobile, showHeaderFilters, mobileFiltersOpen]);

  // Reveal the header after a route change so navigation always lands with it.
  useEffect(() => {
    setHeaderHidden(false);
  }, [location.pathname]);

  const mainNavTabs = (
    <Box
      aria-label="Main navigation"
      data-test-id="main-nav-tabs"
      sx={{
        display: "inline-flex",
        bgcolor: "var(--surface-chip)",
        borderRadius: 1.5,
        p: 0.5,
        gap: 0.5,
        border: "1px solid",
        borderColor: "divider",
        flexShrink: 0,
      }}
    >
      {mainNavItems.map((item) => (
        <Button
          key={item.value}
          component={NavLink}
          to={item.to}
          data-test-id={item.testId}
          sx={{
            minHeight: { xs: 44, md: 32 },
            px: 2,
            textTransform: "none",
            fontWeight: 500,
            fontSize: "0.8125rem",
            color: activeMainNav === item.value ? "var(--surface-active-text)" : "text.secondary",
            bgcolor: activeMainNav === item.value ? "var(--surface-active-bg)" : "transparent",
            borderRadius: 1,
            "&:hover": {
              bgcolor: activeMainNav === item.value ? "var(--surface-active-bg-hover)" : "var(--surface-chip-hover)",
            },
          }}
        >
          {item.label}
        </Button>
      ))}
    </Box>
  );

  const brokerSelect = (
    <Box sx={{ flexShrink: 0 }}>
      <FormControl
        size="small"
        sx={{
          minWidth: { xs: "auto", md: 200 },
          "& .MuiOutlinedInput-root": {
            height: { xs: 40, md: 30 },
            fontSize: "0.8125rem",
            fontWeight: 400,
            bgcolor: "var(--surface-chip)",
            borderRadius: 1.5,
            "&:hover": {
              bgcolor: "var(--surface-chip-hover)",
            },
          },
          "& .MuiOutlinedInput-notchedOutline": {
            borderColor: "transparent",
          },
          "&:hover .MuiOutlinedInput-notchedOutline": {
            borderColor: "transparent",
          },
        }}
      >
        <Select
          value={brokerSelectValue}
          onChange={handleBrokerChange}
          disabled={leafBrokers.length === 0}
          renderValue={(selected) => (
            <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span>
                {leafBrokers.find((broker) => broker.id === selected)?.name ?? "No broker accounts"}
              </span>
              <ArrowDownwardIcon sx={{ fontSize: 14, ml: 0.5 }} />
            </Box>
          )}
          data-test-id="broker-select"
        >
          {leafBrokers.map((broker) => (
            <MenuItem key={broker.id} value={broker.id}>
              {broker.name}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
    </Box>
  );

  const currencySelect = (
    <Box sx={{ flexShrink: 0 }}>
      <Button
        size="small"
        onClick={handleDisplayCurrencyToggle}
        endIcon={<ArrowDownwardIcon sx={{ fontSize: 14, ml: 0.5 }} />}
        sx={{
          height: { xs: 40, md: 30 },
          px: 1.5,
          justifyContent: "flex-start",
          textTransform: "none",
          fontSize: "0.8125rem",
          fontWeight: 400,
          color: "text.secondary",
          bgcolor: "var(--surface-chip)",
          border: "none",
          borderRadius: 1.5,
          "&:hover": {
            bgcolor: "var(--surface-chip-hover)",
          },
        }}
        data-test-id="display-currency-select"
      >
        {displayCurrency}
      </Button>
    </Box>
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
          // Auto-hide on mobile while scrolling down; transform-only so the
          // fixed header never reflows content underneath it.
          ...(isMobile && {
            transition: (theme) =>
              theme.transitions.create("transform", { duration: 240 }),
            willChange: "transform",
            "@media (prefers-reduced-motion: reduce)": {
              transition: "none",
            },
            transform: headerHidden ? "translateY(-100%)" : "none",
          }),
        }}
      >
        <Toolbar
          sx={{
            gap: 1.5,
            minHeight: { xs: 56, md: 64 },
            px: { xs: 1.5, md: 2 },
          }}
        >
          <AccountBalanceWalletIcon color="primary" />
          <Typography variant="h6" noWrap sx={{ mr: { md: 1 }, flexShrink: 0 }}>
            Capital
          </Typography>

          {!isMobile ? mainNavTabs : <Box sx={{ flexGrow: 1 }} />}

          {isMobile && showHeaderFilters ? (
            <Tooltip title={mobileFiltersOpen ? "Hide filters" : "Show filters"}>
              <IconButton
                onClick={() => setMobileFiltersOpen((open) => !open)}
                color="inherit"
                aria-label={mobileFiltersOpen ? "Hide header filters" : "Show header filters"}
                aria-expanded={mobileFiltersOpen}
                data-test-id="header-filters-toggle"
              >
                <Badge badgeContent={Number(showAsOf) + Number(showCurrency) + Number(showBrokerSelect) || undefined} color="primary">
                  <TuneIcon />
                </Badge>
              </IconButton>
            </Tooltip>
          ) : null}

          {!isMobile && showBrokerSelect ? brokerSelect : null}
          {!isMobile && showAsOf ? <AsOfDateInput value={asOf} onChange={handleAsOfChange} /> : null}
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

          <Tooltip title="Search (Cmd/Ctrl + K)">
            <IconButton
              onClick={() => setCommandPaletteOpen(true)}
              color="inherit"
              aria-label="Open search"
              data-test-id="search-toggle"
            >
              <SearchOutlinedIcon />
            </IconButton>
          </Tooltip>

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
            {/* Horizontally scrollable pill strip so long labels ("Prices & FX")
                never wrap onto a second line at narrow widths. */}
            <Box
              ref={navScrollRef}
              data-test-id="main-nav-scroll"
              sx={{
                overflowX: "auto",
                WebkitOverflowScrolling: "touch",
                scrollbarWidth: "none",
                "&::-webkit-scrollbar": { display: "none" },
                "& .MuiButton-root": { whiteSpace: "nowrap" },
                // Right-edge mask fade cue while more pills remain to the right;
                // omitted entirely otherwise so no pill is ever dissolved away.
                ...(navCanScrollRight && {
                  maskImage: NAV_FADE_GRADIENT,
                  WebkitMaskImage: NAV_FADE_GRADIENT,
                }),
              }}
            >
              <Box sx={{ minWidth: "fit-content" }}>{mainNavTabs}</Box>
            </Box>
          </Box>
        ) : null}

        {isMobile && showHeaderFilters && mobileFiltersOpen ? (
          <Box
            data-test-id="header-filters-panel"
            sx={{
              display: "flex",
              flexDirection: "column",
              gap: 0.75,
              px: 1.5,
              py: 1,
              borderTop: "1px solid",
              borderColor: "divider",
            }}
          >
            {showBrokerSelect ? brokerSelect : null}
            {showAsOf ? (
              <AsOfDateInput value={asOf} onChange={handleAsOfChange} fullWidth />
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
          p: PAGE_MAIN_PADDING,
          overflowX: "hidden",
        }}
      >
        <Box sx={{ height: headerBottomOffset }} aria-hidden />
        <Box sx={{ width: "100%", mx: "auto", minWidth: 0, maxWidth: { lg: 1280 } }}>
          <Outlet />
        </Box>
      </Box>

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        tickers={instruments.map((inst) => ({
          ticker: inst.ticker,
          name: inst.name ?? undefined,
        }))}
      />
    </Box>
  );
};
