import { Button, Stack, TextField, ToggleButton, ToggleButtonGroup } from "@mui/material";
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
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1} alignItems="center">
          <TextField
            label="From"
            type="date"
            size="small"
            value={customFrom}
            onChange={(event) => onCustomFromChange(event.target.value)}
            InputLabelProps={{ shrink: true }}
            data-test-id={`${testIdPrefix}-from`}
          />
          <TextField
            label="To"
            type="date"
            size="small"
            value={customTo}
            onChange={(event) => onCustomToChange(event.target.value)}
            InputLabelProps={{ shrink: true }}
            data-test-id={`${testIdPrefix}-to`}
          />
          <Button
            variant="contained"
            onClick={onApplyCustom}
            data-test-id={`${testIdPrefix}-apply`}
          >
            Apply
          </Button>
        </Stack>
      ) : null}
    </Stack>
  );
};
