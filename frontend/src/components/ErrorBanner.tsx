import CloseIcon from "@mui/icons-material/Close";
import { Alert, Button, IconButton } from "@mui/material";
import { useEffect } from "react";

type ErrorBannerProps = {
  message: string;
  onRetry?: () => void;
  onDismiss: () => void;
  "data-test-id"?: string;
};

const AUTO_DISMISS_MS = 10_000;

export const ErrorBanner = ({
  message,
  onRetry,
  onDismiss,
  "data-test-id": testId = "error-banner",
}: ErrorBannerProps) => {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(), AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [message, onDismiss]);

  return (
    <Alert
      severity="error"
      variant="filled"
      sx={{ alignItems: "center" }}
      data-test-id={testId}
      action={
        <>
          {onRetry ? (
            <Button color="inherit" size="small" onClick={onRetry} data-test-id={`${testId}-retry`}>
              Retry
            </Button>
          ) : null}
          <IconButton
            size="small"
            color="inherit"
            aria-label="Dismiss error"
            onClick={onDismiss}
            data-test-id={`${testId}-dismiss`}
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </>
      }
    >
      {message}
    </Alert>
  );
};