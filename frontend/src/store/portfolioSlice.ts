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
  positionsStatus: "idle" | "loading" | "succeeded" | "failed";
  detailStatus: "idle" | "loading" | "succeeded" | "failed";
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
  positionsStatus: "idle",
  detailStatus: "idle",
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
    clearPortfolioError: (state) => {
      state.error = null;
    },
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
      state.positionsStatus = "idle";
      state.detailStatus = "idle";
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchBrokerSummary.pending, (state) => {
        state.status = "loading";
        state.error = null;
      })
      .addCase(fetchBrokerSummary.fulfilled, (state, action) => {
        state.status = "succeeded";
        state.summary = action.payload;
      })
      .addCase(fetchBrokerSummary.rejected, (state, action) => {
        state.status = "failed";
        state.error = action.error.message ?? "Failed to load summary";
      })
      .addCase(fetchPositions.pending, (state) => {
        state.positionsStatus = "loading";
      })
      .addCase(fetchPositions.fulfilled, (state, action) => {
        state.positionsStatus = "succeeded";
        state.positions = action.payload;
      })
      .addCase(fetchPositions.rejected, (state, action) => {
        state.positionsStatus = "failed";
        state.error = action.error.message ?? "Failed to load positions";
      })
      .addCase(fetchOperationYears.fulfilled, (state, action) => {
        state.operationYears = action.payload;
      })
      .addCase(fetchIncome.pending, (state) => {
        state.detailStatus = "loading";
      })
      .addCase(fetchIncome.fulfilled, (state, action) => {
        state.detailStatus = "succeeded";
        state.income = action.payload;
        state.incomeGroup = action.meta.arg.group ?? "ticker";
        state.incomeYear = action.meta.arg.year ?? null;
      })
      .addCase(fetchIncome.rejected, (state, action) => {
        state.detailStatus = "failed";
        state.error = action.error.message ?? "Failed to load income";
      })
      .addCase(fetchRealized.pending, (state) => {
        state.detailStatus = "loading";
      })
      .addCase(fetchRealized.fulfilled, (state, action) => {
        state.detailStatus = "succeeded";
        state.realized = action.payload;
      })
      .addCase(fetchRealized.rejected, (state, action) => {
        state.detailStatus = "failed";
        state.error = action.error.message ?? "Failed to load realized trades";
      })
      .addCase(fetchBrokerHistory.pending, (state) => {
        state.historyStatus = "loading";
        state.error = null;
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

export const { clearPortfolio, clearPortfolioError } = portfolioSlice.actions;
export default portfolioSlice.reducer;
