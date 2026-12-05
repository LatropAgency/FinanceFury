import { parseIsoDate } from "./dateFormat";

export type DateValidationError =
  | { type: "TO_BEFORE_FROM"; message: string }
  | { type: "RANGE_TOO_WIDE"; message: string; maxYears: number }
  | { type: "FUTURE_DATE"; message: string };

export type DateValidationResult =
  | { valid: true }
  | { valid: false; error: DateValidationError };

const MAX_RANGE_YEARS = 10;

const yearsBetween = (from: Date, to: Date): number =>
  (to.getTime() - from.getTime()) / (365.25 * 24 * 60 * 60 * 1000);

export const validateDateRange = (
  from: string,
  to: string,
  options?: { maxYears?: number; disallowFuture?: boolean },
): DateValidationResult => {
  const maxYears = options?.maxYears ?? MAX_RANGE_YEARS;
  const disallowFuture = options?.disallowFuture ?? true;

  if (!from || !to) {
    return { valid: true };
  }

  const fromDate = parseIsoDate(from);
  const toDate = parseIsoDate(to);
  if (!fromDate || !toDate) {
    return { valid: false, error: { type: "TO_BEFORE_FROM", message: "Enter valid dates." } };
  }

  if (toDate < fromDate) {
    return {
      valid: false,
      error: { type: "TO_BEFORE_FROM", message: '"To" date must be on or after "From".' },
    };
  }

  if (disallowFuture) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (toDate > today || fromDate > today) {
      return {
        valid: false,
        error: { type: "FUTURE_DATE", message: "Date range cannot be in the future." },
      };
    }
  }

  if (yearsBetween(fromDate, toDate) > maxYears) {
    return {
      valid: false,
      error: {
        type: "RANGE_TOO_WIDE",
        message: `Maximum range is ${maxYears} years.`,
        maxYears,
      },
    };
  }

  return { valid: true };
};

export const formatDateValidationError = (error: DateValidationError): string => error.message;