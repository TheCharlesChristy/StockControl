import { alpha, createTheme } from "@mui/material/styles";

/**
 * The whole palette: white, the company's blue, and the navy of the menu. Blue
 * is on the page's name, on where you are and on anything that can be pressed.
 * Amber means "this needs somebody", so it is kept for that alone.
 */
export const colours = {
  ink: "#0E1B33",
  mute: "#4B5870",
  line: "#DDE3EC",
  /** Edges of things you can use; 3:1 against white and against the wash. */
  edge: "#7C889C",
  /** Behind everything, so a white panel is plainly a panel. */
  page: "#F5F7FA",
  wash: "#EEF2F8",
  selected: "#F1F5FD",
  navy: "#071B3A",
  blue: "#00309D",
  blueDark: "#002477",
  bluePale: "#E6ECFA",
  /** A button that is not the main one, and its edge, which is 3:1 against the page. */
  blueButton: "#C9D8F8",
  blueButtonHover: "#B4C8F4",
  blueButtonEdge: "#5B7FD6",
  /** Only ever a background, always with ink on it. */
  amber: "#FFC94A",
  amberPale: "#FFF4D6",
  red: "#B42318",
  green: "#14694A",
} as const;

/** A list or a table is a white sheet with an edge, so where it starts and ends is never a guess. */
export const panel = {
  backgroundColor: "#FFFFFF",
  border: `1px solid ${colours.line}`,
  borderRadius: "12px",
} as const;

const heading = { letterSpacing: "-0.01em" } as const;
const pageHeading = { ...heading, color: colours.blue } as const;

export const stockControlTheme = createTheme({
  cssVariables: true,
  palette: {
    mode: "light",
    primary: {
      main: colours.blue,
      dark: colours.blueDark,
      light: colours.bluePale,
      contrastText: "#FFFFFF",
    },
    secondary: {
      main: colours.navy,
      dark: "#040F22",
      light: colours.bluePale,
      contrastText: "#FFFFFF",
    },
    background: {
      default: colours.page,
      paper: "#FFFFFF",
    },
    text: {
      primary: colours.ink,
      secondary: colours.mute,
    },
    divider: colours.line,
    success: {
      main: colours.green,
    },
    warning: {
      main: "#8F5200",
      light: colours.amber,
      contrastText: "#FFFFFF",
    },
    error: {
      main: colours.red,
    },
  },
  shape: {
    borderRadius: 10,
  },
  typography: {
    fontFamily:
      '"Atkinson Hyperlegible Next", Verdana, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
    h1: {
      ...pageHeading,
      fontSize: "clamp(1.625rem, 1.35rem + 1.2vw, 2.125rem)",
      fontWeight: 800,
      lineHeight: 1.18,
    },
    h2: {
      ...pageHeading,
      fontSize: "1.5rem",
      fontWeight: 800,
      lineHeight: 1.2,
    },
    h3: {
      ...heading,
      fontSize: "1.1875rem",
      fontWeight: 700,
      letterSpacing: 0,
      lineHeight: 1.3,
    },
    h4: {
      ...heading,
      fontSize: "1.0625rem",
      fontWeight: 700,
      letterSpacing: 0,
      lineHeight: 1.35,
    },
    h5: { fontSize: "1.0625rem", fontWeight: 700 },
    h6: { fontSize: "1.0625rem", fontWeight: 700 },
    subtitle1: { fontWeight: 700, lineHeight: 1.4 },
    subtitle2: { fontWeight: 700, lineHeight: 1.4, fontSize: "0.9375rem" },
    body1: {
      lineHeight: 1.45,
    },
    body2: {
      fontSize: "0.9375rem",
      lineHeight: 1.45,
    },
    caption: {
      fontSize: "0.875rem",
      lineHeight: 1.4,
    },
    button: {
      fontSize: "1rem",
      fontWeight: 700,
      lineHeight: 1.3,
      textTransform: "none",
    },
    /* Sentence case: capitals with wide spacing are slower to read and louder than what they label. */
    overline: {
      fontSize: "0.875rem",
      fontWeight: 700,
      letterSpacing: 0,
      lineHeight: 1.5,
      textTransform: "none",
    },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        ":root": {
          colorScheme: "light",
        },
        html: {
          minWidth: 320,
          minHeight: "100%",
          backgroundColor: colours.page,
        },
        body: {
          minWidth: 320,
          minHeight: "100%",
          margin: 0,
          backgroundColor: colours.page,
          color: colours.ink,
        },
        "#root": {
          minHeight: "100dvh",
        },
        "::selection": {
          color: "#FFFFFF",
          backgroundColor: colours.blue,
        },
        "*:focus-visible": {
          outline: `3px solid ${colours.blue}`,
          outlineOffset: 2,
        },
      },
    },
    MuiButton: {
      defaultProps: {
        disableElevation: true,
      },
      styleOverrides: {
        root: {
          borderRadius: 10,
          paddingInline: 18,
          minHeight: 48,
        },
        sizeSmall: {
          fontSize: "0.9375rem",
          paddingInline: 14,
          minHeight: 40,
          "@media (pointer: coarse)": { minHeight: 44 },
        },
        text: {
          paddingInline: 10,
        },
        /*
         * The second button on a page is lighter than the filled one, so the
         * main thing to do stays plain, but it has an edge: a pale shape alone
         * was too faint to be seen as something to press.
         */
        outlined: {
          borderColor: "transparent",
          "&:hover": { borderColor: "transparent" },
          "&.Mui-disabled": { borderColor: "transparent", backgroundColor: colours.wash },
        },
        outlinedPrimary: {
          backgroundColor: colours.blueButton,
          borderColor: colours.blueButtonEdge,
          "&:hover": { backgroundColor: colours.blueButtonHover, borderColor: colours.blue },
        },
        outlinedInherit: {
          backgroundColor: "#FFFFFF",
          borderColor: colours.edge,
          "&:hover": { backgroundColor: colours.wash, borderColor: colours.mute },
        },
        outlinedError: {
          backgroundColor: "#F9DAD6",
          borderColor: "#D0675C",
          "&:hover": { backgroundColor: "#F5C5BF", borderColor: colours.red },
        },
        outlinedWarning: {
          backgroundColor: colours.amberPale,
          borderColor: "#B07A1E",
          "&:hover": { backgroundColor: "#FFEAB5", borderColor: "#8F5200" },
        },
      },
    },
    MuiCard: {
      styleOverrides: {
        root: {
          border: `1px solid ${colours.line}`,
          boxShadow: "none",
        },
      },
    },
    MuiPaper: {
      styleOverrides: {
        outlined: { borderColor: colours.line },
      },
    },
    /*
     * Thumb-sized targets, on touch screens only, so a desktop keeps its
     * density. A small icon button measured 30px and a page number 26px, which
     * is a coin toss with a thumb; 44px is what phone guidelines ask for.
     */
    MuiIconButton: {
      styleOverrides: {
        root: {
          color: colours.blue,
          borderRadius: 10,
          "@media (pointer: coarse)": {
            minWidth: 44,
            minHeight: 44,
          },
        },
      },
    },
    /* One bar with the chosen part raised out of it, so it reads as a single choice. */
    MuiToggleButtonGroup: {
      styleOverrides: {
        root: {
          backgroundColor: "#FFFFFF",
          border: `1px solid ${colours.edge}`,
          borderRadius: 10,
          padding: 3,
          gap: 3,
          /* In a stack of controls it stays as wide as its words, not as the page. */
          alignSelf: "flex-start",
          maxWidth: "100%",
          /* Three classes deep, to beat the joined-up edges MUI gives each neighbour. */
          "&&& .MuiToggleButton-root": { margin: 0, border: 0, borderRadius: 8 },
        },
      },
    },
    MuiToggleButton: {
      styleOverrides: {
        root: {
          color: colours.mute,
          fontSize: "0.9375rem",
          fontWeight: 700,
          minHeight: 40,
          paddingInline: 13,
          "@media (max-width: 599.95px)": { paddingInline: 10 },
          borderColor: colours.edge,
          whiteSpace: "nowrap",
          "&.Mui-selected, &.Mui-selected:hover": {
            color: "#FFFFFF",
            backgroundColor: colours.blue,
          },
          "@media (pointer: coarse)": { minHeight: 44 },
        },
      },
    },
    MuiTabs: {
      styleOverrides: {
        indicator: { height: 3, backgroundColor: colours.blue },
      },
    },
    MuiTab: {
      styleOverrides: {
        root: {
          minWidth: 48,
          paddingInline: 14,
          fontSize: "1.0625rem",
          fontWeight: 500,
          color: colours.mute,
          "&.Mui-selected": { color: colours.blue, fontWeight: 700 },
        },
      },
    },
    /* A table is a panel, unless it is already in one. */
    MuiTableContainer: {
      styleOverrides: {
        root: { ...panel, ".MuiPaper-root &": { border: 0, borderRadius: 0 } },
      },
    },
    MuiTable: {
      styleOverrides: {
        root: { fontVariantNumeric: "tabular-nums" },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        root: { fontSize: "1rem", borderColor: colours.line, lineHeight: 1.4 },
        sizeSmall: { fontSize: "0.9375rem" },
        head: {
          fontSize: "0.9375rem",
          fontWeight: 700,
          color: colours.ink,
          borderBottom: `1.5px solid ${colours.edge}`,
          backgroundColor: "#FFFFFF",
        },
      },
    },
    MuiTableRow: {
      styleOverrides: {
        root: {
          "&.MuiTableRow-hover:hover": { backgroundColor: colours.wash },
          "&.Mui-selected, &.Mui-selected:hover": { backgroundColor: colours.selected },
        },
      },
    },
    MuiPaginationItem: {
      styleOverrides: {
        root: {
          "@media (pointer: coarse)": {
            minWidth: 44,
            height: 44,
            borderRadius: 22,
          },
        },
      },
    },
    MuiAvatar: {
      styleOverrides: {
        root: { fontWeight: 700 },
        colorDefault: { backgroundColor: colours.bluePale, color: colours.blue },
      },
    },
    /*
     * Fully round, so a status is never mistaken for a button or for the square
     * label of a place. Amber is the one that asks for something.
     */
    MuiChip: {
      styleOverrides: {
        root: {
          fontWeight: 700,
          fontSize: "0.9375rem",
          borderRadius: 16,
          "&.MuiChip-filledDefault": { backgroundColor: colours.wash, color: colours.mute },
          /* Pale, because a solid blue shape on a page is a button and nothing else. */
          "&.MuiChip-filledPrimary, &.MuiChip-filledInfo": {
            backgroundColor: colours.bluePale,
            color: colours.blue,
          },
          "&.MuiChip-filledSuccess": { backgroundColor: "#E4F3EC", color: colours.green },
          "&.MuiChip-filledWarning": { backgroundColor: colours.amber, color: colours.ink },
          "&.MuiChip-outlinedDefault": {
            backgroundColor: colours.wash,
            color: colours.mute,
            borderColor: colours.edge,
          },
          "&.MuiChip-outlinedWarning": {
            backgroundColor: colours.amberPale,
            color: "#7A4600",
            borderColor: "#B07A1E",
          },
          "&.MuiChip-outlinedPrimary": {
            backgroundColor: colours.bluePale,
            borderColor: colours.blueButtonEdge,
          },
          "&.MuiChip-outlinedSuccess": {
            backgroundColor: "#E4F3EC",
            borderColor: "#4E9478",
          },
          "&.MuiChip-outlinedError": {
            backgroundColor: "#FCEBE9",
            borderColor: "#D0675C",
          },
        },
        sizeSmall: { fontSize: "0.875rem" },
        labelSmall: { paddingInline: 7 },
        /*
         * A tappable chip keeps its small look but gains a taller hit area, so
         * the chip next to it is not hit by mistake and neither looks bloated.
         */
        clickable: {
          "@media (pointer: coarse)": {
            position: "relative",
            "&::after": {
              content: '""',
              position: "absolute",
              inset: "-6px 0",
            },
          },
        },
      },
    },
    MuiBadge: {
      styleOverrides: {
        badge: { fontSize: "0.8125rem", fontWeight: 700 },
        colorWarning: { backgroundColor: colours.amber, color: colours.ink },
      },
    },
    MuiAlert: {
      styleOverrides: {
        root: { fontSize: "1rem", color: colours.ink, alignItems: "center" },
        standardWarning: { backgroundColor: colours.amberPale },
        standardInfo: { backgroundColor: colours.wash },
        filledInfo: { backgroundColor: colours.blue, color: "#FFFFFF" },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          backgroundColor: "#FFFFFF",
          "& .MuiOutlinedInput-notchedOutline": {
            borderColor: colours.edge,
          },
          "&:hover .MuiOutlinedInput-notchedOutline": {
            borderColor: colours.blue,
          },
          "&.Mui-focused": {
            boxShadow: `0 0 0 3px ${alpha(colours.blue, 0.14)}`,
          },
        },
      },
    },
    MuiFormHelperText: {
      styleOverrides: { root: { fontSize: "0.875rem" } },
    },
    MuiListItemButton: {
      styleOverrides: {
        root: {
          borderRadius: 9,
          "@media (pointer: coarse)": { minHeight: 44 },
        },
      },
    },
    MuiDialogTitle: {
      styleOverrides: { root: { fontSize: "1.375rem", fontWeight: 800, lineHeight: 1.25 } },
    },
    MuiLink: {
      styleOverrides: { root: { fontWeight: 700 } },
    },
    MuiTooltip: {
      defaultProps: {
        arrow: true,
      },
    },
  },
});
