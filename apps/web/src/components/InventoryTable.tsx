import {
  Box,
  Button,
  Chip,
  Link,
  Pagination,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  ToggleButton,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import type { ItemSummaryView, UsageSearch } from "@stockcontrol/contracts";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useImperativeHandle,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { Link as RouterLink } from "react-router-dom";

import { useApi, useResource } from "../api/ApiContext";
import { useCapability } from "../auth/useCapability";
import { downloadCsv, fetchAllRows, toCsv } from "../csv";
import { PageSearch } from "../layout/PageChrome";
import { colours } from "../theme";
import { usage } from "../usage/tracker";
import { EmptyState, ErrorState, formatAmount, LoadingRows } from "./DataStates";
import { ListRow, RowFigure, RowList } from "./Rows";
import { ShelfLabel, StoreLabels } from "./ShelfLabel";
import { StockLevelChip } from "./StockLevelChip";
import { usePhone } from "./usePhone";

const PANEL_WIDTH = 328;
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
  /** Sits beside the search box on a phone, such as the way to the map. */
  readonly searchAside?: ReactNode;
}

/** Amber only when it is short, so the colour is worth something in a long list. */
function FreeFigure({ item }: { readonly item: ItemSummaryView }): ReactElement {
  const amount = formatAmount(item.available, item.unit);

  return item.belowThreshold ? (
    <Box
      component="span"
      sx={{ px: 0.75, py: 0.25, borderRadius: "4px", bgcolor: colours.amber, color: colours.ink }}
    >
      {amount}
    </Box>
  ) : (
    <>{amount}</>
  );
}

/** One part on a phone: its name, the shelf it is on, and how many are free. */
function ItemCard({
  item,
  showReservedForYou,
}: {
  readonly item: ItemSummaryView;
  readonly showReservedForYou: boolean;
}): ReactElement {
  return (
    <ListRow
      to={`/inventory/${item.id}`}
      title={item.name}
      end={
        <RowFigure
          value={formatAmount(item.available, item.unit)}
          label={item.belowThreshold ? <StockLevelChip item={item} /> : "free"}
        />
      }
    >
      <StoreLabels stores={item.stores} show={2} />
      {showReservedForYou && Number(item.reservedForYou) > 0 && (
        <Typography component="span" variant="body2" color="text.secondary">
          {formatAmount(item.reservedForYou, item.unit)} set aside for you
        </Typography>
      )}
      {!item.isActive && (
        <Chip label="Archived" size="small" sx={{ alignSelf: "flex-start" }} component="span" />
      )}
    </ListRow>
  );
}

/**
 * The chosen part beside the list, so finding out where something is and how
 * many there are does not mean leaving the list and coming back to it.
 */
function ItemPanel({ item }: { readonly item: ItemSummaryView }): ReactElement {
  const api = useApi();
  const canIssue = useCapability("issue");
  const load = useCallback((signal: AbortSignal) => api.getItem(item.id, signal), [api, item.id]);
  const detail = useResource(load);
  /* What was fetched for the last part must not stand under this one's name. */
  const balances = detail.data?.id === item.id ? detail.data.balances : undefined;
  const reserved = Number(item.reserved) > 0;

  return (
    <Box
      component="section"
      aria-label={item.name}
      sx={{
        position: "sticky",
        top: 88,
        p: 2.5,
        borderRadius: "10px",
        bgcolor: colours.wash,
      }}
    >
      <Typography component="h2" variant="h3">
        {item.name}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {item.reference}
      </Typography>
      <Box sx={{ display: "flex", alignItems: "baseline", gap: 1, mt: 2, flexWrap: "wrap" }}>
        <Typography
          component="span"
          sx={{ fontSize: "3rem", fontWeight: 800, lineHeight: 1, letterSpacing: "-0.03em" }}
        >
          {formatAmount(item.available, item.unit)}
        </Typography>
        <Typography component="span" sx={{ fontWeight: 700 }}>
          free to take
        </Typography>
        <StockLevelChip item={item} />
      </Box>
      <Typography color="text.secondary" sx={{ mt: 0.75, mb: 2 }}>
        {reserved
          ? `${formatAmount(item.reserved, item.unit)} set aside for jobs`
          : "Nothing set aside for jobs"}
      </Typography>
      {balances === undefined && detail.status === "loading" && (
        <LoadingRows rows={2} label="Loading where it is" />
      )}
      {detail.status === "error" && detail.error !== undefined && (
        <ErrorState error={detail.error} onRetry={detail.reload} />
      )}
      {balances?.length === 0 && (
        <Typography color="text.secondary">There is none of this anywhere yet.</Typography>
      )}
      {balances !== undefined && balances.length > 0 && (
        <Box
          component="ul"
          aria-label={`Where ${item.name} is`}
          sx={{ listStyle: "none", m: 0, p: 0, maxHeight: 320, overflowY: "auto" }}
        >
          {balances.map((balance) => (
            <Box
              component="li"
              key={balance.locationId}
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 1.5,
                py: 1.25,
                borderTop: `1px solid ${colours.line}`,
              }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <ShelfLabel code={balance.locationCode} />
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  {balance.locationName}
                </Typography>
              </Box>
              <Typography component="span" sx={{ fontWeight: 700, fontSize: "1.0625rem" }}>
                {formatAmount(balance.quantity, item.unit)}
              </Typography>
            </Box>
          ))}
        </Box>
      )}
      <Box sx={{ display: "flex", gap: 1.25, mt: 2 }}>
        {canIssue && item.isActive && (
          <Button
            variant="outlined"
            component={RouterLink}
            to={`/inventory/${item.id}?take=1`}
            sx={{ flex: 1 }}
          >
            Take from store
          </Button>
        )}
        <Button
          variant="outlined"
          component={RouterLink}
          to={`/inventory/${item.id}`}
          aria-label={`Open ${item.name}`}
          sx={{ flex: canIssue ? "none" : 1 }}
        >
          Open
        </Button>
      </Box>
    </Box>
  );
}

function ItemRow({
  item,
  showReservedForYou,
  selected,
  onSelect,
}: {
  readonly item: ItemSummaryView;
  readonly showReservedForYou: boolean;
  readonly selected: boolean;
  /** Left out where there is no room for the panel, and the name is then a plain link. */
  readonly onSelect: (() => void) | undefined;
}): ReactElement {
  return (
    <TableRow
      hover
      selected={selected}
      onClick={onSelect}
      sx={onSelect === undefined ? {} : { cursor: "pointer" }}
    >
      <TableCell sx={{ width: "50%" }}>
        {onSelect === undefined ? (
          <Link
            component={RouterLink}
            to={`/inventory/${item.id}`}
            underline="hover"
            color="inherit"
          >
            {item.name}
          </Link>
        ) : (
          <Link
            component="button"
            type="button"
            underline="none"
            color="inherit"
            aria-pressed={selected}
            sx={{ font: "inherit", fontWeight: 700, textAlign: "left" }}
          >
            {item.name}
          </Link>
        )}
        {!item.isActive && <Chip label="Archived" size="small" sx={{ ml: 1 }} />}
      </TableCell>
      <TableCell sx={{ whiteSpace: "nowrap" }}>
        <StoreLabels stores={item.stores} />
      </TableCell>
      <TableCell align="right" sx={{ whiteSpace: "nowrap", color: "text.secondary" }}>
        {formatAmount(item.onHand, item.unit)}
      </TableCell>
      {showReservedForYou && (
        <TableCell align="right" sx={{ whiteSpace: "nowrap", color: "text.secondary" }}>
          {formatAmount(item.reservedForYou, item.unit)}
        </TableCell>
      )}
      <TableCell align="right" sx={{ fontWeight: 700, whiteSpace: "nowrap" }}>
        <FreeFigure item={item} />
      </TableCell>
    </TableRow>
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
  searchAside,
}: InventoryTableProps): ReactElement {
  const api = useApi();
  const phone = usePhone();
  const [search, setSearch] = useState(initialSearch);
  const [page, setPage] = useState(1);
  const [runningLow, setRunningLow] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const theme = useTheme();
  const roomForPanel = useMediaQuery(theme.breakpoints.up("lg"));
  const deferredSearch = useDeferredValue(search);

  const load = useCallback(
    (signal: AbortSignal) =>
      api.listItems(
        {
          search: deferredSearch,
          limit: PAGE_SIZE,
          offset: (page - 1) * PAGE_SIZE,
          ...(runningLow ? { runningLow } : {}),
        },
        signal,
      ),
    [api, deferredSearch, page, runningLow],
  );
  const items = useResource(load, {
    rememberAs: `inventory:${runningLow ? "low" : "all"}:${deferredSearch}:${String(page)}`,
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
      api.listItems({
        search: deferredSearch,
        limit,
        offset,
        ...(runningLow ? { runningLow } : {}),
      }),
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
  }, [api, deferredSearch, runningLow]);

  useImperativeHandle(handleRef, () => ({ reload: items.reload, exportCsv }), [
    items.reload,
    exportCsv,
  ]);

  const data = items.data;
  const pageCount = data === undefined ? 1 : Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  const selected = roomForPanel
    ? (data?.rows.find((item) => item.id === selectedId) ?? data?.rows[0])
    : undefined;

  return (
    <Box>
      <Box
        sx={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 1.25,
          mb: { xs: 1, md: 0.5 },
        }}
      >
        <Box sx={{ flex: "1 1 auto", minWidth: 0, "&:empty": { display: "none" } }}>
          <PageSearch
            label="Search inventory"
            placeholder="Find a part by name, code or barcode"
            helpTarget="inventory-search"
            value={search}
            onChange={(next) => {
              setSearch(next);
              setPage(1);
            }}
          />
        </Box>
        {searchAside}
      </Box>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 1.25,
          minHeight: 48,
          width: selected === undefined ? "auto" : `calc(100% - ${String(PANEL_WIDTH)}px - 28px)`,
        }}
      >
        <Typography color="text.secondary" aria-live="polite">
          {data === undefined
            ? ""
            : `${data.total.toLocaleString("en-GB")} ${data.total === 1 ? "part" : "parts"}`}
        </Typography>
        <ToggleButton
          value="low"
          selected={runningLow}
          onChange={() => {
            setRunningLow((only) => !only);
            setPage(1);
          }}
          sx={{ borderRadius: "10px", color: "text.primary" }}
        >
          Running low
        </ToggleButton>
      </Box>

      {items.status === "error" && items.error !== undefined && (
        <ErrorState error={items.error} onRetry={items.reload} />
      )}

      {items.status === "loading" && data === undefined && <LoadingRows rows={8} />}

      {data !== undefined && data.rows.length === 0 && (
        <EmptyState
          title={
            search.length > 0
              ? "Nothing matched that search"
              : runningLow
                ? "Nothing is running low"
                : "There are no parts yet"
          }
          description={
            search.length > 0
              ? "Try part of a name, a code, or a barcode."
              : runningLow
                ? "Every part with a minimum has at least that many free."
                : "Add your first part, then add some stock to it."
          }
        />
      )}

      {data !== undefined && data.rows.length > 0 && (
        <Box sx={{ display: "flex", alignItems: "flex-start", gap: 3.5 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            {phone ? (
              <RowList label="Inventory">
                {data.rows.map((item) => (
                  <ItemCard key={item.id} item={item} showReservedForYou={showReservedForYou} />
                ))}
              </RowList>
            ) : (
              <TableContainer>
                <Table aria-label="Inventory" data-help-target="inventory-results">
                  <TableHead>
                    <TableRow>
                      <TableCell>Part</TableCell>
                      <TableCell>Where</TableCell>
                      <TableCell align="right">In stock</TableCell>
                      {showReservedForYou && (
                        <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                          Set aside for you
                        </TableCell>
                      )}
                      <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                        Free to take
                      </TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.rows.map((item) => (
                      <ItemRow
                        key={item.id}
                        item={item}
                        showReservedForYou={showReservedForYou}
                        selected={selected?.id === item.id}
                        onSelect={roomForPanel ? () => setSelectedId(item.id) : undefined}
                      />
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
            {pageCount > 1 && (
              <Box sx={{ display: "flex", justifyContent: "center", py: 2 }}>
                <Pagination
                  count={pageCount}
                  page={page}
                  onChange={(_, next) => setPage(next)}
                  siblingCount={phone ? 0 : 1}
                />
              </Box>
            )}
          </Box>
          {selected !== undefined && (
            <Box sx={{ flex: "none", width: PANEL_WIDTH, alignSelf: "stretch" }}>
              <ItemPanel item={selected} />
            </Box>
          )}
        </Box>
      )}
    </Box>
  );
}
