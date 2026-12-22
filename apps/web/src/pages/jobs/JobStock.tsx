import AddRounded from "@mui/icons-material/AddRounded";
import RemoveRounded from "@mui/icons-material/RemoveRounded";
import {
  Box,
  Button,
  Checkbox,
  IconButton,
  Link,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import type { JobDetailView, LocationBalanceView, ReservationView } from "@stockcontrol/contracts";
import type { ReactElement, ReactNode } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";

import { formatAmount } from "../../components/DataStates";
import { decimalInputSlotProps, decimalText } from "../../components/decimal-input";
import { RowFigure, SectionHeading } from "../../components/Rows";
import { StoreLabels } from "../../components/ShelfLabel";
import { colours } from "../../theme";
import { planTake, stepAmount, storesOf, type JobStockRow } from "./job-stock";
import { LineMenu, type LineMenuEntry } from "./LineMenu";
import { takeLabel, type StockPicking } from "./useStockPicking";

export interface JobStockActions {
  readonly job: JobDetailView;
  readonly canCollect: boolean;
  readonly canRelease: boolean;
  readonly canManageStock: boolean;
  readonly onCollect: (reservation: ReservationView) => void;
  readonly onRelease: (reservation: ReservationView) => void;
  readonly onPutBack: (balance: LocationBalanceView) => void;
  readonly onReturn: (itemId: string, siteLocationId: string) => void;
}

const amount = (value: number, unit: string | undefined): string =>
  formatAmount(value.toFixed(3), unit);

const rowId = (row: JobStockRow): string | undefined =>
  row.open[0] === undefined ? undefined : `reservation-${row.open[0].id}`;

const isFocused = (row: JobStockRow, focusId: string | undefined): boolean =>
  row.open.some((reservation) => reservation.id === focusId);

/** The part's name, as the way to its own page. */
function PartName({ row }: { readonly row: JobStockRow }): ReactElement {
  const sx = { fontSize: "1.0625rem", fontWeight: 700, lineHeight: 1.3 } as const;

  return row.itemId === undefined ? (
    <Typography component="span" sx={sx}>
      {row.name}
    </Typography>
  ) : (
    <Link component={RouterLink} to={`/inventory/${row.itemId}`} underline="hover" sx={sx}>
      {row.name}
    </Link>
  );
}

/** Which shelf to walk to: the ones the ticked amount will come from, then how many others. */
function Where({
  row,
  taking,
}: {
  readonly row: JobStockRow;
  readonly taking: number;
}): ReactElement | null {
  const stores = storesOf(row.open);
  if (stores === undefined) return null;
  if (stores.length === 0) return <Typography component="span">None in the store</Typography>;
  const from = new Set(planTake(row, taking).map((step) => step.sourceLocationId));

  return <StoreLabels stores={stores} show={Math.max(1, from.size)} />;
}

/** One fewer, the number itself, one more. The number can be typed, because nobody taps to 127. */
function AmountPicker({
  row,
  value,
  problem,
  disabled,
  onChange,
}: {
  readonly row: JobStockRow;
  readonly value: string;
  readonly problem: string | undefined;
  readonly disabled: boolean;
  readonly onChange: (next: string) => void;
}): ReactElement {
  const step = (by: 1 | -1): void => onChange(stepAmount(row, value, by));
  const unit = amount(0, row.unit).slice(1).trim();

  return (
    <Box sx={{ display: "inline-flex", alignItems: "center" }}>
      <IconButton
        aria-label={`One fewer ${row.name}`}
        disabled={disabled || Number(value) <= Math.min(1, row.most)}
        onClick={() => step(-1)}
        sx={{ width: 44, height: 44, "&:not(.Mui-disabled)": { color: colours.blue } }}
      >
        <RemoveRounded />
      </IconButton>
      <TextField
        value={value}
        disabled={disabled}
        error={problem !== undefined}
        onChange={(event) => onChange(decimalText(event.target.value))}
        slotProps={{
          htmlInput: {
            ...decimalInputSlotProps.htmlInput,
            "aria-label": `How many ${row.name}`,
            "aria-describedby": problem === undefined ? undefined : `problem-${row.key}`,
          },
        }}
        sx={{
          "& input": {
            width: `${String(Math.max(3, value.length + 1))}ch`,
            maxWidth: 96,
            boxSizing: "content-box",
            height: 24,
            px: 0.5,
            py: 1.25,
            textAlign: "center",
            fontSize: "1.25rem",
            fontWeight: 700,
          },
        }}
      />
      {unit !== "" && (
        <Typography component="span" sx={{ ml: 0.75, fontWeight: 700 }}>
          {unit}
        </Typography>
      )}
      <IconButton
        aria-label={`One more ${row.name}`}
        disabled={disabled || Number(value) >= row.most}
        onClick={() => step(1)}
        sx={{ width: 44, height: 44, "&:not(.Mui-disabled)": { color: colours.blue } }}
      >
        <AddRounded />
      </IconButton>
    </Box>
  );
}

/** What somebody should know before reaching for the shelf, in one short line. */
function RowNote({
  row,
  problem,
}: {
  readonly row: JobStockRow;
  readonly problem: string | undefined;
}): ReactElement | null {
  if (problem !== undefined) {
    return (
      <Typography
        id={`problem-${row.key}`}
        role="alert"
        variant="body2"
        color="error"
        sx={{ whiteSpace: "normal" }}
      >
        {problem}
      </Typography>
    );
  }

  const note =
    row.waitingToSend > 0
      ? `${amount(row.waitingToSend, row.unit)} taken, waiting to send`
      : row.most < row.left && row.most > 0
        ? `Only ${amount(row.most, row.unit)} in the store`
        : undefined;

  return note === undefined ? null : (
    <Typography variant="body2" color="text.secondary">
      {note}
    </Typography>
  );
}

function useLineEntries({
  job,
  canCollect,
  canRelease,
  onCollect,
  onRelease,
  onPutBack,
}: JobStockActions): (row: JobStockRow, named: boolean) => readonly LineMenuEntry[] {
  const navigate = useNavigate();

  return (row, named) => {
    const { balance, itemId } = row;
    const stores = storesOf(row.open);
    const owed = row.open.filter((reservation) => Number(reservation.quantityOutstanding) > 0);
    /* Two people can each set some aside, and then the amount is what tells the lines apart. */
    const which = (reservation: ReservationView): string =>
      owed.length > 1
        ? ` (${formatAmount(reservation.quantityOutstanding, reservation.unit)})`
        : "";

    return [
      ...(named || itemId === undefined
        ? []
        : [
            {
              key: "open",
              text: "See this part",
              run: () => void navigate(`/inventory/${itemId}`),
            },
          ]),
      /* Ticking takes from the fullest store; this is for somebody standing at a different one. */
      ...(canCollect && stores?.length !== 0 && stores?.length !== 1
        ? owed.map((reservation) => ({
            key: `elsewhere-${reservation.id}`,
            text: `${stores === undefined ? "Take to site" : "Take from another store"}${which(reservation)}`,
            run: () => onCollect(reservation),
          }))
        : []),
      ...(job.status === "Open" && canCollect && balance?.itemId !== undefined
        ? [
            {
              key: "bring-back",
              text: "Bring back to the store",
              track: "job.bring-back" as const,
              run: () => onPutBack(balance),
            },
          ]
        : []),
      ...(canRelease
        ? owed.map((reservation) => ({
            key: `release-${reservation.id}`,
            text: `Don't need the rest${which(reservation)}`,
            track: "job.dont-need-rest" as const,
            run: () => onRelease(reservation),
          }))
        : []),
    ];
  };
}

interface ToTakeProps extends JobStockActions {
  readonly rows: readonly JobStockRow[];
  readonly picking: StockPicking;
  readonly focusId: string | undefined;
  readonly wide: boolean;
  /** Goes under the list on a phone, where the page's own buttons have no room. */
  readonly after?: ReactNode;
}

/** Whether there is anything on the list that somebody could walk up to and take. */
export const canPickAny = (rows: readonly JobStockRow[], canCollect: boolean): boolean =>
  canCollect && rows.some((row) => row.most > 0);

/** One press for everything ticked. Nothing at all where there is nothing that can be taken. */
export function TakeButton({
  rows,
  picking,
  canCollect,
}: Pick<ToTakeProps, "rows" | "picking" | "canCollect">): ReactElement | null {
  if (!canPickAny(rows, canCollect)) return null;

  return (
    <Button
      variant="contained"
      data-track="job.take-to-site"
      disabled={!picking.ready}
      onClick={() => void picking.take()}
      /* Before anything is ticked this is an instruction, so it has to be readable. */
      sx={{ "&.Mui-disabled": { bgcolor: colours.wash, color: colours.mute } }}
    >
      {takeLabel(picking)}
    </Button>
  );
}

/**
 * The picking list: walk the shelves, tick each part as it comes off, then say
 * so once for all of them.
 */
export function ToTake(props: ToTakeProps): ReactElement {
  const { rows, wide, after } = props;

  if (rows.length === 0) {
    return (
      <Box>
        {!wide && (
          <Typography sx={{ pt: 3, pb: 1, fontSize: "1.0625rem", fontWeight: 700 }}>
            There is nothing left to take for this job.
          </Typography>
        )}
        {after}
      </Box>
    );
  }

  return (
    <Box>
      {wide && <SectionHeading title="Still to take" action={<TakeButton {...props} />} />}
      {wide ? <ToTakeTable {...props} /> : <ToTakeList {...props} />}
      {after}
    </Box>
  );
}

/** What a tick needs to know about its row, worked out the same way for the list and the table. */
function pickState(
  row: JobStockRow,
  { picking, canCollect, focusId }: ToTakeProps,
): {
  readonly value: string | undefined;
  readonly problem: string | undefined;
  readonly pickable: boolean;
  readonly focused: boolean;
} {
  return {
    value: picking.amountOf(row),
    problem: picking.problemOf(row),
    pickable: canCollect && row.most > 0,
    focused: isFocused(row, focusId),
  };
}

const nameSx = { fontSize: "1.0625rem", fontWeight: 700, lineHeight: 1.3 } as const;

/** The tick and the part's name are one target, so a thumb can land anywhere on them. */
function TickName({
  row,
  ticked,
  pickable,
  picking,
  size,
}: {
  readonly row: JobStockRow;
  readonly ticked: boolean;
  readonly pickable: boolean;
  readonly picking: StockPicking;
  readonly size: number;
}): ReactElement {
  if (!pickable) return <PartName row={row} />;

  return (
    <Box
      component="label"
      sx={{ display: "flex", alignItems: "center", minHeight: 44, cursor: "pointer", ...nameSx }}
    >
      <Checkbox
        checked={ticked}
        disabled={picking.taking}
        onChange={() => picking.toggle(row)}
        sx={{ width: 44, height: 44, ml: -1, mr: 0.75, "& .MuiSvgIcon-root": { fontSize: size } }}
      />
      {row.name}
    </Box>
  );
}

function ToTakeList(props: ToTakeProps): ReactElement {
  const { rows, picking } = props;
  const entriesFor = useLineEntries(props);

  return (
    <Box component="ul" aria-label="Still to take" sx={{ listStyle: "none", m: 0, p: 0 }}>
      {rows.map((row) => {
        const { value, problem, pickable, focused } = pickState(row, props);

        return (
          <Box
            component="li"
            key={row.key}
            id={rowId(row)}
            tabIndex={focused ? -1 : undefined}
            sx={{
              /* Edge to edge, so a ticked row reads as one band rather than a box in a box. */
              mx: { xs: -2, sm: -3 },
              px: { xs: 2, sm: 3 },
              py: 1.25,
              borderBottom: `1px solid ${colours.line}`,
              ...(value === undefined ? {} : { bgcolor: colours.selected }),
              ...(focused ? { boxShadow: `inset 4px 0 0 ${colours.blue}` } : {}),
            }}
          >
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <TickName
                  row={row}
                  ticked={value !== undefined}
                  pickable={pickable}
                  picking={picking}
                  size={32}
                />
              </Box>
              {value === undefined && <RowFigure value={amount(row.left, row.unit)} />}
              <LineMenu label={row.name} entries={entriesFor(row, !pickable)} />
            </Box>
            <Box
              sx={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                columnGap: 1.5,
                rowGap: 0.5,
                mt: 0.5,
                pl: pickable ? 5.25 : 0,
              }}
            >
              <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
                <Where row={row} taking={Number(value ?? row.most)} />
                {value === undefined && <RowNote row={row} problem={problem} />}
              </Box>
              {value !== undefined && (
                <AmountPicker
                  row={row}
                  value={value}
                  problem={problem}
                  disabled={picking.taking}
                  onChange={(next) => picking.setAmount(row, next)}
                />
              )}
              {value !== undefined && (
                <Box sx={{ flexBasis: "100%" }}>
                  <RowNote row={row} problem={problem} />
                </Box>
              )}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

function ToTakeTable(props: ToTakeProps): ReactElement {
  const { rows, picking } = props;
  const theme = useTheme();
  /* On a small laptop a column of its own for the shelf leaves the names a word wide. */
  const whereColumn = useMediaQuery(theme.breakpoints.up("lg"));
  const entriesFor = useLineEntries(props);

  return (
    <TableContainer>
      <Table aria-label="Still to take">
        <TableHead>
          <TableRow>
            <TableCell sx={{ pl: 1 }}>Part</TableCell>
            {whereColumn && <TableCell>Where</TableCell>}
            <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
              Set aside
            </TableCell>
            <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
              On site
            </TableCell>
            <TableCell align="right" sx={{ minWidth: 200 }}>
              To take
            </TableCell>
            <TableCell sx={{ width: 60 }} />
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => {
            const { value, problem, pickable, focused } = pickState(row, props);
            const where = <Where row={row} taking={Number(value ?? row.most)} />;

            return (
              <TableRow
                key={row.key}
                id={rowId(row)}
                selected={value !== undefined}
                tabIndex={focused ? -1 : undefined}
                sx={{
                  "& > td": { py: 0.75, whiteSpace: "nowrap" },
                  "& > td:first-of-type": { whiteSpace: "normal" },
                  ...(focused ? { boxShadow: `inset 4px 0 0 ${colours.blue}` } : {}),
                }}
              >
                <TableCell sx={{ pl: 1 }}>
                  <TickName
                    row={row}
                    ticked={value !== undefined}
                    pickable={pickable}
                    picking={picking}
                    size={26}
                  />
                  {!whereColumn && <Box sx={{ pl: pickable ? 5.25 : 0, pb: 0.5 }}>{where}</Box>}
                </TableCell>
                {whereColumn && <TableCell>{where}</TableCell>}
                <TableCell align="right" sx={{ color: colours.mute }}>
                  {amount(row.setAside, row.unit)}
                </TableCell>
                <TableCell align="right" sx={{ color: colours.mute }}>
                  {row.onSite === 0 ? "–" : amount(row.onSite, row.unit)}
                </TableCell>
                <TableCell align="right">
                  {value === undefined ? (
                    <Typography component="span" sx={{ fontSize: "1.125rem", fontWeight: 700 }}>
                      {amount(row.left, row.unit)}
                    </Typography>
                  ) : (
                    <AmountPicker
                      row={row}
                      value={value}
                      problem={problem}
                      disabled={picking.taking}
                      onChange={(next) => picking.setAmount(row, next)}
                    />
                  )}
                  <RowNote row={row} problem={problem} />
                </TableCell>
                <TableCell sx={{ px: 0 }}>
                  <LineMenu label={row.name} entries={entriesFor(row, !pickable)} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

/** What is at the job, and the way to bring some of it back. */
export function OnSite({
  rows,
  title,
  job,
  canCollect,
  canManageStock,
  onPutBack,
  onReturn,
}: JobStockActions & {
  readonly rows: readonly JobStockRow[];
  readonly title?: string | undefined;
}): ReactElement {
  return (
    <Box>
      {title !== undefined && <SectionHeading title={title} />}
      {rows.length === 0 ? (
        <Typography color="text.secondary" sx={{ py: 3 }}>
          Nothing is on site for this job.
        </Typography>
      ) : (
        <Box component="ul" aria-label="On site" sx={{ listStyle: "none", m: 0, p: 0 }}>
          {rows.map((row) => {
            const { balance } = row;
            const itemId = balance?.itemId;

            return (
              <Box
                component="li"
                key={row.key}
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 2,
                  py: 1.5,
                  borderBottom: `1px solid ${colours.line}`,
                }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <PartName row={row} />
                  {row.left > 0 && (
                    <Typography variant="body2" color="text.secondary">
                      {amount(row.left, row.unit)} more to take
                    </Typography>
                  )}
                </Box>
                <RowFigure
                  value={amount(row.onSite, row.unit)}
                  {...(title === "All taken" ? { label: "on site" } : {})}
                />
                {balance !== undefined &&
                  itemId !== undefined &&
                  (job.status === "Open"
                    ? canCollect && (
                        <Button
                          variant="outlined"
                          data-track="job.bring-back"
                          aria-label={`Bring back ${row.name}`}
                          onClick={() => onPutBack(balance)}
                          sx={{ flex: "none" }}
                        >
                          Bring back
                        </Button>
                      )
                    : canManageStock && (
                        <Button
                          variant="outlined"
                          aria-label={`Return to a store: ${row.name}`}
                          onClick={() => onReturn(itemId, balance.locationId)}
                          sx={{ flex: "none" }}
                        >
                          Return to a store
                        </Button>
                      ))}
              </Box>
            );
          })}
        </Box>
      )}
    </Box>
  );
}
