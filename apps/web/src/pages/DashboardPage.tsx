import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Button,
  Chip,
  Stack,
  Typography,
} from "@mui/material";
import type {
  DashboardReservationView,
  EngineerDashboardResponse,
  EngineerJobView,
  OfficeDashboardResponse,
} from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement, type ReactNode } from "react";
import { Link as RouterLink } from "react-router-dom";

import { useApi, useResource } from "../api/ApiContext";
import { useAuth } from "../auth/AuthContext";
import { useCapability } from "../auth/useCapability";
import {
  ErrorState,
  formatAmount,
  formatTransactionTime,
  LoadingRows,
  transactionKindLabels,
} from "../components/DataStates";
import { GlobalSearch } from "../components/GlobalSearch";
import { foldedPanelSx, ListRow, RowFigure, RowList, SectionHeading } from "../components/Rows";
import { SetupChecklist } from "../components/SetupChecklist";
import { StoreLabels } from "../components/ShelfLabel";
import { StockRequestList } from "../components/StockRequestList";
import { SAME_WIDTH } from "../components/even-buttons";
import { usePageChrome } from "../layout/PageChrome";

/** Lists on Home stop at five rows; the full list is one tap away. */
const HOME_ROWS = 5;

/** "today", "yesterday" or "9 days ago": how long ago a job closed, in a stockroom's words. */
function daysAgo(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);

  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${String(days)} days ago`;
}

function Section({
  title,
  action,
  helpTarget,
  children,
}: {
  readonly title: string;
  readonly action?: ReactNode;
  readonly helpTarget?: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Box component="section" aria-label={title} data-help-target={helpTarget}>
      <SectionHeading title={title} action={action} />
      {children}
    </Box>
  );
}

function SeeAll({ to, label }: { readonly to: string; readonly label: string }): ReactElement {
  return (
    <Button component={RouterLink} to={to} size="small">
      {label}
    </Button>
  );
}

function Empty({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <Typography color="text.secondary" sx={{ py: 1 }}>
      {children}
    </Typography>
  );
}

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

function ReservationList({
  label,
  reservations,
  showOwner,
}: {
  readonly label: string;
  readonly reservations: readonly DashboardReservationView[];
  readonly showOwner: boolean;
}): ReactElement {
  return (
    <RowList label={label}>
      {reservations.map((reservation) => (
        <ListRow
          key={reservation.id}
          to={`/jobs/${reservation.jobId}`}
          title={reservation.itemName}
          end={
            <RowFigure
              value={formatAmount(reservation.quantityOutstanding, reservation.unit)}
              label="to take"
            />
          }
        >
          <Typography component="span" variant="body2" color="text.secondary">
            {reservation.jobName}
            {showOwner && `, ${reservation.createdByName}`}
          </Typography>
          <StoreLabels stores={reservation.stores} show={2} />
        </ListRow>
      ))}
    </RowList>
  );
}

/**
 * One thing waiting on the person: what it is, and the one button that deals
 * with it. Only things that need doing get a line, so a line is never a zero.
 */
function NeedsLine({
  text,
  detail,
  action,
  to,
}: {
  readonly text: string;
  readonly detail?: string;
  readonly action: string;
  readonly to: string;
}): ReactElement {
  return (
    <ListRow
      title={text}
      end={
        <Button
          component={RouterLink}
          to={to}
          variant="contained"
          size="small"
          data-track="home.needs-line"
          sx={{ flex: "none", minWidth: SAME_WIDTH.row, minHeight: 44 }}
        >
          {action}
        </Button>
      }
    >
      {detail !== undefined && (
        <Typography component="span" variant="body2" color="text.secondary">
          {detail}
        </Typography>
      )}
    </ListRow>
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
      square
      slotProps={{ transition: { unmountOnExit: true } }}
      sx={{
        ...foldedPanelSx,
      }}
    >
      <AccordionSummary expandIcon={<ExpandMoreRounded />} sx={{ minHeight: 56, px: 2 }}>
        <Typography variant="h4" component="h2">
          {title}
        </Typography>
      </AccordionSummary>
      <AccordionDetails sx={{ p: 0, borderTop: 1, borderColor: "divider" }}>
        {children}
      </AccordionDetails>
    </Accordion>
  );
}

/** What is left to do on a job: fetch things for it, or wait for the office. */
function JobRow({ job }: { readonly job: EngineerJobView }): ReactElement {
  const finished = job.finishedAt !== null;

  return (
    <ListRow
      to={`/jobs/${job.id}`}
      title={job.name}
      end={
        finished ? undefined : job.openReservationCount > 0 ? (
          <RowFigure value={String(job.openReservationCount)} label="to take" />
        ) : job.jobSiteStock.length > 0 ? (
          <RowFigure value={String(job.jobSiteStock.length)} label="on site" />
        ) : undefined
      }
    >
      <Typography component="span" variant="body2" color="text.secondary">
        {job.customer}, {job.number}
      </Typography>
      {finished && (
        <Chip
          component="span"
          size="small"
          label="Office is checking"
          sx={{ alignSelf: "flex-start" }}
        />
      )}
    </ListRow>
  );
}

/** The van, with the one thing about it that needs doing: asking for what it is short of. */
function YourVan(): ReactElement | null {
  const api = useApi();
  const load = useCallback((signal: AbortSignal) => api.listVans(signal), [api]);
  const vans = useResource(load, { rememberAs: "vans" });

  /* Not a reason to interrupt Home: My van says what went wrong if they open it. */
  if (vans.data === undefined || vans.data.length === 0) return null;

  return (
    <Section title={vans.data.length === 1 ? "Your van" : "Your vans"}>
      <RowList label="Your van">
        {vans.data.map((van) => (
          <ListRow
            key={van.id}
            to="/vans"
            title={van.name}
            end={
              van.belowLevelCount > 0 ? (
                <RowFigure
                  value={String(van.belowLevelCount)}
                  label={van.belowLevelCount === 1 ? "part short" : "parts short"}
                />
              ) : undefined
            }
          >
            <Typography component="span" variant="body2" color="text.secondary">
              {van.belowLevelCount > 0 ? "Ask the office to top it up" : "Nothing is short"}
            </Typography>
          </ListRow>
        ))}
      </RowList>
    </Section>
  );
}

/**
 * An Engineer's Home is a way to look a part up, and their jobs. The catalogue
 * itself lives under Stock and what is on a job lives on the job, so nothing
 * here needs scrolling past.
 */
function EngineerDashboard({
  data,
  onChanged,
}: {
  readonly data: EngineerDashboardResponse;
  readonly onChanged: () => void;
}): ReactElement {
  const [showRequests, setShowRequests] = useState(false);
  const jobIds = new Set(data.myJobs.map((job) => job.id));
  /* Commitments on a job the person is not assigned to still need to be seen somewhere. */
  const elsewhere = data.myReservations.filter((reservation) => !jobIds.has(reservation.jobId));
  const waiting = data.myRequests.filter((request) => request.status === "Pending");
  const shownRequests = showRequests ? data.myRequests : waiting.slice(0, HOME_ROWS);

  return (
    <Stack spacing={3} sx={{ maxWidth: 760 }}>
      <Section
        title="Your jobs"
        helpTarget="dashboard-engineer-jobs"
        action={<SeeAll to="/jobs" label="All jobs" />}
      >
        {data.myJobs.length === 0 ? (
          <Empty>You are not on any open jobs. An Office user can put you on one.</Empty>
        ) : (
          <RowList label="Your jobs">
            {data.myJobs.map((job) => (
              <JobRow key={job.id} job={job} />
            ))}
          </RowList>
        )}
      </Section>

      {elsewhere.length > 0 && (
        <Section title="Also set aside for you">
          <ReservationList
            label="Also set aside for you"
            reservations={elsewhere}
            showOwner={false}
          />
        </Section>
      )}

      <YourVan />

      {data.myRequests.length > 0 && (
        <Section
          title="You asked for"
          helpTarget="dashboard-engineer-requests"
          action={
            data.myRequests.length > shownRequests.length || showRequests ? (
              <Button
                size="small"
                aria-expanded={showRequests}
                onClick={() => setShowRequests((open) => !open)}
              >
                {showRequests ? "Show less" : "See answered ones"}
              </Button>
            ) : undefined
          }
        >
          {shownRequests.length === 0 ? (
            <Empty>Nothing is waiting for an answer.</Empty>
          ) : (
            <StockRequestList requests={shownRequests} canReview={false} onChanged={onChanged} />
          )}
        </Section>
      )}
    </Stack>
  );
}

/**
 * Office and Admin see what is waiting on them: requests they can approve in
 * place, then a line with a button for everything else. Looking back (what is
 * waiting to be taken to site, what just happened) is folded away.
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
  const otherNeeds =
    counts.lowStock > 0 ||
    counts.jobsAwaitingSignOff > 0 ||
    data.closedJobsWithStock.length > 0 ||
    (counts.ordersOnTheWay > 0 && canPurchase);
  const allClear = data.pendingRequests.length === 0 && !otherNeeds;

  return (
    <Stack spacing={3}>
      <SetupChecklist setup={data.setup} />

      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "minmax(0, 1.55fr) minmax(0, 1fr)" },
          columnGap: 7,
          rowGap: 3.5,
          alignItems: "start",
        }}
      >
        <Stack spacing={3.5}>
          {allClear && <Empty>Nothing is waiting on you.</Empty>}

          {data.pendingRequests.length > 0 && (
            <Section
              title={plural(counts.pendingRequests, "request to approve", "requests to approve")}
              helpTarget="dashboard-requests"
              action={
                <SeeAll
                  to="/requests"
                  label={
                    counts.pendingRequests > HOME_ROWS
                      ? `See all ${String(counts.pendingRequests)}`
                      : "See all"
                  }
                />
              }
            >
              <StockRequestList
                requests={data.pendingRequests.slice(0, HOME_ROWS)}
                canReview={canReview}
                onChanged={onChanged}
              />
            </Section>
          )}

          {otherNeeds && (
            <Section
              title={data.pendingRequests.length > 0 ? "Also needs you" : "Needs you"}
              helpTarget="dashboard-stats"
            >
              <RowList label="Needs you">
                {counts.jobsAwaitingSignOff > 0 && (
                  <NeedsLine
                    text={`${plural(counts.jobsAwaitingSignOff, "job", "jobs")} finished, ready to check`}
                    action="Check"
                    to="/jobs?filter=signoff"
                  />
                )}
                {counts.lowStock > 0 && (
                  <NeedsLine
                    text={`${plural(counts.lowStock, "part", "parts")} running low`}
                    action={canPurchase ? "Order them" : "See them"}
                    to={canPurchase ? "/purchasing?tab=reorder" : "/inventory"}
                  />
                )}
                {data.closedJobsWithStock.slice(0, HOME_ROWS).map((job) => (
                  <NeedsLine
                    key={job.jobId}
                    text={`${plural(job.itemCount, "part", "parts")} left on site`}
                    detail={`${job.name}, ${job.number}${job.closedAt === null ? "" : `, closed ${daysAgo(job.closedAt)}`}`}
                    action="Return it"
                    to={`/jobs/${job.jobId}`}
                  />
                ))}
                {counts.ordersOnTheWay > 0 && canPurchase && (
                  <NeedsLine
                    text={`${plural(counts.ordersOnTheWay, "order", "orders")} waiting for delivery`}
                    action="Confirm delivery"
                    to="/purchasing"
                  />
                )}
              </RowList>
            </Section>
          )}
        </Stack>

        <Section
          title="Open jobs"
          helpTarget="dashboard-jobs"
          action={<SeeAll to="/jobs" label="See all" />}
        >
          {data.upcomingJobs.length === 0 ? (
            <Empty>No jobs are open.</Empty>
          ) : (
            <RowList label="Open jobs">
              {data.upcomingJobs.slice(0, HOME_ROWS).map((job) => (
                <ListRow
                  key={job.id}
                  to={`/jobs/${job.id}`}
                  title={job.name}
                  end={
                    job.finishedAt === null && job.openReservationCount > 0 ? (
                      <RowFigure value={String(job.openReservationCount)} label="to take" />
                    ) : undefined
                  }
                >
                  <Typography component="span" variant="body2" color="text.secondary">
                    {job.customer},{" "}
                    {job.assignees.length === 0
                      ? "nobody on it yet"
                      : job.assignees.map((person) => person.displayName).join(" and ")}
                  </Typography>
                </ListRow>
              ))}
            </RowList>
          )}
        </Section>
      </Box>

      <Box data-help-target="dashboard-more">
        <Folded title="Stock waiting to be taken to site">
          <Button size="small" onClick={() => setMineOnly((only) => !only)} sx={{ ml: -1.25 }}>
            {mineOnly ? "Show everyone" : "Show mine"}
          </Button>
          {reservations.length === 0 ? (
            <Empty>
              {mineOnly
                ? "You have no stock set aside for you that is still waiting."
                : "Nothing is set aside and waiting to be taken."}
            </Empty>
          ) : (
            <ReservationList
              label="Stock waiting to be taken to site"
              reservations={reservations}
              showOwner={!mineOnly}
            />
          )}
        </Folded>

        <Folded title="Recent activity">
          {data.recentTransactions.length === 0 ? (
            <Empty>
              Nothing has happened yet. Add some stock and it will appear here, with who did it and
              when.
            </Empty>
          ) : (
            <>
              <RowList label="Recent activity">
                {data.recentTransactions.slice(0, HOME_ROWS).map((transaction) => (
                  <ListRow
                    key={transaction.id}
                    to={`/inventory/${transaction.itemId}`}
                    title={transaction.itemName}
                    end={<RowFigure value={formatAmount(transaction.quantity, transaction.unit)} />}
                  >
                    <Typography component="span" variant="body2" color="text.secondary">
                      {transactionKindLabels[transaction.kind]} by {transaction.actorName},{" "}
                      {formatTransactionTime(transaction)}
                    </Typography>
                  </ListRow>
                ))}
              </RowList>
              <Button component={RouterLink} to="/activity" size="small" sx={{ ml: -1.25 }}>
                See the full log
              </Button>
            </>
          )}
        </Folded>
      </Box>
    </Stack>
  );
}

export function DashboardPage(): ReactElement | null {
  const api = useApi();
  const { user } = useAuth();
  const load = useCallback((signal: AbortSignal) => api.dashboard(signal), [api]);
  const dashboard = useResource(load, { rememberAs: "dashboard" });
  const chrome = usePageChrome();

  if (user === null) {
    return null;
  }

  const { data } = dashboard;

  return (
    <Box>
      {/* On a desktop the search is already in the bar above. */}
      {chrome?.compact === true && (
        <Box data-help-target="dashboard-find" sx={{ mb: 2 }}>
          <GlobalSearch />
        </Box>
      )}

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
