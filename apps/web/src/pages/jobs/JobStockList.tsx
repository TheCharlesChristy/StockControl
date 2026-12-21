import MoreHorizRounded from "@mui/icons-material/MoreHorizRounded";
import {
  Box,
  Button,
  Chip,
  IconButton,
  Link,
  List,
  ListItem,
  Menu,
  MenuItem,
  Stack,
  Typography,
} from "@mui/material";
import type {
  JobDetailView,
  LocationBalanceView,
  ReservationView,
  UsageControl,
} from "@stockcontrol/contracts";
import { useState, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { formatQuantity } from "../../components/DataStates";
import { ItemAvatar } from "../../components/ItemAvatar";

/**
 * One item on a job, with everything the job knows about it. The job page used
 * to show "committed" and "already at site" as two tables listing the same
 * items, which meant reading both and matching them up by eye.
 */
interface JobStockRow {
  readonly key: string;
  readonly itemId: string | undefined;
  readonly title: string;
  readonly name: string | undefined;
  readonly photoUrl: string | null;
  readonly unit: string | undefined;
  readonly open: readonly ReservationView[];
  readonly balance: LocationBalanceView | undefined;
}

function sum(values: readonly string[]): number {
  return values.reduce((total, value) => total + Number(value), 0);
}

/** Three decimals is what the ledger stores, and it hides the float noise of adding them. */
function quantity(value: number): string {
  return formatQuantity(value.toFixed(3));
}

export function buildJobStockRows(job: JobDetailView): readonly JobStockRow[] {
  const rows = new Map<string, JobStockRow>();

  for (const reservation of job.reservations) {
    if (reservation.status !== "Open") continue;

    const existing = rows.get(reservation.itemId);

    rows.set(reservation.itemId, {
      key: reservation.itemId,
      itemId: reservation.itemId,
      title: reservation.itemReference,
      name: reservation.itemName,
      photoUrl: reservation.itemPhotoUrl,
      unit: reservation.unit,
      open: [...(existing?.open ?? []), reservation],
      balance: undefined,
    });
  }

  for (const balance of job.jobSiteStock) {
    const existing = balance.itemId === undefined ? undefined : rows.get(balance.itemId);

    if (existing !== undefined && balance.itemId !== undefined) {
      rows.set(balance.itemId, { ...existing, balance });
    } else {
      rows.set(`site-${balance.locationId}-${balance.locationName}`, {
        key: `site-${balance.locationId}-${balance.locationName}`,
        itemId: balance.itemId,
        title: balance.locationName,
        name: undefined,
        photoUrl: null,
        unit: balance.unit,
        open: [],
        balance,
      });
    }
  }

  return [...rows.values()];
}

interface JobStockListProps {
  readonly job: JobDetailView;
  readonly focusId: string | undefined;
  readonly canCollect: boolean;
  readonly canRelease: boolean;
  readonly canManageStock: boolean;
  readonly onCollect: (reservation: ReservationView) => void;
  readonly onRelease: (reservation: ReservationView) => void;
  readonly onPutBack: (balance: LocationBalanceView) => void;
  readonly onReturn: (itemId: string, siteLocationId: string) => void;
}

/**
 * Reserved, on site and still to collect sit on one line per item, with the
 * one thing a person usually does next as the only filled-in-looking button.
 */
export function JobStockList({
  job,
  focusId,
  canCollect,
  canRelease,
  canManageStock,
  onCollect,
  onRelease,
  onPutBack,
  onReturn,
}: JobStockListProps): ReactElement {
  const rows = buildJobStockRows(job);

  if (rows.length === 0) {
    return (
      <Box sx={{ px: 2.5, py: 3 }}>
        <Typography color="text.secondary">
          Nothing is reserved for this job and nothing has been collected to its site.
        </Typography>
      </Box>
    );
  }

  return (
    <List disablePadding aria-label="Job stock" data-help-target="job-reservations">
      {rows.map((row) => {
        const reserved = sum(row.open.map((reservation) => reservation.quantityReserved));
        const left = sum(row.open.map((reservation) => reservation.quantityOutstanding));
        const onSite = row.balance === undefined ? 0 : Number(row.balance.quantity);
        const unit = row.unit === undefined ? "" : ` ${row.unit}`;
        const focused = row.open.some((reservation) => reservation.id === focusId);

        return (
          <ListItem
            key={row.key}
            divider
            id={row.open[0] === undefined ? undefined : `reservation-${row.open[0].id}`}
            tabIndex={focused ? -1 : undefined}
            sx={{ display: "block", py: 2, ...(focused ? { bgcolor: "action.selected" } : {}) }}
          >
            <Stack direction="row" spacing={1.5} alignItems="center">
              <ItemAvatar name={row.name ?? row.title} photoUrl={row.photoUrl} size={36} />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                {row.itemId !== undefined && row.name !== undefined ? (
                  <>
                    <Link component={RouterLink} to={`/inventory/${row.itemId}`} underline="hover">
                      {row.title}
                    </Link>
                    <Typography variant="body2" color="text.secondary">
                      {row.name}
                    </Typography>
                  </>
                ) : (
                  <Typography>{row.title}</Typography>
                )}
              </Box>
              {row.open.length > 0 &&
                (left > 0 ? (
                  <Typography sx={{ fontWeight: 750, whiteSpace: "nowrap" }}>
                    {quantity(left)}
                    {unit} still to take
                  </Typography>
                ) : (
                  <Chip size="small" color="success" variant="outlined" label="All on site" />
                ))}
            </Stack>

            {/*
             * With the unit, because "127 · 50.8 · 76.2" on its own does not say
             * whether those are metres or items.
             */}
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
              {row.open.length > 0 && `Set aside ${quantity(reserved)}${unit}`}
              {row.open.length > 0 && row.balance !== undefined && " · "}
              {row.balance !== undefined && `On site ${quantity(onSite)}${unit}`}
            </Typography>

            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
              {canCollect &&
                left > 0 &&
                row.open
                  .filter((reservation) => Number(reservation.quantityOutstanding) > 0)
                  .map((reservation) => (
                    <Button
                      key={reservation.id}
                      size="small"
                      variant="contained"
                      disableElevation
                      sx={{ minHeight: 44 }}
                      data-track="job.take-to-site"
                      onClick={() => onCollect(reservation)}
                    >
                      Take to site
                    </Button>
                  ))}
              {job.status === "Closed" && canManageStock && row.balance?.itemId !== undefined && (
                <Button
                  size="small"
                  sx={{ minHeight: 44 }}
                  onClick={() => {
                    if (row.balance?.itemId !== undefined) {
                      onReturn(row.balance.itemId, row.balance.locationId);
                    }
                  }}
                >
                  Return to a store
                </Button>
              )}
              <LineMenu
                label={row.title}
                entries={[
                  ...(job.status === "Open" && canCollect && row.balance?.itemId !== undefined
                    ? [
                        {
                          key: "bring-back",
                          text: "Bring back to the store",
                          track: "job.bring-back" as const,
                          run: () => {
                            if (row.balance !== undefined) onPutBack(row.balance);
                          },
                        },
                      ]
                    : []),
                  ...(canRelease
                    ? row.open.map((reservation) => ({
                        key: `release-${reservation.id}`,
                        text: "Don't need the rest",
                        track: "job.dont-need-rest" as const,
                        run: () => onRelease(reservation),
                      }))
                    : []),
                ]}
              />
            </Stack>
          </ListItem>
        );
      })}
    </List>
  );
}

interface LineMenuEntry {
  readonly key: string;
  readonly text: string;
  readonly track: UsageControl;
  readonly run: () => void;
}

/**
 * Taking stock to site is what nearly every visit to a line is for, so it is
 * the one button. Giving stock back is rarer and sits behind this menu, which
 * keeps three buttons from competing on every row.
 */
function LineMenu({
  label,
  entries,
}: {
  readonly label: string;
  readonly entries: readonly LineMenuEntry[];
}): ReactElement | null {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  if (entries.length === 0) {
    return null;
  }

  return (
    <>
      <IconButton
        aria-label={`More for ${label}`}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        sx={{ minHeight: 44, minWidth: 44 }}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        <MoreHorizRounded />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
        {entries.map((entry) => (
          <MenuItem
            key={entry.key}
            data-track={entry.track}
            onClick={() => {
              setAnchor(null);
              entry.run();
            }}
          >
            {entry.text}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
