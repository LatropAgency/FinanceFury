import { useState } from "react";
import { Box, Typography, Tooltip } from "@mui/material";
import CheckIcon from "@mui/icons-material/Check";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";

type ClickToCopyCellProps = {
  value: string | number | null;
  masked?: boolean;
};

export const ClickToCopyCell = ({ value, masked }: ClickToCopyCellProps) => {
  const [copied, setCopied] = useState(false);
  const displayValue = value === null || value === undefined ? "—" : String(value);

  const handleCopy = () => {
    if (!value || value === "—") return;
    navigator.clipboard.writeText(String(value)).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Tooltip title={copied ? "Copied!" : "Click to copy"} arrow enterTouchDelay={0}>
      <Box
        onClick={handleCopy}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") handleCopy(); }}
        role="button"
        tabIndex={0}
        aria-label={`Copy value: ${displayValue}`}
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
          {masked && displayValue !== "—" ? (
            <span style={{ filter: "blur(3px)", userSelect: "none" }}>
              {displayValue}
            </span>
          ) : (
            displayValue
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
            }}
          />
        )}
      </Box>
    </Tooltip>
  );
};
