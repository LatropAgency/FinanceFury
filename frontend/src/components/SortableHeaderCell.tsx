import { TableCell, TableSortLabel } from "@mui/material";

import { SortState } from "../utils/tableSort";

type SortableHeaderCellProps = {
  label: string;
  sortKey: string;
  sort: SortState | null;
  onSort: (key: string) => void;
  align?: "left" | "right" | "center";
  sortable?: boolean;
};

export const SortableHeaderCell = ({
  label,
  sortKey,
  sort,
  onSort,
  align = "left",
  sortable = true,
}: SortableHeaderCellProps) => {
  if (!sortable) {
    return <TableCell align={align}>{label}</TableCell>;
  }

  const active = sort?.key === sortKey;
  return (
    <TableCell align={align} sortDirection={active ? sort.direction : false}>
      <TableSortLabel
        active={active}
        direction={active ? sort.direction : "asc"}
        onClick={() => onSort(sortKey)}
        data-test-id={`sort-${sortKey}`}
      >
        {label}
      </TableSortLabel>
    </TableCell>
  );
};
