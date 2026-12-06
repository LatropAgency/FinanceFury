import type { LineChartProps } from "@mui/x-charts/LineChart";

/** Subtle horizontal gridlines; vertical lines disabled. */
export const lineChartHorizontalGrid: LineChartProps["grid"] = {
  horizontal: true,
  vertical: false,
};
