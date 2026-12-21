/**
 * Backup-status channel — reactive view of the meta rows runBackup() records
 * (success: `lastBackupAt`; failure: `lastBackupErrorAt` + `lastBackupError`).
 * Shared by the App retry banner and the Settings health dot; `refresh()` is
 * called on mount, when the document becomes visible again (a background
 * backup may have failed while suspended), and after manual backup actions.
 */
import { defineStore } from "pinia";
import { ref } from "vue";
import { isSignedIn } from "@core/drive/auth";
import { getMeta } from "@core/db/schema";

export interface BackupError {
  at: string;
  message: string;
}

export const useSyncStore = defineStore("sync", () => {
  const lastBackupAt = ref<string | null>(null);
  const backupError = ref<BackupError | null>(null);
  const signedIn = ref(isSignedIn());

  async function refresh(): Promise<void> {
    signedIn.value = isSignedIn();
    try {
      const [at, errAt, errMsg] = await Promise.all([
        getMeta("lastBackupAt"),
        getMeta("lastBackupErrorAt"),
        getMeta("lastBackupError"),
      ]);
      lastBackupAt.value = at ?? null;
      backupError.value = errAt ? { at: errAt, message: errMsg ?? "" } : null;
    } catch {
      // Meta read failed — keep previous values; banner/dot stay as they were.
    }
  }

  return { lastBackupAt, backupError, signedIn, refresh };
});