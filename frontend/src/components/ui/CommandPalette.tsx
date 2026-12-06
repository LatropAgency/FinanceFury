import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import KeyboardArrowUpIcon from "@mui/icons-material/KeyboardArrowUp";
import SearchIcon from "@mui/icons-material/Search";
import {
  Dialog,
  DialogContent,
  IconButton,
  InputAdornment,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  TextField,
  Typography,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

type CommandItem =
  | { type: "page"; label: string; subtitle?: string; path: string }
  | { type: "ticker"; label: string; subtitle?: string };

const PAGE_COMMANDS: Array<CommandItem> = [
  { type: "page", label: "Dashboard", subtitle: "/", path: "/" },
  { type: "page", label: "Brokers", subtitle: "/brokers", path: "/brokers" },
  {
    type: "page",
    label: "Operations",
    subtitle: "/brokers/:brokerId/operations",
    path: "/brokers/:brokerId/operations",
  },
  {
    type: "page",
    label: "Portfolio",
    subtitle: "/brokers/:brokerId/portfolio",
    path: "/brokers/:brokerId/portfolio",
  },
  {
    type: "page",
    label: "Income",
    subtitle: "/brokers/:brokerId/income",
    path: "/brokers/:brokerId/income",
  },
  { type: "page", label: "Capital", subtitle: "/capital", path: "/capital" },
  { type: "page", label: "Prices & FX", subtitle: "/prices", path: "/prices" },
  { type: "page", label: "Help", subtitle: "/help", path: "/help" },
];

type CommandPaletteProps = {
  open: boolean;
  onClose: () => void;
  /** Pre-populated tickers to include in search results. */
  tickers?: Array<{ ticker: string; name?: string }>;
};

export const CommandPalette = ({
  open,
  onClose,
  tickers = [],
}: CommandPaletteProps) => {
  const theme = useTheme();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // Build the merged command list (pages + tickers)
  const commands = useMemo(
    () => filterCommands(PAGE_COMMANDS, tickers, query),
    [tickers, query],
  );

  // Reset selection when query changes
  useEffect(() => {
    setSelectedIndex(-1);
  }, [query]);

  // Focus input when palette opens
  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(-1);
      // Delay focus so the DOM is ready
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [open]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);

  // Arrow key navigation + Enter to select
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!open || commands.length === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % commands.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((prev) =>
          prev <= 0 ? commands.length - 1 : prev - 1,
        );
      } else if (e.key === "Enter" && selectedIndex >= 0) {
        const item = commands[selectedIndex];
        if (item.type === "page") {
          navigate(item.path);
          onClose();
        } else if (item.type === "ticker") {
          // Navigate to Prices & FX and filter by ticker
          navigate("/prices");
          onClose();
        }
      }
    },
    [open, commands, selectedIndex, navigate, onClose],
  );

  const handleItemClick = useCallback(
    (index: number) => {
      const item = commands[index];
      if (item.type === "page") {
        navigate(item.path);
        onClose();
      } else if (item.type === "ticker") {
        navigate("/prices");
        onClose();
      }
    },
    [commands, navigate, onClose],
  );

  // Scroll selected item into view
  useEffect(() => {
    if (selectedIndex >= 0 && listRef.current) {
      const items = listRef.current.querySelectorAll("li");
      const item = items[selectedIndex] as HTMLElement;
      item?.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      PaperProps={{
        sx: {
          borderRadius: 2,
          overflow: "hidden",
          boxShadow: `0 25px 50px -12px rgba(0,0,0,${theme.palette.mode === "dark" ? "0.6" : "0.3"})`,
        },
      }}
    >
      <TextField
        inputRef={inputRef}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Search pages, tickers..."
        variant="standard"
        fullWidth
        autoFocus
        InputProps={{
          startAdornment: (
            <InputAdornment position="start" sx={{ mr: 1 }}>
              <SearchIcon sx={{ color: "text.secondary" }} />
            </InputAdornment>
          ),
          endAdornment: query ? (
            <InputAdornment position="end">
              <IconButton
                size="small"
                onClick={() => setQuery("")}
                aria-label="Clear search"
              >
                <SearchIcon sx={{ fontSize: 16 }} />
              </IconButton>
            </InputAdornment>
          ) : undefined,
          disableUnderline: true,
          sx: {
            fontSize: "1rem",
            py: 1.5,
            color: "text.primary",
          },
        }}
        sx={{
          px: 3,
          pb: 2,
          "& .MuiInput-root": {
            "&::after": {
              borderBottom: "none",
            },
          },
        }}
      />

      <DialogContent
        sx={{
          p: 0,
          display: "flex",
          flexDirection: "column",
          maxHeight: 400,
          overflow: "auto",
        }}
      >
        {commands.length === 0 ? (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ p: 3, textAlign: "center" }}
          >
            No results found.
          </Typography>
        ) : (
          <List ref={listRef} sx={{ py: 0.5 }}>
            {commands.map((item, index) => {
              const isSelected = index === selectedIndex;
              return (
                <ListItem
                  key={`${item.type}-${item.label}-${index}`}
                  disableGutters
                  data-command-item
                >
                  <ListItemButton
                    selected={isSelected}
                    onClick={() => handleItemClick(index)}
                    onMouseEnter={() => setSelectedIndex(index)}
                    sx={{
                      borderRadius: 1,
                      mx: 1,
                      minHeight: 48,
                      ...(isSelected && {
                        bgcolor: "action.selected",
                      }),
                      "&:hover": {
                        bgcolor: "rgba(255,255,255,0.04)",
                      },
                    }}
                  >
                    <ListItemIcon sx={{ minWidth: 36 }}>
                      {item.type === "page" ? (
                        <Typography variant="body1" sx={{ fontSize: "inherit" }}>
                          →
                        </Typography>
                      ) : (
                        <Typography
                          variant="body1"
                          sx={{
                            fontSize: "inherit",
                            color: "primary.main",
                            fontWeight: 600,
                          }}
                        >
                          {item.label}
                        </Typography>
                      )}
                    </ListItemIcon>
                    <ListItemText
                      primary={
                        <Typography
                          variant="body2"
                          sx={{
                            fontWeight: isSelected ? 600 : 400,
                            color: "text.primary",
                          }}
                        >
                          {item.label}
                        </Typography>
                      }
                      secondary={
                        item.subtitle && (
                          <Typography
                            variant="caption"
                            sx={{ color: "text.secondary" }}
                          >
                            {item.subtitle}
                          </Typography>
                        )
                      }
                    />
                    {/* Navigation hints */}
                    <IconButton
                      edge="end"
                      size="small"
                      disableRipple
                      sx={{ ml: "auto", pl: 1 }}
                    >
                      {index === selectedIndex ? (
                        <KeyboardArrowDownIcon
                          fontSize="small"
                          sx={{ color: "text.secondary" }}
                        />
                      ) : (
                        <KeyboardArrowUpIcon
                          fontSize="small"
                          sx={{ color: "text.secondary" }}
                        />
                      )}
                    </IconButton>
                  </ListItemButton>
                </ListItem>
              );
            })}
          </List>
        )}
      </DialogContent>
    </Dialog>
  );
};

/** Build merged command list, filtered by query string. */
function filterCommands(
  pages: Array<CommandItem>,
  tickers: Array<{ ticker: string; name?: string }>,
  query: string,
): Array<CommandItem> {
  const q = query.toLowerCase().trim();
  if (!q) return pages;

  const filteredPages = pages.filter((item) => {
    const text = `${item.label} ${item.subtitle ?? ""}`.toLowerCase();
    return text.includes(q);
  });

  const filteredTickers = tickers
    .filter((t) => {
      const tickerLower = t.ticker.toLowerCase();
      const nameLower = (t.name ?? "").toLowerCase();
      return (
        tickerLower.includes(q) ||
        (nameLower && nameLower.includes(q))
      );
    })
    .slice(0, 20) // cap to avoid huge lists
    .map((t) => ({
      type: "ticker" as const,
      label: t.ticker,
      subtitle: t.name,
    }));

  return [...filteredPages, ...filteredTickers];
}
