import { TablePagination } from "@mui/material";
import { ChangeEvent } from "react";

import { PAGE_SIZE_OPTIONS } from "../hooks/useClientPagination";

type TablePaginationBarProps = {
  count: number;
  page: number;
  pageSize: number;
  onPageChange: (event: unknown, page: number) => void;
  onPageSizeChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  testId: string;
};

export const TablePaginationBar = ({
  count,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  testId,
}: TablePaginationBarProps) => (
  <TablePagination
    component="div"
    count={count}
    page={count === 0 ? 0 : page}
    onPageChange={onPageChange}
    rowsPerPage={pageSize}
    onRowsPerPageChange={onPageSizeChange}
    rowsPerPageOptions={PAGE_SIZE_OPTIONS}
    data-test-id={testId}
  />
);
