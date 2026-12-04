import { Link as MuiLink, Stack, Typography } from "@mui/material";
import type { ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import {
  ACCESSIBILITY_PATH,
  COOKIES_PATH,
  PRIVACY_PATH,
  SUBPROCESSORS_PATH,
  TERMS_PATH,
} from "../app/paths";

/*
 * The privacy link keeps the wording it has always had: it is what people have
 * been told to look for, and tests and user guides name it.
 */
const LINKS: readonly (readonly [path: string, label: string])[] = [
  [PRIVACY_PATH, "How your information is used"],
  [COOKIES_PATH, "Cookies"],
  [TERMS_PATH, "Terms of use"],
  [SUBPROCESSORS_PATH, "Who else handles your information"],
  [ACCESSIBILITY_PATH, "Accessibility"],
];

/**
 * Where a person looks for the legal pages. They are no use if the only way to
 * reach them is to know the URL, which is why this sits in the footer of the
 * signed-in shell and on the sign-in card alike.
 */
export function LegalLinks(): ReactElement {
  return (
    <Stack
      component="nav"
      aria-label="Legal"
      direction="row"
      useFlexGap
      sx={{ flexWrap: "wrap", columnGap: 2, rowGap: 0.5 }}
    >
      {LINKS.map(([path, label]) => (
        <Typography key={path} variant="caption" color="text.secondary">
          <MuiLink component={RouterLink} to={path} color="inherit">
            {label}
          </MuiLink>
        </Typography>
      ))}
    </Stack>
  );
}
