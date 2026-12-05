import AddIcon from "@mui/icons-material/Add";
import RemoveIcon from "@mui/icons-material/Remove";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import { IconButton, Stack, Tooltip, Typography } from "@mui/material";

type ZoomControlsProps = {
  isZoomed: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
  testId?: string;
};

export const ZoomControls = ({
  isZoomed,
  onZoomIn,
  onZoomOut,
  onReset,
  testId = "zoom-controls",
}: ZoomControlsProps) => {
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" data-test-id={testId}>
      <Typography variant="caption" color="text.secondary" sx={{ mr: 0.5 }}>
        Zoom
      </Typography>
      <Tooltip title="Zoom in">
        <IconButton size="small" onClick={onZoomIn} aria-label="Zoom in chart" data-test-id={`${testId}-in`}>
          <AddIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Tooltip title="Zoom out">
        <IconButton size="small" onClick={onZoomOut} aria-label="Zoom out chart" data-test-id={`${testId}-out`}>
          <RemoveIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      {isZoomed ? (
        <Tooltip title="Reset zoom">
          <IconButton size="small" onClick={onReset} aria-label="Reset chart zoom" data-test-id={`${testId}-reset`}>
            <RestartAltIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      ) : null}
    </Stack>
  );
};