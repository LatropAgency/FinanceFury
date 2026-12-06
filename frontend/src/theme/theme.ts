import { createTheme, PaletteMode, Theme } from "@mui/material/styles";

const sharedTypography = {
  fontFamily: 'var(--font-sans)',
  h4: { fontWeight: 700 },
  h5: { fontWeight: 700 },
  h6: { fontWeight: 600 },
};

const createSharedComponents = (mode: PaletteMode) => ({
  MuiButton: {
    defaultProps: {
      disableElevation: true,
    },
    styleOverrides: {
      root: {
        textTransform: "none" as const,
        fontWeight: 600,
        borderRadius: "var(--radius-md)",
      },
    },
  },
  MuiPaper: {
    styleOverrides: {
      root: {
        borderRadius: "var(--radius-md)",
      },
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
  MuiInputBase: {
    styleOverrides: {
      input: {
        paddingTop: "8px !important",
        paddingBottom: "8px !important",
      },
    },
  },
  MuiSelect: {
    styleOverrides: {
      select: {
        paddingTop: "8px !important",
        paddingBottom: "8px !important",
      },
    },
  },
  MuiCssBaseline: {
    styleOverrides: `
      html {
        color-scheme: ${mode};
      }
      body {
        margin: 0;
        padding: 0;
        -webkit-font-smoothing: antialiased;
        -moz-osx-font-smoothing: grayscale;
        background-color: var(--bg-base);
        color: var(--text-primary);
        font-family: var(--font-sans);
      }
      * {
        border-color: var(--border-subtle);
      }
      ::selection {
        background: ${mode === "light" ? "rgba(15, 110, 86, 0.2)" : "rgba(255, 255, 255, 0.15)"};
        color: var(--text-primary);
      }
    `,
  },
});

const paletteByMode: Record<
  PaletteMode,
  {
    primary: { main: string };
    secondary: { main: string };
    background: { default: string; paper: string };
    text: { primary: string; secondary: string };
    divider: string;
  }
> = {
  light: {
    primary: { main: "#09090B" },
    secondary: { main: "#52525b" },
    background: { default: "#F5F7F6", paper: "#FFFFFF" },
    text: { primary: "#1a1a1a", secondary: "#52525b" },
    divider: "rgba(0, 0, 0, 0.06)",
  },
  dark: {
    primary: { main: "#F4F4F5" },
    secondary: { main: "#A1A1AA" },
    background: { default: "#09090B", paper: "#111113" },
    text: { primary: "#F4F4F5", secondary: "#A1A1AA" },
    divider: "rgba(255, 255, 255, 0.06)",
  },
};

export const createAppTheme = (mode: PaletteMode): Theme => {
  return createTheme({
    palette: {
      mode,
      ...paletteByMode[mode],
    },
    typography: sharedTypography,
    shape: { borderRadius: 10 },
    components: createSharedComponents(mode),
  });
};
