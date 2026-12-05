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

export const ACCOUNT_KIND_COLORS = {
  broker: "#1976D2",
  bank: "#546E7A",
  cash: "#43A047",
  crypto: "#AB47BC",
  steam: "#5E35B1",
  margin: "#FB8C00",
  default: "#757575",
} as const;

export const colorForIndex = (index: number): string =>
  CHART_COLORS[index % CHART_COLORS.length];

export const getKindColor = (kind?: string | null, fallbackIndex = 0): string => {
  if (!kind) {
    return colorForIndex(fallbackIndex);
  }
  const normalized = kind.toLowerCase() as keyof typeof ACCOUNT_KIND_COLORS;
  if (normalized in ACCOUNT_KIND_COLORS) {
    return ACCOUNT_KIND_COLORS[normalized];
  }
  return colorForIndex(fallbackIndex);
};