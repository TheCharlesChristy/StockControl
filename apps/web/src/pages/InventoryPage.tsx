import AddRounded from "@mui/icons-material/AddRounded";
import MoreHorizRounded from "@mui/icons-material/MoreHorizRounded";
import { Alert, Box, Button, IconButton, Menu, MenuItem, Stack } from "@mui/material";
import type { ItemDetailView } from "@stockcontrol/contracts";
import { useRef, useState, type MouseEvent, type ReactElement } from "react";
import { Link as RouterLink, useSearchParams } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";
import { useCapability } from "../auth/useCapability";
import { CreateItemDialog } from "../components/CreateItemDialog";
import { LoadingRows } from "../components/DataStates";
import { InventoryTable, type InventoryTableHandle } from "../components/InventoryTable";
import { PageActions, PageMenuSlot } from "../layout/PageChrome";
import { usePhone } from "../components/usePhone";

export function InventoryPage(): ReactElement {
  const { user, features } = useAuth();
  const canManageCatalogue = useCapability("manageCatalogue");
  const canManageStock = useCapability("manageStock");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<ItemDetailView | null>(null);
  const [params] = useSearchParams();
  const table = useRef<InventoryTableHandle>(null);
  const [exportFailed, setExportFailed] = useState(false);
  const phone = usePhone();
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);

  if (user === null) {
    return <LoadingRows />;
  }

  /*
   * Import and export are occasional jobs, so they share one menu and leave
   * the page's buttons to the work people come here for.
   */
  const moreProps = {
    "data-help-target": "inventory-more",
    "aria-haspopup": "menu",
    "aria-expanded": moreAnchor !== null,
    onClick: (event: MouseEvent<HTMLElement>): void => setMoreAnchor(event.currentTarget),
  } as const;
  const moreButton = phone ? (
    <IconButton aria-label="More" {...moreProps}>
      <MoreHorizRounded />
    </IconButton>
  ) : (
    <Button variant="outlined" {...moreProps}>
      More
    </Button>
  );

  return (
    <Box>
      {phone && <PageMenuSlot>{moreButton}</PageMenuSlot>}
      <PageActions>
        {!phone && moreButton}
        {canManageCatalogue && (
          <Button
            variant={features.stockCapture && canManageStock ? "outlined" : "contained"}
            data-help-target="inventory-new-item"
            startIcon={<AddRounded />}
            onClick={() => setCreating(true)}
          >
            New part
          </Button>
        )}
      </PageActions>
      <Menu anchorEl={moreAnchor} open={moreAnchor !== null} onClose={() => setMoreAnchor(null)}>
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

      <InventoryTable handleRef={table} initialSearch={params.get("search") ?? ""} />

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
