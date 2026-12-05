import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";

import { api, ImportBatch, Operation, OperationList, OperationType } from "../api/client";

type OperationsState = {
  items: Array<Operation>;
  total: number;
  status: "idle" | "loading" | "succeeded" | "failed";
  error: string | null;
  lastImport: ImportBatch | null;
  imports: Array<ImportBatch>;
  importsStatus: "idle" | "loading" | "succeeded" | "failed";
};

const initialState: OperationsState = {
  items: [],
  total: 0,
  status: "idle",
  error: null,
  lastImport: null,
  imports: [],
  importsStatus: "idle",
};

const OPERATION_FETCH_PAGE = 500;

export const fetchOperations = createAsyncThunk(
  "operations/fetch",
  async (params: {
    account_id?: string;
    type?: OperationType;
    currency?: string;
  }) => {
    const items: Array<Operation> = [];
    let page = 1;
    let total = 0;
    do {
      const { data } = await api.get<OperationList>("/operations", {
        params: { ...params, page, page_size: OPERATION_FETCH_PAGE },
      });
      total = data.meta.total;
      items.push(...data.items);
      if (data.items.length === 0) {
        break;
      }
      page += 1;
    } while (items.length < total);
    return {
      items,
      meta: { total, page: 1, page_size: items.length },
    };
  },
);

export const createOperation = createAsyncThunk(
  "operations/create",
  async (payload: Record<string, unknown>) => {
    const { data } = await api.post<Operation>("/operations", payload);
    return data;
  },
);

export const updateOperation = createAsyncThunk(
  "operations/update",
  async (payload: { id: string } & Record<string, unknown>) => {
    const { id, ...body } = payload;
    const { data } = await api.patch<Operation>(`/operations/${id}`, body);
    return data;
  },
);

export const deleteOperation = createAsyncThunk("operations/delete", async (operationId: string) => {
  await api.delete(`/operations/${operationId}`);
  return operationId;
});

export const fetchImports = createAsyncThunk(
  "operations/fetchImports",
  async (accountId: string) => {
    const { data } = await api.get<Array<ImportBatch>>("/imports", {
      params: { account_id: accountId },
    });
    return data;
  },
);

export const revertImport = createAsyncThunk("operations/revertImport", async (batchId: string) => {
  const { data } = await api.post<ImportBatch>(`/imports/${batchId}/revert`);
  return data;
});

export const importFinam = createAsyncThunk(
  "operations/importFinam",
  async (payload: { accountId: string; file: File }) => {
    const form = new FormData();
    form.append("account_id", payload.accountId);
    form.append("file", payload.file);
    const { data } = await api.post<ImportBatch>("/imports/finam", form, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    return data;
  },
);

const operationsSlice = createSlice({
  name: "operations",
  initialState,
  reducers: {
    clearLastImport: (state) => {
      state.lastImport = null;
    },
    clearOperationsError: (state) => {
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchOperations.pending, (state) => {
        state.status = "loading";
        state.error = null;
      })
      .addCase(fetchOperations.fulfilled, (state, action) => {
        state.status = "succeeded";
        state.items = action.payload.items;
        state.total = action.payload.meta.total;
      })
      .addCase(fetchOperations.rejected, (state, action) => {
        state.status = "failed";
        state.error = action.error.message ?? "Failed to load operations";
      })
      .addCase(createOperation.fulfilled, (state, action) => {
        state.items = [action.payload, ...state.items];
        state.total += 1;
      })
      .addCase(updateOperation.fulfilled, (state, action) => {
        state.items = state.items.map((item) => (item.id === action.payload.id ? action.payload : item));
      })
      .addCase(deleteOperation.fulfilled, (state, action) => {
        const next = state.items.filter((item) => item.id !== action.payload);
        state.total = Math.max(0, state.total - (state.items.length - next.length));
        state.items = next;
      })
      .addCase(updateOperation.rejected, (state, action) => {
        state.error = action.error.message ?? "Failed to update operation";
      })
      .addCase(deleteOperation.rejected, (state, action) => {
        state.error = action.error.message ?? "Failed to delete operation";
      })
      .addCase(importFinam.fulfilled, (state, action) => {
        state.lastImport = action.payload;
        state.imports = [
          action.payload,
          ...state.imports.filter((batch) => batch.id !== action.payload.id),
        ];
      })
      .addCase(fetchImports.pending, (state) => {
        state.importsStatus = "loading";
      })
      .addCase(fetchImports.fulfilled, (state, action) => {
        state.importsStatus = "succeeded";
        state.imports = action.payload;
      })
      .addCase(fetchImports.rejected, (state) => {
        state.importsStatus = "failed";
      })
      .addCase(revertImport.fulfilled, (state, action) => {
        state.imports = state.imports.map((batch) =>
          batch.id === action.payload.id ? action.payload : batch,
        );
        if (state.lastImport?.id === action.payload.id) {
          state.lastImport = action.payload;
        }
      });
  },
});

export const { clearLastImport, clearOperationsError } = operationsSlice.actions;
export default operationsSlice.reducer;
