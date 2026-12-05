import { Box, Button, Typography } from "@mui/material";
import { ReactNode } from "react";

type EmptyStateProps = {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: ReactNode;
  "data-test-id"?: string;
};

export const EmptyState = ({
  title,
  description,
  actionLabel,
  onAction,
  icon,
  "data-test-id": testId = "empty-state",
}: EmptyStateProps) => {
  return (
    <Box textAlign="center" py={4} px={2} data-test-id={testId}>
      {icon ? <Box sx={{ mb: 1.5 }}>{icon}</Box> : null}
      <Typography variant="h6" gutterBottom>
        {title}
      </Typography>
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ mb: actionLabel && onAction ? 3 : 0, maxWidth: 420, mx: "auto" }}
      >
        {description}
      </Typography>
      {actionLabel && onAction ? (
        <Button variant="contained" onClick={onAction} data-test-id={`${testId}-action`}>
          {actionLabel}
        </Button>
      ) : null}
    </Box>
  );
};