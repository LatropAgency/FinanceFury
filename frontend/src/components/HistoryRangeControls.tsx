import { Button, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { formatDisplayDate } from "../utils/dateFormat";
import { formatDateValidationError, validateDateRange } from "../utils/dateValidation";
import { useMemo } from "react";
import { MouseEvent } from "react";

import {
  HISTORY_RANGE_OPTIONS,
  HistoryRangePreset,
} from "../utils/dateRange";

type HistoryRangeControlsProps = {
  preset: HistoryRangePreset;
  customFrom: string;
  customTo: string;
  onPresetChange: (preset: HistoryRangePreset) => void;
  onCustomFromChange: (value: string) => void;
  onCustomToChange: (value: string) => void;
  onApplyCustom: () => void;
  testIdPrefix?: string;
};

export const HistoryRangeControls = ({
  preset,
  customFrom,
  customTo,
  onPresetChange,
  onCustomFromChange,
  onCustomToChange,
  onApplyCustom,
  testIdPrefix = "history-range",
}: HistoryRangeControlsProps) => {
  const customRangeValidation = useMemo(
    () => validateDateRange(customFrom, customTo),
    [customFrom, customTo],
  );

  const handlePreset = (_event: MouseEvent<HTMLElement>, value: HistoryRangePreset | null) => {
    if (!value) {
      return;
    }
    onPresetChange(value);
  };

  return (
    <Stack spacing={1.5}>
      <ToggleButtonGroup
        exclusive
        size="small"
        value={preset}
        onChange={handlePreset}
        data-test-id={`${testIdPrefix}-presets`}
        sx={{ flexWrap: "wrap" }}
      >
        {HISTORY_RANGE_OPTIONS.map((option) => (
          <ToggleButton
            key={option.value}
            value={option.value}
            data-test-id={`${testIdPrefix}-${option.value}`}
          >
            {option.label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {preset === "custom" ? (
        <Stack spacing={1}>
          <Typography variant="caption" color="text.secondary" data-test-id={`${testIdPrefix}-format-hint`}>
            {customFrom && customTo
              ? `Range: ${formatDisplayDate(customFrom)} → ${formatDisplayDate(customTo)}`
              : "Use calendar pickers; dates show as Mon D, YYYY."}
          </Typography>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1} alignItems="center">
          <TextField
            label="From"
            type="date"
            size="small"
            value={customFrom}
            onChange={(event) => onCustomFromChange(event.target.value)}
            InputLabelProps={{ shrink: true }}
            helperText={customFrom ? formatDisplayDate(customFrom) : " "}
            data-test-id={`${testIdPrefix}-from`}
          />
          <TextField
            label="To"
            type="date"
            size="small"
            value={customTo}
            onChange={(event) => onCustomToChange(event.target.value)}
            InputLabelProps={{ shrink: true }}
            helperText={customTo ? formatDisplayDate(customTo) : " "}
            data-test-id={`${testIdPrefix}-to`}
          />
          <Button
            variant="contained"
            onClick={onApplyCustom}
            disabled={!customRangeValidation.valid}
            data-test-id={`${testIdPrefix}-apply`}
          >
            Apply
          </Button>
          </Stack>
          {!customRangeValidation.valid ? (
            <Typography color="error" variant="caption" data-test-id={`${testIdPrefix}-validation-error`}>
              {formatDateValidationError(customRangeValidation.error)}
            </Typography>
          ) : null}
        </Stack>
      ) : null}
    </Stack>
  );
};
