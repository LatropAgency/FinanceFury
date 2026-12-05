import type { BarChartProps } from "@mui/x-charts/BarChart";
import type { LineChartProps } from "@mui/x-charts/LineChart";
import type { PieChartProps } from "@mui/x-charts/PieChart";

const tooltipPopperA11y = { role: "tooltip" as const };

export const axisChartTooltip: NonNullable<LineChartProps["tooltip"]> = {
  trigger: "axis",
  slotProps: { popper: tooltipPopperA11y },
};

export const axisBarChartTooltip: NonNullable<BarChartProps["tooltip"]> = {
  trigger: "axis",
  slotProps: { popper: tooltipPopperA11y },
};

export const itemChartTooltip: NonNullable<PieChartProps["tooltip"]> = {
  trigger: "item",
  slotProps: { popper: tooltipPopperA11y },
};