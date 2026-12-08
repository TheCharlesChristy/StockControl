import { Alert, Button } from "@mui/material";
import { useCallback, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";

/**
 * Says a place is being counted. It is a courtesy, not a lock: bookings carry
 * on, and a part booked after it was counted is simply counted again. A failure
 * to load it shows nothing, because a missing notice is not worth an error.
 */
export function UnderCountNotice({
  locationId,
}: {
  readonly locationId: string;
}): ReactElement | null {
  const api = useApi();
  const load = useCallback((signal: AbortSignal) => api.stocktakesUnderCount(signal), [api]);
  const counts = useResource(load);
  const here = counts.data?.find((count) => count.locationId === locationId);

  if (here === undefined) return null;

  return (
    <Alert
      severity="info"
      sx={{ mb: 2 }}
      action={
        <Button
          color="inherit"
          component={RouterLink}
          to={`/stocktakes/${here.stocktakeId}`}
          sx={{ minHeight: 44, whiteSpace: "nowrap" }}
        >
          Open {here.reference}
        </Button>
      }
    >
      {here.status === "Counting"
        ? `${here.reference} is counting this place. Booking stock carries on as normal; anything booked after it is counted will be counted again.`
        : `${here.reference} has been counted and is waiting for the office to review it.`}
    </Alert>
  );
}
