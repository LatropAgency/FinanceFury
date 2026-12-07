import { configureStore } from "@reduxjs/toolkit";

import accountsReducer from "./accountsSlice";
import capitalReducer from "./capitalSlice";
import { listenerMiddleware } from "./listeners";
import operationsReducer from "./operationsSlice";
import portfolioReducer from "./portfolioSlice";
import pricesReducer from "./pricesSlice";
import syncReducer from "./syncSlice";
import uiReducer from "./uiSlice";

export const store = configureStore({
  reducer: {
    ui: uiReducer,
    accounts: accountsReducer,
    operations: operationsReducer,
    portfolio: portfolioReducer,
    capital: capitalReducer,
    prices: pricesReducer,
    sync: syncReducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware().prepend(listenerMiddleware.middleware),
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
