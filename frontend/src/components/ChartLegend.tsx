import { Box, Stack, Typography } from "@mui/material";

export type ChartLegendItem = {
  id: string;
  label: string;
  color: string;
  visible: boolean;
  detail?: string;
  onToggle?: () => void;
};

type ChartLegendProps = {
  items: Array<ChartLegendItem>;
  testId?: string;
};

export const ChartLegend = ({ items, testId }: ChartLegendProps) => {
  if (!items.length) {
    return null;
  }

  return (
    <Stack
      direction="row"
      flexWrap="wrap"
      gap={1.5}
      sx={{ mb: 1.5 }}
      data-test-id={testId}
      component="ul"
      role="list"
    >
      {items.map((item) => (
        <Box
          component="li"
          key={item.id}
          role={item.onToggle ? "button" : undefined}
          tabIndex={item.onToggle ? 0 : undefined}
          aria-pressed={item.onToggle ? item.visible : undefined}
          onClick={item.onToggle}
          onKeyDown={(event) => {
            if (!item.onToggle) {
              return;
            }
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              item.onToggle();
            }
          }}
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: 0.5,
            opacity: item.visible ? 1 : 0.45,
            cursor: item.onToggle ? "pointer" : "default",
            userSelect: "none",
          }}
          data-test-id={testId ? `${testId}-${item.id}` : undefined}
        >
          <Box
            sx={{
              width: 12,
              height: 12,
              borderRadius: "50%",
              bgcolor: item.color,
              flexShrink: 0,
            }}
            aria-hidden
          />
          <Typography variant="body2" component="span">
            {item.label}
            {item.detail ? (
              <Typography component="span" variant="body2" color="text.secondary">
                {" "}
                ({item.detail})
              </Typography>
            ) : null}
          </Typography>
        </Box>
      ))}
    </Stack>
  );
};