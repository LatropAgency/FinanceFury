import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";

import { api } from "../api/client";

type SyncStatus = "idle" | "loading" | "authenticating" | "syncing" | "succeeded" | "failed";

type SyncState = {
  connected: boolean;
  user_id: string | null;
  last_sync_at: string | null;
  expires_at: string | null;
  status: SyncStatus;
  error: string | null;
  syncResult: { exported_count: number; imported_count: number } | null;
};

const initialState: SyncState = {
  connected: false,
  user_id: null,
  last_sync_at: null,
  expires_at: null,
  status: "idle",
  error: null,
  syncResult: null,
};

export const fetchSyncStatus = createAsyncThunk(
  "sync/fetchStatus",
  async () => {
    const { data } = await api.get("/sync/auth/status");
    return data;
  },
);

export const initiateAuth = createAsyncThunk(
  "sync/initiateAuth",
  async () => {
    const { data } = await api.get("/sync/auth/state");
    return data; // { auth_url, state_token }
  },
);

export const runSync = createAsyncThunk(
  "sync/run",
  async (strategy: "merge" | "overwrite" = "merge") => {
    const params = new URLSearchParams({ strategy });
    const { data } = await api.post(`/sync/sync/run?${params}`);
    return data; // { success, exported_count, imported_count, errors, message }
  },
);

const syncSlice = createSlice({
  name: "sync",
  initialState,
  reducers: {
    clearSyncError: (state) => {
      state.error = null;
      state.status = "idle";
    },
    resetSyncResult: (state) => {
      state.syncResult = null;
    },
  },
  extraReducers: (builder) => {
    builder
      // Fetch status
      .addCase(fetchSyncStatus.pending, (state) => {
        state.status = "loading";
      })
      .addCase(fetchSyncStatus.fulfilled, (state, action) => {
        state.connected = action.payload.connected;
        state.user_id = action.payload.user_id ?? null;
        state.last_sync_at = action.payload.last_sync_at ?? null;
        state.expires_at = action.payload.expires_at ?? null;
        state.status = "idle";
      })
      .addCase(fetchSyncStatus.rejected, (state) => {
        state.status = "failed";
        state.error = "Failed to fetch sync status";
      })
      // Initiate auth
      .addCase(initiateAuth.pending, (state) => {
        state.status = "authenticating";
        state.error = null;
      })
      .addCase(initiateAuth.fulfilled, (state) => {
        state.status = "idle";
      })
      .addCase(initiateAuth.rejected, (state, action) => {
        state.status = "failed";
        state.error = action.error?.message ?? "Failed to initiate auth";
      })
      // Run sync
      .addCase(runSync.pending, (state) => {
        state.status = "syncing";
        state.error = null;
        state.syncResult = null;
      })
      .addCase(runSync.fulfilled, (state, action) => {
        state.status = "idle";
        state.syncResult = {
          exported_count: action.payload.exported_count,
          imported_count: action.payload.imported_count,
        };
        if (!action.payload.success && action.payload.errors?.length) {
          state.error = action.payload.errors.join("; ");
        }
      })
      .addCase(runSync.rejected, (state, action) => {
        state.status = "failed";
        state.error = action.error?.message ?? "Sync failed";
      });
  },
});

export const { clearSyncError, resetSyncResult } = syncSlice.actions;
export default syncSlice.reducer;
