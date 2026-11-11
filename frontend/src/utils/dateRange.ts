export type HistoryRangePreset =
  | "1m"
  | "3m"
  | "6m"
  | "1y"
  | "2y"
  | "5y"
  | "all"
  | "custom";

export const HISTORY_RANGE_OPTIONS: Array<{ value: HistoryRangePreset; label: string }> = [
  { value: "1m", label: "1M" },
  { value: "3m", label: "3M" },
  { value: "6m", label: "6M" },
  { value: "1y", label: "1Y" },
  { value: "2y", label: "2Y" },
  { value: "5y", label: "5Y" },
  { value: "all", label: "All" },
  { value: "custom", label: "Custom" },
];

export const HISTORY_RANGE_LABELS: Record<HistoryRangePreset, string> = {
  "1m": "last month",
  "3m": "last 3 months",
  "6m": "last 6 months",
  "1y": "last year",
  "2y": "last 2 years",
  "5y": "last 5 years",
  all: "whole history",
  custom: "custom range",
};

export const toIsoDate = (value: Date): string => {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export const parseIsoDate = (value: string): Date => {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
};

const shiftMonths = (value: Date, months: number): Date => {
  const next = new Date(value.getFullYear(), value.getMonth(), value.getDate());
  next.setMonth(next.getMonth() + months);
  return next;
};

export const resolvePresetRange = (
  preset: Exclude<HistoryRangePreset, "custom">,
  asOf: string,
): { from?: string; to?: string } => {
  if (preset === "all") {
    return {};
  }
  const end = parseIsoDate(asOf);
  const monthsBack: Record<Exclude<HistoryRangePreset, "all" | "custom">, number> = {
    "1m": 1,
    "3m": 3,
    "6m": 6,
    "1y": 12,
    "2y": 24,
    "5y": 60,
  };
  return {
    from: toIsoDate(shiftMonths(end, -monthsBack[preset])),
    to: toIsoDate(end),
  };
};
