import { Box } from "@mui/material";
import type { ReactElement } from "react";
import { Navigate, useSearchParams } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";
import { PageHeader } from "../components/DataStates";
import { InventoryTable } from "../components/InventoryTable";

/**
 * The Engineer's stock search. It used to be the first thing on their Home
 * page, which pushed their jobs six screens down; it now has a place of its
 * own, one tap from anywhere.
 *
 * Office and Admin have the full catalogue at /inventory, so an old link to
 * this address sends them there.
 */
export function FindStockPage(): ReactElement | null {
  const { user } = useAuth();
  const [params] = useSearchParams();

  if (user === null) {
    return null;
  }

  if (user.role !== "Engineer") {
    return <Navigate to="/inventory" replace />;
  }

  return (
    <Box>
      <PageHeader
        eyebrow="Stock"
        title="Find stock"
        description="Search by name, code, barcode or part number. Free to take is what is in stores and not set aside for a job."
      />
      <Box data-help-target="find-stock-table">
        <InventoryTable
          showReservedForYou
          initialSearch={params.get("search") ?? ""}
          searchControl="find.search"
        />
      </Box>
    </Box>
  );
}
