import { Alert, Box, Divider, Paper, Stack, Typography } from "@mui/material";
import type { ReactElement, ReactNode } from "react";

import { isControllerNamed, readInstallation } from "./installation";

export function Section({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <Stack spacing={1.5} component="section">
      <Typography variant="h4" component="h2">
        {title}
      </Typography>
      {children}
    </Stack>
  );
}

export function Body({ children }: { children: ReactNode }): ReactElement {
  return (
    <Typography variant="body1" color="text.secondary">
      {children}
    </Typography>
  );
}

export function Rows({ rows }: { rows: readonly (readonly [string, ReactNode])[] }): ReactElement {
  return (
    <Box component="dl" sx={{ m: 0, display: "grid", gap: 1.5 }}>
      {rows.map(([term, description]) => (
        <Box key={term}>
          <Typography component="dt" variant="subtitle2">
            {term}
          </Typography>
          <Typography component="dd" variant="body2" color="text.secondary" sx={{ m: 0 }}>
            {description}
          </Typography>
        </Box>
      ))}
    </Box>
  );
}

/**
 * The frame every legal page shares: one `main` landmark that takes focus on
 * navigation, a heading, and the date the text was last checked.
 *
 * Reachable without signing in, on purpose, for every page that uses it —
 * somebody who has just been handed an account has to be able to read what
 * they are agreeing to before they are inside.
 */
export function LegalPage({
  title,
  reviewed,
  children,
}: {
  title: string;
  reviewed: string;
  children: ReactNode;
}): ReactElement {
  const installation = readInstallation();

  return (
    <Box
      component="main"
      id="main-content"
      tabIndex={-1}
      sx={{ maxWidth: 820, mx: "auto", p: { xs: 2, sm: 3 } }}
    >
      <Paper sx={{ p: { xs: 2.5, sm: 4 } }}>
        <Stack spacing={4}>
          <Stack spacing={1}>
            <Typography variant="h2" component="h1">
              {title}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Last reviewed {reviewed}
            </Typography>
          </Stack>

          {!isControllerNamed(installation) && (
            <Alert severity="info">
              This installation has not recorded who is answerable for the information it holds.
              Whoever set it up should fill that in — until then, ask your manager.
            </Alert>
          )}

          <Divider />
          {children}
        </Stack>
      </Paper>
    </Box>
  );
}

const NOT_RECORDED = "Not yet recorded for this installation";

/**
 * Who the controller is, in the form the law asks for: a name, a company
 * number, an address, and the data protection fee registration. A field the
 * business has not supplied says so, because a blank looks like an omission by
 * the reader and a made-up value looks like a fact.
 */
export function ControllerDetails(): ReactElement {
  const installation = readInstallation();

  return (
    <Rows
      rows={[
        ["Business", installation.controller ?? NOT_RECORDED],
        ["Company number (if it is a company)", installation.companyNumber ?? NOT_RECORDED],
        ["Registered office or business address", installation.registeredOffice ?? NOT_RECORDED],
        [
          "Data protection fee (ICO)",
          installation.icoRegistrationNumber ??
            (installation.icoFeeExempt ? "Exempt from the data protection fee" : NOT_RECORDED),
        ],
        ["Questions and requests", installation.contact ?? NOT_RECORDED],
      ]}
    />
  );
}
