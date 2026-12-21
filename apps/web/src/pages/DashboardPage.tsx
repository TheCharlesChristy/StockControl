import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import WarningAmberRounded from "@mui/icons-material/WarningAmberRounded";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Button,
  Chip,
  CardActionArea,
  Divider,
  InputAdornment,
  Link,
  List,
  ListItem,
  ListItemText,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type {
  DashboardReservationView,
  EngineerDashboardResponse,
  OfficeDashboardResponse,
} from "@stockcontrol/contracts";
import { useCallback, useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";

import { useApi, useResource } from "../api/ApiContext";
import { useAuth } from "../auth/AuthContext";
import { useCapability } from "../auth/useCapability";
import {
  ErrorState,
  formatTransactionTime,
  formatQuantity,
  LoadingRows,
  PageHeader,
  transactionKindLabels,
} from "../components/DataStates";
import { ItemAvatar } from "../components/ItemAvatar";
import { SetupChecklist } from "../components/SetupChecklist";
import { StockLevelChip } from "../components/StockLevelChip";
import { StockRequestList } from "../components/StockRequestList";
import { touchLinkSx } from "../components/touch";

/** Lists on Home stop at five rows; the full list is one tap away. */
const HOME_ROWS = 5;

/** "today", "yesterday" or "9 days ago": how long ago a job closed, in a stockroom's words. */
function daysAgo(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);

  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${String(days)} days ago`;
}

interface PanelProps {
  readonly title: string;
  readonly icon?: ReactNode;
  readonly action?: ReactNode;
  readonly dataHelpTarget?: string;
  readonly children: ReactNode;
}

function Panel({ title, icon, action, dataHelpTarget, children }: PanelProps): ReactElement {
  return (
    <Paper variant="outlined" data-help-target={dataHelpTarget}>
      <Stack
        direction="row"
        spacing={1}
        alignItems="center"
        justifyContent="space-between"
        sx={{ px: 2.5, py: 2 }}
      >
        <Stack direction="row" spacing={1} alignItems="center">
          {icon}
          <Typography variant="h3" component="h2">
            {title}
          </Typography>
        </Stack>
        {action}
      </Stack>
      <Divider />
      {children}
    </Paper>
  );
}

function Empty({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <Box sx={{ px: 2.5, py: 3 }}>
      <Typography color="text.secondary">{children}</Typography>
    </Box>
  );
}

function ReservationList({
  reservations,
  showOwner,
}: {
  readonly reservations: readonly DashboardReservationView[];
  readonly showOwner: boolean;
}): ReactElement {
  return (
    <List disablePadding>
      {reservations.map((reservation) => (
        <ListItem key={reservation.id} divider>
          <ListItemText
            primary={
              <Stack direction="row" spacing={1} alignItems="center">
                <ItemAvatar
                  name={reservation.itemName}
                  photoUrl={reservation.itemPhotoUrl}
                  size={32}
                />
                <Link
                  component={RouterLink}
                  to={`/jobs/${reservation.jobId}`}
                  underline="hover"
                  sx={touchLinkSx}
                >
                  {reservation.itemReference} — {reservation.itemName}
                </Link>
              </Stack>
            }
            secondary={`${formatQuantity(reservation.quantityOutstanding)} ${reservation.unit} remaining to collect for ${reservation.jobNumber} ${reservation.jobName}${
              showOwner ? ` · ${reservation.createdByName}` : ""
            }`}
          />
        </ListItem>
      ))}
    </List>
  );
}

/**
 * One thing waiting on the person, as a button that opens the page already
 * showing it. With nothing in it the tile goes quiet rather than shouting a
 * zero, so what is left lit is what needs doing.
 */
function NeedsTile({
  count,
  label,
  to,
  urgent = false,
}: {
  readonly count: number;
  readonly label: string;
  readonly to: string;
  readonly urgent?: boolean;
}): ReactElement {
  const waiting = count > 0;
  const lit = waiting && urgent;

  return (
    <Paper
      variant="outlined"
      sx={{
        bgcolor: lit ? "#FEF3C7" : waiting ? "#EAF0FC" : "#F7F8FA",
        borderColor: lit ? "#F5C16C" : "divider",
      }}
    >
      <CardActionArea
        component={RouterLink}
        to={to}
        sx={{ p: { xs: 1.5, sm: 2 }, minHeight: 76 }}
        aria-label={`${String(count)} ${label}`}
      >
        <Typography
          variant="h3"
          component="p"
          sx={{ color: lit ? "#92400E" : waiting ? "#002477" : "text.disabled" }}
        >
          {count}
        </Typography>
        <Typography
          variant="body2"
          sx={{ fontWeight: 700, color: waiting ? "text.primary" : "text.secondary" }}
        >
          {label}
        </Typography>
      </CardActionArea>
    </Paper>
  );
}

/** A section that starts folded, so the page opens on what needs doing. */
function Folded({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Accordion
      disableGutters
      elevation={0}
      variant="outlined"
      slotProps={{ transition: { unmountOnExit: true } }}
      sx={{ "&::before": { display: "none" } }}
    >
      <AccordionSummary expandIcon={<ExpandMoreRounded />} sx={{ minHeight: 56, px: 2.5 }}>
        <Typography variant="h3" component="h2">
          {title}
        </Typography>
      </AccordionSummary>
      <AccordionDetails sx={{ p: 0 }}>
        <Divider />
        {children}
      </AccordionDetails>
    </Accordion>
  );
}

/**
 * What is on a job's site and what is still to collect. Folded by default: the
 * card already says how many of each, and the list is for when they are about
 * to go and get it.
 */
function JobStockDetails({
  jobNumber,
  onSite,
  reserved,
}: {
  readonly jobNumber: string;
  readonly onSite: EngineerDashboardResponse["myJobs"][number]["jobSiteStock"];
  readonly reserved: readonly DashboardReservationView[];
}): ReactElement {
  const [open, setOpen] = useState(false);

  return (
    <Box sx={{ mt: 0.5 }}>
      <Button
        size="small"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        sx={{ minHeight: 44, ml: -1 }}
      >
        {open ? `Hide stock for ${jobNumber}` : `Show stock for ${jobNumber}`}
      </Button>
      {open && (
        <Box>
          {onSite.length > 0 && (
            <Stack
              direction="row"
              spacing={1}
              sx={{ flexWrap: "wrap", rowGap: 1 }}
              aria-label={`Stock at ${jobNumber}`}
            >
              {onSite.map((balance) => (
                <Chip
                  key={`${jobNumber}-${balance.locationName}`}
                  size="small"
                  variant="outlined"
                  label={`${balance.locationName} · ${formatQuantity(balance.quantity)}${
                    balance.unit === undefined ? "" : ` ${balance.unit}`
                  }`}
                />
              ))}
            </Stack>
          )}
          {reserved.length > 0 && (
            <Box sx={{ mt: 1.5 }}>
              <Typography variant="caption" sx={{ fontWeight: 700 }}>
                Waiting to be collected
              </Typography>
              {reserved.map((reservation) => (
                <Typography key={reservation.id} variant="body2" color="text.secondary">
                  {reservation.itemReference} — {reservation.itemName}:{" "}
                  {formatQuantity(reservation.quantityOutstanding)} {reservation.unit}
                </Typography>
              ))}
            </Box>
          )}
        </Box>
      )}
    </Box>
  );
}

/**
 * An Engineer's Home is two things: a way to look a part up, and their jobs.
 * The catalogue itself lives under Stock, and stock committed to them is shown
 * on the job it belongs to, so nothing here needs scrolling past.
 */
function EngineerDashboard({
  data,
  onChanged,
}: {
  readonly data: EngineerDashboardResponse;
  readonly onChanged: () => void;
}): ReactElement {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [showRequests, setShowRequests] = useState(false);
  const jobIds = new Set(data.myJobs.map((job) => job.id));
  /* Commitments on a job the person is not assigned to still need to be seen somewhere. */
  const elsewhere = data.myReservations.filter((reservation) => !jobIds.has(reservation.jobId));
  const waitingRequests = data.myRequests.filter((request) => request.status === "Pending").length;
  const approvedRequests = data.myRequests.filter(
    (request) => request.status === "Approved",
  ).length;

  const search = (event: FormEvent): void => {
    event.preventDefault();
    const term = query.trim();

    void navigate(term === "" ? "/stock" : `/stock?search=${encodeURIComponent(term)}`);
  };

  return (
    <Stack spacing={3}>
      <Box component="form" role="search" onSubmit={search} data-help-target="dashboard-find">
        <TextField
          fullWidth
          label="Find a part, code or barcode"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchRounded fontSize="small" />
                </InputAdornment>
              ),
            },
          }}
        />
      </Box>

      <Box data-help-target="dashboard-engineer-jobs">
        <Panel
          title="Your jobs"
          action={
            <Button component={RouterLink} to="/jobs" size="small">
              All jobs
            </Button>
          }
        >
          {data.myJobs.length === 0 ? (
            <Empty>You are not assigned to any open jobs. An Office user can put you on one.</Empty>
          ) : (
            <List disablePadding>
              {data.myJobs.map((job) => {
                const reserved = data.myReservations.filter(
                  (reservation) => reservation.jobId === job.id,
                );

                return (
                  <ListItem key={job.id} divider sx={{ display: "block", py: 2 }}>
                    <Link
                      component={RouterLink}
                      to={`/jobs/${job.id}`}
                      underline="hover"
                      sx={touchLinkSx}
                    >
                      <Typography component="span" sx={{ fontWeight: 700 }}>
                        {job.number} — {job.name}
                      </Typography>
                    </Link>
                    <Typography variant="body2" color="text.secondary">
                      {job.customer} ·{" "}
                      {reserved.length === 0
                        ? "nothing set aside for you"
                        : `${String(reserved.length)} set aside for you`}{" "}
                      ·{" "}
                      {job.jobSiteStock.length === 0
                        ? "nothing on site"
                        : `${String(job.jobSiteStock.length)} on site`}
                    </Typography>
                    {job.finishedAt !== null && (
                      <Chip
                        size="small"
                        color="success"
                        variant="outlined"
                        label="Finished, waiting to be checked"
                        sx={{ mt: 1 }}
                      />
                    )}
                    {(job.jobSiteStock.length > 0 || reserved.length > 0) && (
                      <JobStockDetails
                        jobNumber={job.number}
                        onSite={job.jobSiteStock}
                        reserved={reserved}
                      />
                    )}
                  </ListItem>
                );
              })}
            </List>
          )}
        </Panel>
      </Box>

      {elsewhere.length > 0 && (
        <Panel title="Also set aside for you">
          <ReservationList reservations={elsewhere} showOwner={false} />
        </Panel>
      )}

      <Box data-help-target="dashboard-engineer-requests">
        <Paper variant="outlined">
          <Stack
            direction="row"
            spacing={1}
            alignItems="center"
            justifyContent="space-between"
            sx={{ px: 2.5, py: 1.5 }}
          >
            <Box>
              <Typography variant="h3" component="h2">
                Your requests
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {data.myRequests.length === 0
                  ? "You have not asked for anything. Open an item and press Request stock to raise one."
                  : `${String(waitingRequests)} waiting · ${String(approvedRequests)} approved`}
              </Typography>
            </Box>
            {data.myRequests.length > 0 && (
              <Button
                size="small"
                aria-expanded={showRequests}
                onClick={() => setShowRequests((open) => !open)}
                sx={{ minHeight: 44 }}
              >
                {showRequests ? "Hide" : "View"}
              </Button>
            )}
          </Stack>
          {showRequests && (
            <>
              <Divider />
              <StockRequestList
                requests={data.myRequests}
                canReview={false}
                onChanged={onChanged}
              />
            </>
          )}
        </Paper>
      </Box>
    </Stack>
  );
}

/**
 * Office and Admin see what is waiting on them: four tiles that each open the
 * thing they count, then only the lists that have something in them. Looking
 * back (what is waiting to be collected, what just happened) is folded away.
 */
function OfficeDashboard({
  data,
  onChanged,
}: {
  readonly data: OfficeDashboardResponse;
  readonly onChanged: () => void;
}): ReactElement {
  const [mineOnly, setMineOnly] = useState(false);
  const reservations = mineOnly ? data.myReservations : data.openReservations;
  /*
   * Only roles that hold the capability get Approve and Reject. Reaching
   * this component already implies the role, but the guard belongs on the
   * capability rather than on which branch rendered us.
   */
  const canReview = useCapability("reviewStockRequests");
  const canPurchase = useCapability("managePurchasing");
  const { counts } = data;
  const allClear =
    counts.pendingRequests === 0 &&
    counts.lowStock === 0 &&
    counts.jobsAwaitingSignOff === 0 &&
    counts.ordersOnTheWay === 0;

  return (
    <Stack spacing={3}>
      <SetupChecklist setup={data.setup} />

      <Box data-help-target="dashboard-stats">
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: {
              xs: "repeat(2, minmax(0, 1fr))",
              md: "repeat(4, minmax(0, 1fr))",
            },
            gap: { xs: 1.25, sm: 2 },
          }}
        >
          <NeedsTile
            count={counts.pendingRequests}
            label="Requests to decide"
            to="/requests"
            urgent
          />
          <NeedsTile
            count={counts.lowStock}
            label="Items low on stock"
            to={canPurchase ? "/purchasing?tab=reorder" : "/inventory"}
            urgent
          />
          <NeedsTile
            count={counts.jobsAwaitingSignOff}
            label="Jobs to check"
            to="/jobs?filter=signoff"
            urgent
          />
          <NeedsTile
            count={counts.ordersOnTheWay}
            label="Orders waiting for delivery"
            to="/purchasing?tab=orders"
          />
        </Box>
        {allClear && (
          <Typography color="text.secondary" sx={{ mt: 1.5 }}>
            Nothing is waiting on you.
          </Typography>
        )}
      </Box>

      {data.pendingRequests.length > 0 && (
        <Panel
          title="Stock requests"
          dataHelpTarget="dashboard-requests"
          action={
            <Button component={RouterLink} to="/requests" size="small">
              {counts.pendingRequests > HOME_ROWS
                ? `See all ${String(counts.pendingRequests)}`
                : "See all"}
            </Button>
          }
        >
          <StockRequestList
            requests={data.pendingRequests.slice(0, HOME_ROWS)}
            canReview={canReview}
            onChanged={onChanged}
          />
        </Panel>
      )}

      {data.lowStock.length > 0 && (
        <Panel
          title="Low on stock"
          icon={<WarningAmberRounded fontSize="small" color="warning" />}
          action={
            canPurchase ? (
              <Button component={RouterLink} to="/purchasing?tab=reorder" size="small">
                {counts.lowStock > HOME_ROWS
                  ? `Reorder these, and ${String(counts.lowStock - HOME_ROWS)} more`
                  : "Turn into orders"}
              </Button>
            ) : undefined
          }
        >
          <List disablePadding>
            {data.lowStock.slice(0, HOME_ROWS).map((item) => (
              <ListItem key={item.id} divider>
                <ListItemText
                  primary={
                    <Stack direction="row" spacing={1} alignItems="center">
                      <ItemAvatar name={item.name} photoUrl={item.coverPhotoUrl} size={32} />
                      <Link
                        component={RouterLink}
                        to={`/inventory/${item.id}`}
                        underline="hover"
                        sx={touchLinkSx}
                      >
                        {item.reference} — {item.name}
                      </Link>
                    </Stack>
                  }
                  secondary={`${formatQuantity(item.available)} ${item.unit} free to take, minimum ${formatQuantity(item.lowStockThreshold ?? "0")}`}
                />
                {/*
                 * A state, not an instruction. "Reorder" reads as a button that
                 * places an order, and nothing here does that — this is the same
                 * condition the inventory table flags, so it wears the same chip.
                 */}
                <StockLevelChip item={item} />
              </ListItem>
            ))}
          </List>
        </Panel>
      )}

      {data.closedJobsWithStock.length > 0 && (
        <Panel
          title="Stock left on closed jobs"
          icon={<WarningAmberRounded fontSize="small" color="warning" />}
          dataHelpTarget="closed-job-stock"
        >
          <List disablePadding>
            {data.closedJobsWithStock.slice(0, HOME_ROWS).map((job) => (
              <ListItem
                key={job.jobId}
                divider
                secondaryAction={
                  <Button
                    component={RouterLink}
                    to={`/jobs/${job.jobId}`}
                    size="small"
                    sx={{ minHeight: 44 }}
                  >
                    Return it
                  </Button>
                }
              >
                <ListItemText
                  primary={`${job.number} ${job.name}`}
                  secondary={`${job.closedAt === null ? "Closed" : `Closed ${daysAgo(job.closedAt)}`} · ${String(job.itemCount)} ${job.itemCount === 1 ? "item" : "items"} still at the site`}
                />
              </ListItem>
            ))}
          </List>
        </Panel>
      )}

      <Panel
        title="Jobs coming up"
        dataHelpTarget="dashboard-jobs"
        action={
          <Button component={RouterLink} to="/jobs" size="small">
            See all
          </Button>
        }
      >
        {data.upcomingJobs.length === 0 ? (
          <Empty>No jobs are open.</Empty>
        ) : (
          <List disablePadding>
            {data.upcomingJobs.slice(0, HOME_ROWS).map((job) => (
              <ListItem key={job.id} divider>
                <ListItemText
                  primary={
                    <Link
                      component={RouterLink}
                      to={`/jobs/${job.id}`}
                      underline="hover"
                      sx={touchLinkSx}
                    >
                      {job.number} — {job.name}
                    </Link>
                  }
                  secondary={
                    job.assignees.length === 0
                      ? `${job.customer} · nobody assigned`
                      : `${job.customer} · ${job.assignees.map((person) => person.displayName).join(", ")}`
                  }
                />
                <Chip
                  label={`${job.openReservationCount} set aside`}
                  size="small"
                  variant="outlined"
                />
              </ListItem>
            ))}
          </List>
        )}
      </Panel>

      <Box data-help-target="dashboard-more">
        <Typography variant="overline" color="text.secondary" component="h2" sx={{ mb: 0.5 }}>
          Also worth a look
        </Typography>
        <Stack spacing={1}>
          <Folded title="Stock waiting to be taken to site">
            <Box sx={{ px: 2.5, py: 1 }}>
              <Button size="small" onClick={() => setMineOnly((only) => !only)}>
                {mineOnly ? "Show everyone" : "Show mine"}
              </Button>
            </Box>
            {reservations.length === 0 ? (
              <Empty>
                {mineOnly
                  ? "You have no stock set aside for you that is still waiting."
                  : "Nothing is set aside and waiting to be taken."}
              </Empty>
            ) : (
              <ReservationList reservations={reservations} showOwner={!mineOnly} />
            )}
          </Folded>

          <Folded title="Recent activity">
            {data.recentTransactions.length === 0 ? (
              <Empty>
                Nothing has happened yet. Receive some stock and it will appear here, with who did
                it and when.
              </Empty>
            ) : (
              <List disablePadding>
                {data.recentTransactions.slice(0, HOME_ROWS).map((transaction) => (
                  <ListItem key={transaction.id} divider>
                    <ListItemText
                      disableTypography
                      primary={
                        <Stack
                          direction="row"
                          spacing={1}
                          alignItems="center"
                          sx={{ flexWrap: "wrap" }}
                        >
                          <Chip
                            label={transactionKindLabels[transaction.kind]}
                            size="small"
                            variant="outlined"
                          />
                          <ItemAvatar
                            name={transaction.itemName}
                            photoUrl={transaction.itemPhotoUrl}
                            size={28}
                          />
                          <Link
                            sx={touchLinkSx}
                            component={RouterLink}
                            to={`/inventory/${transaction.itemId}`}
                            underline="hover"
                          >
                            {transaction.itemReference}
                          </Link>
                          <Typography component="span" sx={{ fontWeight: 700 }}>
                            {formatQuantity(transaction.quantity)} {transaction.unit}
                          </Typography>
                        </Stack>
                      }
                      secondary={
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                          {transaction.actorName} · {formatTransactionTime(transaction)}
                        </Typography>
                      }
                    />
                  </ListItem>
                ))}
                <ListItem>
                  <Button component={RouterLink} to="/activity" size="small">
                    See the full log
                  </Button>
                </ListItem>
              </List>
            )}
          </Folded>
        </Stack>
      </Box>
    </Stack>
  );
}

export function DashboardPage(): ReactElement | null {
  const api = useApi();
  const { user } = useAuth();
  const load = useCallback((signal: AbortSignal) => api.dashboard(signal), [api]);
  const dashboard = useResource(load, { rememberAs: "dashboard" });

  if (user === null) {
    return null;
  }

  const { data } = dashboard;
  const firstName = user.displayName.split(" ")[0] ?? user.displayName;
  const isEngineer = user.role === "Engineer";

  return (
    <Box>
      <PageHeader
        eyebrow={`Signed in as ${user.role}`}
        title={`Good to see you, ${firstName}`}
        description={
          isEngineer
            ? "Look a part up, or pick up one of your jobs."
            : "What is waiting on you today."
        }
      />

      {dashboard.status === "error" && dashboard.error !== undefined && (
        <ErrorState error={dashboard.error} onRetry={dashboard.reload} />
      )}

      {dashboard.status === "loading" && data === undefined && <LoadingRows rows={6} />}

      {data !== undefined &&
        (data.role === "Engineer" ? (
          <EngineerDashboard data={data} onChanged={dashboard.reload} />
        ) : (
          <OfficeDashboard data={data} onChanged={dashboard.reload} />
        ))}
    </Box>
  );
}
