import ViewColumnIcon from "@mui/icons-material/ViewColumn";
import {
  Box,
  Button,
  Checkbox,
  Divider,
  FormControlLabel,
  IconButton,
  Menu,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import { MouseEvent, useState } from "react";

import { ColumnOption } from "../hooks/useColumnVisibility";

type ColumnVisibilityMenuProps = {
  columns: Array<ColumnOption>;
  visible: Record<string, boolean>;
  onToggle: (id: string) => void;
  onReset: () => void;
  onShowAll: () => void;
  testId?: string;
};

export const ColumnVisibilityMenu = ({
  columns,
  visible,
  onToggle,
  onReset,
  onShowAll,
  testId = "column-visibility",
}: ColumnVisibilityMenuProps) => {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const open = Boolean(anchorEl);

  const handleOpen = (event: MouseEvent<HTMLElement>) => {
    setAnchorEl(event.currentTarget);
  };

  const handleClose = () => {
    setAnchorEl(null);
  };

  return (
    <>
      <Tooltip title="Show or hide columns">
        <IconButton
          size="small"
          onClick={handleOpen}
          aria-label="Show or hide columns"
          aria-haspopup="menu"
          aria-expanded={open ? "true" : undefined}
          data-test-id={testId}
        >
          <ViewColumnIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Menu
        anchorEl={anchorEl}
        open={open}
        onClose={handleClose}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{
          list: { "data-test-id": `${testId}-menu` } as object,
          paper: { sx: { minWidth: 220, maxHeight: 420 } },
        }}
      >
        <Box sx={{ px: 2, py: 1 }}>
          <Typography variant="subtitle2">Columns</Typography>
        </Box>
        <Divider />
        <Stack sx={{ px: 2, py: 1, maxHeight: 280, overflowY: "auto" }}>
          {columns.map((column) => {
            const checked = visible[column.id] !== false;
            return (
              <FormControlLabel
                key={column.id}
                control={
                  <Checkbox
                    size="small"
                    checked={checked}
                    disabled={column.required}
                    onChange={() => onToggle(column.id)}
                    inputProps={{ "aria-label": `Toggle column ${column.label}` }}
                    data-test-id={`${testId}-${column.id}`}
                  />
                }
                label={column.label}
              />
            );
          })}
        </Stack>
        <Divider />
        <Stack direction="row" spacing={1} sx={{ px: 1.5, py: 1 }} justifyContent="flex-end">
          <Button size="small" onClick={onShowAll} data-test-id={`${testId}-show-all`}>
            All
          </Button>
          <Button size="small" onClick={onReset} data-test-id={`${testId}-reset`}>
            Reset
          </Button>
        </Stack>
      </Menu>
    </>
  );
};

type TableColumnsHeaderProps = {
  title: string;
  columns: Array<ColumnOption>;
  visible: Record<string, boolean>;
  onToggle: (id: string) => void;
  onReset: () => void;
  onShowAll: () => void;
  testId?: string;
  titleTestId?: string;
};

/** Section title with column visibility control aligned to the right. */
export const TableColumnsHeader = ({
  title,
  columns,
  visible,
  onToggle,
  onReset,
  onShowAll,
  testId,
  titleTestId,
}: TableColumnsHeaderProps) => (
  <Stack
    direction="row"
    alignItems="center"
    justifyContent="space-between"
    spacing={1}
    sx={{ mb: 1 }}
  >
    <Typography variant="h6" data-test-id={titleTestId}>
      {title}
    </Typography>
    <ColumnVisibilityMenu
      columns={columns}
      visible={visible}
      onToggle={onToggle}
      onReset={onReset}
      onShowAll={onShowAll}
      testId={testId}
    />
  </Stack>
);
