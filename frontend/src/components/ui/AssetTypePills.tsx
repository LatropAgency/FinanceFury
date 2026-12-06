import { Box, Typography } from "@mui/material";

type AssetTypePillProps = {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
  testId?: string;
};

export const AssetTypePill = ({ label, count, active, onClick, testId }: AssetTypePillProps) => {
  return (
    <Box
      data-test-id={testId}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onClick(); }}
      role="button"
      tabIndex={0}
      aria-pressed={active}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.5,
        px: 1.25,
        py: 0.4,
        borderRadius: "var(--radius-pill)",
        border: active ? "1px solid rgba(99, 102, 241, 0.4)" : "1px solid rgba(255, 255, 255, 0.08)",
        bgcolor: active ? "rgba(99, 102, 241, 0.15)" : "rgba(255, 255, 255, 0.03)",
        cursor: "pointer",
        transition: "all 150ms",
        "&:hover": {
          bgcolor: active ? "rgba(99, 102, 241, 0.2)" : "rgba(255, 255, 255, 0.06)",
        },
      }}
    >
      <Typography
        variant="caption"
        sx={{
          fontWeight: active ? 600 : 400,
          color: active ? "#a5b4fc" : "var(--text-secondary)",
          fontSize: "0.75rem",
        }}
      >
        {label}
      </Typography>
      <Box
        sx={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          minWidth: 18,
          height: 18,
          px: 0.5,
          borderRadius: "var(--radius-pill)",
          bgcolor: active ? "rgba(99, 102, 241, 0.3)" : "rgba(255, 255, 255, 0.06)",
        }}
      >
        <Typography
          variant="caption"
          sx={{
            fontWeight: 500,
            color: active ? "#a5b4fc" : "var(--text-muted)",
            fontSize: "0.625rem",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {count}
        </Typography>
      </Box>
    </Box>
  );
};
