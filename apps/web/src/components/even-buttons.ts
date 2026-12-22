/**
 * A row of buttons on a phone, as two even columns with an odd one out taking a
 * whole line. Left to wrap, each is as wide as its own words, and the ragged
 * edge makes equals look like they are not.
 */
export const evenOnPhoneSx = {
  "@media (max-width: 599.95px)": {
    "&:has(.MuiButton-root)": {
      display: "flex",
      flexWrap: "wrap",
      alignItems: "stretch",
      gap: "10px",
      width: "100%",
    },
    /* Pages often hand their buttons over already in a row of their own. */
    "& > .MuiStack-root": { display: "contents" },
    /*
     * Half the row less half the gap, and free to grow, so an odd one out fills
     * its line. Not :nth-child: Emotion logs an error about it in development,
     * which the error notice then repeats without end.
     */
    "&& .MuiButton-root": { m: 0, px: 1.25, flex: "1 1 calc(50% - 5px)" },
  },
} as const;

/**
 * Buttons under one another in a list or a form are one width, whatever they
 * say. On a wide screen a row's button is as wide as Reject and Approve side by
 * side, so the lists on Home share both edges.
 */
export const SAME_WIDTH = { row: { xs: 152, sm: 192 }, form: 200, half: 92 } as const;
