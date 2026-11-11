import {
  Box,
  Button,
  Chip,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Stack,
  Typography,
} from "@mui/material";

import { JobStatus } from "../api/client";
import { ResponsiveDialog } from "./ResponsiveDialog";

type JobStatusDialogProps = {
  open: boolean;
  job: JobStatus | null;
  onClose: () => void;
  onStop?: (name: string) => void;
  onRestart?: (name: string) => void;
};

const statusColor = (
  status: string,
): "default" | "info" | "success" | "error" | "warning" => {
  switch (status) {
    case "running":
    case "stopping":
      return "info";
    case "succeeded":
      return "success";
    case "failed":
      return "error";
    case "stopped":
      return "warning";
    case "idle":
      return "default";
    default:
      return "warning";
  }
};

const formatWhen = (value: string | null): string => {
  if (!value) {
    return "—";
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return parsed.toLocaleString();
};

const summarizeResult = (result: Record<string, unknown> | null): string => {
  if (!result) {
    return "—";
  }
  try {
    return JSON.stringify(result, null, 2);
  } catch {
    return String(result);
  }
};

export const JobStatusDialog = ({ open, job, onClose, onStop, onRestart }: JobStatusDialogProps) => {
  if (!job) {
    return null;
  }

  const hasTotal = job.progress_total != null && job.progress_total > 0;
  const pct =
    job.progress_pct ??
    (job.status === "succeeded" ? 100 : job.status === "running" && !hasTotal ? undefined : 0);
  const determinate = pct != null;
  const barValue = determinate ? Math.max(0, Math.min(100, pct)) : 0;

  return (
    <ResponsiveDialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="sm"
      data-test-id="job-status-dialog"
    >
      <DialogTitle>
        <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1}>
          <Typography variant="h6" component="span">
            {job.name}
          </Typography>
          <Chip
            size="small"
            label={job.status}
            color={statusColor(job.status)}
            data-test-id="job-status-chip"
          />
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Box>
            <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.75 }}>
              <Typography variant="body2" color="text.secondary">
                Progress
              </Typography>
              <Typography variant="body2" data-test-id="job-progress-label">
                {hasTotal
                  ? `${job.progress_current ?? 0} / ${job.progress_total}`
                  : job.status === "running"
                    ? "…"
                    : job.status === "succeeded"
                      ? "Done"
                      : "—"}
                {determinate ? ` (${barValue.toFixed(0)}%)` : ""}
              </Typography>
            </Stack>
            <LinearProgress
              variant={determinate ? "determinate" : "indeterminate"}
              value={barValue}
              color={
                job.status === "failed"
                  ? "error"
                  : job.status === "succeeded"
                    ? "success"
                    : job.status === "stopped"
                      ? "warning"
                      : "primary"
              }
              data-test-id="job-progress-bar"
              sx={{ height: 10, borderRadius: 1 }}
            />
          </Box>

          <Box>
            <Typography variant="caption" color="text.secondary">
              Message
            </Typography>
            <Typography variant="body2" data-test-id="job-progress-message">
              {job.error ?? job.message ?? "—"}
            </Typography>
          </Box>

          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <Box sx={{ flex: 1 }}>
              <Typography variant="caption" color="text.secondary">
                Started
              </Typography>
              <Typography variant="body2">{formatWhen(job.started_at)}</Typography>
            </Box>
            <Box sx={{ flex: 1 }}>
              <Typography variant="caption" color="text.secondary">
                Finished
              </Typography>
              <Typography variant="body2">{formatWhen(job.finished_at)}</Typography>
            </Box>
          </Stack>

          {job.result ? (
            <Box>
              <Typography variant="caption" color="text.secondary">
                Result
              </Typography>
              <Box
                component="pre"
                data-test-id="job-progress-result"
                sx={{
                  m: 0,
                  mt: 0.5,
                  p: 1.25,
                  maxHeight: 220,
                  overflow: "auto",
                  borderRadius: 1,
                  bgcolor: "action.hover",
                  fontSize: 12,
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                }}
              >
                {summarizeResult(job.result)}
              </Box>
            </Box>
          ) : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button
          color="warning"
          disabled={job.status !== "running"}
          onClick={() => onStop?.(job.name)}
          data-test-id="job-status-stop"
        >
          Stop
        </Button>
        <Button
          variant="outlined"
          disabled={job.status === "stopping" && (job.message ?? "").startsWith("Restarting")}
          onClick={() => onRestart?.(job.name)}
          data-test-id="job-status-restart"
        >
          Restart
        </Button>
        <Button onClick={onClose} data-test-id="job-status-close">
          Close
        </Button>
      </DialogActions>
    </ResponsiveDialog>
  );
};
