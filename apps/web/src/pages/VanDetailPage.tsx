import { Alert, Box, Button, Chip, Snackbar, Typography } from "@mui/material";
import { useCallback, useState, type ReactElement } from "react";
import { useParams } from "react-router-dom";

import { useApi, useResource } from "../api/ApiContext";
import { useReloadWhenSent } from "../offline/OfflineContext";
import { asApiError } from "../api/as-api-error";
import { useAuth } from "../auth/AuthContext";
import { useCapability } from "../auth/useCapability";
import {
  EmptyState,
  ErrorState,
  formatDate,
  LoadingRows,
  PageHeader,
} from "../components/DataStates";
import { ShelfLabel } from "../components/ShelfLabel";
import { BackLink } from "../layout/PageChrome";
import { UnderCountNotice } from "./stocktake/UnderCountNotice";
import { VanDriversDialog } from "./vans/VanDriversDialog";
import { VanLevelsDialog } from "./vans/VanLevelsDialog";
import { VanLines } from "./vans/VanLinesTable";
import { VanRestockDialog } from "./vans/VanRestockDialog";

type Dialogs = "drivers" | "levels" | "restock" | null;

export function VanDetailPage(): ReactElement {
  const { vanId = "" } = useParams();
  const api = useApi();
  const { user } = useAuth();
  const canManage = useCapability("manageStock");
  const load = useCallback((signal: AbortSignal) => api.getVan(vanId, signal), [api, vanId]);
  const resource = useResource(load);
  useReloadWhenSent(resource.reload);
  const van = resource.data;
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const closeAndReload = (message?: string): void => {
    setDialog(null);
    if (message !== undefined) setNotice(message);
    resource.reload();
  };

  const toggleActive = (): void => {
    if (van === undefined) return;
    setProblem(null);
    void api
      .updateVan(van.id, { isActive: !van.isActive })
      .then(() => resource.reload())
      .catch((caught: unknown) => setProblem(asApiError(caught).message));
  };

  if (van === undefined) {
    return resource.status === "error" && resource.error !== undefined ? (
      <ErrorState error={resource.error} onRetry={resource.reload} />
    ) : (
      <LoadingRows rows={4} label="Loading the van" />
    );
  }

  const drives = user !== null && van.drivers.some((driver) => driver.userId === user.id);
  const canRestock = (drives || canManage) && van.belowLevelCount > 0 && van.isActive;

  return (
    <Box>
      <BackLink to="/vans" label={canManage ? "Vans" : "My van"} />
      <PageHeader
        title={van.name}
        detail={
          <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
            <ShelfLabel code={van.code} />
            <span>
              {[
                van.drivers.length === 0
                  ? "Nobody drives this van yet"
                  : `Driven by ${van.drivers.map((driver) => driver.displayName).join(" and ")}`,
                van.belowLevelCount > 0
                  ? `short of ${String(van.belowLevelCount)} ${van.belowLevelCount === 1 ? "part" : "parts"}`
                  : "nothing is short",
                van.lastTopUpAt === null
                  ? "never topped up"
                  : `topped up ${formatDate(van.lastTopUpAt)}`,
              ].join(", ")}
            </span>
            {!van.isActive && <Chip size="small" label="Retired" />}
          </Box>
        }
        actions={
          canManage || canRestock ? (
            <>
              {canManage && (
                <>
                  <Button variant="outlined" onClick={() => setDialog("drivers")}>
                    Drivers
                  </Button>
                  <Button variant="outlined" onClick={() => setDialog("levels")}>
                    Usual levels
                  </Button>
                </>
              )}
              {canRestock && (
                <Button variant="contained" onClick={() => setDialog("restock")}>
                  Ask for it to be topped up
                </Button>
              )}
            </>
          ) : undefined
        }
      />

      <UnderCountNotice locationId={van.id} />

      {problem !== null && (
        <Alert severity="error" role="alert" sx={{ mb: 2 }} onClose={() => setProblem(null)}>
          {problem}
        </Alert>
      )}

      {van.lines.length === 0 ? (
        <EmptyState
          title="Nothing in this van yet"
          description={
            canManage
              ? "Set the usual levels so engineers can ask for a top-up, then move stock in from a store with a transfer."
              : "Once the office has set the usual levels and moved stock in, it shows here."
          }
          action={
            canManage ? (
              <Button variant="contained" onClick={() => setDialog("levels")}>
                Set usual levels
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Box sx={{ maxWidth: 760 }}>
          <VanLines lines={van.lines} label="Parts in this van" />
        </Box>
      )}

      {canManage && (
        <Box sx={{ mt: 3 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            To put stock in the van, use a transfer from the part's page, or approve a restock
            request.
          </Typography>
          <Button color={van.isActive ? "warning" : "primary"} onClick={toggleActive}>
            {van.isActive ? "Retire this van" : "Bring this van back"}
          </Button>
        </Box>
      )}

      {dialog === "restock" && (
        <VanRestockDialog
          van={van}
          onClose={() => setDialog(null)}
          onSent={() =>
            closeAndReload("Sent to the office. They will decide it in Stock requests.")
          }
        />
      )}
      {dialog === "drivers" && (
        <VanDriversDialog
          van={van}
          onClose={() => setDialog(null)}
          onSaved={() => closeAndReload("Drivers saved.")}
        />
      )}
      {dialog === "levels" && (
        <VanLevelsDialog
          van={van}
          onClose={() => setDialog(null)}
          onSaved={() => closeAndReload("Usual levels saved.")}
        />
      )}
      <Snackbar
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        open={notice !== null}
        autoHideDuration={6000}
        onClose={() => setNotice(null)}
        message={notice ?? ""}
      />
    </Box>
  );
}
