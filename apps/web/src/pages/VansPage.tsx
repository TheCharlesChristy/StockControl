import AddRounded from "@mui/icons-material/AddRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  Snackbar,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import type { VanSummaryView } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";

import { useApi, useResource } from "../api/ApiContext";
import { useReloadWhenSent } from "../offline/OfflineContext";
import { useCapability } from "../auth/useCapability";
import { EmptyState, ErrorState, formatDate, LoadingRows } from "../components/DataStates";
import {
  matchesSearch,
  SortHeader,
  SortSelect,
  useSort,
  type SortOption,
} from "../components/ListControls";
import { ListRow, RowFigure, RowList } from "../components/Rows";
import { ShelfLabel } from "../components/ShelfLabel";
import { usePhone } from "../components/usePhone";
import { CreateVanDialog } from "./vans/CreateVanDialog";
import { VanLines } from "./vans/VanLinesTable";
import { VanRestockDialog } from "./vans/VanRestockDialog";
import { PageActions, PageSearch, StickyAction } from "../layout/PageChrome";

function drivers(van: VanSummaryView): string {
  return van.drivers.length === 0
    ? "Nobody yet"
    : van.drivers.map((driver) => driver.displayName).join(", ");
}

type StatusFilter = "active" | "retired" | "all";

const sortOptions: readonly SortOption<VanSummaryView>[] = [
  { key: "van", label: "Van", value: (van) => van.name },
  { key: "parts", label: "Parts", value: (van) => van.partsCount },
  {
    key: "below",
    label: "Short of stock",
    value: (van) => van.belowLevelCount,
    startDirection: "desc",
  },
  {
    key: "topUp",
    label: "Last topped up",
    value: (van) => van.lastTopUpAt,
    startDirection: "desc",
  },
];

/** The office's view of every van: who has it, how full it is, when it was last topped up. */
function VanTable({ vans }: { readonly vans: readonly VanSummaryView[] }): ReactElement {
  const phone = usePhone();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("active");
  const [needsTopUp, setNeedsTopUp] = useState(false);
  const sort = useSort(sortOptions, "van");
  const shown = sort.apply(
    vans.filter(
      (van) =>
        (status === "all" || van.isActive === (status === "active")) &&
        (!needsTopUp || van.belowLevelCount > 0) &&
        matchesSearch(search, [van.name, van.code, ...van.drivers.map((d) => d.displayName)]),
    ),
  );
  const searching = search.trim() !== "";

  const controls = (
    <Stack
      direction={{ xs: "column", md: "row" }}
      spacing={2}
      alignItems={{ xs: "stretch", md: "center" }}
      useFlexGap
      sx={{ mb: 2 }}
    >
      <PageSearch
        label="Search vans"
        placeholder="Van, code or engineer"
        value={search}
        onChange={setSearch}
      />
      <ToggleButtonGroup
        exclusive
        size="small"
        value={status}
        onChange={(_event, next: StatusFilter | null) => {
          if (next !== null) setStatus(next);
        }}
        aria-label="Which vans to show"
      >
        <ToggleButton value="active">Active</ToggleButton>
        <ToggleButton value="retired">Retired</ToggleButton>
        <ToggleButton value="all">All</ToggleButton>
      </ToggleButtonGroup>
      <ToggleButton
        value="needsTopUp"
        size="small"
        selected={needsTopUp}
        onChange={() => setNeedsTopUp((current) => !current)}
        aria-label="Show only vans that are short of stock"
        sx={{ alignSelf: { xs: "flex-start", md: "auto" } }}
      >
        Short of stock
      </ToggleButton>
      {phone && <SortSelect sort={sort} />}
    </Stack>
  );

  if (shown.length === 0) {
    return (
      <>
        {controls}
        <EmptyState
          title={searching ? "No vans matched that search" : "No vans to show"}
          description={
            searching
              ? "Try fewer words, or look under All."
              : "Nothing fits those filters. Look under All, or turn off Short of stock."
          }
          action={
            searching ? <Button onClick={() => setSearch("")}>Clear search</Button> : undefined
          }
        />
      </>
    );
  }

  if (phone) {
    return (
      <>
        {controls}
        <RowList label="Vans">
          {shown.map((van) => (
            <ListRow
              key={van.id}
              to={`/vans/${van.id}`}
              title={van.name}
              end={
                van.belowLevelCount > 0 ? (
                  <RowFigure value={String(van.belowLevelCount)} label="short" />
                ) : undefined
              }
            >
              <Typography component="span" variant="body2" color="text.secondary">
                {drivers(van)}, {van.partsCount} {van.partsCount === 1 ? "part" : "parts"}
              </Typography>
              {!van.isActive && (
                <Chip
                  component="span"
                  size="small"
                  label="Retired"
                  sx={{ alignSelf: "flex-start" }}
                />
              )}
            </ListRow>
          ))}
        </RowList>
      </>
    );
  }

  return (
    <>
      {controls}
      <TableContainer>
        <Table aria-label="Vans">
          <TableHead>
            <TableRow>
              <SortHeader sort={sort} column="van">
                Van
              </SortHeader>
              <TableCell>Engineers</TableCell>
              <SortHeader sort={sort} column="parts" align="right">
                Parts
              </SortHeader>
              <SortHeader sort={sort} column="below" align="right">
                Short of stock
              </SortHeader>
              <SortHeader sort={sort} column="topUp">
                Last topped up
              </SortHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.map((van) => (
              <TableRow key={van.id} hover>
                <TableCell>
                  <Typography
                    component={RouterLink}
                    to={`/vans/${van.id}`}
                    sx={{ fontWeight: 700, color: "text.primary", textDecoration: "none" }}
                  >
                    {van.name}
                  </Typography>
                  {!van.isActive && <Chip size="small" label="Retired" sx={{ ml: 1 }} />}
                </TableCell>
                <TableCell>{drivers(van)}</TableCell>
                <TableCell align="right">{van.partsCount}</TableCell>
                <TableCell align="right">
                  {van.belowLevelCount > 0 ? (
                    <Chip size="small" color="warning" label={van.belowLevelCount} />
                  ) : (
                    "–"
                  )}
                </TableCell>
                <TableCell>
                  {van.lastTopUpAt === null ? "–" : formatDate(van.lastTopUpAt)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </>
  );
}

/** One of an engineer's own vans: what it is short of, and one button to ask for it. */
function MyVan({ van }: { readonly van: VanSummaryView }): ReactElement {
  const api = useApi();
  const load = useCallback((signal: AbortSignal) => api.getVan(van.id, signal), [api, van.id]);
  const detail = useResource(load);
  useReloadWhenSent(detail.reload);
  const [restocking, setRestocking] = useState(false);
  const [sent, setSent] = useState(false);
  const below = detail.data?.lines.filter((line) => line.belowLevel) ?? [];

  return (
    <Box component="section" aria-label={van.name} sx={{ maxWidth: 760 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, flexWrap: "wrap", mb: 1 }}>
        <ShelfLabel code={van.code} />
        <Typography component="h2" variant="h3">
          {van.name}
        </Typography>
        <Button component={RouterLink} to={`/vans/${van.id}`} size="small" sx={{ ml: "auto" }}>
          Everything in it
        </Button>
      </Box>
      <Typography color="text.secondary">
        {detail.data !== undefined && below.length > 0
          ? `Short of ${String(below.length)} ${below.length === 1 ? "part" : "parts"}. `
          : ""}
        {van.lastTopUpAt === null
          ? "Never topped up."
          : `Topped up ${formatDate(van.lastTopUpAt)}.`}
      </Typography>

      {detail.status === "loading" && detail.data === undefined && (
        <LoadingRows rows={3} label="Loading the van" />
      )}
      {detail.status === "error" && detail.error !== undefined && (
        <ErrorState error={detail.error} onRetry={detail.reload} />
      )}
      {detail.data !== undefined && below.length === 0 && (
        <Alert severity="success" sx={{ mt: 1.5 }}>
          {detail.data.lines.some((line) => line.level !== null)
            ? "Everything is at its usual level."
            : "No usual levels are set for this van yet. Ask the office to set them."}
        </Alert>
      )}
      {below.length > 0 && (
        <>
          <VanLines lines={below} label={`What ${van.name} is short of`} />
          <StickyAction>
            <Button
              variant="contained"
              size="large"
              onClick={() => setRestocking(true)}
              sx={{ minHeight: 52 }}
            >
              {below.length === 1
                ? "Ask for it to be topped up"
                : `Ask for all ${String(below.length)} to be topped up`}
            </Button>
          </StickyAction>
        </>
      )}

      {restocking && detail.data !== undefined && (
        <VanRestockDialog
          van={detail.data}
          onClose={() => setRestocking(false)}
          onSent={() => {
            setRestocking(false);
            setSent(true);
          }}
        />
      )}
      <Snackbar
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        open={sent}
        autoHideDuration={6000}
        onClose={() => setSent(false)}
        message="Sent to the office. They will decide it in Stock requests."
      />
    </Box>
  );
}

export function VansPage(): ReactElement {
  const api = useApi();
  const navigate = useNavigate();
  const canManage = useCapability("manageStock");
  const load = useCallback((signal: AbortSignal) => api.listVans(signal), [api]);
  const vans = useResource(load, { rememberAs: "vans" });
  useReloadWhenSent(vans.reload);
  const [creating, setCreating] = useState(false);
  const list = vans.data ?? [];

  const createButton = (
    <Button variant="contained" startIcon={<AddRounded />} onClick={() => setCreating(true)}>
      New van
    </Button>
  );

  return (
    <Box>
      <PageActions>{canManage ? createButton : undefined}</PageActions>

      {vans.status === "loading" && vans.data === undefined && (
        <LoadingRows rows={4} label="Loading vans" />
      )}
      {vans.status === "error" && vans.error !== undefined && (
        <ErrorState error={vans.error} onRetry={vans.reload} />
      )}
      {vans.status === "ready" && list.length === 0 && (
        <EmptyState
          title={canManage ? "No vans yet" : "No van is assigned to you"}
          description={
            canManage
              ? "Add a van, choose who drives it and set what it should usually hold."
              : "Ask the office to set up your van and add you as its driver."
          }
          action={canManage ? createButton : undefined}
        />
      )}
      {list.length > 0 &&
        (canManage ? (
          <VanTable vans={list} />
        ) : (
          <Stack spacing={2}>
            {list.map((van) => (
              <MyVan key={van.id} van={van} />
            ))}
          </Stack>
        ))}

      {creating && (
        <CreateVanDialog
          existing={list}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            void navigate(`/vans/${id}`);
          }}
        />
      )}
    </Box>
  );
}
