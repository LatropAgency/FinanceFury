/** Pure helpers for the Drive snapshot history list (grouping + counts diff). */

import type { SnapshotMeta } from "@core/drive/api";

/** Local-time YYYY-MM-DD key; UTC slicing would misplace copies made 00:00–03:59 local (UTC+X). */
export function localDayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("en-CA"); // en-CA formats as YYYY-MM-DD
}

export interface SnapshotGroup {
  /** Day of `meta.createdAt`, YYYY-MM-DD (local time). */
  day: string;
  metas: SnapshotMeta[];
  /** Sum of stored sizes; snapshots without `size` count as 0. */
  bytes: number;
}

/** Groups snapshots by creation day (local time), preserving input order. */
export function groupSnapshotsByDay(snapshots: SnapshotMeta[]): SnapshotGroup[] {
  const groups: SnapshotGroup[] = [];
  const byDay = new Map<string, SnapshotGroup>();
  for (const meta of snapshots) {
    const day = localDayKey(meta.createdAt);
    let group = byDay.get(day);
    if (!group) {
      group = { day, metas: [], bytes: 0 };
      byDay.set(day, group);
      groups.push(group);
    }
    group.metas.push(meta);
    group.bytes += meta.size ?? 0;
  }
  return groups;
}

export interface CountsDiffRow {
  key: string;
  snapshot: number;
  current: number;
  /** snapshot − current: restoring the copy would add |delta| rows of that kind. */
  delta: number;
}

/** Collections present in Drive snapshots (backup.ts `meta.counts`), in display order. */
export const SNAPSHOT_DIFF_KEYS = [
  "accounts",
  "instruments",
  "operations",
  "import_batches",
  "balance_snapshots",
  // v2+ only; v1 metas carry no goals count (callers drop the row for those).
  "goals",
] as const;

/** Per-collection counts of a snapshot vs the current local state (missing keys = 0). */
export function diffSnapshotCounts(
  snapshotCounts: Record<string, number>,
  currentCounts: Record<string, number>,
): CountsDiffRow[] {
  return SNAPSHOT_DIFF_KEYS.map((key) => {
    const snapshot = snapshotCounts[key] ?? 0;
    const current = currentCounts[key] ?? 0;
    return { key, snapshot, current, delta: snapshot - current };
  });
}