/** View state in the URL query: keeps screens bookmarkable without polluting
    history (pages write via router.replace, never push). */
import type { LocationQuery, LocationQueryRaw } from "vue-router";

/** First string value of a query param (arrays resolve to their first item). */
export function qStr(query: LocationQuery, key: string): string | null {
  const v = query[key];
  if (typeof v === "string") return v;
  return Array.isArray(v) ? (v[0] ?? null) : null;
}

/** Merge a patch into the current query; a null value deletes the key. */
export function mergeQuery(
  current: LocationQueryRaw,
  patch: Record<string, string | null>,
): LocationQueryRaw {
  const out: LocationQueryRaw = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key];
    else out[key] = value;
  }
  return out;
}