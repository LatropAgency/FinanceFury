import { Box, Stack, Typography } from "@mui/material";
import { PieChart } from "@mui/x-charts";
import { useEffect, useMemo, useState } from "react";

import { formatPieShare } from "../api/client";
import { getKindColor } from "../utils/chartColors";
import { itemChartTooltip } from "../utils/chartTooltip";
import { SkeletonCard } from "./SkeletonCard";

export type PieDatum = {
  id: string | number;
  label: string;
  value: number;
  kind?: string;
};

/** Slices below this share of the total are merged into a synthetic "Other" slice. */
const SMALL_SLICE_THRESHOLD = 0.01; // 1%

/** Id for the synthetic "Other" bucket (kept distinct from real ids like tickers/sectors). */
const OTHER_ID = "__other__";

/** Neutral gray used for the merged "Other" slice — matches the palette's default/bank color in chartColors.ts. */
const OTHER_COLOR = "#71717A"; // ACCOUNT_KIND_COLORS_SOLID.default / bank

/** How long after the last window resize event the animation-skip flag stays on (ms). */
const RESIZE_SETTLE_MS = 200;

type MergedCategory = { label: string; value: number };

/** Pie datum after small slices have been merged, with color-assignment metadata. */
type PreparedPieDatum = PieDatum & {
  /** Original array index, used to keep palette colors stable across merges. */
  sourceIndex: number;
  /** Present only on the synthetic "Other" slice: what was folded into it (sorted by value desc). */
  mergedFrom?: MergedCategory[];
};

const isSyntheticDatum = (item: PieDatum): boolean => item.id === OTHER_ID;

/**
 * Merges every slice under {@link SMALL_SLICE_THRESHOLD} of the total into a single
 * synthetic "Other" slice placed last, so slivers don't clutter the ring/legend.
 *
 * Guard rails:
 * - 0 or 1 slices below the threshold → no "Other" bucket (a lone tiny slice is left as-is).
 * - Non-positive/NaN totals are treated as degenerate input and passed through unmerged.
 * - If every slice were under the threshold, the chart degrades to a single gray "Other"
 *   arc rather than an empty one.
 */
const mergeSmallSlices = (data: ReadonlyArray<PieDatum>): PreparedPieDatum[] => {
  const total = data.reduce((sum, item) => sum + item.value, 0);
  if (!(total > 0)) {
    return data.map((item, index) => ({ ...item, sourceIndex: index }));
  }

  const isSmall = (item: PieDatum): boolean => item.value / total < SMALL_SLICE_THRESHOLD;
  const smallSlices = data.filter(isSmall);
  if (smallSlices.length < 2) {
    return data.map((item, index) => ({ ...item, sourceIndex: index }));
  }

  // Keep each survivor's original index so its palette color doesn't shift when slices merge.
  const preparedKept: PreparedPieDatum[] = data
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !isSmall(item))
    .map(({ item, index }) => ({ ...item, sourceIndex: index }));

  const mergedFrom: MergedCategory[] = smallSlices
    .map((item) => ({ label: item.label, value: item.value }))
    .sort((a, b) => b.value - a.value);
  const otherValue = smallSlices.reduce((sum, item) => sum + item.value, 0);

  // "Other" always goes last so meaningful categories keep their visual ordering.
  return [
    ...preparedKept,
    { id: OTHER_ID, label: "Other", value: otherValue, sourceIndex: -1, mergedFrom },
  ];
};

type ToggleablePieChartProps = {
  data: Array<PieDatum>;
  height?: number;
  innerRadius?: number;
  formatValue?: (amount: number) => string;
  emptyText?: string;
  isLoading?: boolean;
  testId?: string;
  /** Called when a pie slice is clicked, with the clicked item's id. */
  onSliceClick?: (id: string | number) => void;
};

export const ToggleablePieChart = ({
  data,
  height = 280,
  innerRadius = 45,
  formatValue,
  emptyText = "No data.",
  isLoading = false,
  testId,
  onSliceClick,
}: ToggleablePieChartProps) => {
  const [excludedIds, setExcludedIds] = useState<Array<string | number>>([]);

  // Suppresses the slice explode/rotate animation while (and briefly after) a window resize:
  // without this, every intermediate re-render during a drag replays the full entry animation.
  const [isResizing, setIsResizing] = useState(false);
  useEffect(() => {
    let settleTimeoutId: ReturnType<typeof setTimeout> | undefined;
    const handleResize = () => {
      setIsResizing(true);
      clearTimeout(settleTimeoutId);
      settleTimeoutId = setTimeout(() => setIsResizing(false), RESIZE_SETTLE_MS);
    };
    window.addEventListener("resize", handleResize);
    return () => {
      clearTimeout(settleTimeoutId);
      window.removeEventListener("resize", handleResize);
    };
  }, []);

  const preparedData = useMemo(() => mergeSmallSlices(data), [data]);

  const coloredData = useMemo(
    () =>
      preparedData.map((item) => ({
        ...item,
        color: isSyntheticDatum(item) ? OTHER_COLOR : getKindColor(item.kind, item.sourceIndex),
      })),
    [preparedData],
  );

  const visibleData = useMemo(
    () => coloredData.filter((item) => !excludedIds.includes(item.id)),
    [coloredData, excludedIds],
  );

  const fullTotal = useMemo(
    () => coloredData.reduce((sum, item) => sum + item.value, 0),
    [coloredData],
  );

  const visibleTotal = useMemo(
    () => visibleData.reduce((sum, item) => sum + item.value, 0),
    [visibleData],
  );

  const handleToggle = (id: string | number) => {
    setExcludedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  };

  /** Tooltip value for a slice; the synthetic "Other" slice appends what was merged into it. */
  // Loosely typed because x-charts hands us its own defaultized item type here.
  const formatSliceValue = (item: { value?: number | null; mergedFrom?: MergedCategory[] }): string => {
    const base = formatPieShare(item.value, visibleTotal, formatValue);
    if (!item.mergedFrom?.length) {
      return base;
    }
    const names = item.mergedFrom.slice(0, 3).map((category) => category.label);
    const extraCount = item.mergedFrom.length - names.length;
    const breakdown = `incl. ${names.join(", ")}${extraCount > 0 ? ` +${extraCount} more` : ""}`;
    return `${base} · ${breakdown}`;
  };

  if (isLoading) {
    return (
      <SkeletonCard
        variant="chart"
        height={height}
        data-test-id={testId ? `${testId}-loading` : "pie-chart-loading"}
      />
    );
  }

  if (!data.length) {
    return <Typography color="text.secondary">{emptyText}</Typography>;
  }

  return (
    <Stack spacing={1} data-test-id={testId}>
      {visibleData.length ? (
        <PieChart
          series={[
            {
              data: visibleData,
              innerRadius,
              valueFormatter: (item) => formatSliceValue(item),
              highlightScope: { fade: "global", highlight: "item" },
            },
          ]}
          height={height}
          margin={{ top: 10, bottom: 10, left: 10, right: 10 }}
          tooltip={itemChartTooltip}
          skipAnimation={isResizing}
          slotProps={{
            legend: { hidden: true },
          }}
          onItemClick={(_event, itemIdentifier) => {
            const clicked = visibleData[itemIdentifier.dataIndex];
            if (clicked) {
              handleToggle(clicked.id);
              // The synthetic "Other" aggregate has no single underlying entity to filter/navigate by.
              if (!isSyntheticDatum(clicked)) {
                onSliceClick?.(clicked.id);
              }
            }
          }}
          sx={{
            cursor: "pointer",
            "& .MuiPieArc-root": { cursor: "pointer" },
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
          <Typography color="text.secondary">All items excluded. Click a legend item to restore.</Typography>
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
        {coloredData.map((item) => {
          const excluded = excludedIds.includes(item.id);
          const share = formatPieShare(item.value, fullTotal, formatValue);
          return (
            <Box
              component="li"
              key={item.id}
              onClick={() => handleToggle(item.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  handleToggle(item.id);
                }
              }}
              role="button"
              tabIndex={0}
              aria-pressed={!excluded}
              aria-label={`${excluded ? "Include" : "Exclude"} ${item.label}`}
              data-test-id={`pie-legend-${item.id}`}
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
                {item.label}
              </Typography>
              <Typography variant="caption" color="text.secondary" component="span">
                {share}
              </Typography>
            </Box>
          );
        })}
      </Box>
    </Stack>
  );
};
