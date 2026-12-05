import { ChartsTooltip, type ChartsTooltipProps } from "@mui/x-charts/ChartsTooltip";

/**
 * Optional custom tooltip slot for MUI charts (advanced overrides).
 * Most charts should use `axisChartTooltip` / `itemChartTooltip` from `utils/chartTooltip`.
 */
export const ChartTooltip = (props: ChartsTooltipProps<"line">) => {
  const { slotProps, ...rest } = props;

  return (
    <ChartsTooltip
      {...rest}
      slotProps={{
        ...slotProps,
        popper: {
          ...slotProps?.popper,
          role: "tooltip",
        },
      }}
    />
  );
};