import { Card, CardContent, Stack, Tooltip, Typography } from "@mui/material";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";

type HeroMetricCardProps = {
  title: string;
  value: string;
  subtitle?: string;
  hint?: string;
  testId?: string;
  masked?: boolean;
};

export const HeroMetricCard = ({
  title,
  value,
  subtitle,
  hint,
  testId,
  masked,
}: HeroMetricCardProps) => {
  return (
    <Card
      data-test-id={testId}
      elevation={0}
      sx={{
        height: "100%",
        minWidth: 0,
        bgcolor: "var(--bg-surface)",
        border: "1px solid var(--border-subtle)",
        borderRadius: "var(--radius-md)",
        transition: "border-color var(--transition-fast)",
        "&:hover": {
          borderColor: "rgba(255, 255, 255, 0.12)",
        },
      }}
    >
      <CardContent sx={{ py: 1.25, px: 2.5, "&:last-child": { pb: 1.25 } }}>
        <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mb: 0.75 }}>
          <Typography
            variant="body2"
            sx={{
              fontWeight: 500,
              fontSize: "0.8125rem",
              color: "var(--text-secondary)",
              letterSpacing: "0.02em",
              flex: 1,
              minWidth: 0,
            }}
          >
            {title}
          </Typography>
          {hint ? (
            <Tooltip title={hint} arrow placement="top" enterTouchDelay={0}>
              <InfoOutlinedIcon
                sx={{
                  fontSize: 15,
                  color: "var(--text-muted)",
                  cursor: "help",
                  flexShrink: 0,
                }}
                aria-label={hint}
                data-test-id={`${testId}-hint`}
              />
            </Tooltip>
          ) : null}
        </Stack>
        <Typography
          variant="h6"
          component="p"
          sx={{
            fontWeight: 600,
            lineHeight: 1.3,
            overflowWrap: "anywhere",
            wordBreak: "break-word",
            fontVariantNumeric: "tabular-nums",
            fontSize: { xs: "1rem", sm: "1.15rem", md: "1.25rem" },
            color: masked ? undefined : "var(--text-primary)",
          }}
        >
          {masked && value !== "—" && value !== "" ? (
            <span style={{ filter: "blur(6px)", userSelect: "none", letterSpacing: "0.15em" }}>
              {value}
            </span>
          ) : (
            value
          )}
        </Typography>
        {subtitle ? (
          <Typography
            variant="caption"
            sx={{
              display: "block",
              mt: 0.5,
              color: "var(--text-muted)",
              fontSize: "0.75rem",
            }}
          >
            {subtitle}
          </Typography>
        ) : null}
      </CardContent>
    </Card>
  );
};
