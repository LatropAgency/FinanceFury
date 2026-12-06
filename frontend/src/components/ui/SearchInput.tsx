import { Box, InputAdornment, TextField } from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import ClearIcon from "@mui/icons-material/Clear";

type SearchInputProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  testId?: string;
};

export const SearchInput = ({
  value,
  onChange,
  placeholder = "Filter ticker or name...",
  testId,
}: SearchInputProps) => {
  return (
    <TextField
      data-test-id={testId}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      size="small"
      variant="outlined"
      fullWidth
      sx={{
        maxWidth: 320,
        "& .MuiOutlinedInput-root": {
          bgcolor: "rgba(255, 255, 255, 0.03)",
          borderRadius: "var(--radius-sm)",
          transition: "background-color 150ms",
          "& fieldset": {
            borderColor: "rgba(255, 255, 255, 0.08)",
          },
          "&:hover fieldset": {
            borderColor: "rgba(255, 255, 255, 0.15)",
          },
          "&.Mui-focused fieldset": {
            borderColor: "rgba(99, 102, 241, 0.5)",
          },
        },
        "& .MuiInputAdornment-root": {
          mt: 0.5,
        },
      }}
      InputProps={{
        startAdornment: (
          <InputAdornment position="start" sx={{ mr: 0.75 }}>
            <SearchIcon sx={{ fontSize: 16, color: "var(--text-muted)" }} />
          </InputAdornment>
        ),
        endAdornment: value ? (
          <InputAdornment position="end">
            <Box
              onClick={() => onChange("")}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onChange(""); }}
              role="button"
              tabIndex={0}
              aria-label="Clear search"
              sx={{ cursor: "pointer", color: "var(--text-muted)", "&:hover": { color: "var(--text-secondary)" } }}
            >
              <ClearIcon sx={{ fontSize: 16 }} />
            </Box>
          </InputAdornment>
        ) : undefined,
        sx: {
          fontVariantNumeric: "tabular-nums",
          color: "var(--text-primary)",
          fontSize: "0.8125rem",
        },
      }}
    />
  );
};
