import AddRounded from "@mui/icons-material/AddRounded";
import LocalShippingRounded from "@mui/icons-material/LocalShippingRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  Paper,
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
import {
  EmptyState,
  ErrorState,
  formatDate,
  formatQuantity,
  LoadingRows,
  PageHeader,
} from "../components/DataStates";
import {
  matchesSearch,
  SearchField,
  SortHeader,
  SortSelect,
  useSort,
  type SortOption,
} from "../components/ListControls";
import { PhoneList, PhoneListItem } from "../components/PhoneList";
import { usePhone } from "../components/usePhone";
import { CreateVanDialog } from "./vans/CreateVanDialog";
import { VanRestockDialog } from "./vans/VanRestockDialog";

function drivers(van: VanSummaryView): string {
  return van.drivers.length === 0
    ? "Unassigned"
    : van.drivers.map((driver) => driver.displayName).join(", ");
}

type StatusFilter = "active" | "retired" | "all";

const sortOptions: readonly SortOption<VanSummaryView>[] = [
  { key: "van", label: "Van", value: (van) => van.name },
  { key: "parts", label: "Parts", value: (van) => van.partsCount },
  {
    key: "below",
    label: "Below level",
    value: (van) => van.belowLevelCount,
    startDirection: "desc",
  },
  {
    key: "topUp",
    label: "Last top-up",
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
      <SearchField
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
        aria-label="Show only vans that need topping up"
        sx={{ alignSelf: { xs: "flex-start", md: "auto" } }}
      >
        Needs topping up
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
              : "Nothing fits those filters. Look under All, or turn off Needs topping up."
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
        <Paper variant="outlined">
          <PhoneList label="Vans">
            {shown.map((van) => (
              <PhoneListItem key={van.id}>
                <Box
                  component={RouterLink}
                  to={`/vans/${van.id}`}
                  sx={{ display: "block", p: 1.75, color: "inherit", textDecoration: "none" }}
                >
                  <Typography sx={{ fontWeight: 800 }}>{van.name}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {drivers(van)} · {van.partsCount} {van.partsCount === 1 ? "part" : "parts"}
                  </Typography>
                  <Stack direction="row" spacing={1} sx={{ mt: 0.75 }}>
                    {van.belowLevelCount > 0 ? (
                      <Chip
                        size="small"
                        color="warning"
                        label={`${van.belowLevelCount} below level`}
                      />
                    ) : (
                      <Chip size="small" variant="outlined" label="At level" />
                    )}
                    {!van.isActive && <Chip size="small" label="Retired" />}
                  </Stack>
                </Box>
              </PhoneListItem>
            ))}
          </PhoneList>
        </Paper>
      </>
    );
  }

  return (
    <>
      {controls}
      <TableContainer component={Paper} variant="outlined">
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
                Below level
              </SortHeader>
              <SortHeader sort={sort} column="topUp">
                Last top-up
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
                    sx={{ fontWeight: 800, color: "primary.main", textDecoration: "none" }}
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
  const shown = below.slice(0, 5);

  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.5 }}>
        <LocalShippingRounded color="primary" />
        <Box sx={{ flex: 1 }}>
          <Typography variant="h3" component="h2">
            {van.name}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {van.partsCount} {van.partsCount === 1 ? "part" : "parts"} ·{" "}
            {van.lastTopUpAt === null
              ? "never topped up"
              : `topped up ${formatDate(van.lastTopUpAt)}`}
          </Typography>
        </Box>
        <Button component={RouterLink} to={`/vans/${van.id}`} sx={{ minHeight: 44 }}>
          Everything in it
        </Button>
      </Stack>

      {detail.status === "loading" && <LoadingRows rows={3} label="Loading the van" />}
      {detail.status === "error" && detail.error !== undefined && (
        <ErrorState error={detail.error} onRetry={detail.reload} />
      )}
      {detail.data !== undefined && below.length === 0 && (
        <Alert severity="success">
          {detail.data.lines.some((line) => line.level !== null)
            ? "Everything is at its usual level."
            : "No usual levels are set for this van yet. Ask the office to set them."}
        </Alert>
      )}
      {detail.data !== undefined && below.length > 0 && (
        <>
          <Typography sx={{ fontWeight: 800, mb: 1 }}>
            {below.length} below its usual level
          </Typography>
          <Stack divider={<Box sx={{ borderTop: 1, borderColor: "divider" }} />} sx={{ mb: 2 }}>
            {shown.map((line) => (
              <Stack
                key={line.itemId}
                direction="row"
                alignItems="center"
                spacing={1.5}
                sx={{ py: 1 }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography noWrap sx={{ fontWeight: 700 }}>
                    {line.itemName}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    has {formatQuantity(line.quantity)} · should hold{" "}
                    {formatQuantity(line.level ?? "0")}
                  </Typography>
                </Box>
                <Chip size="small" color="warning" label={`+${formatQuantity(line.shortfall)}`} />
              </Stack>
            ))}
            {below.length > shown.length && (
              <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
                {below.length - shown.length} more below level
              </Typography>
            )}
          </Stack>
          <Button
            variant="contained"
            size="large"
            fullWidth
            onClick={() => setRestocking(true)}
            sx={{ minHeight: 52 }}
          >
            Ask the office to restock ({below.length} {below.length === 1 ? "line" : "lines"})
          </Button>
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
    </Paper>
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
      <PageHeader
        eyebrow="Vans"
        title={canManage ? "Vans and their stock" : "My van"}
        description={
          canManage
            ? "Each van has the engineers who drive it and the level it should usually hold. Engineers ask for a top-up here; you decide it in Stock requests."
            : "What your van holds against what it should hold, and a button to ask the office for the difference."
        }
        actions={canManage ? createButton : undefined}
      />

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
