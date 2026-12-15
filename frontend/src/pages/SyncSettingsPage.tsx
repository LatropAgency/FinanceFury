import CloudSyncIcon from "@mui/icons-material/CloudSync";
import ContentPasteIcon from "@mui/icons-material/ContentPaste";
import HistoryIcon from "@mui/icons-material/History";
import KeyIcon from "@mui/icons-material/Key";
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  Paper,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";

import { getMeta } from "../db/schema";
import { clearSession, ReauthRequiredError } from "../drive/auth";
import { listSnapshots, type SnapshotMeta } from "../drive/api";
import { exportKey, importKey, storedKeyFingerprint } from "../crypto/snapshotCrypto";
import { runBackup } from "../sync/backup";
import { isAutoBackupEnabled, setAutoBackupEnabled } from "../sync/autoBackup";
import { restoreSpecific } from "../sync/restore";
import { migrateFromBackend, type MigrationResult } from "../migration/seed";
import { CHART_PAPER_PADDING, PAGE_STACK_SPACING } from "../theme/layoutTokens";

/**
 * SyncSettingsPage — encrypted Google Drive backup settings.
 *
 * Drive is the authoritative store; the local DB is a working cache.
 * - Status: sign-in state, last backup, key fingerprint.
 * - Back up now / auto-backup toggle.
 * - Snapshot picker: restore the latest or any older snapshot.
 * - Recovery key: export (shown once) / import on a new device.
 * - One-time migration from the old backend.
 */

const describeError = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

export const SyncSettingsPage = () => {
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [autoBackup, setAutoBackup] = useState(false);

  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [backupDone, setBackupDone] = useState<string | null>(null);

  const [snapshots, setSnapshots] = useState<SnapshotMeta[] | null>(null);
  const [snapshotsBusy, setSnapshotsBusy] = useState(false);
  const [snapshotsError, setSnapshotsError] = useState<string | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<SnapshotMeta | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);

  const [keyDialogOpen, setKeyDialogOpen] = useState(false);
  const [exportedKey, setExportedKey] = useState("");
  const [keyImportValue, setKeyImportValue] = useState("");
  const [keyMessage, setKeyMessage] = useState<{ severity: "success" | "error"; text: string } | null>(null);

  const [migrateBusy, setMigrateBusy] = useState(false);
  const [migrateResult, setMigrateResult] = useState<MigrationResult | null>(null);
  const [migrateError, setMigrateError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLastBackupAt((await getMeta("lastBackupAt")) ?? null);
    setFingerprint(storedKeyFingerprint());
    setAutoBackup(await isAutoBackupEnabled());
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // A dead refresh token means the user must re-authenticate: drop the session
  // so BootGate shows the sign-in screen on reload.
  const handleAuthError = useCallback((err: unknown): boolean => {
    if (err instanceof ReauthRequiredError) {
      clearSession();
      window.location.reload();
      return true;
    }
    return false;
  }, []);

  const handleBackupNow = useCallback(async () => {
    setBackupBusy(true);
    setBackupError(null);
    setBackupDone(null);
    try {
      const result = await runBackup();
      setBackupDone(
        `Snapshot uploaded (${Object.values(result.meta.counts).reduce((a, b) => a + b, 0)} records)` +
          (result.pruned > 0 ? `; pruned ${result.pruned} older snapshot(s)` : "") + ".",
      );
      await loadStatus();
    } catch (err) {
      if (!handleAuthError(err)) setBackupError(describeError(err));
    } finally {
      setBackupBusy(false);
    }
  }, [handleAuthError, loadStatus]);

  const handleAutoBackupToggle = useCallback((enabled: boolean) => {
    setAutoBackup(enabled);
    setAutoBackupEnabled(enabled);
  }, []);

  const refreshSnapshots = useCallback(async () => {
    setSnapshotsBusy(true);
    setSnapshotsError(null);
    try {
      setSnapshots(await listSnapshots());
    } catch (err) {
      if (!handleAuthError(err)) setSnapshotsError(describeError(err));
    } finally {
      setSnapshotsBusy(false);
    }
  }, [handleAuthError]);

  const handleRestore = useCallback(async () => {
    if (!restoreTarget) return;
    setRestoreBusy(true);
    setSnapshotsError(null);
    try {
      await restoreSpecific(restoreTarget);
      setRestoreTarget(null);
      // Reload so every page re-reads the restored DB.
      window.location.reload();
    } catch (err) {
      if (!handleAuthError(err)) setSnapshotsError(`Restore failed: ${describeError(err)}`);
      setRestoreBusy(false);
    }
  }, [handleAuthError, restoreTarget]);

  const handleExportKey = useCallback(() => {
    try {
      setExportedKey(exportKey());
      setKeyDialogOpen(true);
    } catch (err) {
      setKeyMessage({ severity: "error", text: describeError(err) });
    }
  }, []);

  const handleImportKey = useCallback(async () => {
    setKeyMessage(null);
    try {
      await importKey(keyImportValue.trim());
      setKeyImportValue("");
      setFingerprint(storedKeyFingerprint());
      setKeyMessage({ severity: "success", text: "Recovery key imported. Future restores use it." });
    } catch (err) {
      setKeyMessage({ severity: "error", text: `Key import failed: ${describeError(err)}` });
    }
  }, [keyImportValue]);

  const handleMigrate = useCallback(async () => {
    setMigrateBusy(true);
    setMigrateError(null);
    setMigrateResult(null);
    try {
      const result = await migrateFromBackend();
      setMigrateResult(result);
    } catch (err) {
      setMigrateError(describeError(err));
    } finally {
      setMigrateBusy(false);
    }
  }, []);

  const copyExportedKey = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(exportedKey);
    } catch {
      // Clipboard may be unavailable; the key stays visible for manual copy.
    }
  }, [exportedKey]);

  return (
    <Stack spacing={PAGE_STACK_SPACING} data-test-id="page-sync-settings">
      <Typography variant="h4" sx={{ typography: { xs: "h5", sm: "h4" } }}>
        Drive Backup
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Your data is encrypted in the browser and stored in a hidden app folder in your
        Google Drive. The last 5 snapshots are kept; the newest one restores automatically
        on a new device.
      </Typography>

      {/* Status + actions */}
      <Paper sx={{ p: CHART_PAPER_PADDING, bgcolor: "var(--bg-elevated)" }} elevation={0}>
        <Stack spacing={2}>
          <Stack direction="row" spacing={2} alignItems="center">
            <CloudSyncIcon color="success" sx={{ fontSize: 32 }} />
            <Stack sx={{ flex: 1 }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                Connected to Google Drive
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Last backup: {lastBackupAt ? new Date(lastBackupAt).toLocaleString() : "never"}
              </Typography>
              {fingerprint && (
                <Typography variant="body2" color="text.secondary">
                  Key fingerprint: <code>{fingerprint}</code>
                </Typography>
              )}
            </Stack>
            <Stack alignItems="flex-end">
              <Switch
                checked={autoBackup}
                onChange={(e) => handleAutoBackupToggle(e.target.checked)}
              />
              <Typography variant="caption" color="text.secondary">
                Auto-backup (30 min)
              </Typography>
            </Stack>
          </Stack>
          <Stack direction="row" spacing={1.5} flexWrap="wrap">
            <Button
              variant="contained"
              onClick={() => void handleBackupNow()}
              disabled={backupBusy}
              startIcon={<CloudSyncIcon />}
            >
              {backupBusy ? "Backing up…" : "Back up now"}
            </Button>
          </Stack>
          {backupDone && <Alert severity="success" onClose={() => setBackupDone(null)}>{backupDone}</Alert>}
          {backupError && <Alert severity="error" onClose={() => setBackupError(null)}>{backupError}</Alert>}
        </Stack>
      </Paper>

      {/* Snapshot picker */}
      <Paper sx={{ p: CHART_PAPER_PADDING, bgcolor: "var(--bg-elevated)" }} elevation={0}>
        <Stack spacing={2}>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <HistoryIcon color="action" />
            <Typography variant="subtitle1" sx={{ fontWeight: 600, flex: 1 }}>
              Snapshots in Drive
            </Typography>
            <Button
              size="small"
              onClick={() => void refreshSnapshots()}
              disabled={snapshotsBusy}
            >
              {snapshotsBusy ? "Loading…" : snapshots ? "Refresh" : "Load snapshots"}
            </Button>
          </Stack>
          {snapshotsError && <Alert severity="error" onClose={() => setSnapshotsError(null)}>{snapshotsError}</Alert>}
          {snapshots && snapshots.length === 0 && (
            <Typography variant="body2" color="text.secondary">
              No snapshots yet — use “Back up now” to create the first one.
            </Typography>
          )}
          {snapshots?.map((snap) => (
            <Stack
              key={snap.fileId}
              direction="row"
              spacing={1.5}
              alignItems="center"
              flexWrap="wrap"
              divider={<Divider orientation="vertical" flexItem />}
            >
              <Stack sx={{ flex: 1, minWidth: 180 }}>
                <Typography variant="body2" sx={{ fontFamily: "var(--font-mono)" }}>
                  {snap.name}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {new Date(snap.modifiedTime).toLocaleString()}
                  {snap.keyFingerprint && snap.keyFingerprint !== fingerprint
                    ? " · different key"
                    : ""}
                </Typography>
              </Stack>
              <Stack direction="row" spacing={0.5} flexWrap="wrap">
                {Object.entries(snap.counts).map(([k, v]) => (
                  <Chip key={k} size="small" variant="outlined" label={`${k}: ${v}`} />
                ))}
              </Stack>
              <Button size="small" onClick={() => setRestoreTarget(snap)} disabled={restoreBusy}>
                Restore
              </Button>
            </Stack>
          ))}
        </Stack>
      </Paper>

      {/* Recovery key */}
      <Paper sx={{ p: CHART_PAPER_PADDING, bgcolor: "var(--bg-elevated)" }} elevation={0}>
        <Stack spacing={2}>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <KeyIcon color="action" />
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              Recovery key
            </Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary">
            Without this key your Drive snapshots cannot be decrypted — not even by us.
            Export it once, store it somewhere safe (e.g. a password manager), and use it
            to restore on a new device.
          </Typography>
          <Stack direction="row" spacing={1.5} flexWrap="wrap">
            <Button variant="outlined" onClick={handleExportKey}>
              Export recovery key
            </Button>
          </Stack>
          <Divider />
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} alignItems={{ sm: "center" }}>
            <TextField
              label="Import recovery key (base64)"
              value={keyImportValue}
              onChange={(e) => setKeyImportValue(e.target.value)}
              fullWidth
            />
            <Button
              variant="outlined"
              disabled={!keyImportValue.trim()}
              onClick={() => void handleImportKey()}
            >
              Import
            </Button>
          </Stack>
          {keyMessage && (
            <Alert severity={keyMessage.severity} onClose={() => setKeyMessage(null)}>
              {keyMessage.text}
            </Alert>
          )}
        </Stack>
      </Paper>

      {/* One-time migration from the old backend */}
      <Paper sx={{ p: CHART_PAPER_PADDING, bgcolor: "var(--bg-elevated)" }} elevation={0}>
        <Stack spacing={2}>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <ContentPasteIcon color="action" />
            <Typography variant="subtitle1" sx={{ fontWeight: 600, flex: 1 }}>
              Migrate from the old server
            </Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary">
            Copies accounts, instruments, operations, import batches, balance history and
            cached prices/FX from the legacy backend into this app, then leaves the data on
            the server untouched. Re-running is safe — it replaces local user data.
          </Typography>
          <Stack direction="row" spacing={1.5}>
            <Button
              variant="outlined"
              onClick={() => void handleMigrate()}
              disabled={migrateBusy}
            >
              {migrateBusy ? "Migrating…" : "Migrate now"}
            </Button>
          </Stack>
          {migrateResult && (
            <Alert
              severity="success"
              onClose={() => {
                setMigrateResult(null);
                window.location.reload();
              }}
            >
              Migration complete (as of {new Date(migrateResult.updated_at).toLocaleString()}):{" "}
              {Object.entries(migrateResult.counts)
                .map(([k, v]) => `${k} ${v}`)
                .join(", ")}
              . Reload the page to see the data.
            </Alert>
          )}
          {migrateError && <Alert severity="error" onClose={() => setMigrateError(null)}>{migrateError}</Alert>}
        </Stack>
      </Paper>

      {/* Restore confirmation */}
      <Dialog open={restoreTarget !== null} onClose={() => setRestoreTarget(null)}>
        <DialogTitle>Restore snapshot?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {restoreTarget?.name} ({restoreTarget ? new Date(restoreTarget.modifiedTime).toLocaleString() : ""})
            will replace <strong>all local data</strong>. Anything not backed up to Drive
            since that snapshot will be lost.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRestoreTarget(null)}>Cancel</Button>
          <Button variant="contained" color="warning" onClick={() => void handleRestore()} disabled={restoreBusy}>
            {restoreBusy ? "Restoring…" : "Restore"}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Recovery key export — shown once per open */}
      <Dialog open={keyDialogOpen} onClose={() => setKeyDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Your recovery key</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            Copy and store this key now — the dialog can be reopened, but treat the key
            like a password. It is the only way to decrypt your snapshots if this device
            is lost.
          </DialogContentText>
          <TextField
            value={exportedKey}
            fullWidth
            multiline
            minRows={3}
            slotProps={{ htmlInput: { readOnly: true, style: { fontFamily: "var(--font-mono)" } } }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={copyExportedKey}>Copy</Button>
          <Button variant="contained" onClick={() => setKeyDialogOpen(false)}>
            Done
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
};