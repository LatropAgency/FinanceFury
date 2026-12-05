import { Alert, Box, Button, Typography } from "@mui/material";
import { Component, type ErrorInfo, type ReactNode } from "react";

import { logClientError } from "../utils/errorLogger";

type ErrorBoundaryProps = {
  children: ReactNode;
};

type ErrorBoundaryState = {
  hasError: boolean;
};

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logClientError(error, { page: "root", action: "render" });
    // eslint-disable-next-line no-console
    console.error("[ErrorBoundary]", info.componentStack);
  }

  handleRetry = () => {
    this.setState({ hasError: false });
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <Box sx={{ p: 3, maxWidth: 520, mx: "auto", mt: 8 }} data-test-id="error-boundary">
        <Alert severity="error" sx={{ mb: 2 }}>
          Something went wrong while displaying this page.
        </Alert>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Reload the app to recover. If the problem continues, check the server connection.
        </Typography>
        <Button variant="contained" onClick={this.handleRetry} data-test-id="error-boundary-retry">
          Reload
        </Button>
      </Box>
    );
  }
}