import AddRounded from "@mui/icons-material/AddRounded";
import MoreHorizRounded from "@mui/icons-material/MoreHorizRounded";
import { Alert, Box, Button, Menu, MenuItem, Stack } from "@mui/material";
import type { ItemDetailView } from "@stockcontrol/contracts";
import { useRef, useState, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";
import { useCapability } from "../auth/useCapability";
import { CreateItemDialog } from "../components/CreateItemDialog";
import { LoadingRows, PageHeader } from "../components/DataStates";
import { InventoryTable, type InventoryTableHandle } from "../components/InventoryTable";

export function InventoryPage(): ReactElement {
  const { user } = useAuth();
  const canManageCatalogue = useCapability("manageCatalogue");
  const canManageStock = useCapability("manageStock");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<ItemDetailView | null>(null);
  const table = useRef<InventoryTableHandle>(null);
  const [exportFailed, setExportFailed] = useState(false);
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);

  if (user === null) {
    return <LoadingRows />;
  }

  return (
    <Box>
      <PageHeader
        eyebrow="Inventory"
        title="What you have, and where"
        description="Search to find any item and see where it is."
        actions={
          <Stack
            direction="row"
            spacing={1.5}
            useFlexGap
            flexWrap="wrap"
            data-help-target="inventory-actions"
          >
            {/*
             * Import and export are occasional jobs, so they share one menu
             * and leave "New item" as the only button competing for attention.
             */}
            <Button
              variant="outlined"
              data-help-target="inventory-more"
              startIcon={<MoreHorizRounded />}
              aria-haspopup="menu"
              aria-expanded={moreAnchor !== null}
              onClick={(event) => setMoreAnchor(event.currentTarget)}
            >
              More
            </Button>
            <Menu
              anchorEl={moreAnchor}
              open={moreAnchor !== null}
              onClose={() => setMoreAnchor(null)}
            >
              <MenuItem
                data-help-target="inventory-export"
                onClick={() => {
                  setMoreAnchor(null);
                  setExportFailed(false);
                  /* A menu entry that does nothing is read as one that worked. */
                  void table.current?.exportCsv().catch(() => {
                    setExportFailed(true);
                  });
                }}
              >
                Download as a spreadsheet (CSV)
              </MenuItem>
              {canManageCatalogue && canManageStock && (
                <MenuItem
                  component={RouterLink}
                  to="/inventory/import"
                  data-help-target="inventory-import"
                  onClick={() => setMoreAnchor(null)}
                >
                  Import items from a spreadsheet
                </MenuItem>
              )}
            </Menu>
            {canManageCatalogue && (
              <Button
                variant="contained"
                data-help-target="inventory-new-item"
                startIcon={<AddRounded />}
                onClick={() => setCreating(true)}
              >
                New item
              </Button>
            )}
          </Stack>
        }
      />

      {exportFailed && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setExportFailed(false)}>
          The export could not be made. Check your signal and try again.
        </Alert>
      )}

      {created !== null && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setCreated(null)}>
          {created.reference} — {created.name} was created.
          <Stack direction="row" spacing={1}>
            {canManageStock && (
              <Button component={RouterLink} to={`/inventory/${created.id}?receive=1`}>
                Add stock
              </Button>
            )}
            <Button component={RouterLink} to={`/inventory/${created.id}`}>
              View item
            </Button>
          </Stack>
        </Alert>
      )}

      <InventoryTable handleRef={table} />

      {creating && (
        <CreateItemDialog
          onClose={() => setCreating(false)}
          onCreated={(item) => {
            setCreated(item);
            setCreating(false);
            table.current?.reload();
          }}
        />
      )}
    </Box>
  );
}
