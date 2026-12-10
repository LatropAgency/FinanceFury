/**
 * Module-level controller for the scheduled while-open backup interval.
 *
 * BootGate starts it when the app becomes ready (honouring the persisted
 * toggle); the Sync settings page flips it at runtime. Persisted in Dexie
 * meta as `autoBackupEnabled` (default: enabled).
 */
import { getMeta, setMeta } from "../db/schema";

import { startAutoBackup } from "./backup";

const AUTO_BACKUP_META_KEY = "autoBackupEnabled";

let stopFn: (() => void) | null = null;

export async function isAutoBackupEnabled(): Promise<boolean> {
  // Missing meta = default on.
  return (await getMeta(AUTO_BACKUP_META_KEY)) !== "false";
}

/** Stop the interval without persisting (used on teardown). */
export function stopAutoBackup(): void {
  stopFn?.();
  stopFn = null;
}

/** Start/stop the interval and persist the user's choice. */
export function setAutoBackupEnabled(enabled: boolean): void {
  stopAutoBackup();
  if (enabled) stopFn = startAutoBackup();
  void setMeta(AUTO_BACKUP_META_KEY, enabled ? "true" : "false");
}