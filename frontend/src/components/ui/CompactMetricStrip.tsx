import { Box, Stack, Tooltip, Typography } from "@mui/material";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";

type CompactMetric = {
  label: string;
  value: string;
  hint?: string;
};

type CompactMetricStripProps = {
  metrics: Array<CompactMetric>;
  testId?: string;
  masked?: boolean;
};

export const CompactMetricStrip = ({
  metrics,
  testId,
  masked,
}: CompactMetricStripProps) => {
  if (!metrics.length) return null;

  return (
    <Box
      data-test-id={testId}
      sx={{
        bgcolor: "var(--surface-chip)",
        border: "1px solid var(--border-subtle)",
        borderRadius: "var(--radius-md)",
        px: { xs: 2, sm: 3 },
        py: 1.75,
      }}
    >
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={{ xs: 0.75, sm: 2 }}
        alignItems="center"
        divider={
          <Box sx={{ width: 1, height: 1, display: { xs: "none", sm: "block" }, border: "1px solid var(--border-subtle)" }} />
        }
      >
        {metrics.map((metric, index) => (
          <Stack
            key={metric.label}
            direction="row"
            alignItems="center"
            spacing={0.75}
            sx={{
              flexShrink: 0,
              // In column mode (<sm) the dot divider is hidden, so separate rows
              // with a hairline + padding instead of letting them float together.
              ...(index < metrics.length - 1 && {
                pb: { xs: 0.5 },
                borderBottom: {
                  xs: "1px solid var(--border-subtle)",
                  sm: "none",
                },
              }),
            }}
          >
            <Typography
              variant="caption"
              sx={{
                fontWeight: 500,
                color: "var(--text-muted)",
                fontSize: "0.6875rem",
                letterSpacing: "0.04em",
                textTransform: "uppercase",
              }}
            >
              {metric.label}
            </Typography>
            <Box sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
              <Typography
                variant="body2"
                component="span"
                sx={{
                  fontWeight: 500,
                  fontVariantNumeric: "tabular-nums",
                  color: masked ? undefined : "var(--text-primary)",
                }}
              >
                {masked && metric.value !== "—" && metric.value !== "" ? (
                  <span style={{ filter: "blur(4px)", userSelect: "none" }}>
                    {metric.value}
                  </span>
                ) : (
                  metric.value
                )}
              </Typography>
              {metric.hint ? (
                <Tooltip title={metric.hint} arrow enterTouchDelay={0}>
                  <InfoOutlinedIcon
                    sx={{
                      fontSize: 13,
                      color: "var(--text-muted)",
                      cursor: "help",
                      flexShrink: 0,
                    }}
                  />
                </Tooltip>
              ) : null}
            </Box>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
};
