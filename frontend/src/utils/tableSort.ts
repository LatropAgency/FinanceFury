export type SortDirection = "asc" | "desc";

export type SortState = {
  key: string;
  direction: SortDirection;
};

export const compareSortValues = (
  left: string | number | null | undefined,
  right: string | number | null | undefined,
  direction: SortDirection,
): number => {
  const emptyLeft = left === null || left === undefined || left === "";
  const emptyRight = right === null || right === undefined || right === "";
  if (emptyLeft && emptyRight) {
    return 0;
  }
  if (emptyLeft) {
    return 1;
  }
  if (emptyRight) {
    return -1;
  }

  const leftNumber = typeof left === "number" ? left : Number(left);
  const rightNumber = typeof right === "number" ? right : Number(right);
  const bothNumeric =
    typeof left === "number" ||
    typeof right === "number" ||
    (!Number.isNaN(leftNumber) &&
      !Number.isNaN(rightNumber) &&
      String(left).trim() !== "" &&
      String(right).trim() !== "" &&
      /^-?\d+(\.\d+)?$/.test(String(left).trim()) &&
      /^-?\d+(\.\d+)?$/.test(String(right).trim()));

  let result = 0;
  if (bothNumeric && !Number.isNaN(leftNumber) && !Number.isNaN(rightNumber)) {
    result = leftNumber - rightNumber;
  } else {
    result = String(left).localeCompare(String(right), undefined, {
      numeric: true,
      sensitivity: "base",
    });
  }
  return direction === "asc" ? result : -result;
};

export const sortRows = <T,>(
  rows: Array<T>,
  sort: SortState | null,
  getValue: (row: T, key: string) => string | number | null | undefined,
): Array<T> => {
  if (!sort) {
    return rows;
  }
  return [...rows].sort((left, right) =>
    compareSortValues(getValue(left, sort.key), getValue(right, sort.key), sort.direction),
  );
};

export const nextSortState = (current: SortState | null, key: string): SortState => {
  if (current?.key === key) {
    return {
      key,
      direction: current.direction === "asc" ? "desc" : "asc",
    };
  }
  return { key, direction: "asc" };
};
