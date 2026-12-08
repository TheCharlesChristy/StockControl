import AddAPhotoRounded from "@mui/icons-material/AddAPhotoRounded";
import AddRounded from "@mui/icons-material/AddRounded";
import FileDownloadRounded from "@mui/icons-material/FileDownloadRounded";
import UploadFileRounded from "@mui/icons-material/UploadFileRounded";
import { Alert, Box, Button, Stack } from "@mui/material";
import type { ItemDetailView } from "@stockcontrol/contracts";
import { useRef, useState, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";
import { useCapability } from "../auth/useCapability";
import { CreateItemDialog } from "../components/CreateItemDialog";
import { LoadingRows, PageHeader } from "../components/DataStates";
import { InventoryTable, type InventoryTableHandle } from "../components/InventoryTable";

export function InventoryPage(): ReactElement {
  const { user, features } = useAuth();
  const canManageCatalogue = useCapability("manageCatalogue");
  const canManageStock = useCapability("manageStock");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<ItemDetailView | null>(null);
  const table = useRef<InventoryTableHandle>(null);
  const [exportFailed, setExportFailed] = useState(false);

  if (user === null) {
    return <LoadingRows />;
  }

  return (
    <Box>
      <PageHeader
        eyebrow="Inventory"
        title="What you have, and where"
        description="Search by item code, name, barcode or part number. Expand a row to see the per-location breakdown. Available is what is free to take: it counts stores only, never stock already dropped at a job site."
        actions={
          <Stack
            direction="row"
            spacing={1.5}
            useFlexGap
            flexWrap="wrap"
            data-help-target="inventory-actions"
          >
            {features.stockCapture && canManageStock && (
              <Button
                component={RouterLink}
                to="/stock-capture"
                variant="outlined"
                startIcon={<AddAPhotoRounded />}
              >
                Goods in
              </Button>
            )}
            <Button
              variant="outlined"
              data-help-target="inventory-export"
              aria-label="Export CSV"
              startIcon={<FileDownloadRounded />}
              onClick={() => {
                setExportFailed(false);
                /* A button that does nothing is read as a button that worked. */
                void table.current?.exportCsv().catch(() => {
                  setExportFailed(true);
                });
              }}
              /*
               * Three labelled buttons wrap to a second row on a phone. The
               * export is the least used, so it shrinks to its icon there.
               */
              sx={{
                minWidth: 44,
                px: { xs: 1.25, sm: 2 },
                "& .MuiButton-startIcon": { mr: { xs: 0, sm: 1 }, ml: { xs: 0, sm: -0.5 } },
              }}
            >
              <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>
                Export CSV
              </Box>
            </Button>
            {canManageCatalogue && canManageStock && (
              <Button
                component={RouterLink}
                to="/inventory/import"
                variant="outlined"
                data-help-target="inventory-import"
                aria-label="Import items"
                startIcon={<UploadFileRounded />}
                /* Icon-only on a phone for the same reason as the export button. */
                sx={{
                  minWidth: 44,
                  px: { xs: 1.25, sm: 2 },
                  "& .MuiButton-startIcon": { mr: { xs: 0, sm: 1 }, ml: { xs: 0, sm: -0.5 } },
                }}
              >
                <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>
                  Import
                </Box>
              </Button>
            )}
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
                Receive stock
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
