import { Box, Stack, Typography } from "@mui/material";
import { LineChart } from "@mui/x-charts";
import { useMemo, useState } from "react";

import { CapitalHistoryPoint, formatMoney } from "../api/client";
import {
  DisplayCurrency,
  FxRateMap,
  convertAmount,
  formatConvertedMoney,
  formatMoneyWithSymbol,
} from "../utils/currency";
import { getKindColor } from "../utils/chartColors";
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

      <Box
        component="ul"
        sx={{
          listStyle: "none",
          m: 0,
          p: 0,
          display: "flex",
          flexWrap: "wrap",
          gap: 1,
          justifyContent: "center",
        }}
        data-test-id={testId ? `${testId}-legend` : undefined}
      >
        {kindMeta.map((item) => {
          const excluded = excludedKinds.includes(item.kind);
          const value = latestTotals.byKind[item.kind] ?? 0;
          const sharePct =
            latestTotals.full > 0 ? ((value / latestTotals.full) * 100).toFixed(1) : "0.0";
          return (
            <Box
              component="li"
              key={item.kind}
              onClick={() => handleToggle(item.kind)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  handleToggle(item.kind);
                }
              }}
              role="button"
              tabIndex={0}
              aria-pressed={!excluded}
              aria-label={`${excluded ? "Include" : "Exclude"} ${item.kind}`}
              data-test-id={`kind-history-legend-${item.kind}`}
              sx={{
                display: "inline-flex",
                alignItems: "center",
                gap: 0.75,
                px: 1,
                py: 0.5,
                borderRadius: 1,
                cursor: "pointer",
                userSelect: "none",
                opacity: excluded ? 0.45 : 1,
                textDecoration: excluded ? "line-through" : "none",
                bgcolor: excluded ? "action.hover" : "transparent",
                "&:hover": { bgcolor: "action.selected" },
              }}
            >
              <Box
                sx={{
                  width: 12,
                  height: 12,
                  borderRadius: 0.5,
                  bgcolor: item.color,
                  flexShrink: 0,
                  outline: excluded ? "1px dashed" : "none",
                  outlineColor: "text.disabled",
                }}
              />
              <Typography variant="caption" component="span">
                {item.kind}
              </Typography>
              <Typography variant="caption" color="text.secondary" component="span">
                {formatMoney(value)} ({sharePct}%)
              </Typography>
            </Box>
          );
        })}
      </Box>

      {excludedKinds.length > 0 ? (
        <Typography variant="body2" color="text.secondary" textAlign="center">
          Visible total:{" "}
          {formatMoneyWithSymbol(latestTotals.visible, displayCurrency, displayCurrency, rates)}
        </Typography>
      ) : null}
    </Stack>
  );
};
