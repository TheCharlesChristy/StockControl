/**
 * For a link that sits in a row of other things: on a touch screen it gets a
 * 44px-tall box, since the text alone is about 20px and the row beside it is
 * not the link. Desktop keeps the plain inline link.
 */
export const touchLinkSx = {
  "@media (pointer: coarse)": { display: "inline-flex", alignItems: "center", minHeight: 44 },
} as const;
