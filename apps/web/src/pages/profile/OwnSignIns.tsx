import { Alert, Chip, Stack, Typography } from "@mui/material";
import type { ReactElement } from "react";

import { useApi, useResource } from "../../api/ApiContext";
import { formatDateTime } from "../../components/DataStates";

/**
 * What everybody is told about themselves: when and from what their account
 * was last used. It is the same record an Admin sees, and showing it here is
 * what makes it fair as well as useful, because it is how somebody notices a
 * sign-in that was not theirs.
 */
export function OwnSignIns(): ReactElement {
  const api = useApi();
  const resource = useResource((signal) => api.getOwnSignIns(signal));

  return (
    <Stack spacing={1} alignItems="flex-start" id="sign-ins" sx={{ scrollMarginTop: 92 }}>
      <Typography variant="h4" component="h3">
        Your recent sign-ins
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Your Admin can see when and from what device you sign in, and the changes you make in the
        app. It is kept to help keep accounts safe, and you can see the same record here. Not you?
        Change your password and tell your Admin.
      </Typography>
      {resource.status === "error" && (
        <Alert severity="error">Your recent sign-ins could not be loaded.</Alert>
      )}
      {resource.data?.rows.map((row) => (
        <Stack key={row.occurredAt} direction="row" spacing={1} alignItems="center">
          <Typography variant="body2">
            {formatDateTime(row.occurredAt)}, {row.deviceLabel}
          </Typography>
          {row.thisDevice && <Chip size="small" color="success" label="This device" />}
        </Stack>
      ))}
    </Stack>
  );
}
