import MoreHorizRounded from "@mui/icons-material/MoreHorizRounded";
import {
  Box,
  Button,
  Chip,
  IconButton,
  Link,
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

import { formatAmount } from "../../components/DataStates";
import { listPanelSx, RowFigure } from "../../components/Rows";
import { StoreLabels } from "../../components/ShelfLabel";
import { colours } from "../../theme";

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
 * one thing a person usually does next as the only button.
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
      <Box sx={{ py: 3 }}>
        <Typography color="text.secondary">
          Nothing is set aside for this job, and nothing is on its site.
        </Typography>
      </Box>
    );
  }

  return (
    <Box
      component="ul"
      aria-label="Job stock"
      data-help-target="job-reservations"
      sx={{ ...listPanelSx, "& > li:last-of-type": { borderBottom: 0 } }}
    >
      {rows.map((row) => {
        const reserved = sum(row.open.map((reservation) => reservation.quantityReserved));
        const left = sum(row.open.map((reservation) => reservation.quantityOutstanding));
        const onSite = row.balance === undefined ? 0 : Number(row.balance.quantity);
        const focused = row.open.some((reservation) => reservation.id === focusId);
        const toTake = row.open.filter(
          (reservation) => Number(reservation.quantityOutstanding) > 0,
        );

        return (
          <Box
            component="li"
            key={row.key}
            id={row.open[0] === undefined ? undefined : `reservation-${row.open[0].id}`}
            tabIndex={focused ? -1 : undefined}
            sx={{
              px: 2,
              py: 1.75,
              borderBottom: `1px solid ${colours.line}`,
              ...(focused ? { bgcolor: "action.selected" } : {}),
            }}
          >
            <Stack direction="row" spacing={2} alignItems="flex-start">
              <Box sx={{ minWidth: 0, flex: 1 }}>
                {row.itemId !== undefined && row.name !== undefined ? (
                  <Link
                    component={RouterLink}
                    to={`/inventory/${row.itemId}`}
                    underline="hover"
                    sx={{ fontSize: "1.0625rem", fontWeight: 700, lineHeight: 1.3 }}
                  >
                    {row.name}
                  </Link>
                ) : (
                  <Typography sx={{ fontSize: "1.0625rem", fontWeight: 700 }}>
                    {row.title}
                  </Typography>
                )}
                <Box
                  sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mt: 0.5 }}
                >
                  {left > 0 && <StoreLabels stores={toTake[0]?.stores} show={2} />}
                  {/*
                   * With the unit, because "127, 50.8, 76.2" on its own does not
                   * say whether those are metres or items.
                   */}
                  <Typography variant="body2" color="text.secondary">
                    {[
                      ...(row.open.length > 0
                        ? [`Set aside ${formatAmount(reserved.toFixed(3), row.unit)}`]
                        : []),
                      ...(row.balance === undefined
                        ? []
                        : [`On site ${formatAmount(onSite.toFixed(3), row.unit)}`]),
                    ].join(", ")}
                  </Typography>
                </Box>
              </Box>
              {row.open.length > 0 &&
                (left > 0 ? (
                  <RowFigure value={formatAmount(left.toFixed(3), row.unit)} label="to take" />
                ) : (
                  <Chip size="small" color="success" label="All on site" />
                ))}
            </Stack>

            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 1 }}>
              {canCollect &&
                toTake.map((reservation) => (
                  <Button
                    key={reservation.id}
                    variant="contained"
                    data-track="job.take-to-site"
                    onClick={() => onCollect(reservation)}
                  >
                    {toTake.length > 1
                      ? `Take ${formatAmount(reservation.quantityOutstanding, reservation.unit)} to site`
                      : "Take to site"}
                  </Button>
                ))}
              {job.status === "Closed" && canManageStock && row.balance?.itemId !== undefined && (
                <Button
                  variant="outlined"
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
                label={row.name ?? row.title}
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
          </Box>
        );
      })}
    </Box>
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
