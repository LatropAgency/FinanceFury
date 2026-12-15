import CloudSyncIcon from "@mui/icons-material/CloudSync";
import {
  Alert,
  Button,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useRef } from "react";
import { useDispatch, useSelector } from "react-redux";

import { AppDispatch, RootState } from "../store";
import { clearSyncError, fetchSyncStatus, initiateAuth, runSync, resetSyncResult } from "../store/syncSlice";
import { CHART_PAPER_PADDING, PAGE_STACK_SPACING } from "../theme/layoutTokens";

/**
 * SyncSettingsPage — Google Drive sync settings.
 *
 * Flow:
 * 1. User clicks "Connect Google Drive" → opens auth popup
 * 2. Popup handles Google OAuth redirect → backend stores tokens
 * 3. Popup closes → frontend polls status (via interval)
 * 4. User clicks "Sync Now" → exports + imports data via Google Drive
 */

export const SyncSettingsPage = () => {
  const dispatch = useDispatch<AppDispatch>();
  const connected = useSelector((state: RootState) => state.sync.connected);
  const status = useSelector((state: RootState) => state.sync.status);
  const error = useSelector((state: RootState) => state.sync.error);
  const syncResult = useSelector((state: RootState) => state.sync.syncResult);
  const lastSyncAt = useSelector((state: RootState) => state.sync.last_sync_at);

  const popupRef = useRef<Window | null>(null);

  // Fetch status on mount and periodically while authenticating/syncing
  useEffect(() => {
    void dispatch(fetchSyncStatus());
  }, [dispatch]);

  useEffect(() => {
    if (status !== "authenticating" && status !== "syncing") return;

    const interval = setInterval(() => {
      void dispatch(fetchSyncStatus());
    }, 1000);

    return () => clearInterval(interval);
  }, [dispatch, status]);

  // Listen for auth completion from popup via postMessage
  useEffect(() => {
    const trustedOrigins = [
      window.location.href,
      "http://localhost:5173",
      "http://localhost:3000",
    ];

    const handler = (event: MessageEvent) => {
      // Only accept messages from trusted origins
      if (!trustedOrigins.includes(event.origin)) return;
      if (!event.data || typeof event.data !== "object") return;

      const msg = event.data as { type?: string; success?: boolean };
      if (msg.type === "sync_auth_complete" && msg.success) {
        void dispatch(fetchSyncStatus());
        if (popupRef.current) {
          popupRef.current.close();
          popupRef.current = null;
        }
      }

      if (msg.type === "sync_auth_error") {
        // Error is already shown via Redux state
        if (popupRef.current) {
          popupRef.current.close();
          popupRef.current = null;
        }
      }
    };

    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [dispatch]);

  const handleConnect = useCallback(() => {
    void dispatch(initiateAuth()).then((action) => {
      if (action.payload) {
        const { auth_url } = action.payload;
        // Open auth URL in popup
        popupRef.current = window.open(
          auth_url,
          "google-auth",
          "width=600,height=700,resizable,scrollbars",
        );

        // Close popup if user manually closes it before completing
        const checkClosed = setInterval(() => {
          if (popupRef.current && popupRef.current.closed) {
            clearInterval(checkClosed);
            popupRef.current = null;
          }
        }, 500);
      }
    });
  }, [dispatch]);

  // Need to import initiateAuth from the slice
  const handleSync = useCallback(() => {
    void dispatch(runSync("merge"));
  }, [dispatch]);

  const handleClearError = useCallback(() => {
    dispatch(clearSyncError());
  }, [dispatch]);

  return (
    <Stack spacing={PAGE_STACK_SPACING} data-test-id="page-sync-settings">
      <Typography variant="h4" sx={{ typography: { xs: "h5", sm: "h4" } }}>
        Google Drive Sync
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Back up and restore your data to Google Drive. Click "Sync Now" to export
        your local data, or import from a previous backup.
      </Typography>

      {/* Connection status */}
      <Paper sx={{ p: CHART_PAPER_PADDING, bgcolor: "var(--bg-elevated)" }} elevation={0}>
        <Stack direction="row" spacing={2} alignItems="center">
          <CloudSyncIcon
            color={connected ? "success" : "action"}
            sx={{ fontSize: 32 }}
          />
          <Stack>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              {connected ? "Connected to Google Drive" : "Not connected"}
            </Typography>
            {lastSyncAt && (
              <Typography variant="body2" color="text.secondary">
                Last sync: {new Date(lastSyncAt).toLocaleString()}
              </Typography>
            )}
          </Stack>
        </Stack>
      </Paper>

      {/* Action buttons */}
      <Stack direction="row" spacing={1.5}>
        {!connected ? (
          <Button
            variant="contained"
            onClick={handleConnect}
            disabled={status === "authenticating"}
            startIcon={<CloudSyncIcon />}
          >
            {status === "authenticating" ? "Connecting..." : "Connect Google Drive"}
          </Button>
        ) : (
          <>
            <Button
              variant="contained"
              onClick={handleSync}
              disabled={status === "syncing"}
              startIcon={<CloudSyncIcon />}
            >
              {status === "syncing" ? "Syncing..." : "Sync Now"}
            </Button>
            <Button
              variant="outlined"
              color="error"
              onClick={() => {
                // Disconnect: clear stored credentials (backend endpoint needed)
                dispatch(clearSyncError());
              }}
            >
              Disconnect
            </Button>
          </>
        )}
      </Stack>

      {/* Sync result */}
      {syncResult && (
        <Alert severity="success" onClose={() => dispatch(resetSyncResult())}>
          Sync complete: exported {syncResult.exported_count} records, imported{" "}
          {syncResult.imported_count} records.
        </Alert>
      )}

      {/* Error */}
      {error && (
        <Alert severity="error" onClose={handleClearError}>
          {error}
        </Alert>
      )}

      {/* Instructions when not connected */}
      {!connected && (
        <Paper sx={{ p: CHART_PAPER_PADDING, bgcolor: "var(--bg-elevated)" }} elevation={0}>
          <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1 }}>
            How it works
          </Typography>
          <Stack spacing={1}>
            <Typography variant="body2" color="text.secondary">
              1. Click "Connect Google Drive" and sign in with your Google account.
            </Typography>
            <Typography variant="body2" color="text.secondary">
              2. Grant permission to access your Google Drive.
            </Typography>
            <Typography variant="body2" color="text.secondary">
              3. Click "Sync Now" to export your local data to a file called{" "}
              <code>capital-sync.json</code> in your Google Drive root.
            </Typography>
            <Typography variant="body2" color="text.secondary">
              4. To restore, copy the backup file to your Google Drive and click
              "Sync Now" — it will merge with your local data.
            </Typography>
          </Stack>
        </Paper>
      )}
    </Stack>
  );
};
