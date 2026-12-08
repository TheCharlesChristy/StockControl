import AddRounded from "@mui/icons-material/AddRounded";
import {
  Box,
  Button,
  Chip,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { useCallback, useState, type ReactElement } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { EmptyState, ErrorState, LoadingRows } from "../../components/DataStates";
import { PhoneList, PhoneListItem } from "../../components/PhoneList";
import { usePhone } from "../../components/usePhone";
import { SupplierDialog } from "./SupplierDialog";

export function SuppliersTab(): ReactElement {
  const api = useApi();
  const phone = usePhone();
  const navigate = useNavigate();
  const load = useCallback((signal: AbortSignal) => api.listSuppliers(signal), [api]);
  const suppliers = useResource(load);
  const [creating, setCreating] = useState(false);
  const list = suppliers.data ?? [];

  const add = (
    <Button variant="contained" startIcon={<AddRounded />} onClick={() => setCreating(true)}>
      New supplier
    </Button>
  );

  return (
    <Stack spacing={2}>
      {list.length > 0 && <Box>{add}</Box>}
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
      {list.length > 0 &&
        (phone ? (
          <Paper variant="outlined">
            <PhoneList label="Suppliers">
              {list.map((supplier) => (
                <PhoneListItem key={supplier.id}>
                  <Box
                    component={RouterLink}
                    to={`/purchasing/suppliers/${supplier.id}`}
                    sx={{ display: "block", p: 1.75, color: "inherit", textDecoration: "none" }}
                  >
                    <Typography sx={{ fontWeight: 800 }}>{supplier.name}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {supplier.itemCount} {supplier.itemCount === 1 ? "part" : "parts"}
                      {supplier.openOrderCount > 0 &&
                        ` · ${String(supplier.openOrderCount)} on order`}
                      {!supplier.isActive && " · archived"}
                    </Typography>
                  </Box>
                </PhoneListItem>
              ))}
            </PhoneList>
          </Paper>
        ) : (
          <TableContainer component={Paper} variant="outlined">
            <Table aria-label="Suppliers">
              <TableHead>
                <TableRow>
                  <TableCell>Supplier</TableCell>
                  <TableCell>Contact</TableCell>
                  <TableCell align="right">Parts</TableCell>
                  <TableCell align="right">Orders on their way</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {list.map((supplier) => (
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
