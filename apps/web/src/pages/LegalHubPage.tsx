import AccessibilityNewRounded from "@mui/icons-material/AccessibilityNewRounded";
import AccountTreeRounded from "@mui/icons-material/AccountTreeRounded";
import ArrowForwardRounded from "@mui/icons-material/ArrowForwardRounded";
import CookieRounded from "@mui/icons-material/CookieRounded";
import DownloadRounded from "@mui/icons-material/DownloadRounded";
import EditNoteRounded from "@mui/icons-material/EditNoteRounded";
import FlagRounded from "@mui/icons-material/FlagRounded";
import GppGoodRounded from "@mui/icons-material/GppGoodRounded";
import MailOutlineRounded from "@mui/icons-material/MailOutlineRounded";
import PersonSearchRounded from "@mui/icons-material/PersonSearchRounded";
import PolicyRounded from "@mui/icons-material/PolicyRounded";
import VisibilityOffRounded from "@mui/icons-material/VisibilityOffRounded";
import { Box, Button, Paper, Stack, Typography } from "@mui/material";
import type { SvgIconProps } from "@mui/material/SvgIcon";
import type { ComponentType, ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { ACCESSIBILITY_PATH, COOKIES_PATH, PRIVACY_PATH, SUBPROCESSORS_PATH } from "../app/paths";
import { anchorFor, LEGAL_DOCUMENTS } from "../legal/documents";
import {
  contactOrFallback,
  controllerOrFallback,
  emailAddressOf,
  readInstallation,
} from "../legal/installation";
import { useScrollToHash } from "../legal/useScrollToHash";

/*
 * The profile sections these point at carry the same ids. Both ends are
 * covered by tests, because a link that lands at the top of the wrong page
 * looks like it works.
 */
export const DOWNLOAD_INFORMATION_LINK = "/profile#your-information";
export const MAKE_A_REQUEST_LINK = "/profile#your-rights";

const at = (path: string, heading: string): string => `${path}#${anchorFor(heading)}`;

interface Tile {
  readonly title: string;
  readonly text: string;
  readonly to: string;
  readonly icon: ComponentType<SvgIconProps>;
}

const FACTS: readonly Tile[] = [
  {
    title: "Stock you move is recorded against your name",
    text: "That is how a business knows what it owns. The record is also its accounting record, so it is kept for six years.",
    to: at(PRIVACY_PATH, "What is recorded about you"),
    icon: PolicyRounded,
  },
  {
    title: "No tracking, so no banner",
    text: "One cookie to keep you signed in, and nothing for advertisers or analytics. There is nothing to accept.",
    to: at(COOKIES_PATH, "Why there is no consent banner"),
    icon: VisibilityOffRounded,
  },
  {
    title: "Nothing is decided by a machine",
    text: "StockControl does not score you, rank you or make any decision about you automatically.",
    to: at(PRIVACY_PATH, "Why it is allowed"),
    icon: GppGoodRounded,
  },
  {
    title: "Your information is yours to see",
    text: "Take a copy of everything held about you from your profile, whenever you like, without asking anyone.",
    to: at(PRIVACY_PATH, "What you can ask for"),
    icon: DownloadRounded,
  },
];

const ACTIONS: readonly Tile[] = [
  {
    title: "Download a copy of my information",
    text: "From your profile. If you are not signed in you will be asked to sign in first.",
    to: DOWNLOAD_INFORMATION_LINK,
    icon: DownloadRounded,
  },
  {
    title: "Correct, delete or object",
    text: "Prepare the email from your profile. You will have an answer within one month.",
    to: MAKE_A_REQUEST_LINK,
    icon: EditNoteRounded,
  },
  {
    title: "See who else can see it",
    text: "The hosting company and anyone else that handles your information, and where they are.",
    to: SUBPROCESSORS_PATH,
    icon: AccountTreeRounded,
  },
  {
    title: "See what is kept in my browser",
    text: "The sign-in cookie, anything else kept on your device, and what each is for.",
    to: at(COOKIES_PATH, "What StockControl stores"),
    icon: CookieRounded,
  },
  {
    title: "Complain about how it is handled",
    text: "Tell the business first if you can, or go straight to the Information Commissioner.",
    to: at(PRIVACY_PATH, "If you are not happy"),
    icon: FlagRounded,
  },
  {
    title: "Tell someone it is hard to use",
    text: "You should not have to explain yourself at length to get a reasonable adjustment.",
    to: at(ACCESSIBILITY_PATH, "If something is in the way"),
    icon: AccessibilityNewRounded,
  },
];

function TileLink({
  tile,
  tone = "plain",
}: {
  tile: Tile;
  tone?: "plain" | "tinted";
}): ReactElement {
  const Icon = tile.icon;

  return (
    <Paper
      component={RouterLink}
      to={tile.to}
      variant="outlined"
      sx={{
        display: "flex",
        gap: 1.75,
        p: 2,
        height: "100%",
        color: "text.primary",
        textDecoration: "none",
        bgcolor: tone === "tinted" ? "primary.light" : "background.paper",
        borderColor: tone === "tinted" ? "transparent" : "divider",
        transition: "border-color 120ms ease, box-shadow 120ms ease",
        "&:hover": { borderColor: "primary.main", boxShadow: "0 4px 14px rgba(0, 48, 157, 0.12)" },
        "&:hover .tile-arrow": { transform: "translateX(3px)" },
      }}
    >
      <Box
        aria-hidden
        sx={{
          flex: "none",
          display: "grid",
          placeItems: "center",
          width: 40,
          height: 40,
          borderRadius: 2,
          color: "primary.main",
          bgcolor: tone === "tinted" ? "background.paper" : "primary.light",
        }}
      >
        <Icon fontSize="small" />
      </Box>
      <Stack spacing={0.5} sx={{ minWidth: 0, flex: 1 }}>
        <Typography
          variant="subtitle1"
          component="h3"
          sx={{ fontWeight: 750, lineHeight: 1.3, overflowWrap: "anywhere" }}
        >
          {tile.title}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
          {tile.text}
        </Typography>
      </Stack>
      <ArrowForwardRounded
        className="tile-arrow"
        fontSize="small"
        color="primary"
        aria-hidden
        sx={{ flex: "none", alignSelf: "center", transition: "transform 120ms ease" }}
      />
    </Paper>
  );
}

function Group({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactElement | ReactElement[];
}): ReactElement {
  return (
    <Stack spacing={1.5} component="section" aria-labelledby={id}>
      <Stack spacing={0.25}>
        <Typography variant="h3" component="h2" id={id}>
          {title}
        </Typography>
        {description !== undefined && (
          <Typography variant="body2" color="text.secondary">
            {description}
          </Typography>
        )}
      </Stack>
      {children}
    </Stack>
  );
}

/*
 * Columns follow the width of the hub itself, not the window. Inside the app
 * the sidebar takes 272px, so a 900px window leaves barely 600px of content and
 * three columns there squeezed an email address out of its tile.
 */
const grid = (columns: { base: string; narrow?: string; wide?: string }): object => ({
  display: "grid",
  gap: 1.5,
  gridTemplateColumns: columns.base,
  ...(columns.narrow === undefined
    ? {}
    : { "@container legal-hub (min-width: 560px)": { gridTemplateColumns: columns.narrow } }),
  ...(columns.wide === undefined
    ? {}
    : { "@container legal-hub (min-width: 860px)": { gridTemplateColumns: columns.wide } }),
});

/**
 * The one place to start. It answers the four things a person actually comes
 * here for — what is recorded about me, who is responsible, how do I get a copy
 * or a correction, and where is the full text — before they have to know the
 * name of a document.
 *
 * Reachable without signing in, like every legal page. The links that need an
 * account point at the profile page: if the visitor is signed out they are
 * taken to sign in and brought back, so this page needs no idea who is looking.
 */
export function LegalHubPage(): ReactElement {
  const installation = readInstallation();
  const email = emailAddressOf(installation.contact);
  useScrollToHash();

  return (
    <Stack
      spacing={5}
      sx={{ maxWidth: 1040, mx: "auto", containerType: "inline-size", containerName: "legal-hub" }}
    >
      <Paper
        component="header"
        sx={{
          p: { xs: 2.5, sm: 4 },
          display: "grid",
          gap: { xs: 3, md: 5 },
          gridTemplateColumns: "minmax(0, 1fr)",
          "@container legal-hub (min-width: 760px)": {
            gridTemplateColumns: "minmax(0, 1.5fr) minmax(0, 1fr)",
          },
          alignItems: "center",
        }}
      >
        <Stack spacing={1.5}>
          <Typography variant="overline" color="primary">
            Privacy and legal
          </Typography>
          <Typography variant="h2" component="h1">
            Your information, in plain English
          </Typography>
          <Typography variant="body1" color="text.secondary">
            StockControl keeps track of stock: what the business has, where it is, and who moved it.
            That means keeping some information about you. Start here to find out what, why, and
            what you can do about it.
          </Typography>
        </Stack>

        <Stack
          spacing={1.25}
          sx={{ p: 2.5, borderRadius: 2, bgcolor: "primary.light" }}
          component="section"
          aria-labelledby="who-is-responsible"
        >
          <Typography variant="overline" component="h2" id="who-is-responsible" color="primary">
            Who is responsible
          </Typography>
          <Typography variant="subtitle1" sx={{ fontWeight: 750, lineHeight: 1.3 }}>
            {controllerOrFallback(installation)}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
            Questions, and any request about your information: {contactOrFallback(installation)}
          </Typography>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", pt: 0.5 }}>
            {email !== undefined && (
              <Button
                component="a"
                href={`mailto:${email}`}
                variant="contained"
                size="small"
                startIcon={<MailOutlineRounded />}
              >
                Email them
              </Button>
            )}
            <Button
              component={RouterLink}
              to={at(PRIVACY_PATH, "Who is responsible")}
              variant="outlined"
              size="small"
              startIcon={<PersonSearchRounded />}
            >
              Full details
            </Button>
          </Stack>
        </Stack>
      </Paper>

      <Group
        id="quick-answers"
        title="The short version"
        description="The four things most people want to know. Each one leads to the part of the full text that backs it up."
      >
        <Box sx={grid({ base: "minmax(0, 1fr)", narrow: "repeat(2, minmax(0, 1fr))" })}>
          {FACTS.map((tile) => (
            <TileLink key={tile.title} tile={tile} tone="tinted" />
          ))}
        </Box>
      </Group>

      <Group id="things-to-do" title="What would you like to do?">
        <Box
          sx={grid({
            base: "minmax(0, 1fr)",
            narrow: "repeat(2, minmax(0, 1fr))",
            wide: "repeat(3, minmax(0, 1fr))",
          })}
        >
          {ACTIONS.map((tile) => (
            <TileLink key={tile.title} tile={tile} />
          ))}
        </Box>
      </Group>

      <Group
        id="full-text"
        title="Read it in full"
        description="Each page starts with a short summary and has its own list of contents."
      >
        <Stack
          component="ul"
          spacing={1.5}
          sx={{ m: 0, p: 0, listStyle: "none" }}
          aria-label="Legal pages"
        >
          {LEGAL_DOCUMENTS.map((document) => (
            <Box component="li" key={document.id}>
              <TileLink
                tile={{
                  title: document.label,
                  text: document.question,
                  to: document.path,
                  icon: document.icon,
                }}
              />
            </Box>
          ))}
        </Stack>
      </Group>
    </Stack>
  );
}
