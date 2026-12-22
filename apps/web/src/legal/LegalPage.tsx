import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
import ArrowForwardRounded from "@mui/icons-material/ArrowForwardRounded";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Breadcrumbs,
  Chip,
  Divider,
  Link as MuiLink,
  List,
  ListItemButton,
  ListItemText,
  Paper,
  Stack,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { Link as RouterLink } from "react-router-dom";

import { LEGAL_PATH } from "../app/paths";
import {
  anchorFor,
  LEGAL_DOCUMENTS,
  legalDocument,
  type LegalDocument,
  type LegalDocumentId,
} from "./documents";
import { isControllerNamed, readInstallation } from "./installation";
import { useScrollToHash } from "./useScrollToHash";

/*
 * The fixed app bar is 64–70px tall, so a section a link scrolls to would
 * otherwise land underneath it.
 */
const ANCHOR_OFFSET = 92;

export function Section({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <Stack spacing={1.5} component="section" aria-labelledby={anchorFor(title)}>
      <Typography
        variant="h3"
        component="h2"
        id={anchorFor(title)}
        sx={{ scrollMarginTop: ANCHOR_OFFSET }}
      >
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
    <Box component="dl" sx={{ m: 0 }}>
      {rows.map(([term, description]) => (
        <Box
          key={term}
          sx={{
            display: "grid",
            /*
             * A container query, not a viewport breakpoint: beside the side menu
             * and the app's own sidebar a 1024px window leaves the text barely
             * 400px wide, and two columns there pushed an email address out of
             * the card and made the whole page scroll sideways.
             */
            gridTemplateColumns: "minmax(0, 1fr)",
            "@container legal-text (min-width: 560px)": {
              gridTemplateColumns: "minmax(150px, 220px) minmax(0, 1fr)",
            },
            columnGap: 3,
            rowGap: 0.5,
            py: 1.5,
            borderTop: 1,
            borderColor: "divider",
          }}
        >
          {/* Some terms carry a storage key, one long word wider than this column in some fonts. */}
          <Typography
            component="dt"
            variant="subtitle2"
            color="text.primary"
            sx={{ overflowWrap: "anywhere" }}
          >
            {term}
          </Typography>
          <Typography
            component="dd"
            variant="body2"
            color="text.secondary"
            sx={{ m: 0, overflowWrap: "anywhere" }}
          >
            {description}
          </Typography>
        </Box>
      ))}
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

/**
 * The titles of a page's sections, read from its children rather than from the
 * rendered page, so the contents list cannot disagree with the headings.
 * Sections have to be direct children of the page for this to see them.
 */
function sectionTitles(children: ReactNode): string[] {
  return Children.toArray(children).flatMap((child) =>
    isValidElement<{ title: string }>(child) && child.type === Section ? [child.props.title] : [],
  );
}

function DocumentMenu({ current }: { current: LegalDocumentId | undefined }): ReactElement {
  return (
    <Box component="nav" aria-label="Legal pages">
      <List dense disablePadding>
        <ListItemButton
          component={RouterLink}
          to={LEGAL_PATH}
          selected={current === undefined}
          sx={{ borderRadius: 2, mb: 0.25 }}
        >
          <ListItemText
            primary="Overview"
            slotProps={{ primary: { fontWeight: current === undefined ? 800 : 600 } }}
          />
        </ListItemButton>
        {LEGAL_DOCUMENTS.map((candidate) => (
          <ListItemButton
            key={candidate.id}
            component={RouterLink}
            to={candidate.path}
            selected={candidate.id === current}
            aria-current={candidate.id === current ? "page" : undefined}
            sx={{ borderRadius: 2, mb: 0.25 }}
          >
            <ListItemText
              primary={candidate.label}
              slotProps={{ primary: { fontWeight: candidate.id === current ? 800 : 600 } }}
            />
          </ListItemButton>
        ))}
      </List>
    </Box>
  );
}

function Contents({ titles }: { titles: readonly string[] }): ReactElement {
  return (
    <Box component="nav" aria-label="On this page">
      <List dense disablePadding>
        {titles.map((title) => (
          <ListItemButton
            key={title}
            component="a"
            href={`#${anchorFor(title)}`}
            sx={{ borderRadius: 2, py: 0.25 }}
          >
            <ListItemText primary={title} slotProps={{ primary: { color: "text.secondary" } }} />
          </ListItemButton>
        ))}
      </List>
    </Box>
  );
}

function SideNavigation({
  current,
  titles,
}: {
  current: LegalDocumentId;
  titles: readonly string[];
}): ReactElement {
  return (
    <Stack spacing={2.5} component="aside">
      <Stack spacing={0.75}>
        <Typography variant="overline" color="text.secondary">
          Privacy and legal
        </Typography>
        <DocumentMenu current={current} />
      </Stack>
      <Divider />
      <Stack spacing={0.75}>
        <Typography variant="overline" color="text.secondary">
          On this page
        </Typography>
        <Contents titles={titles} />
      </Stack>
    </Stack>
  );
}

/*
 * On a phone the menu would push the text off the first screen, so the other
 * pages become a row of chips and the contents list folds away.
 */
function CompactNavigation({
  current,
  titles,
}: {
  current: LegalDocumentId;
  titles: readonly string[];
}): ReactElement {
  return (
    <Stack spacing={1.5}>
      <Box
        component="nav"
        aria-label="Legal pages"
        sx={{ mx: -2, px: 2, overflowX: "auto", scrollbarWidth: "thin" }}
      >
        <Stack direction="row" spacing={1} sx={{ width: "max-content", pb: 0.75 }}>
          <Chip component={RouterLink} to={LEGAL_PATH} label="Overview" clickable />
          {LEGAL_DOCUMENTS.map((candidate) => (
            <Chip
              key={candidate.id}
              component={RouterLink}
              to={candidate.path}
              label={candidate.label}
              clickable
              color={candidate.id === current ? "primary" : "default"}
              variant={candidate.id === current ? "filled" : "outlined"}
              aria-current={candidate.id === current ? "page" : undefined}
            />
          ))}
        </Stack>
      </Box>
      <Accordion
        disableGutters
        variant="outlined"
        sx={{ borderRadius: 2, "&::before": { display: "none" } }}
      >
        <AccordionSummary expandIcon={<ExpandMoreRounded />}>
          <Typography variant="subtitle2">On this page</Typography>
        </AccordionSummary>
        <AccordionDetails sx={{ pt: 0 }}>
          <Contents titles={titles} />
        </AccordionDetails>
      </Accordion>
    </Stack>
  );
}

function Neighbour({
  direction,
  target,
}: {
  direction: "previous" | "next";
  target: LegalDocument | undefined;
}): ReactElement {
  if (target === undefined) {
    return <Box />;
  }

  const next = direction === "next";

  return (
    <MuiLink
      component={RouterLink}
      to={target.path}
      underline="none"
      sx={{
        display: "flex",
        flexDirection: "column",
        alignItems: next ? "flex-end" : "flex-start",
        gap: 0.25,
        p: 1.5,
        minWidth: 0,
        border: 1,
        borderColor: "divider",
        borderRadius: 2,
        textAlign: next ? "right" : "left",
        "&:hover": { bgcolor: "primary.light" },
      }}
    >
      <Typography variant="caption" color="text.secondary">
        {next ? "Next" : "Previous"}
      </Typography>
      <Stack direction={next ? "row-reverse" : "row"} spacing={0.75} alignItems="center">
        {next ? <ArrowForwardRounded fontSize="small" /> : <ArrowBackRounded fontSize="small" />}
        <Typography
          variant="subtitle2"
          component="span"
          sx={{ minWidth: 0, overflowWrap: "anywhere" }}
        >
          {target.label}
        </Typography>
      </Stack>
    </MuiLink>
  );
}

/**
 * One of the legal pages: the same menu, contents list and plain-English
 * summary on every one, so that a person who has read one knows how to read
 * the rest.
 *
 * The frame around it (see `LegalFrame`) supplies the `main` landmark, because
 * a signed-in person reads these inside the app and a signed-out one does not.
 *
 * Reachable without signing in, on purpose, for every page that uses it —
 * somebody who has just been handed an account has to be able to read what
 * they are agreeing to before they are inside.
 */
export function LegalPage({
  document: documentId,
  title,
  reviewed,
  summary,
  children,
}: {
  document: LegalDocumentId;
  title: string;
  reviewed: string;
  /**
   * The page in a few sentences, shown above the full text. It is a courtesy
   * to the reader and never a substitute for the text below it, so it says
   * nothing the text does not.
   */
  summary: readonly string[];
  children: ReactNode;
}): ReactElement {
  const installation = readInstallation();
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up("md"));
  const current = legalDocument(documentId);
  const position = LEGAL_DOCUMENTS.indexOf(current);
  const titles = sectionTitles(children);
  useScrollToHash();

  return (
    <Stack spacing={2.5}>
      <Breadcrumbs aria-label="Breadcrumb">
        <MuiLink
          component={RouterLink}
          to={LEGAL_PATH}
          underline="hover"
          color="inherit"
          sx={{
            display: "inline-flex",
            alignItems: "center",
            "@media (pointer: coarse)": { minHeight: 44 },
          }}
        >
          Privacy and legal
        </MuiLink>
        <Typography color="text.primary" aria-current="page">
          {current.label}
        </Typography>
      </Breadcrumbs>

      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "260px minmax(0, 1fr)" },
          gap: { xs: 2.5, md: 4 },
          alignItems: "start",
        }}
      >
        <Box sx={{ position: { md: "sticky" }, top: { md: ANCHOR_OFFSET }, minWidth: 0 }}>
          {wide ? (
            <SideNavigation current={documentId} titles={titles} />
          ) : (
            <CompactNavigation current={documentId} titles={titles} />
          )}
        </Box>

        <Stack spacing={2.5} sx={{ minWidth: 0, maxWidth: 820 }}>
          <Paper
            component="article"
            sx={{
              p: { xs: 2.5, sm: 4 },
              containerType: "inline-size",
              containerName: "legal-text",
            }}
          >
            <Stack spacing={4}>
              <Stack spacing={1}>
                <Typography variant="h2" component="h1">
                  {title}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Last reviewed {reviewed}
                </Typography>
              </Stack>

              <Box
                component="section"
                aria-labelledby="short-version"
                sx={{
                  p: 2.5,
                  borderRadius: "0 8px 8px 0",
                  borderLeft: 4,
                  borderColor: "primary.main",
                  bgcolor: "primary.light",
                }}
              >
                <Typography variant="overline" component="h2" id="short-version" color="primary">
                  The short version
                </Typography>
                <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5, display: "grid", gap: 0.75 }}>
                  {summary.map((point) => (
                    <Typography
                      key={point}
                      component="li"
                      variant="body1"
                      color="text.primary"
                      sx={{ fontSize: { xs: "0.95rem", sm: "1rem" } }}
                    >
                      {point}
                    </Typography>
                  ))}
                </Box>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: "block", mt: 1.5 }}
                >
                  That is a summary. The full text below is what applies.
                </Typography>
              </Box>

              {!isControllerNamed(installation) && (
                <Alert severity="info">
                  This installation has not recorded who is answerable for the information it holds.
                  Whoever set it up should fill that in — until then, ask your manager.
                </Alert>
              )}

              {children}
            </Stack>
          </Paper>

          <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}>
            <Neighbour direction="previous" target={LEGAL_DOCUMENTS[position - 1]} />
            <Neighbour direction="next" target={LEGAL_DOCUMENTS[position + 1]} />
          </Box>
        </Stack>
      </Box>
    </Stack>
  );
}
