import { useMemo, useState } from "react";

import { nextSortState, SortState, sortRows } from "../utils/tableSort";

export const useTableSort = <T,>(
  rows: Array<T>,
  getValue: (row: T, key: string) => string | number | null | undefined,
  initial?: SortState | null,
) => {
  const [sort, setSort] = useState<SortState | null>(initial ?? null);

  const sortedRows = useMemo(() => sortRows(rows, sort, getValue), [getValue, rows, sort]);

  const handleSort = (key: string) => {
    setSort((current) => nextSortState(current, key));
  };

  return {
    sortedRows,
    sort,
    handleSort,
  };
};
