import { Box, Typography } from "@mui/material";

type FilterPillProps = {
  label: string;
  onClear: () => void;
  testId?: string;
};

export const FilterPill = ({ label, onClear, testId }: FilterPillProps) => {
  return (
    <Box
      data-test-id={testId}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.75,
        px: 1.25,
        py: 0.4,
        borderRadius: "var(--radius-sm)",
        bgcolor: "rgba(99, 102, 241, 0.15)",
        border: "1px solid rgba(99, 102, 241, 0.3)",
        cursor: "default",
      }}
    >
      <Typography
        variant="caption"
        sx={{
          fontWeight: 500,
          color: "#a5b4fc",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {label}
      </Typography>
      <Box
        onClick={onClear}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onClear(); }}
        role="button"
        tabIndex={0}
        aria-label={`Clear filter: ${label}`}
        sx={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: 16,
          height: 16,
          borderRadius: "50%",
          bgcolor: "rgba(99, 102, 241, 0.2)",
          cursor: "pointer",
          transition: "background-color 150ms",
          "&:hover": { bgcolor: "rgba(99, 102, 241, 0.35)" },
        }}
      >
        <Typography
          variant="caption"
          sx={{ color: "#a5b4fc", fontWeight: 700, lineHeight: 1, fontSize: "0.625rem" }}
        >
          ×
        </Typography>
      </Box>
    </Box>
  );
};

type ClearFilterButtonProps = {
  onClick: () => void;
  testId?: string;
};

export const ClearFilterButton = ({ onClick, testId }: ClearFilterButtonProps) => {
  return (
    <Box
      data-test-id={testId}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onClick(); }}
      role="button"
      tabIndex={0}
      aria-label="Clear all filters"
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.5,
        px: 1.25,
        py: 0.4,
        borderRadius: "var(--radius-sm)",
        bgcolor: "rgba(255, 255, 255, 0.04)",
        border: "1px solid rgba(255, 255, 255, 0.06)",
        cursor: "pointer",
        transition: "all 150ms",
        "&:hover": { bgcolor: "rgba(255, 255, 255, 0.08)" },
      }}
    >
      <Typography
        variant="caption"
        sx={{
          fontWeight: 500,
          color: "var(--text-secondary)",
          fontSize: "0.75rem",
        }}
      >
        Clear
      </Typography>
    </Box>
  );
};
