import { RootState } from "../index";

export const selectHeaderLoadingActive = (state: RootState): boolean => {
  const loadingFlags = [
    state.accounts.status === "loading",
    state.capital.status === "loading",
    state.capital.historyStatus === "loading",
    state.capital.balancesStatus === "loading",
    state.portfolio.status === "loading",
    state.portfolio.historyStatus === "loading",
    state.portfolio.positionsStatus === "loading",
    state.portfolio.detailStatus === "loading",
    state.operations.status === "loading",
    state.operations.importsStatus === "loading",
  ];
  return loadingFlags.some(Boolean);
};