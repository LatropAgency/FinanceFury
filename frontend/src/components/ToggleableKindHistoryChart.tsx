import { Box, Stack, Typography } from "@mui/material";
import { LineChart } from "@mui/x-charts";
import { useMemo, useState } from "react";

import { CapitalHistoryPoint } from "../api/client";
import {
  DisplayCurrency,
  FxRateMap,
  convertAmount,
  formatConvertedMoney,
  formatMoneyWithSymbol,
} from "../utils/currency";
import { getKindColor, CHART_COLORS_SOLID } from "../utils/chartColors";
import { ChartLegend } from "./ChartLegend";
import { lineChartHorizontalGrid } from "../utils/chartGrid";
import { axisChartTooltip } from "../utils/chartTooltip";
import { SkeletonCard } from "./SkeletonCard";

type ToggleableKindHistoryChartProps = {
  history: Array<CapitalHistoryPoint>;
  baseCurrency: string;
  displayCurrency: DisplayCurrency;
  rates: FxRateMap;
  height?: number;
  emptyText?: string;
  isLoading?: boolean;
  testId?: string;
};

const convertKindValue = (
  raw: string | undefined,
  baseCurrency: string,
  displayCurrency: DisplayCurrency,
  rates: FxRateMap,
): number => {
  const converted = convertAmount(Number(raw ?? 0), baseCurrency, displayCurrency, rates);
  return converted ?? Number(raw ?? 0);
};

/** Hex → rgba helper for semi-transparent area fills. */
const hexToRgba = (hex: string, alpha: number): string => {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

export const ToggleableKindHistoryChart = ({
  history,
  baseCurrency,
  displayCurrency,
  rates,
  height = 320,
  emptyText = "No capital history yet.",
  isLoading = false,
  testId,
}: ToggleableKindHistoryChartProps) => {
  const [excludedKinds, setExcludedKinds] = useState<Array<string>>([]);

  const kinds = useMemo(() => {
    const seen = new Set<string>();
    for (const point of history) {
      for (const kind of Object.keys(point.by_kind ?? {})) {
        seen.add(kind);
      }
    }
    return Array.from(seen).sort((a, b) => a.localeCompare(b));
  }, [history]);

  const kindMeta = useMemo(
    () =>
      kinds.map((kind, index) => ({
        kind,
        color: getKindColor(kind, index),
        solidColor: CHART_COLORS_SOLID[index % CHART_COLORS_SOLID.length],
      })),
    [kinds],
  );

  const visibleKinds = useMemo(
    () => kindMeta.filter((item) => !excludedKinds.includes(item.kind)),
    [excludedKinds, kindMeta],
  );

  const dates = useMemo(
    () => history.map((point) => new Date(`${point.date}T00:00:00`)),
    [history],
  );

  const series = useMemo(
    () =>
      visibleKinds.map((item) => ({
        id: item.kind,
        label: item.kind,
        data: history.map((point) =>
          convertKindValue(point.by_kind?.[item.kind], baseCurrency, displayCurrency, rates),
        ),
        color: item.color,
        showMark: false,
        curve: "stepAfter" as const,
        stack: "capital-by-kind",
        area: true,
        // Semi-transparent fill for layered gradient effect
        areaStyle: {
          fill: hexToRgba(item.solidColor, 0.25),
          stroke: item.color,
          strokeWidth: 1.5,
        },
        valueFormatter: (value: number | null) =>
          formatConvertedMoney(value, displayCurrency, displayCurrency, rates),
      })),
    [baseCurrency, displayCurrency, history, rates, visibleKinds],
  );

  const latestTotals = useMemo(() => {
    const last = history[history.length - 1];
    if (!last) {
      return { full: 0, visible: 0, byKind: {} as Record<string, number> };
    }
    const byKind: Record<string, number> = {};
    let full = 0;
    let visible = 0;
    for (const item of kindMeta) {
      const value = convertKindValue(last.by_kind?.[item.kind], baseCurrency, displayCurrency, rates);
      byKind[item.kind] = value;
      full += value;
      if (!excludedKinds.includes(item.kind)) {
        visible += value;
      }
    }
    return { full, visible, byKind };
  }, [baseCurrency, displayCurrency, excludedKinds, history, kindMeta, rates]);

  const handleToggle = (kind: string) => {
    setExcludedKinds((current) =>
      current.includes(kind) ? current.filter((item) => item !== kind) : [...current, kind],
    );
  };

  if (isLoading) {
    return (
      <SkeletonCard
        variant="chart"
        height={height}
        data-test-id={testId ? `${testId}-loading` : "kind-history-loading"}
      />
    );
  }

  if (!history.length || !kinds.length) {
    return <Typography color="text.secondary">{emptyText}</Typography>;
  }

  return (
    <Stack spacing={1.5} data-test-id={testId}>
      <ChartLegend
        testId={testId ? `${testId}-top-legend` : "kind-history-legend"}
        items={kindMeta.map((item) => {
          const excluded = excludedKinds.includes(item.kind);
          const value = latestTotals.byKind[item.kind] ?? 0;
          const sharePct =
            latestTotals.full > 0 ? ((value / latestTotals.full) * 100).toFixed(1) : "0.0";
          return {
            id: item.kind,
            label: item.kind,
            color: item.color,
            visible: !excluded,
            detail: `${sharePct}%`,
            onToggle: () => handleToggle(item.kind),
          };
        })}
      />
      {visibleKinds.length ? (
        <LineChart
          xAxis={[
            {
              data: dates,
              scaleType: "time",
              valueFormatter: (value) =>
                value instanceof Date ? value.toLocaleDateString("ru-RU") : String(value),
            },
          ]}
          series={series}
          height={height}
          margin={{ left: 70, right: 16, top: 24, bottom: 40 }}
          tooltip={axisChartTooltip}
          grid={lineChartHorizontalGrid}
          slotProps={{
            legend: { hidden: true },
          }}
        />
      ) : (
        <Box
          sx={{
            height,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Typography color="text.secondary">
            All kinds excluded. Click a legend item to restore.
          </Typography>
        </Box>
      )}

      {excludedKinds.length > 0 ? (
        <Typography variant="body2" color="text.secondary" textAlign="center">
          Visible total:{" "}
          {formatMoneyWithSymbol(latestTotals.visible, displayCurrency, displayCurrency, rates)}
        </Typography>
      ) : null}
    </Stack>
  );
};
