/**
 * Single source of truth for form-control skins — every input and select in
 * pages and sheets shares one look via these constants.
 *
 * `min-w-0` is load-bearing: flex/grid children default to min-width:auto and
 * refuse to shrink below their content's intrinsic width — that was the root
 * cause of the 390px input overlaps fixed earlier.
 */

const skin =
  "rounded-lg border border-gray-300 bg-white text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100";

/** Full-width text/number/date inputs (forms, sheets). */
export const inputClass = `w-full min-w-0 ${skin} px-3 py-2`;

/** Selects: same skin, width left to the caller. */
export const selectClass = `min-w-0 ${skin} px-3 py-2`;

/** Compact variant for dense bars (AsOfBar, custom date range row). */
export const compactClass = `min-w-0 ${skin} px-2 py-1`;