import type { LineChartProps } from "@mui/x-charts/LineChart";

/** Minimal grid — subtle vertical lines only, no horizontal clutter. */
export const lineChartHorizontalGrid: LineChartProps["grid"] = {
  horizontal: false,
  vertical: true,
};
