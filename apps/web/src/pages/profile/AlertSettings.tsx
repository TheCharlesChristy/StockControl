import { Alert, FormControlLabel, Stack, Switch, Typography } from "@mui/material";
import type { AlertKind } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";

import { useApi, useResource } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";

/**
 * One switch per alert this person can receive. A switch only changes what is
 * written from now on; alerts already in the bell stay until they age out.
 */
export function AlertSettings(): ReactElement {
  const api = useApi();
  const load = useCallback((signal: AbortSignal) => api.getAlertPreferences(signal), [api]);
  const resource = useResource(load);
  const [saved, setSaved] = useState<Readonly<Record<string, boolean>>>({});
  const [error, setError] = useState<string | null>(null);
  const [busyKind, setBusyKind] = useState<AlertKind | null>(null);

  const change = (kind: AlertKind, enabled: boolean): void => {
    setError(null);
    setBusyKind(kind);
    setSaved((current) => ({ ...current, [kind]: enabled }));

    void api
      .setAlertPreference(kind, enabled)
      .catch((caught: unknown) => {
        setSaved((current) => ({ ...current, [kind]: !enabled }));
        setError(asApiError(caught).message);
      })
      .finally(() => setBusyKind(null));
  };

  return (
    <Stack spacing={1} alignItems="flex-start" id="alerts" sx={{ scrollMarginTop: 92 }}>
      <Typography variant="h4" component="h3">
        Alerts
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Choose what the bell tells you about. Alerts stay inside StockControl: nothing is emailed or
        sent to your phone.
      </Typography>
      {resource.status === "error" && (
        <Alert severity="error">Your alert settings could not be loaded.</Alert>
      )}
      {error !== null && (
        <Alert severity="error" role="alert">
          {error}
        </Alert>
      )}
      {(resource.data?.preferences ?? []).map((preference) => (
        <FormControlLabel
          key={preference.kind}
          control={
            <Switch
              checked={saved[preference.kind] ?? preference.enabled}
              disabled={busyKind === preference.kind}
              onChange={(event) => change(preference.kind, event.target.checked)}
            />
          }
          label={
            <Stack>
              <Typography>{preference.label}</Typography>
              <Typography variant="body2" color="text.secondary">
                {preference.description}
              </Typography>
            </Stack>
          }
          sx={{ alignItems: "flex-start", ml: 0 }}
        />
      ))}
    </Stack>
  );
}
