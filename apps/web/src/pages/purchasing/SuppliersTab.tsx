import AddRounded from "@mui/icons-material/AddRounded";
import {
  Box,
  Button,
  Chip,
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
import type { SupplierView } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { EmptyState, ErrorState, LoadingRows } from "../../components/DataStates";
import {
  matchesSearch,
  SortHeader,
  SortSelect,
  useSort,
  type SortOption,
} from "../../components/ListControls";
import { PhoneList, PhoneListItem } from "../../components/PhoneList";
import { usePhone } from "../../components/usePhone";
import { SupplierDialog } from "./SupplierDialog";
import { PageActions, PageSearch } from "../../layout/PageChrome";

type Filter = "active" | "archived" | "all";

const sortOptions: readonly SortOption<SupplierView>[] = [
  { key: "name", label: "Supplier", value: (supplier) => supplier.name },
  { key: "parts", label: "Parts", value: (supplier) => supplier.itemCount },
  { key: "orders", label: "Orders on their way", value: (supplier) => supplier.openOrderCount },
];

export function SuppliersTab(): ReactElement {
  const api = useApi();
  const phone = usePhone();
  const navigate = useNavigate();
  const load = useCallback((signal: AbortSignal) => api.listSuppliers(signal), [api]);
  const suppliers = useResource(load, { rememberAs: "purchasing:suppliers" });
  const [creating, setCreating] = useState(false);
  const list = suppliers.data ?? [];
  const [filter, setFilter] = useState<Filter>("active");
  const [search, setSearch] = useState("");
  const sort = useSort(sortOptions, "name");
  const shown = sort.apply(
    list.filter(
      (supplier) =>
        (filter === "all" || supplier.isActive === (filter === "active")) &&
        matchesSearch(search, [
          supplier.name,
          supplier.contactName,
          supplier.phone,
          supplier.email,
        ]),
    ),
  );
  const searching = search.trim() !== "";

  const add = (
    <Button variant="contained" startIcon={<AddRounded />} onClick={() => setCreating(true)}>
      New supplier
    </Button>
  );

  return (
    <Stack spacing={2}>
      {list.length > 0 && (
        <>
          <PageActions>{add}</PageActions>
          <Stack
            direction={{ xs: "column", md: "row" }}
            spacing={2}
            alignItems={{ xs: "stretch", md: "center" }}
            useFlexGap
          >
            <PageSearch
              label="Search suppliers"
              placeholder="Name, contact, phone or email"
              value={search}
              onChange={setSearch}
            />
            <ToggleButtonGroup
              exclusive
              size="small"
              value={filter}
              onChange={(_event, next: Filter | null) => {
                if (next !== null) setFilter(next);
              }}
              aria-label="Which suppliers to show"
            >
              <ToggleButton value="active">Active</ToggleButton>
              <ToggleButton value="archived">Archived</ToggleButton>
              <ToggleButton value="all">All</ToggleButton>
            </ToggleButtonGroup>
            {phone && <SortSelect sort={sort} />}
          </Stack>
        </>
      )}
      {suppliers.status === "loading" && suppliers.data === undefined && (
        <LoadingRows rows={4} label="Loading suppliers" />
      )}
      {suppliers.status === "error" && suppliers.error !== undefined && (
        <ErrorState error={suppliers.error} onRetry={suppliers.reload} />
      )}
      {suppliers.status === "ready" && list.length === 0 && (
        <EmptyState
          title="No suppliers yet"
          description="Add who you buy from, then the parts they sell with the pack size and a typical price. That is what lets a low-stock list turn into orders."
          action={add}
        />
      )}
      {list.length > 0 && shown.length === 0 && (
        <EmptyState
          title={
            searching
              ? "No suppliers matched that search"
              : filter === "archived"
                ? "No archived suppliers"
                : "No active suppliers"
          }
          description={
            searching
              ? "Try fewer words, or look under All."
              : "Look under All to see every supplier."
          }
          action={
            searching ? <Button onClick={() => setSearch("")}>Clear search</Button> : undefined
          }
        />
      )}
      {shown.length > 0 &&
        (phone ? (
          <Box>
            <PhoneList label="Suppliers">
              {shown.map((supplier) => (
                <PhoneListItem key={supplier.id}>
                  <Box
                    component={RouterLink}
                    to={`/purchasing/suppliers/${supplier.id}`}
                    sx={{
                      display: "block",
                      px: 2,
                      py: 1.5,
                      color: "inherit",
                      textDecoration: "none",
                    }}
                  >
                    <Typography sx={{ fontWeight: 800 }}>{supplier.name}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {supplier.itemCount} {supplier.itemCount === 1 ? "part" : "parts"}
                      {supplier.openOrderCount > 0 &&
                        ` · ${String(supplier.openOrderCount)} open ${supplier.openOrderCount === 1 ? "order" : "orders"}`}
                      {!supplier.isActive && " · archived"}
                    </Typography>
                  </Box>
                </PhoneListItem>
              ))}
            </PhoneList>
          </Box>
        ) : (
          <TableContainer>
            <Table aria-label="Suppliers">
              <TableHead>
                <TableRow>
                  <SortHeader sort={sort} column="name">
                    Supplier
                  </SortHeader>
                  <TableCell>Contact</TableCell>
                  <SortHeader sort={sort} column="parts" align="right">
                    Parts
                  </SortHeader>
                  <SortHeader sort={sort} column="orders" align="right">
                    Orders on their way
                  </SortHeader>
                </TableRow>
              </TableHead>
              <TableBody>
                {shown.map((supplier) => (
                  <TableRow key={supplier.id} hover>
                    <TableCell>
                      <Typography
                        component={RouterLink}
                        to={`/purchasing/suppliers/${supplier.id}`}
                        sx={{ fontWeight: 800, color: "primary.main", textDecoration: "none" }}
                      >
                        {supplier.name}
                      </Typography>
                      {!supplier.isActive && <Chip size="small" label="Archived" sx={{ ml: 1 }} />}
                    </TableCell>
                    <TableCell>
                      {[supplier.contactName, supplier.phone, supplier.email]
                        .filter((value) => value !== null)
                        .join(" · ") || "–"}
                    </TableCell>
                    <TableCell align="right">{supplier.itemCount}</TableCell>
                    <TableCell align="right">{supplier.openOrderCount || "–"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ))}

      {creating && (
        <SupplierDialog
          onClose={() => setCreating(false)}
          onSaved={(supplier) => {
            setCreating(false);
            void navigate(`/purchasing/suppliers/${supplier.id}`);
          }}
        />
      )}
    </Stack>
  );
}
