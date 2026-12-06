import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { Card, CardContent, Stack, Tooltip, Typography } from "@mui/material";

type KpiCardProps = {
  title: string;
  value: string;
  subtitle?: string;
  hint?: string;
  testId?: string;
};

export const KpiCard = ({ title, value, subtitle, hint, testId }: KpiCardProps) => {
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
      <CardContent sx={{ py: 1.5, px: 2.5, "&:last-child": { pb: 1.5 } }}>
        <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 0.75, minWidth: 0 }}>
          <Typography variant="body2" color="text.secondary" noWrap sx={{ minWidth: 0 }}>
            {title}
          </Typography>
          {hint ? (
            <Tooltip title={hint} arrow enterTouchDelay={0}>
              <InfoOutlinedIcon
                sx={{ fontSize: 16, color: "text.secondary", cursor: "help", flexShrink: 0 }}
                aria-label={hint}
                data-test-id={testId ? `${testId}-hint` : undefined}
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
            fontSize: { xs: "1.05rem", sm: "1.15rem", md: "1.25rem" },
          }}
        >
          {value}
        </Typography>
        {subtitle ? (
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
            {subtitle}
          </Typography>
        ) : null}
      </CardContent>
    </Card>
  );
};
