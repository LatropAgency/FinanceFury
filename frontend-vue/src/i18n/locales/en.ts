/** English (secondary locale). Keep in sync with ru.ts. */
export default {
  app: { name: "FinanceFury" },
  tabs: {
    capital: "Capital",
    portfolio: "Portfolio",
    operations: "Operations",
    settings: "Settings",
  },
  boot: {
    starting: "Starting…",
    restoring: "Restoring your data from Drive…",
    evictRestore: "Local storage was cleared — restoring from Drive…",
    firstSnapshot: "Encrypting and uploading your first snapshot…",
    signInHint:
      "Sign in with Google to connect your encrypted Drive backup. Your data is encrypted in the browser before it leaves this device.",
    signInButton: "Sign in with Google",
    signInFailed: "Google sign-in did not complete. Please try again.",
    sessionExpired: "Your Google session expired. Sign in again to reconnect Drive.",
    driveUnreachableEmpty:
      "Drive is unreachable and there is no local data. Check your connection and retry.",
    unexpectedError: "Unexpected error while checking Drive: {message}",
    setupFailed: "Setup failed: {message}",
    keyRequiredTitle: "Recovery key required",
    keyRequiredMessage:
      "The newest snapshot was encrypted with a different key. Restore from an older snapshot, or import the recovery key you saved when this data was first backed up.",
    keyInputLabel: "Recovery key (base64)",
    keyImportButton: "Import key & restore",
    keyNoMatch: "That key does not match the snapshot either. Check the key and try again.",
    restoreFailed: "Restore failed: {message}",
  },
  cachedMode:
    "No Drive connection — working from the local cache. Backups resume automatically when Drive is reachable.",
  common: {
    retry: "Retry",
    cancel: "Cancel",
    save: "Save",
    delete: "Delete",
    close: "Close",
    back: "Back",
  },
  notFound: {
    title: "Page not found",
    back: "Go home",
  },
};