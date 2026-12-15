/**
 * First-launch gate: Google login is required before anything loads.
 *
 * Boot sequence:
 *  1. requestPersistence() (iOS Safari eviction guard) + handle OAuth redirect.
 *  2. Not signed in → sign-in screen (first launch or re-auth after invalid_grant).
 *  3. Signed in, setup incomplete → check Drive appfolder:
 *       - snapshots exist → restore latest (Drive is authoritative);
 *       - empty          → ensureKey + runBackup (snapshot #1);
 *       - unreachable    → cached mode if local DB has data, else blocked.
 *  4. Signed in, setup complete → token sanity check; DB evicted empty + Drive
 *     reachable → re-restore; network failure → cached mode banner.
 *
 * KeyMismatchError during restore stops the walk and offers key import.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Container,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";

import { getMeta, isDbEmpty, requestPersistence, setMeta } from "../db/schema";
import {
  handleRedirectIfNeeded,
  isSignedIn,
  ReauthRequiredError,
  startSignIn,
  getAccessToken,
} from "../drive/auth";
import { listSnapshots, type SnapshotMeta } from "../drive/api";
import { ensureKey, runBackup, scheduleVisibilityBackup } from "../sync/backup";
import { isAutoBackupEnabled, setAutoBackupEnabled, stopAutoBackup } from "../sync/autoBackup";
import { KeyMismatchError, restoreLatest } from "../sync/restore";
import { importKey } from "../crypto/snapshotCrypto";

const SETUP_META_KEY = "setupComplete";

type Phase =
  | { kind: "booting" }
  | { kind: "working"; label: string }
  | { kind: "signin"; note?: string }
  | { kind: "blocked"; message: string }
  | { kind: "key-required"; message: string }
  | { kind: "ready" };

const isNetworkError = (err: unknown): boolean =>
  !(err instanceof ReauthRequiredError) && !(err instanceof KeyMismatchError);

function GateCard({ children }: { children: React.ReactNode }) {
  return (
    <Container maxWidth="sm">
      <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center" }}>
        <Paper sx={{ width: "100%", p: 4 }}>{children}</Paper>
      </Box>
    </Container>
  );
}

export const BootGate = ({ children }: { children: React.ReactNode }) => {
  const [phase, setPhase] = useState<Phase>({ kind: "booting" });
  const [cachedMode, setCachedMode] = useState(false);
  const [keyInput, setKeyInput] = useState("");
  const bootedRef = useRef(false);

  const enterCachedMode = useCallback((dbEmpty: boolean) => {
    if (dbEmpty) {
      setPhase({ kind: "blocked", message: "Drive is unreachable and there is no local data. Check your connection and retry." });
    } else {
      setCachedMode(true);
      setPhase({ kind: "ready" });
    }
  }, []);

  const boot = useCallback(async () => {
    await requestPersistence().catch(() => false);

    let redirect: "signed-in" | "none" | "error" = "none";
    try {
      redirect = await handleRedirectIfNeeded();
    } catch {
      redirect = "error";
    }

    if (!isSignedIn()) {
      setPhase({
        kind: "signin",
        note: redirect === "error" ? "Google sign-in did not complete. Please try again." : undefined,
      });
      return;
    }

    // Signed in. Setup-complete installs skip the appfolder walk.
    const setupDone = (await getMeta(SETUP_META_KEY)) === "true";

    if (setupDone) {
      try {
        await getAccessToken();
        // Drive reachable: re-sync if local storage was evicted (iOS Safari).
        if (await isDbEmpty()) {
          const metas = await listSnapshots();
          if (metas.length > 0) {
            setPhase({ kind: "working", label: "Local storage was cleared — restoring from Drive…" });
            await restoreLatest();
          }
        }
        setCachedMode(false);
        setPhase({ kind: "ready" });
      } catch (err) {
        if (err instanceof ReauthRequiredError) {
          setPhase({ kind: "signin", note: "Your Google session expired. Sign in again to reconnect Drive." });
        } else if (isNetworkError(err)) {
          // Cached mode if we have local data; blocked otherwise.
          enterCachedMode(await isDbEmpty());
        } else {
          setPhase({ kind: "blocked", message: `Unexpected error while checking Drive: ${err instanceof Error ? err.message : String(err)}` });
        }
      }
      return;
    }

    // First launch: Drive appfolder decides init vs restore.
    let metas: SnapshotMeta[];
    try {
      metas = await listSnapshots();
    } catch (err) {
      if (err instanceof ReauthRequiredError) {
        setPhase({ kind: "signin", note: "Your Google session expired. Sign in again to connect Drive." });
      } else if (isNetworkError(err)) {
        enterCachedMode(await isDbEmpty());
      } else {
        setPhase({ kind: "blocked", message: `Unexpected error while checking Drive: ${err instanceof Error ? err.message : String(err)}` });
      }
      return;
    }

    try {
      if (metas.length > 0) {
        setPhase({ kind: "working", label: "Restoring your data from Drive…" });
        await restoreLatest();
      } else {
        setPhase({ kind: "working", label: "Encrypting and uploading your first snapshot…" });
        await ensureKey();
        await runBackup();
      }
      await setMeta(SETUP_META_KEY, "true");
      setCachedMode(false);
      setPhase({ kind: "ready" });
    } catch (err) {
      if (err instanceof KeyMismatchError) {
        setPhase({
          kind: "key-required",
          message:
            "The newest snapshot was encrypted with a different key. Restore from an older snapshot, or import the recovery key you saved when this data was first backed up.",
        });
      } else {
        setPhase({ kind: "blocked", message: `Setup failed: ${err instanceof Error ? err.message : String(err)}` });
      }
    }
  }, [enterCachedMode]);

  useEffect(() => {
    if (bootedRef.current) return; // React StrictMode double-mount guard.
    bootedRef.current = true;
    void boot();
  }, [boot]);

  // Backup triggers only once the app is live.
  useEffect(() => {
    if (phase.kind !== "ready") return;
    void isAutoBackupEnabled().then(setAutoBackupEnabled);
    const stopVisibility = scheduleVisibilityBackup();
    return () => {
      stopAutoBackup();
      stopVisibility();
    };
  }, [phase.kind]);

  if (phase.kind === "ready") {
    return (
      <>
        {cachedMode && (
          <Alert severity="warning" sx={{ borderRadius: 0 }}>
            No Drive connection — working from the local cache. Backups resume automatically when Drive is reachable.
          </Alert>
        )}
        {children}
      </>
    );
  }

  if (phase.kind === "booting" || phase.kind === "working") {
    const label = phase.kind === "working" ? phase.label : "Starting…";
    return (
      <GateCard>
        <Stack direction="row" spacing={2} alignItems="center" justifyContent="center">
          <CircularProgress size={24} />
          <Typography>{label}</Typography>
        </Stack>
      </GateCard>
    );
  }

  if (phase.kind === "signin") {
    return (
      <GateCard>
        <Stack spacing={2}>
          <Typography variant="h5">Capital</Typography>
          <Typography color="text.secondary">
            Sign in with Google to connect your encrypted Drive backup. Your data is encrypted in the
            browser before it leaves this device.
          </Typography>
          {phase.note && <Alert severity="info">{phase.note}</Alert>}
          <Button variant="contained" onClick={() => void startSignIn()}>
            Sign in with Google
          </Button>
        </Stack>
      </GateCard>
    );
  }

  if (phase.kind === "blocked") {
    return (
      <GateCard>
        <Stack spacing={2}>
          <Typography variant="h5">Capital</Typography>
          <Alert severity="error">{phase.message}</Alert>
          <Button variant="contained" onClick={() => void boot()}>
            Retry
          </Button>
        </Stack>
      </GateCard>
    );
  }

  // key-required
  return (
    <GateCard>
      <Stack spacing={2}>
        <Typography variant="h5">Recovery key required</Typography>
        <Alert severity="warning">{phase.message}</Alert>
        <TextField
          label="Recovery key (base64)"
          multiline
          minRows={3}
          value={keyInput}
          onChange={(e) => setKeyInput(e.target.value)}
        />
        <Stack direction="row" spacing={1}>
          <Button
            variant="contained"
            disabled={!keyInput.trim()}
            onClick={async () => {
              try {
                await importKey(keyInput.trim());
                setPhase({ kind: "working", label: "Restoring your data from Drive…" });
                await restoreLatest();
                await setMeta(SETUP_META_KEY, "true");
                setPhase({ kind: "ready" });
              } catch (err) {
                if (err instanceof KeyMismatchError) {
                  setPhase({ kind: "key-required", message: "That key does not match the snapshot either. Check the key and try again." });
                } else {
                  setPhase({ kind: "blocked", message: `Restore failed: ${err instanceof Error ? err.message : String(err)}` });
                }
              }
            }}
          >
            Import key & restore
          </Button>
          <Button onClick={() => void boot()}>Retry</Button>
        </Stack>
      </Stack>
    </GateCard>
  );
};