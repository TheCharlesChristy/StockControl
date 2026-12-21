import InventoryRounded from "@mui/icons-material/Inventory2Rounded";
import PlaceRounded from "@mui/icons-material/PlaceRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import WorkRounded from "@mui/icons-material/WorkRounded";
import PersonRounded from "@mui/icons-material/PersonRounded";
import {
  Alert,
  Box,
  CircularProgress,
  Dialog,
  DialogContent,
  IconButton,
  InputAdornment,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";

import { useApi, useResource } from "../api/ApiContext";
import { useCapability } from "../auth/useCapability";
import { useDebouncedValue } from "../hooks/use-debounced-value";
import { usage } from "../usage/tracker";

const SEARCH_DEBOUNCE_MS = 250;
const MIN_QUERY_LENGTH = 2;
const RESULTS_PER_GROUP = 5;

interface SearchHit {
  readonly key: string;
  readonly title: string;
  readonly detail: string;
  readonly to: string;
}

interface SearchGroups {
  readonly parts: readonly SearchHit[];
  readonly jobs: readonly SearchHit[];
  readonly places: readonly SearchHit[];
  readonly people: readonly SearchHit[];
}

/**
 * Whether the keystroke belongs to somebody typing. Without this the "/"
 * shortcut would steal a slash from every text box on the page.
 */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/**
 * One box for parts, jobs, places and (for those who manage the team) people.
 *
 * It composes the lists each page already searches rather than adding a server
 * endpoint, so what a person can find here is exactly what they could already
 * reach there: the server still decides who may see what.
 */
export function GlobalSearch(): ReactElement {
  const api = useApi();
  const navigate = useNavigate();
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const canSeePeople = useCapability("manageUsers");
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const query = useDebouncedValue(text.trim(), SEARCH_DEBOUNCE_MS);
  const ready = query.length >= MIN_QUERY_LENGTH;

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return (): void => window.removeEventListener("keydown", onKey);
  }, []);

  /*
   * Not run until the box is open and there is something to look for, so
   * pressing "/" on a page costs nothing. `useResource` cancels the previous
   * request when the debounced text changes.
   */
  const load = useCallback(
    async (signal: AbortSignal): Promise<SearchGroups | null> => {
      if (!open || !ready) return null;
      const needle = query.toLowerCase();
      const [items, jobs, places, users] = await Promise.all([
        api.listItems({ search: query, limit: RESULTS_PER_GROUP }, signal),
        api.listJobs({ search: query, limit: RESULTS_PER_GROUP }, signal),
        api.searchLocations(query, signal),
        canSeePeople ? api.listUsers(signal) : Promise.resolve(null),
      ]);

      return {
        parts: items.rows.slice(0, RESULTS_PER_GROUP).map((item) => ({
          key: item.id,
          title: item.name,
          detail: [item.reference, item.partNumber].filter(Boolean).join(" · "),
          to: `/inventory/${item.id}`,
        })),
        jobs: jobs.jobs.slice(0, RESULTS_PER_GROUP).map((job) => ({
          key: job.id,
          title: `${job.number} ${job.name}`,
          detail: `${job.customer} · ${job.status === "Closed" ? "Closed" : "Open"}`,
          to: `/jobs/${job.id}`,
        })),
        places: places.slice(0, RESULTS_PER_GROUP).map((place) => ({
          key: place.id,
          title: place.name,
          detail: place.path === place.name ? "" : place.path,
          to: `/locations?find=${encodeURIComponent(place.name)}`,
        })),
        people:
          users === null
            ? []
            : users.users
                .filter(
                  (person) =>
                    person.displayName.toLowerCase().includes(needle) ||
                    person.username.toLowerCase().includes(needle),
                )
                .slice(0, RESULTS_PER_GROUP)
                .map((person) => ({
                  key: person.id,
                  title: person.displayName,
                  detail: person.role,
                  to: `/team/${person.id}`,
                })),
      };
    },
    [api, canSeePeople, open, query, ready],
  );
  const search = useResource(load);
  const typingAhead = text.trim() !== query;
  const searching = ready && (typingAhead || search.status === "loading");
  const groups = ready && !typingAhead ? (search.data ?? null) : null;

  const close = (): void => {
    setOpen(false);
    setText("");
  };

  const go = (to: string): void => {
    close();
    void navigate(to);
  };

  const total =
    groups === null
      ? 0
      : groups.parts.length + groups.jobs.length + groups.places.length + groups.people.length;

  /* Whether it found anything, never what was typed. */
  useEffect(() => {
    if (groups !== null && !searching) usage.searched("global.search", total > 0);
  }, [groups, searching, total]);

  const renderGroup = (
    label: string,
    icon: ReactNode,
    hits: readonly SearchHit[],
  ): ReactElement | null =>
    hits.length === 0 ? null : (
      <List
        key={label}
        dense
        subheader={
          <ListSubheader component="div" sx={{ lineHeight: "32px", fontWeight: 800 }}>
            {label}
          </ListSubheader>
        }
      >
        {hits.map((hit) => (
          <ListItemButton key={hit.key} onClick={() => go(hit.to)} sx={{ minHeight: 48 }}>
            <ListItemIcon sx={{ minWidth: 36 }}>{icon}</ListItemIcon>
            <ListItemText
              primary={hit.title}
              secondary={hit.detail === "" ? undefined : hit.detail}
              slotProps={{ primary: { noWrap: true }, secondary: { noWrap: true } }}
            />
          </ListItemButton>
        ))}
      </List>
    );

  return (
    <>
      <Tooltip title="Search (press /)">
        <IconButton
          aria-label="Search"
          onClick={() => setOpen(true)}
          sx={{ minWidth: 44, minHeight: 44 }}
        >
          <SearchRounded />
        </IconButton>
      </Tooltip>
      <Dialog
        open={open}
        onClose={close}
        fullWidth
        maxWidth="sm"
        fullScreen={phone}
        aria-label="Search"
        slotProps={{ paper: { sx: { alignSelf: { sm: "flex-start" }, mt: { sm: 8 } } } }}
      >
        <DialogContent sx={{ p: 1.5, minHeight: { sm: 120 } }}>
          <TextField
            autoFocus
            fullWidth
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Find a part, job, place or person"
            slotProps={{
              htmlInput: { "aria-label": "Search for a part, job, place or person" },
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchRounded />
                  </InputAdornment>
                ),
                endAdornment: searching ? (
                  <InputAdornment position="end">
                    <CircularProgress size={18} aria-label="Searching" />
                  </InputAdornment>
                ) : undefined,
              },
            }}
          />
          <Box sx={{ mt: 1 }} aria-live="polite">
            {!ready && (
              <Typography color="text.secondary" sx={{ px: 1, py: 2 }}>
                Type at least two letters. You can search by name, part number, job number or
                customer.
              </Typography>
            )}
            {ready && !searching && search.status === "error" && (
              <Alert severity="error">The search did not work. Please try again.</Alert>
            )}
            {ready && !searching && groups !== null && total === 0 && (
              <Typography color="text.secondary" sx={{ px: 1, py: 2 }}>
                Nothing found for “{query}”.
              </Typography>
            )}
            {ready && groups !== null && (
              <>
                {renderGroup("Parts", <InventoryRounded fontSize="small" />, groups.parts)}
                {renderGroup("Jobs", <WorkRounded fontSize="small" />, groups.jobs)}
                {renderGroup("Places", <PlaceRounded fontSize="small" />, groups.places)}
                {renderGroup("People", <PersonRounded fontSize="small" />, groups.people)}
              </>
            )}
          </Box>
        </DialogContent>
      </Dialog>
    </>
  );
}
