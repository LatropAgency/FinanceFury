import { IconButton, Tooltip } from "@mui/material";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";

type HideBalancesToggleProps = {
  hidden: boolean;
  onToggle: () => void;
};

export const HideBalancesToggle = ({ hidden, onToggle }: HideBalancesToggleProps) => {
  return (
    <Tooltip
      title={hidden ? "Show balances" : "Hide balances"}
      arrow
      enterTouchDelay={0}
    >
      <IconButton
        onClick={onToggle}
        aria-label={hidden ? "Show balances" : "Hide balances"}
        sx={{
          width: 32,
          height: 32,
          color: hidden ? "#a5b4fc" : "var(--text-muted)",
          border: hidden
            ? "1px solid rgba(99, 102, 241, 0.3)"
            : "1px solid var(--border-subtle)",
          borderRadius: "var(--radius-sm)",
          bgcolor: hidden ? "rgba(99, 102, 241, 0.1)" : "transparent",
          transition: "all 150ms",
          "&:hover": {
            bgcolor: hidden ? "rgba(99, 102, 241, 0.15)" : "rgba(255, 255, 255, 0.06)",
          },
        }}
      >
        {hidden ? (
          <VisibilityOffIcon sx={{ fontSize: 18 }} />
        ) : (
          <VisibilityIcon sx={{ fontSize: 18 }} />
        )}
      </IconButton>
    </Tooltip>
  );
};
