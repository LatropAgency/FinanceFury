/** Record timestamp / id helpers for client-side writes (money stays strings). */

/** ISO-8601 UTC timestamp for created_at / local_updated_at columns. */
export function nowIso(): string {
  return new Date().toISOString();
}

/** Client-generated record id (records keep string ids end-to-end). */
export function newId(): string {
  return crypto.randomUUID();
}