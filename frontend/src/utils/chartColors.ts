export const CHART_COLORS = [
  "#1976d2",
  "#ed6c02",
  "#2e7d32",
  "#9c27b0",
  "#d32f2f",
  "#0288d1",
  "#f9a825",
  "#00897b",
  "#5e35b1",
  "#c2185b",
  "#546e7a",
  "#6d4c41",
] as const;

export const colorForIndex = (index: number): string =>
  CHART_COLORS[index % CHART_COLORS.length];
