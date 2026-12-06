/**
 * Custom chart color palette — Soft Sky / Muted Emerald / Soft Rose.
 * Matches --chart-* CSS custom properties in tokens.css (dark mode).
 */

export const CHART_COLORS = [
  "var(--chart-1)", // soft sky blue    #7DD3FC
  "var(--chart-2)", // muted emerald   #6EE7B7
  "var(--chart-3)", // soft rose       #FCA5A5
  "var(--chart-4)", // warm gold       #FCD34D
  "var(--chart-5)", // soft lavender   #C4B5FD
  "var(--chart-6)", // sky light       #93C5FD
  "var(--chart-7)", // mint green      #86EFAC
  "var(--chart-8)", // peach rose      #FDBBB0
] as const;

/** Solid fallback palette for SSR / canvas contexts that strip CSS vars. */
export const CHART_COLORS_SOLID = [
  "#7DD3FC",
  "#6EE7B7",
  "#FCA5A5",
  "#FCD34D",
  "#C4B5FD",
  "#93C5FD",
  "#86EFAC",
  "#FDBBB0",
] as const;

export const ACCOUNT_KIND_COLORS = {
  broker: "var(--chart-1)",
  bank: "var(--text-muted)",
  cash: "var(--chart-2)",
  crypto: "var(--chart-5)",
  steam: "var(--chart-3)",
  margin: "var(--chart-4)",
  default: "var(--text-muted)",
} as const;

export const ACCOUNT_KIND_COLORS_SOLID = {
  broker: "#7DD3FC",
  bank: "#71717A",
  cash: "#6EE7B7",
  crypto: "#C4B5FD",
  steam: "#FCA5A5",
  margin: "#FCD34D",
  default: "#71717A",
} as const;

export const colorForIndex = (index: number): string =>
  CHART_COLORS_SOLID[index % CHART_COLORS_SOLID.length];

/** Returns a solid hex color for MUI chart data props (CSS vars break MUI's internal color manipulation). */
export const getKindColor = (kind?: string | null, fallbackIndex = 0): string => {
  if (!kind) {
    return colorForIndex(fallbackIndex);
  }
  const normalized = kind.toLowerCase() as keyof typeof ACCOUNT_KIND_COLORS_SOLID;
  if (normalized in ACCOUNT_KIND_COLORS_SOLID) {
    return ACCOUNT_KIND_COLORS_SOLID[normalized];
  }
  return colorForIndex(fallbackIndex);
};
