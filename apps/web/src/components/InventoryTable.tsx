import KeyboardArrowDownRounded from "@mui/icons-material/KeyboardArrowDownRounded";
import KeyboardArrowRightRounded from "@mui/icons-material/KeyboardArrowRightRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import {
  Box,
  Chip,
  Collapse,
  IconButton,
  InputAdornment,
  Link,
  Pagination,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import type { ItemSummaryView, UsageSearch } from "@stockcontrol/contracts";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useImperativeHandle,
  useState,
  type ReactElement,
  type Ref,
} from "react";
import { Link as RouterLink } from "react-router-dom";

import { useApi, useResource } from "../api/ApiContext";
import { usage } from "../usage/tracker";
import { downloadCsv, fetchAllRows, toCsv } from "../csv";
import {
  balanceKindLabel,
  EmptyState,
  ErrorState,
  formatQuantity,
  LoadingRows,
} from "./DataStates";
import { ItemAvatar } from "./ItemAvatar";
import { StockLevelChip } from "./StockLevelChip";
import { PhoneList, PhoneListItem } from "./PhoneList";
import { usePhone } from "./usePhone";

const PAGE_SIZE = 25;

export interface InventoryTableHandle {
  readonly reload: () => void;
  /** Exports every row matching the current search, not just the page shown. */
  readonly exportCsv: () => Promise<void>;
}

interface InventoryTableProps {
  /**
   * Whether to show the "reserved for you" column. It answers "how much of this
   * is already waiting for me", which only matters to the person doing the
   * collecting.
   */
  readonly showReservedForYou?: boolean;
  /** What the search box starts with, so a search made on Home carries over. */
  readonly initialSearch?: string;
  readonly handleRef?: Ref<InventoryTableHandle>;
  /** Which search box this is, for the anonymous count of searches that found nothing. */
  readonly searchControl?: UsageSearch;
}

interface ItemRowProps {
  readonly item: ItemSummaryView;
  readonly showReservedForYou: boolean;
  readonly columnCount: number;
}

/**
 * One item on a phone. The name leads and the figure the person came for sits
 * beside it; everything else the table showed is behind the arrow or one tap
 * away on the item's own page.
 */
function ItemCard({
  item,
  showReservedForYou,
}: Pick<ItemRowProps, "item" | "showReservedForYou">): ReactElement {
  const [expanded, setExpanded] = useState(false);
  const api = useApi();
  const load = useCallback(
    (signal: AbortSignal) => (expanded ? api.getItem(item.id, signal) : Promise.resolve(undefined)),
    [api, item.id, expanded],
  );
  const detail = useResource(load);

  return (
    <PhoneListItem>
      <Stack direction="row" alignItems="stretch">
        <IconButton
          onClick={() => setExpanded((open) => !open)}
          aria-expanded={expanded}
          aria-label={
            expanded
              ? `Hide locations for ${item.reference}`
              : `Show locations for ${item.reference}`
          }
          sx={{ alignSelf: "center", ml: 0.5 }}
        >
          {expanded ? <KeyboardArrowDownRounded /> : <KeyboardArrowRightRounded />}
        </IconButton>
        <Link
          component={RouterLink}
          to={`/inventory/${item.id}`}
          underline="none"
          color="inherit"
          sx={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            gap: 1.5,
            alignItems: "center",
            py: 1.5,
            pr: 1.5,
          }}
        >
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography
              sx={{
                fontWeight: 600,
                lineHeight: 1.3,
                display: "-webkit-box",
                WebkitLineClamp: 2,
                WebkitBoxOrient: "vertical",
                overflow: "hidden",
              }}
            >
              {item.name}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {item.reference}
              {showReservedForYou &&
                Number(item.reservedForYou) > 0 &&
                ` · ${formatQuantity(item.reservedForYou)} set aside for you`}
            </Typography>
            {(item.belowThreshold || !item.isActive) && (
              <Stack direction="row" spacing={0.75} sx={{ mt: 0.5 }}>
                {!item.isActive && <Chip label="Archived" size="small" variant="outlined" />}
                <StockLevelChip item={item} />
              </Stack>
            )}
          </Box>
          <Box sx={{ textAlign: "right", flexShrink: 0 }}>
            <Typography sx={{ fontSize: "1.25rem", fontWeight: 750, lineHeight: 1.1 }}>
              {formatQuantity(item.available)}
              <Typography component="span" variant="body2" color="text.secondary">
                {" "}
                {item.unit}
              </Typography>
            </Typography>
            <Typography variant="caption" color="text.secondary">
              free to take
            </Typography>
          </Box>
        </Link>
      </Stack>
      <Collapse in={expanded} unmountOnExit>
        <Box sx={{ pb: 1.5, pl: 7, pr: 2 }}>
          {detail.status === "loading" && <LoadingRows rows={2} label="Loading locations" />}
          {detail.data !== undefined && detail.data.balances.length === 0 && (
            <Typography variant="body2" color="text.secondary">
              No stock is held anywhere for this item.
            </Typography>
          )}
          {detail.data !== undefined && detail.data.balances.length > 0 && (
            <Stack
              component="ul"
              aria-label={`Locations holding ${item.reference}`}
              spacing={0.75}
              sx={{ listStyle: "none", m: 0, p: 0 }}
            >
              {detail.data.balances.map((balance) => (
                <Stack
                  component="li"
                  key={balance.locationId}
                  direction="row"
                  spacing={1}
                  alignItems="center"
                >
                  <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }}>
                    {balance.locationCode} — {balance.locationName}
                  </Typography>
                  <Chip
                    label={balanceKindLabel(balance.kind)}
                    size="small"
                    variant="outlined"
                    color={balance.kind === "JobSite" ? "secondary" : "default"}
                  />
                  <Typography variant="body2" sx={{ fontWeight: 700, whiteSpace: "nowrap" }}>
                    {formatQuantity(balance.quantity)} {item.unit}
                  </Typography>
                </Stack>
              ))}
            </Stack>
          )}
        </Box>
      </Collapse>
    </PhoneListItem>
  );
}

function ItemRow({ item, showReservedForYou, columnCount }: ItemRowProps): ReactElement {
  const [expanded, setExpanded] = useState(false);
  const api = useApi();
  /* Only fetches once the row is open, so a long list stays one request. */
  const load = useCallback(
    (signal: AbortSignal) => (expanded ? api.getItem(item.id, signal) : Promise.resolve(undefined)),
    [api, item.id, expanded],
  );
  const detail = useResource(load);

  return (
    <>
      <TableRow hover>
        <TableCell padding="checkbox">
          <IconButton
            size="small"
            onClick={() => setExpanded((open) => !open)}
            aria-expanded={expanded}
            aria-label={
              expanded
                ? `Hide locations for ${item.reference}`
                : `Show locations for ${item.reference}`
            }
          >
            {expanded ? <KeyboardArrowDownRounded /> : <KeyboardArrowRightRounded />}
          </IconButton>
        </TableCell>
        <TableCell sx={{ whiteSpace: "nowrap" }}>
          <Link component={RouterLink} to={`/inventory/${item.id}`} underline="hover">
            {item.reference}
          </Link>
        </TableCell>
        <TableCell sx={{ minWidth: { xs: 0, sm: 220 } }}>
          <Stack direction="row" spacing={1} alignItems="center">
            <ItemAvatar name={item.name} photoUrl={item.coverPhotoUrl} size={36} />
            <Box>
              {item.name}
              {!item.isActive && (
                <Chip label="Archived" size="small" variant="outlined" sx={{ ml: 1 }} />
              )}
              <StockLevelChip item={item} sx={{ ml: 1 }} />
            </Box>
          </Stack>
        </TableCell>
        <TableCell align="right" sx={{ display: { xs: "none", sm: "table-cell" } }}>
          {formatQuantity(item.onHand)}
        </TableCell>
        {showReservedForYou && (
          <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
            {formatQuantity(item.reservedForYou)}
          </TableCell>
        )}
        <TableCell align="right" sx={{ fontWeight: 750, whiteSpace: "nowrap" }}>
          {formatQuantity(item.available)}{" "}
          <Box component="span" sx={{ display: { sm: "none" }, fontWeight: 400 }}>
            {item.unit}
          </Box>
        </TableCell>
        <TableCell sx={{ display: { xs: "none", sm: "table-cell" } }}>{item.unit}</TableCell>
      </TableRow>
      <TableRow>
        <TableCell
          colSpan={columnCount}
          sx={{ py: 0, borderBottom: expanded ? undefined : "none" }}
        >
          <Collapse in={expanded} unmountOnExit>
            <Box sx={{ py: 2, pl: { xs: 0, sm: 6 } }}>
              {detail.status === "loading" && <LoadingRows rows={2} label="Loading locations" />}
              {detail.data !== undefined && detail.data.balances.length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  No stock is held anywhere for this item.
                </Typography>
              )}
              {detail.data !== undefined && detail.data.balances.length > 0 && (
                <Table size="small" aria-label={`Locations holding ${item.reference}`}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Location</TableCell>
                      <TableCell>Kind</TableCell>
                      <TableCell align="right">Quantity</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {detail.data.balances.map((balance) => (
                      <TableRow key={balance.locationId}>
                        <TableCell>
                          {balance.locationCode} — {balance.locationName}
                        </TableCell>
                        <TableCell>
                          <Chip
                            label={balanceKindLabel(balance.kind)}
                            size="small"
                            variant="outlined"
                            color={balance.kind === "JobSite" ? "secondary" : "default"}
                          />
                        </TableCell>
                        <TableCell align="right">
                          {formatQuantity(balance.quantity)} {item.unit}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Box>
          </Collapse>
        </TableCell>
      </TableRow>
    </>
  );
}

/**
 * The searchable stock list. It is the whole of an Engineer's Overview and the
 * body of the Inventory section, so it lives here rather than inside either
 * screen and fetches its own page of results.
 */
export function InventoryTable({
  showReservedForYou = false,
  initialSearch = "",
  handleRef,
  searchControl = "items.search",
}: InventoryTableProps): ReactElement {
  const api = useApi();
  const phone = usePhone();
  const [search, setSearch] = useState(initialSearch);
  const [page, setPage] = useState(1);
  const deferredSearch = useDeferredValue(search);

  const load = useCallback(
    (signal: AbortSignal) =>
      api.listItems(
        { search: deferredSearch, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE },
        signal,
      ),
    [api, deferredSearch, page],
  );
  const items = useResource(load, {
    rememberAs: `inventory:${deferredSearch}:${String(page)}`,
  });

  /*
   * Only whether a search found anything is counted, never what was typed.
   * Page one only, so turning pages is not a second search.
   */
  const answered = items.status === "ready" ? items.data : undefined;
  useEffect(() => {
    if (answered === undefined || page !== 1 || deferredSearch.trim().length < 2) return;
    usage.searched(searchControl, answered.rows.length > 0);
  }, [answered, deferredSearch, page, searchControl]);

  const exportCsv = useCallback(async (): Promise<void> => {
    const rows = await fetchAllRows((limit, offset) =>
      api.listItems({ search: deferredSearch, limit, offset }),
    );

    downloadCsv(
      "stockcontrol-inventory.csv",
      toCsv(
        [
          "Item code",
          "Name",
          "Unit",
          "In stock",
          "In stores",
          "On job sites",
          "Set aside",
          "Free to take",
        ],
        rows.map((item) => [
          item.reference,
          item.name,
          item.unit,
          item.onHand,
          item.inStores,
          item.atJobSites,
          item.reserved,
          item.available,
        ]),
      ),
    );
  }, [api, deferredSearch]);

  useImperativeHandle(handleRef, () => ({ reload: items.reload, exportCsv }), [
    items.reload,
    exportCsv,
  ]);

  const data = items.data;
  const pageCount = data === undefined ? 1 : Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  /* Expander, ID, name, in stock, free to take, unit — plus the optional column. */
  const columnCount = showReservedForYou ? 7 : 6;

  return (
    <Box>
      <TextField
        fullWidth
        label="Search inventory"
        data-help-target="inventory-search"
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setPage(1);
        }}
        slotProps={{
          input: {
            startAdornment: (
              <InputAdornment position="start">
                <SearchRounded fontSize="small" />
              </InputAdornment>
            ),
          },
        }}
        helperText="Search by item name, code, barcode or part number."
        sx={{ mb: 1 }}
      />

      <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
        Free to take is what is in stores and not set aside for a job.
      </Typography>

      {items.status === "error" && items.error !== undefined && (
        <ErrorState error={items.error} onRetry={items.reload} />
      )}

      {items.status === "loading" && data === undefined && <LoadingRows rows={8} />}

      {data !== undefined && data.rows.length === 0 && (
        <EmptyState
          title={search.length > 0 ? "Nothing matched that search" : "The catalogue is empty"}
          description={
            search.length > 0
              ? "Try part of an item name, its reference, or a barcode."
              : "Create your first item and receive some stock against it."
          }
        />
      )}

      {data !== undefined && data.rows.length > 0 && (
        <Paper variant="outlined">
          {phone ? (
            <PhoneList label="Inventory">
              {data.rows.map((item) => (
                <ItemCard key={item.id} item={item} showReservedForYou={showReservedForYou} />
              ))}
            </PhoneList>
          ) : (
            <TableContainer>
              <Table
                aria-label="Inventory"
                data-help-target="inventory-results"
                sx={{
                  "& .MuiTableCell-root": {
                    px: { xs: 1, sm: 2 },
                  },
                }}
              >
                <TableHead>
                  <TableRow>
                    <TableCell padding="checkbox" />
                    <TableCell sx={{ whiteSpace: "nowrap" }}>Item code</TableCell>
                    <TableCell>Name</TableCell>
                    <TableCell align="right" sx={{ display: { xs: "none", sm: "table-cell" } }}>
                      In stock
                    </TableCell>
                    {showReservedForYou && (
                      <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                        Set aside for you
                      </TableCell>
                    )}
                    <TableCell align="right">Free to take</TableCell>
                    <TableCell sx={{ display: { xs: "none", sm: "table-cell" } }}>Unit</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.rows.map((item) => (
                    <ItemRow
                      key={item.id}
                      item={item}
                      showReservedForYou={showReservedForYou}
                      columnCount={columnCount}
                    />
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={1.5}
            alignItems="center"
            justifyContent="space-between"
            sx={{ px: 2, py: 1.5 }}
          >
            <Typography variant="body2" color="text.secondary">
              {data.total} item{data.total === 1 ? "" : "s"}
            </Typography>
            {pageCount > 1 && (
              <Pagination
                count={pageCount}
                page={page}
                onChange={(_, next) => setPage(next)}
                size="small"
              />
            )}
          </Stack>
        </Paper>
      )}
    </Box>
  );
}
