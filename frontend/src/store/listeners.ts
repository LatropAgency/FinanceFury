import { createListenerMiddleware, isAnyOf } from "@reduxjs/toolkit";

import {
  createAccount,
  deleteAccount,
  fetchAccounts,
  updateAccount,
} from "./accountsSlice";
import {
  CapitalHistoryParams,
  createBalance,
  deleteBalance,
  fetchBalances,
  fetchCapitalHistory,
  fetchCapitalSummary,
  updateBalance,
} from "./capitalSlice";
import {
  createOperation,
  deleteOperation,
  fetchImports,
  fetchOperations,
  importFinam,
  revertImport,
  updateOperation,
} from "./operationsSlice";
import {
  BrokerHistoryParams,
  clearPortfolio,
  fetchBrokerHistory,
  fetchBrokerSummary,
  fetchIncome,
  fetchOperationYears,
  fetchPositions,
  fetchRealized,
} from "./portfolioSlice";
import {
  createFx,
  createPrice,
  deleteFx,
  deletePrice,
  fetchFx,
  fetchFxAsOf,
  fetchFxSummaries,
  fetchJobsStatus,
  fetchPrices,
  fetchPriceSummaries,
  syncFx,
  triggerFullBackfill,
  triggerFxBackfill,
  triggerInstrumentDetails,
  triggerMoexBackfill,
} from "./pricesSlice";
import { setSelectedBrokerId } from "./uiSlice";

const CAPITAL_BASE = "RUB";

type ListenerState = {
  ui: {
    asOf: string;
    selectedBrokerId: string | null;
  };
  capital: {
    historyParams: CapitalHistoryParams;
  };
  portfolio: {
    historyParams: BrokerHistoryParams | null;
    incomeGroup: "ticker" | "month" | "year";
    incomeYear: number | null;
  };
};

export const listenerMiddleware = createListenerMiddleware();

type ListenerApi = {
  getState: () => unknown;
  dispatch: (action: unknown) => Promise<unknown> | unknown;
};

const getListenerState = (api: ListenerApi): ListenerState => api.getState() as ListenerState;

const refreshCapitalViews = async (api: ListenerApi) => {
  const state = getListenerState(api);
  await Promise.all([
    api.dispatch(fetchAccounts({ asOf: state.ui.asOf, currency: CAPITAL_BASE })),
    api.dispatch(fetchBalances()),
    api.dispatch(fetchCapitalSummary({ asOf: state.ui.asOf, currency: CAPITAL_BASE })),
    api.dispatch(fetchCapitalHistory(state.capital.historyParams)),
  ]);
};

const refreshBrokerViews = async (api: ListenerApi, accountId: string) => {
  const state = getListenerState(api);
  const historyParams = state.portfolio.historyParams;
  await Promise.all([
    api.dispatch(fetchBrokerSummary({ accountId, asOf: state.ui.asOf })),
    api.dispatch(fetchPositions({ accountId, asOf: state.ui.asOf })),
    api.dispatch(fetchOperationYears({ accountId, asOf: state.ui.asOf })),
    api.dispatch(
      fetchIncome({
        accountId,
        asOf: state.ui.asOf,
        group: state.portfolio.incomeGroup,
        year: state.portfolio.incomeYear,
      }),
    ),
    api.dispatch(
      fetchRealized({
        accountId,
        asOf: state.ui.asOf,
        year: state.portfolio.incomeYear,
      }),
    ),
    api.dispatch(fetchOperations({ account_id: accountId })),
    api.dispatch(fetchImports(accountId)),
    api.dispatch(
      fetchBrokerHistory(
        historyParams?.accountId === accountId ? historyParams : { accountId },
      ),
    ),
  ]);
};

listenerMiddleware.startListening({
  matcher: isAnyOf(
    createAccount.fulfilled,
    updateAccount.fulfilled,
    deleteAccount.fulfilled,
    createBalance.fulfilled,
    updateBalance.fulfilled,
    deleteBalance.fulfilled,
  ),
  effect: async (action, api) => {
    const state = getListenerState(api);

    if (deleteAccount.fulfilled.match(action) && state.ui.selectedBrokerId === action.payload) {
      api.dispatch(setSelectedBrokerId(null));
      api.dispatch(clearPortfolio());
    }

    await refreshCapitalViews(api);

    const brokerId = getListenerState(api).ui.selectedBrokerId;
    if (brokerId) {
      await refreshBrokerViews(api, brokerId);
    }
  },
});

listenerMiddleware.startListening({
  matcher: isAnyOf(
    createOperation.fulfilled,
    updateOperation.fulfilled,
    deleteOperation.fulfilled,
    importFinam.fulfilled,
    revertImport.fulfilled,
  ),
  effect: async (_action, api) => {
    await refreshCapitalViews(api);
    const brokerId = getListenerState(api).ui.selectedBrokerId;
    if (brokerId) {
      await refreshBrokerViews(api, brokerId);
      return;
    }
    await api.dispatch(fetchOperations({}));
  },
});

listenerMiddleware.startListening({
  matcher: isAnyOf(
    createPrice.fulfilled,
    createFx.fulfilled,
    deletePrice.fulfilled,
    deleteFx.fulfilled,
    syncFx.fulfilled,
  ),
  effect: async (_action, api) => {
    const state = getListenerState(api);
    await Promise.all([
      api.dispatch(fetchPrices()),
      api.dispatch(fetchFx()),
      api.dispatch(fetchPriceSummaries()),
      api.dispatch(fetchFxSummaries()),
      api.dispatch(fetchFxAsOf({ date: state.ui.asOf, currencies: "USD,CNY" })),
      api.dispatch(fetchCapitalSummary({ asOf: state.ui.asOf, currency: CAPITAL_BASE })),
      api.dispatch(fetchCapitalHistory(state.capital.historyParams)),
    ]);
    const brokerId = state.ui.selectedBrokerId;
    if (brokerId) {
      await refreshBrokerViews(api, brokerId);
    }
  },
});

listenerMiddleware.startListening({
  matcher: isAnyOf(
    triggerFxBackfill.fulfilled,
    triggerMoexBackfill.fulfilled,
    triggerInstrumentDetails.fulfilled,
    triggerFullBackfill.fulfilled,
  ),
  effect: async (_action, api) => {
    await api.dispatch(fetchJobsStatus());
  },
});