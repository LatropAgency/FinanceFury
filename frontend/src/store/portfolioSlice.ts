import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";

import {
  api,
  BrokerHistoryPoint,
  BrokerSummary,
  IncomeItem,
  Position,
  RealizedTrade,
} from "../api/client";

export type IncomeGroup = "ticker" | "month" | "year";

export type BrokerHistoryParams = {
  accountId: string;
  from?: string;
  to?: string;
  currency?: string;
};

type PortfolioState = {
  summary: BrokerSummary | null;
  positions: Array<Position>;
  income: Array<IncomeItem>;
  realized: Array<RealizedTrade>;
  history: Array<BrokerHistoryPoint>;
  historyParams: BrokerHistoryParams | null;
  incomeGroup: IncomeGroup;
  incomeYear: number | null;
  operationYears: Array<number>;
  status: "idle" | "loading" | "succeeded" | "failed";
  historyStatus: "idle" | "loading" | "succeeded" | "failed";
  error: string | null;
};

const initialState: PortfolioState = {
  summary: null,
  positions: [],
  income: [],
  realized: [],
  history: [],
  historyParams: null,
  incomeGroup: "ticker",
  incomeYear: null,
  operationYears: [],
  status: "idle",
  historyStatus: "idle",
  error: null,
};

export const fetchBrokerSummary = createAsyncThunk(
  "portfolio/summary",
  async (payload: { accountId: string; asOf: string; currency?: string }) => {
    const { data } = await api.get<BrokerSummary>(`/broker/${payload.accountId}/summary`, {
      params: { as_of: payload.asOf, currency: payload.currency },
    });
    return data;
  },
);

export const fetchPositions = createAsyncThunk(
  "portfolio/positions",
  async (payload: { accountId: string; asOf: string; currency?: string }) => {
    const { data } = await api.get<Array<Position>>(`/broker/${payload.accountId}/positions`, {
      params: { as_of: payload.asOf, currency: payload.currency },
    });
    return data;
  },
);

export const fetchOperationYears = createAsyncThunk(
  "portfolio/operationYears",
  async (payload: { accountId: string; asOf: string }) => {
    const { data } = await api.get<Array<number>>(`/broker/${payload.accountId}/operation-years`, {
      params: { as_of: payload.asOf },
    });
    return data;
  },
);

export const fetchIncome = createAsyncThunk(
  "portfolio/income",
  async (payload: {
    accountId: string;
    asOf: string;
    group?: IncomeGroup;
    year?: number | null;
    currency?: string;
  }) => {
    const { data } = await api.get<Array<IncomeItem>>(`/broker/${payload.accountId}/income`, {
      params: {
        as_of: payload.asOf,
        group: payload.group ?? "ticker",
        currency: payload.currency,
        ...(payload.year ? { year: payload.year } : {}),
      },
    });
    return data;
  },
);

export const fetchRealized = createAsyncThunk(
  "portfolio/realized",
  async (payload: { accountId: string; asOf: string; year?: number | null; currency?: string }) => {
    const { data } = await api.get<Array<RealizedTrade>>(`/broker/${payload.accountId}/realized`, {
      params: {
        as_of: payload.asOf,
        currency: payload.currency,
        ...(payload.year ? { year: payload.year } : {}),
      },
    });
    return data;
  },
);

export const fetchBrokerHistory = createAsyncThunk(
  "portfolio/history",
  async (payload: BrokerHistoryParams) => {
    const params = {
      ...(payload.from ? { from: payload.from } : {}),
      ...(payload.to ? { to: payload.to } : {}),
      ...(payload.currency ? { currency: payload.currency } : {}),
    };
    const { data } = await api.get<Array<BrokerHistoryPoint>>(
      `/broker/${payload.accountId}/history`,
      { params },
    );
    return { data, params: payload };
  },
);

const portfolioSlice = createSlice({
  name: "portfolio",
  initialState,
  reducers: {
    clearPortfolio: (state) => {
      state.summary = null;
      state.positions = [];
      state.income = [];
      state.realized = [];
      state.history = [];
      state.historyParams = null;
      state.incomeGroup = "ticker";
      state.incomeYear = null;
      state.operationYears = [];
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchBrokerSummary.pending, (state) => {
        state.status = "loading";
      })
      .addCase(fetchBrokerSummary.fulfilled, (state, action) => {
        state.status = "succeeded";
        state.summary = action.payload;
      })
      .addCase(fetchBrokerSummary.rejected, (state, action) => {
        state.status = "failed";
        state.error = action.error.message ?? "Failed to load summary";
      })
      .addCase(fetchPositions.fulfilled, (state, action) => {
        state.positions = action.payload;
      })
      .addCase(fetchOperationYears.fulfilled, (state, action) => {
        state.operationYears = action.payload;
      })
      .addCase(fetchIncome.fulfilled, (state, action) => {
        state.income = action.payload;
        state.incomeGroup = action.meta.arg.group ?? "ticker";
        state.incomeYear = action.meta.arg.year ?? null;
      })
      .addCase(fetchRealized.fulfilled, (state, action) => {
        state.realized = action.payload;
      })
      .addCase(fetchBrokerHistory.pending, (state) => {
        state.historyStatus = "loading";
      })
      .addCase(fetchBrokerHistory.fulfilled, (state, action) => {
        state.historyStatus = "succeeded";
        state.history = action.payload.data;
        state.historyParams = action.payload.params;
      })
      .addCase(fetchBrokerHistory.rejected, (state, action) => {
        state.historyStatus = "failed";
        state.error = action.error.message ?? "Failed to load history";
      });
  },
});

export const { clearPortfolio } = portfolioSlice.actions;
export default portfolioSlice.reducer;
