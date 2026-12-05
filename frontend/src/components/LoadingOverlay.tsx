import { Backdrop, Box, CircularProgress, Typography } from "@mui/material";

type LoadingOverlayProps = {
  message?: string;
  fullScreen?: boolean;
  "data-test-id"?: string;
};

export const LoadingOverlay = ({
  message,
  fullScreen = false,
  "data-test-id": testId = "loading-overlay",
}: LoadingOverlayProps) => {
  if (fullScreen) {
    return (
      <Backdrop
        open
        sx={{ zIndex: (theme) => theme.zIndex.modal + 1, color: "primary.main" }}
        data-test-id={testId}
      >
        <Box sx={{ textAlign: "center" }}>
          <CircularProgress color="inherit" aria-label={message ?? "Loading"} />
          {message ? (
            <Typography variant="body2" sx={{ mt: 1.5, color: "text.primary" }}>
              {message}
            </Typography>
          ) : null}
        </Box>
      </Backdrop>
    );
  }

  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        py: 4,
        minHeight: 120,
      }}
      role="status"
      aria-live="polite"
      data-test-id={testId}
    >
      <CircularProgress size={36} aria-hidden />
      {message ? (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          {message}
        </Typography>
      ) : null}
    </Box>
  );
};