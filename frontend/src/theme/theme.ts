import { createTheme, PaletteMode, Theme } from "@mui/material/styles";

const sharedTypography = {
  fontFamily: '"IBM Plex Sans", "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  h4: { fontWeight: 700 },
  h5: { fontWeight: 700 },
  h6: { fontWeight: 600 },
};

const createSharedComponents = (mode: PaletteMode) => ({
  MuiCssBaseline: {
    styleOverrides: {
      body: {
        colorScheme: mode,
      },
    },
  },
  MuiButton: {
    styleOverrides: {
      root: { textTransform: "none" as const, fontWeight: 600 },
    },
  },
  MuiTableBody: {
    styleOverrides: {
      root: {
        "& .MuiTableRow-root:hover": {
          backgroundColor: mode === "light" ? "rgba(15, 110, 86, 0.08)" : "rgba(61, 220, 151, 0.12)",
        },
      },
    },
  },
});

const paletteByMode: Record<
  PaletteMode,
  {
    primary: { main: string };
    secondary: { main: string };
    background: { default: string; paper: string };
  }
> = {
  light: {
    primary: { main: "#0F6E56" },
    secondary: { main: "#1F4E79" },
    background: { default: "#F5F7F6", paper: "#FFFFFF" },
  },
  dark: {
    primary: { main: "#3DDC97" },
    secondary: { main: "#7EB6E8" },
    background: { default: "#0F1412", paper: "#17201C" },
  },
};

export const createAppTheme = (mode: PaletteMode): Theme => {
  return createTheme({
    palette: {
      mode,
      ...paletteByMode[mode],
    },
    typography: sharedTypography,
    shape: { borderRadius: 12 },
    components: createSharedComponents(mode),
  });
};
