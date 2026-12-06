import { useState, useRef } from "react";
import { Box, Typography } from "@mui/material";
import CheckIcon from "@mui/icons-material/Check";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";

type CopyCellProps = {
  /** The raw value to copy to clipboard (unformatted). */
  rawValue: string | number | null | undefined;
  /** Formatted display text. */
  children?: React.ReactNode;
  /** When true, show masked/blurred content until hover. */
  masked?: boolean;
  /** Optional aria-label for accessibility. */
  label?: string;
};

export const CopyCell = ({
  rawValue,
  children,
  masked,
  label,
}: CopyCellProps) => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const displayText = children ?? (rawValue == null ? "—" : String(rawValue));

  const handleCopy = () => {
    if (rawValue == null || rawValue === "") return;
    navigator.clipboard.writeText(String(rawValue)).catch(() => {});
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1500);
  };

  const handleMouseLeave = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  return (
    <Box
      onClick={handleCopy}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleCopy();
        }
      }}
      onMouseLeave={handleMouseLeave}
      role="button"
      tabIndex={0}
      aria-label={label || `Copy value: ${displayText}`}
      sx={{
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        gap: 0.5,
        px: 0.5,
        py: 0.25,
        borderRadius: "var(--radius-sm)",
        transition: "background-color 150ms",
        "&:hover": { bgcolor: "rgba(255, 255, 255, 0.06)" },
      }}
    >
      <Typography
        variant="body2"
        sx={{
          fontWeight: 400,
          fontVariantNumeric: "tabular-nums",
          color: masked ? undefined : "var(--text-primary)",
        }}
      >
        {masked && rawValue != null && String(rawValue) !== "" ? (
          <span style={{ filter: "blur(3px)", userSelect: "none" }}>
            {displayText}
          </span>
        ) : (
          displayText
        )}
      </Typography>
      {copied ? (
        <CheckIcon sx={{ fontSize: 14, color: "#34D399", ml: 0.5 }} />
      ) : (
        <ContentCopyIcon
          sx={{
            fontSize: 13,
            color: "var(--text-muted)",
            opacity: 0,
            transition: "opacity 150ms",
            ml: 0.25,
            "&:hover": { opacity: 0.6 },
          }}
        />
      )}
    </Box>
  );
};
