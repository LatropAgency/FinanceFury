import {
  Box,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { LineChart } from "@mui/x-charts";
import { lineChartHorizontalGrid } from "../utils/chartGrid";
import { axisChartTooltip } from "../utils/chartTooltip";
import { ReactNode, useMemo } from "react";

import { ResponsiveDialog } from "./ResponsiveDialog";

export type SeriesPoint = {
  date: string;
  value: number;
};

type SeriesChartDialogProps = {
  open: boolean;
  title: string;
  subtitle?: string;
  loading?: boolean;
  points: Array<SeriesPoint>;
  valueLabel: string;
  formatValue: (value: number | null) => string;
  onClose: () => void;
  testId?: string;
  children?: ReactNode;
};

export const SeriesChartDialog = ({
  open,
  title,
  subtitle,
  loading = false,
  points,
  valueLabel,
  formatValue,
  onClose,
  testId,
  children,
}: SeriesChartDialogProps) => {
  const dates = useMemo(
    () => points.map((point) => new Date(`${point.date}T00:00:00`)),
    [points],
  );
  const values = useMemo(() => points.map((point) => point.value), [points]);

  const tickInterval = useMemo(() => {
    const count = dates.length;
    if (count <= 40) {
      return undefined;
    }
    const step = count <= 120 ? 3 : count <= 250 ? 7 : 14;
    return (_value: Date, index: number) =>
      index === 0 || index === count - 1 || index % step === 0;
  }, [dates.length]);

  return (
    <ResponsiveDialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="md"
      data-test-id={testId}
    >
      <DialogTitle sx={{ pr: 6 }}>
        {title}
        <IconButton
          aria-label="Close series dialog"
          onClick={onClose}
          sx={{ position: "absolute", right: 8, top: 8 }}
        >
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          {subtitle ? (
            <Typography variant="body2" color="text.secondary">
              {subtitle}
            </Typography>
          ) : null}
          {loading && points.length === 0 ? (
            <Typography color="text.secondary">Loading series…</Typography>
          ) : points.length === 0 ? (
            <Typography color="text.secondary">No points for this series.</Typography>
          ) : (
            <Box data-test-id={testId ? `${testId}-chart` : undefined}>
              <LineChart
                xAxis={[
                  {
                    data: dates,
                    scaleType: "time",
                    tickInterval,
                    valueFormatter: (value) =>
                      value instanceof Date ? value.toLocaleDateString("ru-RU") : String(value),
                    tickLabelStyle: {
                      angle: dates.length > 20 ? 45 : 0,
                      textAnchor: dates.length > 20 ? "start" : "middle",
                      fontSize: 10,
                    },
                  },
                ]}
                series={[
                  {
                    data: values,
                    label: valueLabel,
                    showMark: points.length <= 60,
                    curve: "linear",
                    valueFormatter: (value) => formatValue(value),
                  },
                ]}
                height={320}
                margin={{
                  left: 70,
                  right: 16,
                  top: 24,
                  bottom: dates.length > 20 ? 64 : 40,
                }}
                tooltip={axisChartTooltip}
                grid={lineChartHorizontalGrid}
              />
            </Box>
          )}
          {children}
        </Stack>
      </DialogContent>
    </ResponsiveDialog>
  );
};
