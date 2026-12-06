import { createSlice, PayloadAction } from "@reduxjs/toolkit";

import { DisplayCurrency } from "../utils/currency";
import { readLocalString, retainGlobalPrefs, writeLocalString } from "../utils/localPrefs";

export type ThemeMode = "light" | "dark";

const THEME_STORAGE_KEY = "capital.themeMode";
const DISPLAY_CURRENCY_KEY = "capital.displayCurrency";
const HIDE_BALANCES_KEY = "capital.hideBalances";

retainGlobalPrefs();

type UiState = {
  asOf: string;
  selectedBrokerId: string | null;
  themeMode: ThemeMode;
  displayCurrency: DisplayCurrency;
  hideBalances: boolean;
};

const todayLocal = (): string => {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
};

const readStoredThemeMode = (): ThemeMode => {
  const stored = readLocalString(THEME_STORAGE_KEY);
  if (stored === "light" || stored === "dark") {
    return stored;
  }
  if (typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches) {
    return "dark";
  }
  return "light";
};

const readStoredDisplayCurrency = (): DisplayCurrency => {
  const stored = readLocalString(DISPLAY_CURRENCY_KEY);
  if (stored === "RUB" || stored === "USD") {
    return stored;
  }
  return "USD";
};

const readStoredHideBalances = (): boolean => {
  const stored = readLocalString(HIDE_BALANCES_KEY);
  return stored === "true";
};

const initialState: UiState = {
  asOf: todayLocal(),
  selectedBrokerId: null,
  themeMode: readStoredThemeMode(),
  displayCurrency: readStoredDisplayCurrency(),
  hideBalances: readStoredHideBalances(),
};

const uiSlice = createSlice({
  name: "ui",
  initialState,
  reducers: {
    setAsOf: (state, action: PayloadAction<string>) => {
      state.asOf = action.payload;
    },
    setSelectedBrokerId: (state, action: PayloadAction<string | null>) => {
      state.selectedBrokerId = action.payload;
    },
    setThemeMode: (state, action: PayloadAction<ThemeMode>) => {
      state.themeMode = action.payload;
      writeLocalString(THEME_STORAGE_KEY, action.payload);
    },
    toggleThemeMode: (state) => {
      const nextMode: ThemeMode = state.themeMode === "light" ? "dark" : "light";
      state.themeMode = nextMode;
      writeLocalString(THEME_STORAGE_KEY, nextMode);
    },
    setDisplayCurrency: (state, action: PayloadAction<DisplayCurrency>) => {
      state.displayCurrency = action.payload;
      writeLocalString(DISPLAY_CURRENCY_KEY, action.payload);
    },
    toggleHideBalances: (state) => {
      state.hideBalances = !state.hideBalances;
      writeLocalString(HIDE_BALANCES_KEY, String(state.hideBalances));
    },
  },
});

export const {
  setAsOf,
  setSelectedBrokerId,
  setThemeMode,
  toggleThemeMode,
  setDisplayCurrency,
  toggleHideBalances,
} = uiSlice.actions;
export default uiSlice.reducer;
