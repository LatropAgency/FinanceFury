import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";

import { Account, AccountKind, api } from "../api/client";

type AccountsState = {
  items: Array<Account>;
  status: "idle" | "loading" | "succeeded" | "failed";
  error: string | null;
};

const initialState: AccountsState = {
  items: [],
  status: "idle",
  error: null,
};

export const fetchAccounts = createAsyncThunk(
  "accounts/fetch",
  async (args?: { asOf?: string; currency?: string }) => {
    const params: Record<string, string> = {};
    if (args?.asOf) {
      params.as_of = args.asOf;
    }
    if (args?.currency) {
      params.currency = args.currency;
    }
    const { data } = await api.get<Array<Account>>("/accounts", { params });
    return data;
  },
);

export const createAccount = createAsyncThunk(
  "accounts/create",
  async (payload: {
    name: string;
    kind: AccountKind;
    currency: string;
    include_in_capital: boolean;
    haircut_pct: number;
    note?: string;
    formula?: string | null;
    parent_id?: string | null;
  }) => {
    const { data } = await api.post<Account>("/accounts", payload);
    return data;
  },
);

export const updateAccount = createAsyncThunk(
  "accounts/update",
  async (payload: {
    id: string;
    name?: string;
    kind?: AccountKind;
    currency?: string;
    include_in_capital?: boolean;
    haircut_pct?: number;
    note?: string | null;
    formula?: string | null;
    parent_id?: string | null;
  }) => {
    const { id, ...body } = payload;
    const { data } = await api.patch<Account>(`/accounts/${id}`, body);
    return data;
  },
);

export const deleteAccount = createAsyncThunk("accounts/delete", async (accountId: string) => {
  await api.delete(`/accounts/${accountId}`);
  return accountId;
});

const accountsSlice = createSlice({
  name: "accounts",
  initialState,
  reducers: {
    clearAccountsError: (state) => {
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchAccounts.pending, (state) => {
        state.status = "loading";
        state.error = null;
      })
      .addCase(fetchAccounts.fulfilled, (state, action) => {
        const previous = new Map(state.items.map((item) => [item.id, item]));
        state.status = "succeeded";
        state.items = action.payload.map((item) => {
          if (item.components_as_of) {
            return item;
          }
          const prior = previous.get(item.id);
          if (!prior?.components_as_of) {
            return item;
          }
          return {
            ...item,
            amount_native: prior.amount_native,
            amount_reporting: prior.amount_reporting,
            components_as_of: prior.components_as_of,
          };
        });
      })
      .addCase(fetchAccounts.rejected, (state, action) => {
        state.status = "failed";
        state.error = action.error.message ?? "Failed to load accounts";
      })
      .addCase(createAccount.fulfilled, (state, action) => {
        state.items.push(action.payload);
        state.items.sort((a, b) => a.name.localeCompare(b.name));
      })
      .addCase(updateAccount.fulfilled, (state, action) => {
        state.items = state.items
          .map((item) => {
            if (item.id !== action.payload.id) {
              return item;
            }
            if (action.payload.components_as_of) {
              return action.payload;
            }
            return {
              ...action.payload,
              amount_native: item.amount_native,
              amount_reporting: item.amount_reporting,
              components_as_of: item.components_as_of,
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name));
      })
      .addCase(deleteAccount.fulfilled, (state, action) => {
        state.items = state.items.filter((item) => item.id !== action.payload);
      });
  },
});

export const { clearAccountsError } = accountsSlice.actions;
export default accountsSlice.reducer;
