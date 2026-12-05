import { Stack, TextField, Tooltip, Typography } from "@mui/material";

import { dateFormatHint, formatDisplayDate } from "../utils/dateFormat";

type AsOfDateInputProps = {
  value: string;
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  fullWidth?: boolean;
};

export const AsOfDateInput = ({ value, onChange, fullWidth = false }: AsOfDateInputProps) => {
  const helperId = "asof-date-format-help";

  return (
    <Stack spacing={0.25} sx={{ width: fullWidth ? "100%" : 160 }}>
      <Tooltip title={dateFormatHint} arrow enterTouchDelay={0}>
        <TextField
          label="As of"
          type="date"
          size="small"
          fullWidth={fullWidth}
          value={value}
          onChange={onChange}
          InputLabelProps={{ shrink: true }}
          inputProps={{
            "aria-describedby": helperId,
            title: formatDisplayDate(value),
          }}
          data-test-id="asof-input"
        />
      </Tooltip>
      <Typography variant="caption" color="text.secondary" id={helperId}>
        {formatDisplayDate(value)}
      </Typography>
    </Stack>
  );
};