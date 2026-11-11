import { Table, TableContainer, TableProps } from "@mui/material";

type ScrollableTableProps = TableProps & {
  minWidth?: number;
  "data-test-id"?: string;
};

/** Keeps wide tables inside their panel with horizontal scroll on small screens. */
export const ScrollableTable = ({
  children,
  minWidth = 720,
  size = "small",
  sx,
  "data-test-id": testId,
  ...tableProps
}: ScrollableTableProps) => (
  <TableContainer
    sx={{
      width: "100%",
      maxWidth: "100%",
      overflowX: "auto",
      WebkitOverflowScrolling: "touch",
    }}
  >
    <Table
      size={size}
      data-test-id={testId}
      {...tableProps}
      sx={{
        minWidth,
        whiteSpace: "nowrap",
        "& th, & td": {
          px: { xs: 1, sm: 1.25 },
        },
        ...sx,
      }}
    >
      {children}
    </Table>
  </TableContainer>
);
