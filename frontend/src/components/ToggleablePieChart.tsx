import { Box, Stack, Typography } from "@mui/material";
import { PieChart } from "@mui/x-charts";
import { useMemo, useState } from "react";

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

  const coloredData = useMemo(
    () =>
      data.map((item, index) => ({
        ...item,
        color: getKindColor(item.kind, index),
      })),
    [data],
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
              valueFormatter: (item) => formatPieShare(item.value, visibleTotal, formatValue),
              highlightScope: { fade: "global", highlight: "item" },
            },
          ]}
          height={height}
          margin={{ top: 10, bottom: 10, left: 10, right: 10 }}
          tooltip={itemChartTooltip}
          slotProps={{
            legend: { hidden: true },
          }}
          onItemClick={(_event, itemIdentifier) => {
            const clicked = visibleData[itemIdentifier.dataIndex];
            if (clicked) {
              handleToggle(clicked.id);
              onSliceClick?.(clicked.id);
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
