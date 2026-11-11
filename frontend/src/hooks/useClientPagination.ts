import { ChangeEvent, useMemo, useState } from "react";

export const PAGE_SIZE_OPTIONS: Array<number> = [20, 50, 100, 200];
export const DEFAULT_PAGE_SIZE = 20;

export const useClientPagination = <T,>(rows: Array<T>, resetKey = "") => {
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [seenKey, setSeenKey] = useState(resetKey);

  if (seenKey !== resetKey) {
    setSeenKey(resetKey);
    setPage(0);
  }

  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);

  if (page !== safePage) {
    setPage(safePage);
  }

  const pagedRows = useMemo(() => {
    const start = safePage * pageSize;
    return rows.slice(start, start + pageSize);
  }, [pageSize, rows, safePage]);

  const handlePageChange = (_event: unknown, nextPage: number) => {
    setPage(nextPage);
  };

  const handlePageSizeChange = (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const next = Number(event.target.value);
    setPageSize(PAGE_SIZE_OPTIONS.includes(next) ? next : DEFAULT_PAGE_SIZE);
    setPage(0);
  };

  return {
    page: safePage,
    pageSize,
    pagedRows,
    total: rows.length,
    handlePageChange,
    handlePageSizeChange,
  };
};
