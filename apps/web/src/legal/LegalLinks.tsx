import PrivacyTipRounded from "@mui/icons-material/PrivacyTipRounded";
import { Link as MuiLink, Stack, Typography } from "@mui/material";
import type { ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { COOKIES_PATH, LEGAL_PATH, PRIVACY_PATH, TERMS_PATH } from "../app/paths";

/*
 * Four links and no more. The sub-processors and accessibility pages are still
 * one step away on the Privacy and legal overview (and the privacy notice links
 * to the sub-processors in the sentence that names them), so the footer does
 * not need to carry every page to keep them findable.
 *
 * The privacy link keeps the wording it has always had: it is what people have
 * been told to look for, and tests and user guides name it.
 */
const LINKS: readonly (readonly [path: string, label: string])[] = [
  [PRIVACY_PATH, "How your information is used"],
  [COOKIES_PATH, "Cookies"],
  [TERMS_PATH, "Terms of use"],
];

/*
 * These are lines of small print, 15px tall, and on a phone they sit in a row. A taller box around each is what makes the right one the one that
 * gets hit.
 */
const touchTarget = { "@media (pointer: coarse)": { minHeight: 44 } } as const;

/**
 * Where a person looks for the legal pages. They are no use if the only way to
 * reach them is to know the URL, which is why this sits in the footer of the
 * signed-in shell and on the sign-in card alike.
 *
 * The overview comes first and is the only one with an icon: it is the link to
 * follow when you do not know which page you want.
 */
export function LegalLinks(): ReactElement {
  return (
    <Stack
      component="nav"
      aria-label="Legal"
      direction="row"
      useFlexGap
      sx={{
        flexWrap: "wrap",
        columnGap: 2,
        rowGap: 0.5,
        "@media (pointer: coarse)": { rowGap: 0 },
      }}
    >
      <Typography variant="caption" sx={{ fontWeight: 750 }}>
        <MuiLink
          component={RouterLink}
          to={LEGAL_PATH}
          underline="hover"
          sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, ...touchTarget }}
        >
          <PrivacyTipRounded sx={{ fontSize: 15 }} aria-hidden />
          Privacy and legal
        </MuiLink>
      </Typography>
      {LINKS.map(([path, label]) => (
        <Typography key={path} variant="caption" color="text.secondary">
          <MuiLink
            component={RouterLink}
            to={path}
            color="inherit"
            sx={{ display: "inline-flex", alignItems: "center", ...touchTarget }}
          >
            {label}
          </MuiLink>
        </Typography>
      ))}
    </Stack>
  );
}
