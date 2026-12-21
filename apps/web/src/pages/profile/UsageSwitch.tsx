import { Alert, FormControlLabel, Stack, Switch, Typography } from "@mui/material";
import { useState, type ChangeEvent, type ReactElement } from "react";

import { useUsagePreference } from "../../usage/UsageProvider";

/**
 * The objection the law asks for, one press and free. It lives on the person's
 * account rather than in the browser, so it follows them to every phone and
 * computer they use and survives clearing site data.
 */
export function UsageSwitch(): ReactElement | null {
  const control = useUsagePreference();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  if (control === null || !control.preference.available) return null;

  const change = (event: ChangeEvent<HTMLInputElement>): void => {
    setSaving(true);
    setFailed(false);
    control
      .setEnabled(event.target.checked)
      .catch(() => setFailed(true))
      .finally(() => setSaving(false));
  };

  return (
    <Stack spacing={1} alignItems="flex-start">
      <Typography variant="body2" color="text.secondary">
        The app counts which screens and buttons are used, and how long everyday jobs take, so it
        can be made easier. It is not linked to your name, nothing you type is counted, and nobody,
        including your Admin, can see what you in particular did.
      </Typography>
      <FormControlLabel
        control={
          <Switch
            checked={control.preference.enabled}
            onChange={change}
            disabled={saving}
            slotProps={{ input: { "aria-label": "Count how I use the app" } }}
          />
        }
        label="Count how I use the app"
      />
      {failed && <Alert severity="error">That could not be saved. Please try again.</Alert>}
    </Stack>
  );
}
