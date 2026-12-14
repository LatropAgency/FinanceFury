/**
 * Google Drive REST client (appfolder). Snapshots are encrypted client-side;
 * only non-sensitive metadata lives in Drive appProperties so the restore list
 * can be shown without downloading/decrypting every file.
 */

import { getAccessToken } from "./auth";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const SNAPSHOT_PREFIX = "capital-";
const SNAPSHOT_EXT = ".enc";

export interface SnapshotMeta {
  fileId: string;
  name: string;
  modifiedTime: string;
  /** Non-sensitive metadata (plaintext appProperties). */
  schemaVersion: number;
  createdAt: string;
  keyFingerprint: string;
  checksum: string; // sha-256 hex of plaintext JSON
  counts: Record<string, number>; // accounts, operations, ...
  appVersion: number;
}

export interface DriveFile {
  id: string;
  name: string;
  modifiedTime: string;
  appProperties?: Record<string, string>;
}

async function driveFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await getAccessToken();
  const res = await fetch(`${DRIVE_API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
  if (res.status === 401) {
    // Token died despite our checks — surface re-auth.
    const { ReauthRequiredError } = await import("./auth");
    throw new ReauthRequiredError();
  }
  return res;
}

/** List our snapshot files in the appfolder, newest first. */
export async function listSnapshots(): Promise<SnapshotMeta[]> {
  // spaces=appDataFolder already scopes to the app's hidden folder; a parents
  // clause ("'capital-' in parents") is nonsense there and Drive 404s on it.
  const params = new URLSearchParams({
    q: `trashed=false and name contains '${SNAPSHOT_PREFIX}' and name contains '${SNAPSHOT_EXT}'`,
    orderBy: "modifiedTime desc",
    fields: "files(id,name,modifiedTime,appProperties)",
    pageSize: "50",
    spaces: "appDataFolder",
  });
  const res = await driveFetch(`/files?${params.toString()}`);
  if (!res.ok) throw new Error(`Drive list failed: ${res.status}`);
  const data = await res.json();
  return (data.files as DriveFile[]).map(fileToMeta).filter((m): m is SnapshotMeta => m !== null);
}

function fileToMeta(file: DriveFile): SnapshotMeta | null {
  const p = file.appProperties ?? {};
  if (!p.checksum || !p.keyFingerprint || !p.snapshotAt) return null;
  let counts: Record<string, number> = {};
  try {
    counts = JSON.parse(p.counts ?? "{}");
  } catch {
    counts = {};
  }
  return {
    fileId: file.id,
    name: file.name,
    modifiedTime: file.modifiedTime,
    schemaVersion: Number(p.schemaVersion ?? 0),
    createdAt: p.snapshotAt,
    keyFingerprint: p.keyFingerprint,
    checksum: p.checksum,
    counts,
    appVersion: Number(p.appVersion ?? 1),
  };
}

const RESUMABLE_THRESHOLD = 5 * 1024 * 1024;

export interface UploadInput {
  name: string;
  ciphertext: string; // base64 blob JSON {ivB64,tagB64,ciphertextB64}
  meta: Omit<SnapshotMeta, "fileId" | "name" | "modifiedTime">;
}

/** Upload a snapshot; multipart ≤5MB, resumable above. */
export async function uploadSnapshot(input: UploadInput): Promise<SnapshotMeta> {
  const appProperties: Record<string, string> = {
    snapshotAt: input.meta.createdAt,
    schemaVersion: String(input.meta.schemaVersion),
    keyFingerprint: input.meta.keyFingerprint,
    checksum: input.meta.checksum,
    counts: JSON.stringify(input.meta.counts),
    appVersion: String(input.meta.appVersion),
  };

  const metadata = { name: input.name, parents: ["appDataFolder"], appProperties };
  const body = JSON.stringify(metadata);

  if (body.length + input.ciphertext.length < RESUMABLE_THRESHOLD) {
    const boundary = "capital_snapshot_boundary";
    const payload =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${body}\r\n` +
      `--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n${input.ciphertext}\r\n` +
      `--${boundary}--`;
    const res = await driveFetch("/files?uploadType=multipart", {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body: payload,
    });
    if (!res.ok) throw new Error(`Drive upload failed: ${res.status}`);
    const file = (await res.json()) as DriveFile;
    return { ...input.meta, fileId: file.id, name: file.name, modifiedTime: file.modifiedTime };
  }

  // Resumable path.
  const initRes = await driveFetch("/files?uploadType=resumable", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body,
  });
  if (!initRes.ok) throw new Error(`Drive resumable init failed: ${initRes.status}`);
  const uploadUrl = initRes.headers.get("X-Goog-Upload-URL");
  if (!uploadUrl) throw new Error("Drive did not return resumable upload URL");

  const token = await getAccessToken();
  const putRes = await fetch(uploadUrl, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream" },
    body: input.ciphertext,
  });
  if (!putRes.ok) throw new Error(`Drive resumable upload failed: ${putRes.status}`);
  const file = (await putRes.json()) as DriveFile;
  return { ...input.meta, fileId: file.id, name: file.name, modifiedTime: file.modifiedTime };
}

/** Download + parse the encrypted blob of one snapshot. */
export async function downloadSnapshot(meta: SnapshotMeta): Promise<string> {
  const res = await driveFetch(`/files/${meta.fileId}?alt=media`);
  if (!res.ok) throw new Error(`Drive download failed: ${res.status}`);
  return res.text();
}

export async function deleteFile(fileId: string): Promise<void> {
  const res = await driveFetch(`/files/${fileId}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error(`Drive delete failed: ${res.status}`);
}

/** Compact UTC filename — no colons (filesystem/URL-safe). */
export function snapshotFileName(date = new Date()): string {
  const iso = date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z/, "Z");
  return `${SNAPSHOT_PREFIX}${iso}${SNAPSHOT_EXT}`;
}