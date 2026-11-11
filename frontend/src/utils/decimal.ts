/** Normalize user decimal input: trim, spaces out, comma → dot. */
export const normalizeDecimalInput = (raw: string): string => {
  return raw.trim().replace(/\s/g, "").replace(",", ".");
};

/** True when value looks like a finite decimal (dot or comma). */
export const isValidDecimalInput = (raw: string): boolean => {
  const normalized = normalizeDecimalInput(raw);
  if (!normalized) {
    return false;
  }
  return /^-?\d+(\.\d+)?$/.test(normalized);
};

/**
 * Format a decimal for display without forcing 2 places.
 * Keeps up to `maxDigits` fraction digits from the source string when possible
 * so crypto amounts like 0.01010807 stay exact.
 */
export const formatDecimal = (
  value: string | number | null | undefined,
  maxDigits = 8,
): string => {
  if (value === null || value === undefined || value === "") {
    return "—";
  }

  const source =
    typeof value === "number"
      ? normalizeDecimalInput(value.toFixed(maxDigits))
      : normalizeDecimalInput(String(value));

  if (!/^-?\d+(\.\d+)?$/.test(source)) {
    return String(value);
  }

  const negative = source.startsWith("-");
  const abs = negative ? source.slice(1) : source;
  const [intRaw, fracRaw = ""] = abs.split(".");
  const trimmedFrac = fracRaw.replace(/0+$/, "").slice(0, maxDigits);
  const frac =
    trimmedFrac.length === 0 ? "00" : trimmedFrac.length === 1 ? `${trimmedFrac}0` : trimmedFrac;

  const intFormatted = Number(intRaw).toLocaleString("ru-RU", { maximumFractionDigits: 0 });
  return `${negative ? "-" : ""}${intFormatted},${frac}`;
};
