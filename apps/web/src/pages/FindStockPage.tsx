import MapOutlined from "@mui/icons-material/MapOutlined";
import { Box, IconButton } from "@mui/material";
import type { ReactElement } from "react";
import { Link as RouterLink, Navigate, useSearchParams } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";
import { InventoryTable } from "../components/InventoryTable";
import { usePageChrome } from "../layout/PageChrome";
import { colours } from "../theme";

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
  const phone = usePageChrome()?.compact === true;

  if (user === null) {
    return null;
  }

  if (user.role !== "Engineer") {
    return <Navigate to="/inventory" replace />;
  }

  return (
    <Box>
      <Box data-help-target="find-stock-table">
        <InventoryTable
          showReservedForYou
          initialSearch={params.get("search") ?? ""}
          searchControl="find.search"
          searchAside={
            phone ? (
              <IconButton
                component={RouterLink}
                to="/locations"
                aria-label="Show the map"
                sx={{
                  width: 52,
                  height: 52,
                  color: "primary.main",
                  border: `1px solid ${colours.blueEdge}`,
                }}
              >
                <MapOutlined />
              </IconButton>
            ) : undefined
          }
        />
      </Box>
    </Box>
  );
}
