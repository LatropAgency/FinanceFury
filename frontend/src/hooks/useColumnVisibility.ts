import { useCallback, useEffect, useMemo, useState } from "react";

export type ColumnOption = {
  id: string;
  label: string;
  /** Column cannot be hidden. */
  required?: boolean;
  /** Defaults to true. */
  defaultVisible?: boolean;
};

const buildDefaultVisible = (columns: Array<ColumnOption>): Record<string, boolean> => {
  const next: Record<string, boolean> = {};
  for (const column of columns) {
    next[column.id] = column.required ? true : column.defaultVisible !== false;
  }
  return next;
};

export const useColumnVisibility = (tableId: string, columns: Array<ColumnOption>) => {
  const columnKey = useMemo(
    () => `${tableId}:${columns.map((column) => column.id).join("|")}`,
    [columns, tableId],
  );
  const [visible, setVisible] = useState<Record<string, boolean>>(() =>
    buildDefaultVisible(columns),
  );

  useEffect(() => {
    setVisible(buildDefaultVisible(columns));
    // columnKey captures the column id set; avoid resetting on a new array each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columnKey]);

  const persist = useCallback((next: Record<string, boolean>) => {
    setVisible(next);
  }, []);

  const isVisible = useCallback((id: string) => visible[id] !== false, [visible]);

  const handleToggle = useCallback(
    (id: string) => {
      const column = columns.find((item) => item.id === id);
      if (!column || column.required) {
        return;
      }
      const currentlyOn = visible[id] !== false;
      if (currentlyOn) {
        const remaining = columns.filter((item) => item.id !== id && visible[item.id] !== false);
        if (remaining.length === 0) {
          return;
        }
      }
      persist({ ...visible, [id]: !currentlyOn });
    },
    [columns, persist, visible],
  );

  const handleReset = useCallback(() => {
    persist(buildDefaultVisible(columns));
  }, [columns, persist]);

  const handleShowAll = useCallback(() => {
    const next: Record<string, boolean> = {};
    for (const column of columns) {
      next[column.id] = true;
    }
    persist(next);
  }, [columns, persist]);

  return {
    columns,
    visible,
    isVisible,
    handleToggle,
    handleReset,
    handleShowAll,
  };
};
