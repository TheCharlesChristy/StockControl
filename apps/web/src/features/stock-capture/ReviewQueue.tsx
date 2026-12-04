import PhotoCameraRounded from "@mui/icons-material/PhotoCameraRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  Link,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type {
  ConfidenceBand,
  LocationView,
  RecognitionQueueRowView,
  RecognitionSessionStatus,
  StockCaptureBatchView,
} from "@stockcontrol/contracts";
import { useState, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

const workingLabels: Readonly<Partial<Record<RecognitionSessionStatus, string>>> = {
  AwaitingUpload: "Sending photos",
  Queued: "Waiting its turn",
  ProcessingBarcode: "Checking barcodes",
  ProcessingImages: "Reading photos",
  Enriching: "Checking matches",
  Fusing: "Preparing suggestions",
};

const workingStatuses: ReadonlySet<RecognitionSessionStatus> = new Set(
  Object.keys(workingLabels) as RecognitionSessionStatus[],
);

const stuckStatuses: ReadonlySet<RecognitionSessionStatus> = new Set(["Failed", "Expired"]);

/* A band only helps if the reader knows what it is claiming. */
const confidenceLabels: Readonly<Record<ConfidenceBand, string>> = {
  Strong: "Strong match",
  Possible: "Possible match, check it",
  Weak: "A long shot, check it carefully",
};

/**
 * How long ago, in the words somebody would use out loud. Which item is stuck
 * is the question this page exists to answer, and a timestamp makes the reader
 * do the arithmetic themselves.
 */
export const howLongAgo = (iso: string, now: number = Date.now()): string => {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);

  if (minutes < 1) return "just now";
  if (minutes === 1) return "1 minute ago";
  if (minutes < 60) return `${String(minutes)} minutes ago`;

  const hours = Math.floor(minutes / 60);
  if (hours === 1) return "1 hour ago";
  if (hours < 24) return `${String(hours)} hours ago`;

  const days = Math.floor(hours / 24);
  return days === 1 ? "yesterday" : `${String(days)} days ago`;
};

const photoCountLabel = (count: number): string =>
  count === 1 ? "1 photo" : `${String(count)} photos`;

/*
 * Said in words because the reader is choosing between items that look alike
 * in a list, and "Failed" would not tell them whether photographing it again
 * is worth the trouble.
 */
const stuckReason = (session: RecognitionQueueRowView): string => {
  if (session.status === "Expired") {
    return "It waited too long and its photos were cleared away.";
  }
  switch (session.failureCode) {
    case "capture.upload_invalid":
      return "The photos could not be read. A closer, better lit shot usually works.";
    case "capture.recognition_unavailable":
      return "No usable photo reached StockControl.";
    default:
      return "StockControl could not work out what this is.";
  }
};

interface RowContent {
  readonly title: string;
  readonly detail: string;
}

const contentFor = (session: RecognitionQueueRowView): RowContent => {
  const when = `Photographed ${howLongAgo(session.createdAt)}`;

  if (session.status === "ReviewReady") {
    if (session.bestGuess !== null) {
      const { name, confidence, inCatalogue } = session.bestGuess;
      const how = confidence === null ? "Suggested" : confidenceLabels[confidence];
      return {
        title: name,
        detail: `${how}, ${inCatalogue ? "already in your catalogue" : "not in your catalogue yet"}. ${when}.`,
      };
    }
    return {
      title: "Nothing recognised",
      detail: `${session.problem ?? "Nothing matched."} You can still type it in. ${when}.`,
    };
  }

  if (stuckStatuses.has(session.status)) {
    return {
      title: session.status === "Expired" ? "Expired" : "Not recognised",
      detail: `${stuckReason(session)} ${when}.`,
    };
  }

  return {
    title: `${workingLabels[session.status] ?? "Working on it"}…`,
    detail: `${when}. It carries on if you leave this page.`,
  };
};

interface QueueRowProps {
  readonly session: RecognitionQueueRowView;
  readonly primary: boolean;
  readonly onOpen: (() => void) | undefined;
  readonly onPhotographAgain: (() => void) | undefined;
  readonly onRemove: () => void;
}

/*
 * The photo is fetched separately from the row and can be gone by the time it
 * is asked for (cleared on a cancel, or the store unreachable). A row that
 * says what an item is should not turn into a broken-image icon over it.
 */
function Thumbnail({ session }: { readonly session: RecognitionQueueRowView }): ReactElement {
  const [failed, setFailed] = useState(false);

  return (
    <Box sx={{ position: "relative", flex: "none" }}>
      <Box
        sx={{
          width: 56,
          height: 56,
          borderRadius: 1.5,
          overflow: "hidden",
          bgcolor: "action.hover",
          display: "grid",
          placeItems: "center",
        }}
      >
        {session.thumbnailUrl === null || failed ? (
          <PhotoCameraRounded color="disabled" />
        ) : (
          <img
            src={session.thumbnailUrl}
            alt="First photo of this item"
            loading="lazy"
            onError={() => setFailed(true)}
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        )}
      </Box>
      <Chip
        size="small"
        label={String(session.photoCount)}
        aria-label={photoCountLabel(session.photoCount)}
        sx={{
          position: "absolute",
          right: -8,
          bottom: -8,
          height: 20,
          bgcolor: "grey.900",
          color: "common.white",
          "& .MuiChip-label": { px: 0.75, fontSize: "0.7rem", fontWeight: 700 },
        }}
      />
    </Box>
  );
}

function QueueRow({
  session,
  primary,
  onOpen,
  onPhotographAgain,
  onRemove,
}: QueueRowProps): ReactElement {
  const { title, detail } = contentFor(session);

  return (
    <Paper
      variant="outlined"
      sx={{ p: 1.5, ...(primary ? { borderColor: "primary.main", bgcolor: "action.hover" } : {}) }}
    >
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1.5}
        alignItems={{ xs: "stretch", sm: "center" }}
      >
        <Stack direction="row" spacing={1.75} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
          <Thumbnail session={session} />
          <Stack sx={{ minWidth: 0 }}>
            <Typography sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>{title}</Typography>
            <Typography variant="body2" color="text.secondary">
              {detail}
            </Typography>
          </Stack>
        </Stack>

        <Stack direction="row" spacing={1}>
          {onOpen !== undefined && (
            <Button variant="contained" size="small" onClick={onOpen}>
              Review
            </Button>
          )}
          {onPhotographAgain !== undefined && (
            <Button variant="outlined" size="small" onClick={onPhotographAgain}>
              Photograph again
            </Button>
          )}
          <Button size="small" color="inherit" onClick={onRemove}>
            Remove
          </Button>
        </Stack>
      </Stack>
    </Paper>
  );
}

interface QueueGroupProps {
  readonly title: string;
  readonly explanation: string;
  readonly children: ReactElement[];
}

function QueueGroup({ title, explanation, children }: QueueGroupProps): ReactElement {
  return (
    <Stack spacing={1.25} component="section" aria-label={title}>
      <Stack spacing={0.25}>
        <Typography variant="h4" component="h2">
          {title} · {children.length}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {explanation}
        </Typography>
      </Stack>
      {children}
    </Stack>
  );
}

interface ReviewQueueProps {
  readonly batch: StockCaptureBatchView;
  readonly locations: readonly LocationView[];
  readonly defaultLocationId: string;
  readonly notice: string | null;
  readonly error: string | null;
  readonly onDefaultLocationChange: (locationId: string) => void;
  readonly onDismissNotice: () => void;
  readonly onScan: () => void;
  readonly onOpenSession: (session: RecognitionQueueRowView) => void;
  readonly onPhotographAgain: (session: RecognitionQueueRowView) => void;
  readonly onRemoveSession: (session: RecognitionQueueRowView) => void;
}

/**
 * The queue, sorted by what it wants from you.
 *
 * Photographing an item starts at the scan button, on every screen, so this
 * page has no button for it while anything is queued. What is left is the part
 * only this page can do: seeing what is still being read, what is waiting to
 * be checked and what got stuck, and acting on any of it without opening each
 * one to find out.
 *
 * Grouped by required action rather than by status, because "Enriching" and
 * "Fusing" are the same fact to the person reading them — it is not ready yet
 * — while "Ready to review" is the only row that wants them now.
 *
 * There is no "finish this delivery". It only changed a status on the server,
 * blocked itself while anything was queued, and left a person wondering what
 * pressing it had done. Items stay until they are reviewed or removed, and
 * what has been booked in is in Transactions, which is where stock history
 * lives everywhere else.
 */
export function ReviewQueue({
  batch,
  locations,
  defaultLocationId,
  notice,
  error,
  onDefaultLocationChange,
  onDismissNotice,
  onScan,
  onOpenSession,
  onPhotographAgain,
  onRemoveSession,
}: ReviewQueueProps): ReactElement {
  const ready = batch.sessions.filter((session) => session.status === "ReviewReady");
  const working = batch.sessions.filter((session) => workingStatuses.has(session.status));
  const stuck = batch.sessions.filter((session) => stuckStatuses.has(session.status));
  const stores = locations.filter((location) => location.kind === "Store" && location.isActive);
  const nothingQueued = ready.length + working.length + stuck.length === 0;

  return (
    <Stack spacing={3}>
      {notice !== null && (
        <Alert severity="info" onClose={onDismissNotice}>
          {notice}
        </Alert>
      )}
      {error !== null && (
        <Alert severity="error" role="alert">
          {error}
        </Alert>
      )}

      {nothingQueued && (
        <Paper variant="outlined" sx={{ p: 3, textAlign: "center" }}>
          <Stack spacing={1.5} alignItems="center">
            <Typography sx={{ fontWeight: 700 }}>Nothing is waiting</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 460 }}>
              Photograph an item StockControl does not recognise and it appears here while it is
              read. Anything with a barcode it knows goes straight to the item, without coming
              through this queue at all.
            </Typography>
            <Button variant="contained" startIcon={<PhotoCameraRounded />} onClick={onScan}>
              Photograph an item
            </Button>
            <Typography variant="body2" color="text.secondary">
              Want to ask about your stock instead? Try the{" "}
              <Link component={RouterLink} to="/assistant">
                Assistant
              </Link>
              .
            </Typography>
          </Stack>
        </Paper>
      )}

      {!nothingQueued && (
        <TextField
          select
          size="small"
          label="Receiving into"
          value={defaultLocationId}
          helperText="Fills in the store for each item. You can change it per item."
          sx={{ maxWidth: 360 }}
          onChange={(event) => onDefaultLocationChange(event.target.value)}
        >
          <MenuItem value="">No default, choose per item</MenuItem>
          {stores.map((store) => (
            <MenuItem key={store.id} value={store.id}>
              {store.code} — {store.name}
            </MenuItem>
          ))}
        </TextField>
      )}

      {ready.length > 0 && (
        <QueueGroup
          title="Waiting for you"
          explanation="StockControl has finished with these. Check what it suggests, then confirm the quantity."
        >
          {ready.map((session) => (
            <QueueRow
              key={session.id}
              session={session}
              primary
              onOpen={() => onOpenSession(session)}
              onPhotographAgain={undefined}
              onRemove={() => onRemoveSession(session)}
            />
          ))}
        </QueueGroup>
      )}

      {working.length > 0 && (
        <QueueGroup
          title="Still being read"
          explanation="These keep working whether or not this page is open. They move up on their own."
        >
          {working.map((session) => (
            <QueueRow
              key={session.id}
              session={session}
              primary={false}
              onOpen={undefined}
              onPhotographAgain={undefined}
              onRemove={() => onRemoveSession(session)}
            />
          ))}
        </QueueGroup>
      )}

      {stuck.length > 0 && (
        <QueueGroup
          title="Could not be read"
          explanation="Photograph these again, or remove them from the queue. You can also add the item from Inventory."
        >
          {stuck.map((session) => (
            <QueueRow
              key={session.id}
              session={session}
              primary={false}
              onOpen={undefined}
              onPhotographAgain={() => onPhotographAgain(session)}
              onRemove={() => onRemoveSession(session)}
            />
          ))}
        </QueueGroup>
      )}

      <Typography variant="body2" color="text.secondary">
        Already booked in? See{" "}
        <Link component={RouterLink} to="/transactions">
          Transactions
        </Link>
        .
      </Typography>
    </Stack>
  );
}
