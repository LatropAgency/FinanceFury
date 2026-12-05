import { Stack, TextField, Tooltip, Typography } from "@mui/material";

import { dateFormatHint, formatDisplayDate } from "../utils/dateFormat";

type AsOfDateInputProps = {
  value: string;
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  fullWidth?: boolean;
};

export const AsOfDateInput = ({ value, onChange, fullWidth = false }: AsOfDateInputProps) => {
  const helperId = "asof-date-format-help";
  const displayDate = formatDisplayDate(value);
  const tooltipTitle = fullWidth ? dateFormatHint : `${displayDate}. ${dateFormatHint}`;

  return (
    <Stack
      spacing={fullWidth ? 0.25 : 0}
      sx={{ width: fullWidth ? "100%" : 160, alignSelf: "center", flexShrink: 0 }}
    >
      <Tooltip title={tooltipTitle} arrow enterTouchDelay={0}>
        <TextField
          label="As of"
          type="date"
          size="small"
          fullWidth={fullWidth}
          value={value}
          onChange={onChange}
          InputLabelProps={{ shrink: true }}
          inputProps={{
            ...(fullWidth ? { "aria-describedby": helperId } : {}),
            title: displayDate,
          }}
          data-test-id="asof-input"
        />
      </Tooltip>
      {fullWidth ? (
        <Typography variant="caption" color="text.secondary" id={helperId}>
          {displayDate}
        </Typography>
      ) : null}
    </Stack>
  );
};