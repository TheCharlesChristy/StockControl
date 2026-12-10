import ArrowDownwardRounded from "@mui/icons-material/ArrowDownwardRounded";
import ArrowUpwardRounded from "@mui/icons-material/ArrowUpwardRounded";
import ClearRounded from "@mui/icons-material/ClearRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import {
  IconButton,
  InputAdornment,
  MenuItem,
  Stack,
  TableCell,
  TableSortLabel,
  TextField,
} from "@mui/material";
import { useCallback, useMemo, useState, type ReactElement, type ReactNode } from "react";

export type SortDirection = "asc" | "desc";

/** What a column sorts on. A null sorts last in either direction, so a blank never leads the list. */
export interface SortOption<Row> {
  readonly key: string;
  readonly label: string;
  readonly value: (row: Row) => string | number | null;
  /** For a column where the biggest first is what people want, such as how much to order. */
  readonly startDirection?: SortDirection;
}

export interface Sort<Row> {
  readonly options: readonly SortOption<Row>[];
  readonly sortKey: string;
  readonly direction: SortDirection;
  /** The same column again flips the direction; a new column starts in its natural one. */
  readonly choose: (key: string) => void;
  readonly flip: () => void;
  readonly apply: (rows: readonly Row[]) => readonly Row[];
}

const collator = new Intl.Collator("en-GB", { numeric: true, sensitivity: "base" });

function compareValues(a: string | number | null, b: string | number | null): number {
  if (a === b) return 0;
  if (typeof a === "number" && typeof b === "number") return a - b;

  return collator.compare(String(a), String(b));
}

export function useSort<Row>(
  options: readonly SortOption<Row>[],
  initialKey: string,
  initialDirection: SortDirection = "asc",
): Sort<Row> {
  const [sortKey, setSortKey] = useState(initialKey);
  const [direction, setDirection] = useState<SortDirection>(initialDirection);

  const choose = useCallback(
    (key: string) => {
      if (key === sortKey) {
        setDirection((current) => (current === "asc" ? "desc" : "asc"));
      } else {
        setSortKey(key);
        setDirection(options.find((option) => option.key === key)?.startDirection ?? "asc");
      }
    },
    [sortKey, options],
  );
  const flip = useCallback(
    () => setDirection((current) => (current === "asc" ? "desc" : "asc")),
    [],
  );

  const apply = useCallback(
    (rows: readonly Row[]): readonly Row[] => {
      const option = options.find((candidate) => candidate.key === sortKey);
      if (option === undefined) return rows;
      const sign = direction === "asc" ? 1 : -1;

      return rows
        .map((row, index) => ({ row, index, value: option.value(row) }))
        .sort((a, b) => {
          if (a.value === null || b.value === null) {
            if (a.value === b.value) return a.index - b.index;

            return a.value === null ? 1 : -1;
          }

          return sign * compareValues(a.value, b.value) || a.index - b.index;
        })
        .map((entry) => entry.row);
    },
    [options, sortKey, direction],
  );

  return useMemo(
    () => ({ options, sortKey, direction, choose, flip, apply }),
    [options, sortKey, direction, choose, flip, apply],
  );
}

/** Every word typed has to appear somewhere in the fields, in any order and any case. */
export function matchesSearch(
  query: string,
  fields: readonly (string | null | undefined)[],
): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = fields.join(" ").toLowerCase();

  return words.every((word) => haystack.includes(word));
}

export function SearchField({
  label,
  placeholder,
  value,
  onChange,
}: {
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (next: string) => void;
}): ReactElement {
  return (
    <TextField
      type="search"
      label={label}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      slotProps={{
        input: {
          startAdornment: (
            <InputAdornment position="start">
              <SearchRounded fontSize="small" />
            </InputAdornment>
          ),
          /* Our own button, so it looks and behaves the same in every browser. */
          endAdornment:
            value.length > 0 ? (
              <InputAdornment position="end">
                <IconButton
                  size="small"
                  aria-label="Clear the search box"
                  onClick={() => onChange("")}
                >
                  <ClearRounded fontSize="small" />
                </IconButton>
              </InputAdornment>
            ) : undefined,
        },
        htmlInput: { sx: { "&::-webkit-search-cancel-button": { display: "none" } } },
      }}
      sx={{ flex: 1, minWidth: { sm: 260 } }}
    />
  );
}

/** A column heading that sorts its table. Phone lists have no headings, so they use SortSelect. */
export function SortHeader<Row>({
  sort,
  column,
  align,
  children,
}: {
  readonly sort: Sort<Row>;
  readonly column: string;
  readonly align?: "right";
  readonly children: ReactNode;
}): ReactElement {
  const active = sort.sortKey === column;

  return (
    <TableCell
      {...(align === undefined ? {} : { align })}
      sortDirection={active ? sort.direction : false}
    >
      <TableSortLabel
        active={active}
        direction={active ? sort.direction : "asc"}
        onClick={() => sort.choose(column)}
      >
        {children}
      </TableSortLabel>
    </TableCell>
  );
}

/** The phone's version of clicking a heading: pick the column, then flip the direction. */
export function SortSelect<Row>({
  sort,
  grow = false,
}: {
  readonly sort: Sort<Row>;
  /** Share a row with a neighbouring filter instead of taking one to itself. */
  readonly grow?: boolean;
}): ReactElement {
  return (
    <Stack
      direction="row"
      spacing={1}
      alignItems="center"
      sx={grow ? { flex: 1, minWidth: 0 } : undefined}
    >
      <TextField
        select
        size="small"
        label="Sort by"
        value={sort.sortKey}
        onChange={(event) => {
          if (event.target.value !== sort.sortKey) sort.choose(event.target.value);
        }}
        sx={{ flex: 1 }}
      >
        {sort.options.map((option) => (
          <MenuItem key={option.key} value={option.key}>
            {option.label}
          </MenuItem>
        ))}
      </TextField>
      <IconButton
        onClick={sort.flip}
        aria-label={
          sort.direction === "asc" ? "Sorted up, switch to down" : "Sorted down, switch to up"
        }
        sx={{ border: 1, borderColor: "divider", borderRadius: 1, width: 44, height: 44 }}
      >
        {sort.direction === "asc" ? <ArrowUpwardRounded /> : <ArrowDownwardRounded />}
      </IconButton>
    </Stack>
  );
}

/** A dropdown that narrows a list to one of a few named things, such as a supplier. */
export function FilterSelect({
  label,
  allLabel,
  value,
  onChange,
  options,
  grow = false,
}: {
  readonly label: string;
  readonly allLabel: string;
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly grow?: boolean;
}): ReactElement {
  return (
    <TextField
      select
      size="small"
      label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      slotProps={{
        select: { displayEmpty: true },
        inputLabel: { shrink: true },
      }}
      sx={grow ? { flex: 1, minWidth: 0 } : { minWidth: { md: 200 } }}
    >
      <MenuItem value="">{allLabel}</MenuItem>
      {options.map((option) => (
        <MenuItem key={option.value} value={option.value}>
          {option.label}
        </MenuItem>
      ))}
    </TextField>
  );
}
