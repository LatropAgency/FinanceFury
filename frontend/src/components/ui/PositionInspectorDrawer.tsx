import { Box, Divider, Drawer, Typography } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";

type PositionInspectorDrawerProps = {
  open: boolean;
  onClose: () => void;
  position: Record<string, unknown> | null;
};

export const PositionInspectorDrawer = ({
  open,
  onClose,
  position,
}: PositionInspectorDrawerProps) => {
  if (!position) return null;

  // Extract key fields for display
  const entries = Object.entries(position).filter(
    ([key]) => key !== "id" && key !== "__typename"
  );

  const formatValue = (val: unknown): string => {
    if (val === null || val === undefined) return "—";
    if (typeof val === "boolean") return val ? "Yes" : "No";
    if (typeof val === "number") return val.toLocaleString();
    return String(val);
  };

  const formatLabel = (key: string): string => {
    const words = key.replace(/_/g, " ");
    return words.split(" ").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  };

  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      PaperProps={{
        sx: {
          width: { xs: "100%", sm: 420 },
          bgcolor: "var(--bg-base)",
          borderLeft: "1px solid var(--border-subtle)",
        },
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          px: { xs: 2, sm: 3 },
          py: 2,
        }}
      >
        <Typography variant="subtitle1" sx={{ fontWeight: 600, color: "var(--text-primary)" }}>
          Position Details
        </Typography>
        <Box
          onClick={onClose}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onClose(); }}
          role="button"
          tabIndex={0}
          aria-label="Close inspector"
          sx={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: 28,
            height: 28,
            borderRadius: "var(--radius-sm)",
            cursor: "pointer",
            color: "var(--text-muted)",
            transition: "all 150ms",
            "&:hover": { bgcolor: "rgba(255, 255, 255, 0.08)" },
          }}
        >
          <CloseIcon sx={{ fontSize: 18 }} />
        </Box>
      </Box>

      <Divider sx={{ borderColor: "var(--border-subtle)", my: 0 }} />

      <Box sx={{ p: { xs: 2, sm: 3 }, overflowY: "auto", height: "calc(100% - 80px)" }}>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
          {entries.map(([key, value]) => (
            <Box key={key}>
              <Typography
                variant="caption"
                sx={{
                  fontWeight: 500,
                  color: "var(--text-muted)",
                  fontSize: "0.6875rem",
                  letterSpacing: "0.04em",
                  textTransform: "uppercase",
                  display: "block",
                  mb: 0.25,
                }}
              >
                {formatLabel(key)}
              </Typography>
              <Typography
                variant="body2"
                sx={{
                  color: "var(--text-primary)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {formatValue(value)}
              </Typography>
            </Box>
          ))}
        </Box>
      </Box>
    </Drawer>
  );
};
