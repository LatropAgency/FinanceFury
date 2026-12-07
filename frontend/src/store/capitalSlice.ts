import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";

import { api, Balance, CapitalHistoryPoint, CapitalSummary } from "../api/client";

export type CapitalHistoryParams = {
  dates?: string;
  currency?: string;
  from?: string;
  to?: string;
};

type CapitalState = {
  summary: CapitalSummary | null;
  history: Array<CapitalHistoryPoint>;
  historyParams: CapitalHistoryParams;
  balances: Array<Balance>;
  status: "idle" | "loading" | "succeeded" | "failed";
  historyStatus: "idle" | "loading" | "succeeded" | "failed";
  balancesStatus: "idle" | "loading" | "succeeded" | "failed";
  error: string | null;
};

const initialState: CapitalState = {
  summary: null,
  history: [],
  historyParams: { currency: "RUB" },
  balances: [],
  status: "idle",
  historyStatus: "idle",
  balancesStatus: "idle",
  error: null,
};

export const fetchCapitalSummary = createAsyncThunk(
  "capital/summary",
  async (payload: { asOf: string; currency?: string }) => {
    const { data } = await api.get<CapitalSummary>("/capital/summary", {
      params: { as_of: payload.asOf, currency: payload.currency },
    });
    return data;
  },
);

export const fetchCapitalHistory = createAsyncThunk(
  "capital/history",
  async (payload: CapitalHistoryParams = {}) => {
    const params: CapitalHistoryParams = {
      currency: payload.currency ?? "RUB",
      ...(payload.dates ? { dates: payload.dates } : {}),
      ...(payload.from ? { from: payload.from } : {}),
      ...(payload.to ? { to: payload.to } : {}),
    };
    const { data } = await api.get<Array<CapitalHistoryPoint>>("/capital/history", { params });
    return { data, params };
  },
);

export const fetchBalances = createAsyncThunk(
  "capital/balances",
  async (accountId?: string) => {
    const { data } = await api.get<Array<Balance>>("/balances", {
      params: accountId ? { account_id: accountId } : undefined,
    });
    return data;
  },
);

export const createBalance = createAsyncThunk(
  "capital/createBalance",
  async (payload: { account_id: string; date: string; amount: string }) => {
    const { data } = await api.post<Balance>("/balances", payload);
    return data;
  },
);

export const updateBalance = createAsyncThunk(
  "capital/updateBalance",
  async (payload: {
    id: string;
    account_id?: string;
    date?: string;
    amount?: string;
  }) => {
    const { id, ...body } = payload;
    const { data } = await api.patch<Balance>(`/balances/${id}`, body);
    return data;
  },
);

export const deleteBalance = createAsyncThunk("capital/deleteBalance", async (balanceId: string) => {
  await api.delete(`/balances/${balanceId}`);
  return balanceId;
});

export const importBalances = createAsyncThunk(
  "capital/importBalances",
  async (payload: { accountId: string; file: File }) => {
    const form = new FormData();
    form.append("account_id", payload.accountId);
    form.append("file", payload.file);
    const { data } = await api.post(`/imports/balances`, form, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    return data;
  },
);

export const exportBalances = createAsyncThunk(
  "capital/exportBalances",
  async (accountId?: string) => {
    const params = accountId ? { account_id: accountId } : undefined;
    const response = await api.get(`/balances/export`, {
      params,
      responseType: "blob",
    });
    return { blob: response.data, accountId };
  },
);

export const downloadExportBalances = (blob: Blob, accountId?: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = accountId ? "balances.csv" : "all_balances.csv";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
};

const capitalSlice = createSlice({
  name: "capital",
  initialState,
  reducers: {
    clearCapitalError: (state) => {
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchCapitalSummary.pending, (state) => {
        state.status = "loading";
        state.error = null;
      })
      .addCase(fetchCapitalSummary.fulfilled, (state, action) => {
        state.status = "succeeded";
        state.summary = action.payload;
      })
      .addCase(fetchCapitalSummary.rejected, (state, action) => {
        state.status = "failed";
        state.error = action.error.message ?? "Failed to load capital";
      })
      .addCase(fetchCapitalHistory.pending, (state) => {
        state.historyStatus = "loading";
        state.error = null;
      })
      .addCase(fetchCapitalHistory.fulfilled, (state, action) => {
        state.historyStatus = "succeeded";
        state.history = action.payload.data;
        state.historyParams = action.payload.params;
      })
      .addCase(fetchCapitalHistory.rejected, (state, action) => {
        state.historyStatus = "failed";
        state.error = action.error.message ?? "Failed to load capital history";
      })
      .addCase(fetchBalances.pending, (state) => {
        state.balancesStatus = "loading";
      })
      .addCase(fetchBalances.fulfilled, (state, action) => {
        state.balancesStatus = "succeeded";
        state.balances = action.payload;
      })
      .addCase(fetchBalances.rejected, (state, action) => {
        state.balancesStatus = "failed";
        state.error = action.error.message ?? "Failed to load balances";
      })
      .addCase(createBalance.fulfilled, (state, action) => {
        const withoutSame = state.balances.filter(
          (item) =>
            item.id !== action.payload.id &&
            !(item.account_id === action.payload.account_id && item.date === action.payload.date),
        );
        state.balances = [action.payload, ...withoutSame].sort((a, b) =>
          b.date.localeCompare(a.date),
        );
      })
      .addCase(updateBalance.fulfilled, (state, action) => {
        state.balances = state.balances
          .filter(
            (item) =>
              item.id === action.payload.id ||
              !(item.account_id === action.payload.account_id && item.date === action.payload.date),
          )
          .map((item) => (item.id === action.payload.id ? action.payload : item))
          .sort((a, b) => b.date.localeCompare(a.date));
      })
      .addCase(deleteBalance.fulfilled, (state, action) => {
        state.balances = state.balances.filter((item) => item.id !== action.payload);
      })
      .addCase(importBalances.fulfilled, (state) => {
        state.balancesStatus = "loading";
      })
      .addCase(importBalances.rejected, (state, action) => {
        state.error = action.error.message ?? "Failed to import balance snapshots";
      })
      .addCase(exportBalances.fulfilled, () => {
        // Export is handled by downloading blob, no state update needed
      });
  },
});

export const { clearCapitalError } = capitalSlice.actions;
export default capitalSlice.reducer;
