import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";

import {
  api,
  FxCurrencySummary,
  FxRate,
  Instrument,
  JobStatus,
  JobsStatus,
  Price,
  PriceTickerSummary,
} from "../api/client";
import { FxRateMap } from "../utils/currency";

export type FxAsOfResponse = {
  date: string;
  rates: Record<string, string>;
  sources: Record<string, string>;
};

type PricesState = {
  prices: Array<Price>;
  fx: Array<FxRate>;
  priceSummaries: Array<PriceTickerSummary>;
  fxSummaries: Array<FxCurrencySummary>;
  seriesPrices: Array<Price>;
  seriesFx: Array<FxRate>;
  instruments: Array<Instrument>;
  asOfRates: FxRateMap;
  asOfRateDate: string | null;
  asOfSources: Record<string, string>;
  jobs: JobsStatus | null;
  status: "idle" | "loading" | "succeeded" | "failed";
  seriesStatus: "idle" | "loading" | "succeeded" | "failed";
  syncMessage: string | null;
  error: string | null;
};

const initialState: PricesState = {
  prices: [],
  fx: [],
  priceSummaries: [],
  fxSummaries: [],
  seriesPrices: [],
  seriesFx: [],
  instruments: [],
  asOfRates: { RUB: 1 },
  asOfRateDate: null,
  asOfSources: { RUB: "identity" },
  jobs: null,
  status: "idle",
  seriesStatus: "idle",
  syncMessage: null,
  error: null,
};

export const fetchPrices = createAsyncThunk(
  "prices/fetch",
  async (payload?: { ticker?: string; limit?: number }) => {
    const { data } = await api.get<Array<Price>>("/prices", {
      params: {
        ticker: payload?.ticker,
        limit: payload?.limit ?? (payload?.ticker ? 10000 : 500),
      },
    });
    return data;
  },
);

export const fetchPriceSummaries = createAsyncThunk("prices/summaries", async () => {
  const { data } = await api.get<Array<PriceTickerSummary>>("/prices/summary");
  return data;
});

export const fetchPriceSeries = createAsyncThunk(
  "prices/series",
  async (payload: { ticker: string }) => {
    const { data } = await api.get<Array<Price>>("/prices", {
      params: { ticker: payload.ticker, limit: 20000 },
    });
    return data;
  },
);

export const fetchFx = createAsyncThunk(
  "prices/fx",
  async (payload?: { currency?: string }) => {
    const { data } = await api.get<Array<FxRate>>("/fx", {
      params: { currency: payload?.currency },
    });
    return data;
  },
);

export const fetchFxSummaries = createAsyncThunk("prices/fxSummaries", async () => {
  const { data } = await api.get<Array<FxCurrencySummary>>("/fx/summary");
  return data;
});

export const fetchFxSeries = createAsyncThunk(
  "prices/fxSeries",
  async (payload: { currency: string }) => {
    const { data } = await api.get<Array<FxRate>>("/fx", {
      params: { currency: payload.currency },
    });
    return data;
  },
);

export const fetchFxAsOf = createAsyncThunk(
  "prices/fxAsOf",
  async (payload: { date: string; currencies?: string }) => {
    const { data } = await api.get<FxAsOfResponse>("/fx/as-of", {
      params: {
        date: payload.date,
        currencies: payload.currencies ?? "USD,CNY",
      },
    });
    return data;
  },
);

export const fetchInstruments = createAsyncThunk("prices/instruments", async () => {
  const { data } = await api.get<Array<Instrument>>("/instruments");
  return data;
});

export const fetchJobsStatus = createAsyncThunk("prices/jobsStatus", async () => {
  const { data } = await api.get<JobsStatus>("/jobs/status");
  return data;
});

export const createPrice = createAsyncThunk(
  "prices/create",
  async (payload: { ticker: string; date: string; price: number }) => {
    const { data } = await api.post<Price>("/prices", {
      ...payload,
      source: "manual",
    });
    return data;
  },
);

export const createFx = createAsyncThunk(
  "prices/createFx",
  async (payload: { currency: string; date: string; rub_per_unit: number }) => {
    const { data } = await api.post<FxRate>("/fx", {
      ...payload,
      source: "manual",
    });
    return data;
  },
);

export const deletePrice = createAsyncThunk("prices/deletePrice", async (priceId: string) => {
  await api.delete(`/prices/${priceId}`);
  return priceId;
});

export const deleteFx = createAsyncThunk("prices/deleteFx", async (fxId: string) => {
  await api.delete(`/fx/${fxId}`);
  return fxId;
});

export const syncFx = createAsyncThunk(
  "prices/syncFx",
  async (payload: { from: string; to: string; currencies?: string }) => {
    const { data } = await api.post<{ upserted: number; skipped: number; failed: number }>(
      "/fx/sync",
      null,
      { params: payload },
    );
    return data;
  },
);

export const syncOkx = createAsyncThunk(
  "prices/syncOkx",
  async (payload: { from?: string; to?: string; coins?: string }) => {
    const { data } = await api.post<{
      tickers: number;
      upserted: number;
      skipped: number;
      failed: number;
      errors: Array<string>;
    }>("/prices/okx/sync", null, { params: payload });
    return data;
  },
);

export const triggerFxBackfill = createAsyncThunk("prices/triggerFxBackfill", async () => {
  const { data } = await api.post<JobStatus>("/jobs/backfill/fx");
  return data;
});

export const triggerMoexBackfill = createAsyncThunk("prices/triggerMoexBackfill", async () => {
  const { data } = await api.post<JobStatus>("/jobs/backfill/prices");
  return data;
});

export const triggerOkxBackfill = createAsyncThunk("prices/triggerOkxBackfill", async () => {
  const { data } = await api.post<JobStatus>("/jobs/backfill/okx");
  return data;
});

export const triggerInstrumentDetails = createAsyncThunk(
  "prices/triggerInstrumentDetails",
  async () => {
    const { data } = await api.post<JobStatus>("/jobs/backfill/instruments");
    return data;
  },
);

export const triggerFullBackfill = createAsyncThunk("prices/triggerFullBackfill", async () => {
  const { data } = await api.post<JobStatus>("/jobs/backfill/all");
  return data;
});

export const stopJob = createAsyncThunk("prices/stopJob", async (name: string) => {
  const { data } = await api.post<JobStatus>(`/jobs/${name}/stop`);
  return data;
});

export const restartJob = createAsyncThunk("prices/restartJob", async (name: string) => {
  const { data } = await api.post<JobStatus>(`/jobs/${name}/restart`);
  return data;
});

const upsertJob = (jobs: JobsStatus | null, job: JobStatus): void => {
  if (!jobs) {
    return;
  }
  const index = jobs.jobs.findIndex((row) => row.name === job.name);
  if (index === -1) {
    jobs.jobs.push(job);
    return;
  }
  jobs.jobs[index] = job;
};

const pricesSlice = createSlice({
  name: "prices",
  initialState,
  reducers: {
    clearSyncMessage: (state) => {
      state.syncMessage = null;
    },
    clearSeries: (state) => {
      state.seriesPrices = [];
      state.seriesFx = [];
      state.seriesStatus = "idle";
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchPrices.fulfilled, (state, action) => {
        state.prices = action.payload;
        state.status = "succeeded";
      })
      .addCase(fetchPriceSummaries.fulfilled, (state, action) => {
        state.priceSummaries = action.payload;
      })
      .addCase(fetchPriceSeries.pending, (state) => {
        // Keep existing points visible while refetching — only flash loading on first open.
        if (state.seriesPrices.length === 0) {
          state.seriesStatus = "loading";
        }
      })
      .addCase(fetchPriceSeries.fulfilled, (state, action) => {
        state.seriesPrices = action.payload;
        state.seriesStatus = "succeeded";
      })
      .addCase(fetchPriceSeries.rejected, (state, action) => {
        state.seriesStatus = "failed";
        state.error = action.error.message ?? "Failed to load price series";
      })
      .addCase(fetchFx.fulfilled, (state, action) => {
        state.fx = action.payload;
      })
      .addCase(fetchFxSummaries.fulfilled, (state, action) => {
        state.fxSummaries = action.payload;
      })
      .addCase(fetchFxSeries.pending, (state) => {
        if (state.seriesFx.length === 0) {
          state.seriesStatus = "loading";
        }
      })
      .addCase(fetchFxSeries.fulfilled, (state, action) => {
        state.seriesFx = action.payload;
        state.seriesStatus = "succeeded";
      })
      .addCase(fetchFxSeries.rejected, (state, action) => {
        state.seriesStatus = "failed";
        state.error = action.error.message ?? "Failed to load FX series";
      })
      .addCase(fetchFxAsOf.fulfilled, (state, action) => {
        const rates: FxRateMap = { RUB: 1 };
        Object.entries(action.payload.rates).forEach(([code, value]) => {
          rates[code.toUpperCase()] = Number(value);
        });
        state.asOfRates = rates;
        state.asOfRateDate = action.payload.date;
        state.asOfSources = action.payload.sources;
      })
      .addCase(fetchFxAsOf.rejected, (state, action) => {
        state.error = action.error.message ?? "Failed to load FX rates";
      })
      .addCase(fetchInstruments.fulfilled, (state, action) => {
        state.instruments = action.payload;
      })
      .addCase(fetchJobsStatus.fulfilled, (state, action) => {
        state.jobs = action.payload;
      })
      .addCase(createPrice.fulfilled, (state, action) => {
        state.prices = [action.payload, ...state.prices.filter((p) => p.id !== action.payload.id)];
        state.seriesPrices = [
          action.payload,
          ...state.seriesPrices.filter((p) => p.id !== action.payload.id),
        ];
      })
      .addCase(createFx.fulfilled, (state, action) => {
        state.fx = [action.payload, ...state.fx.filter((f) => f.id !== action.payload.id)];
        state.seriesFx = [
          action.payload,
          ...state.seriesFx.filter((f) => f.id !== action.payload.id),
        ];
      })
      .addCase(deletePrice.fulfilled, (state, action) => {
        state.prices = state.prices.filter((row) => row.id !== action.payload);
        state.seriesPrices = state.seriesPrices.filter((row) => row.id !== action.payload);
      })
      .addCase(deleteFx.fulfilled, (state, action) => {
        state.fx = state.fx.filter((row) => row.id !== action.payload);
        state.seriesFx = state.seriesFx.filter((row) => row.id !== action.payload);
      })
      .addCase(deletePrice.rejected, (state, action) => {
        state.error = action.error.message ?? "Failed to delete price";
      })
      .addCase(deleteFx.rejected, (state, action) => {
        state.error = action.error.message ?? "Failed to delete FX rate";
      })
      .addCase(syncFx.fulfilled, (state, action) => {
        state.syncMessage = `Synced: ${action.payload.upserted} upserted, ${action.payload.skipped} skipped, ${action.payload.failed} failed`;
      })
      .addCase(syncFx.rejected, (state, action) => {
        state.error = action.error.message ?? "FX sync failed";
      })
      .addCase(syncOkx.fulfilled, (state, action) => {
        state.syncMessage = `OKX: ${action.payload.tickers} pairs, ${action.payload.upserted} upserted, ${action.payload.skipped} skipped, ${action.payload.failed} failed`;
      })
      .addCase(syncOkx.rejected, (state, action) => {
        state.error = action.error.message ?? "OKX sync failed";
      })
      .addCase(triggerFxBackfill.fulfilled, (state, action) => {
        state.syncMessage = action.payload.message ?? "FX backfill started";
      })
      .addCase(triggerMoexBackfill.fulfilled, (state, action) => {
        state.syncMessage = action.payload.message ?? "MOEX backfill started";
      })
      .addCase(triggerOkxBackfill.fulfilled, (state, action) => {
        state.syncMessage = action.payload.message ?? "OKX backfill started";
      })
      .addCase(triggerInstrumentDetails.fulfilled, (state, action) => {
        state.syncMessage = action.payload.message ?? "Instrument details sync started";
      })
      .addCase(triggerFullBackfill.fulfilled, (state, action) => {
        state.syncMessage = action.payload.message ?? "Full backfill started";
      })
      .addCase(triggerFxBackfill.rejected, (state, action) => {
        state.error = action.error.message ?? "Failed to start FX backfill";
      })
      .addCase(triggerMoexBackfill.rejected, (state, action) => {
        state.error = action.error.message ?? "Failed to start MOEX backfill";
      })
      .addCase(triggerOkxBackfill.rejected, (state, action) => {
        state.error = action.error.message ?? "Failed to start OKX backfill";
      })
      .addCase(triggerInstrumentDetails.rejected, (state, action) => {
        state.error = action.error.message ?? "Failed to start instrument details sync";
      })
      .addCase(triggerFullBackfill.rejected, (state, action) => {
        state.error = action.error.message ?? "Failed to start full backfill";
      })
      .addCase(stopJob.fulfilled, (state, action) => {
        upsertJob(state.jobs, action.payload);
      })
      .addCase(restartJob.fulfilled, (state, action) => {
        upsertJob(state.jobs, action.payload);
      })
      .addCase(stopJob.rejected, (state, action) => {
        state.error = action.error.message ?? "Failed to stop job";
      })
      .addCase(restartJob.rejected, (state, action) => {
        state.error = action.error.message ?? "Failed to restart job";
      });
  },
});

export const { clearSyncMessage, clearSeries } = pricesSlice.actions;
export default pricesSlice.reducer;
