import { CssBaseline, ThemeProvider } from "@mui/material";
import { useEffect, useMemo } from "react";
import { useSelector } from "react-redux";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { BootGate } from "./app/BootGate";
import { AppLayout } from "./components/AppLayout";
import { CapitalPage } from "./pages/CapitalPage";
import { DashboardPage } from "./pages/DashboardPage";
import { EmptyBrokersPage } from "./pages/EmptyBrokersPage";
import { IncomePage } from "./pages/IncomePage";
import { OperationsPage } from "./pages/OperationsPage";
import { PortfolioPage } from "./pages/PortfolioPage";
import { HelpPage } from "./pages/HelpPage";
import { PricesFxPage } from "./pages/PricesFxPage";
import { SyncSettingsPage } from "./pages/SyncSettingsPage";
import { RootState } from "./store";
import { createAppTheme } from "./theme/theme";

const firstLeafBrokerId = (
  accounts: RootState["accounts"]["items"],
  selectedBrokerId: string | null,
): string | null => {
  const leaves = accounts
    .filter((account) => account.kind === "broker" && !account.is_group)
    .sort((a, b) => a.name.localeCompare(b.name));
  if (selectedBrokerId && leaves.some((account) => account.id === selectedBrokerId)) {
    return selectedBrokerId;
  }
  return leaves[0]?.id ?? null;
};

const BrokerSectionRedirect = ({ section }: { section: "operations" | "portfolio" | "income" }) => {
  const selectedBrokerId = useSelector((state: RootState) => state.ui.selectedBrokerId);
  const accounts = useSelector((state: RootState) => state.accounts.items);
  const brokerId = firstLeafBrokerId(accounts, selectedBrokerId);

  if (!brokerId) {
    return <EmptyBrokersPage />;
  }
  return <Navigate to={`/brokers/${brokerId}/${section}`} replace />;
};

const BrokersIndexRedirect = () => {
  const selectedBrokerId = useSelector((state: RootState) => state.ui.selectedBrokerId);
  const accounts = useSelector((state: RootState) => state.accounts.items);
  const brokerId = firstLeafBrokerId(accounts, selectedBrokerId);

  if (!brokerId) {
    return <EmptyBrokersPage />;
  }
  return <Navigate to={`/brokers/${brokerId}/portfolio`} replace />;
};

export const App = () => {
  const themeMode = useSelector((state: RootState) => state.ui.themeMode);
  const theme = useMemo(() => createAppTheme(themeMode), [themeMode]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme-mode", themeMode);
  }, [themeMode]);

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <BootGate>
      <BrowserRouter>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/brokers" element={<BrokersIndexRedirect />} />
            <Route path="/brokers/:brokerId/operations" element={<OperationsPage />} />
            <Route path="/brokers/:brokerId/portfolio" element={<PortfolioPage />} />
            <Route path="/brokers/:brokerId/income" element={<IncomePage />} />
            <Route path="/operations" element={<BrokerSectionRedirect section="operations" />} />
            <Route path="/portfolio" element={<BrokerSectionRedirect section="portfolio" />} />
            <Route path="/income" element={<BrokerSectionRedirect section="income" />} />
            <Route path="/capital" element={<Navigate to="/capital/components" replace />} />
            <Route path="/capital/:section" element={<CapitalPage />} />
            <Route path="/prices" element={<PricesFxPage />} />
            <Route path="/sync" element={<SyncSettingsPage />} />
            <Route path="/help" element={<HelpPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
      </BootGate>
    </ThemeProvider>
  );
};
