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
    <Card data-test-id={testId} elevation={0} sx={{ border: "1px solid", borderColor: "divider" }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            {title}
          </Typography>
          {hint ? (
            <Tooltip title={hint} arrow enterTouchDelay={0}>
              <InfoOutlinedIcon
                sx={{ fontSize: 16, color: "text.secondary", cursor: "help" }}
                aria-label={hint}
                data-test-id={testId ? `${testId}-hint` : undefined}
              />
            </Tooltip>
          ) : null}
        </Stack>
        <Typography variant="h5" component="p">
          {value}
        </Typography>
        {subtitle ? (
          <Typography variant="caption" color="text.secondary">
            {subtitle}
          </Typography>
        ) : null}
      </CardContent>
    </Card>
  );
};
