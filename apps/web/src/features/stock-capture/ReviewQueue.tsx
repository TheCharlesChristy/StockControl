import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import MoreHorizRounded from "@mui/icons-material/MoreHorizRounded";
import PhotoCameraRounded from "@mui/icons-material/PhotoCameraRounded";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Menu,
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
import { useId, useState, type ReactElement } from "react";
import type { ShelfCounts } from "./ShelfCount";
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
  Possible: "Possible match",
  Weak: "Weak match",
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
  const when = howLongAgo(session.createdAt);

  if (session.status === "ReviewReady") {
    if (session.bestGuess !== null) {
      const { name, confidence, inCatalogue } = session.bestGuess;
      const how = confidence === null ? "Suggested" : confidenceLabels[confidence];
      return {
        title: name,
        detail: `${how} · ${inCatalogue ? "In catalogue" : "New item"}`,
      };
    }
    return {
      title: "Nothing recognised",
      detail: session.problem ?? when,
    };
  }

  if (stuckStatuses.has(session.status)) {
    return {
      title: session.status === "Expired" ? "Expired" : "Not recognised",
      detail: stuckReason(session),
    };
  }

  return {
    title: `${workingLabels[session.status] ?? "Working on it"}…`,
    detail: when,
  };
};

interface QueueRowProps {
  readonly session: RecognitionQueueRowView;
  readonly onOpen?: () => void;
  readonly onPhotographAgain?: () => void;
  readonly draftName?: string;
  readonly onRemove: () => void;
  readonly count?: ShelfCounts[number] | undefined;
}

function Thumbnail({ session }: { readonly session: RecognitionQueueRowView }): ReactElement {
  const [failed, setFailed] = useState(false);

  return (
    <Box
      sx={{
        width: 40,
        height: 40,
        flex: "none",
        borderRadius: 1,
        overflow: "hidden",
        bgcolor: "action.hover",
        display: "grid",
        placeItems: "center",
      }}
    >
      {session.thumbnailUrl === null || failed ? (
        <PhotoCameraRounded fontSize="small" color="disabled" />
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
  );
}

function QueueRow({
  session,
  onOpen,
  onPhotographAgain,
  onRemove,
  draftName,
  count,
}: QueueRowProps): ReactElement {
  const { title, detail } = contentFor(session);
  const name = draftName === undefined ? title : draftName || "Untitled receipt";
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const menuId = useId();

  return (
    <Stack
      component="li"
      direction="row"
      spacing={{ xs: 1, sm: 1.5 }}
      alignItems="center"
      sx={{
        minHeight: 64,
        px: { xs: 1.25, sm: 2 },
        py: 1,
        borderBottom: 1,
        borderColor: "divider",
        "&:last-child": { borderBottom: 0 },
      }}
    >
      <Thumbnail session={session} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" fontWeight={700} sx={{ overflowWrap: "anywhere" }}>
          {name}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
          {session.status === "ReviewReady" && session.hasReviewSuggestion === true
            ? "AI suggestion saved"
            : draftName === undefined
              ? detail
              : "Draft"}
        </Typography>
        {count !== undefined && (
          <Typography variant="body2" color="text.secondary">
            Counted {count.quantity} {count.unit} · {count.name}
          </Typography>
        )}
      </Box>
      {onOpen !== undefined && (
        <Button size="small" onClick={onOpen} sx={{ flexShrink: 0 }}>
          {draftName === undefined ? "Review" : "Resume"}
        </Button>
      )}
      <IconButton
        size="small"
        aria-label={`Actions for ${name}`}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        aria-controls={anchor === null ? undefined : menuId}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        <MoreHorizRounded fontSize="small" />
      </IconButton>
      <Menu id={menuId} anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
        {onPhotographAgain !== undefined && (
          <MenuItem
            onClick={() => {
              setAnchor(null);
              onPhotographAgain();
            }}
          >
            Photograph again
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            setAnchor(null);
            onRemove();
          }}
        >
          {draftName === undefined ? "Remove" : "Discard draft"}
        </MenuItem>
      </Menu>
    </Stack>
  );
}

function QueueGroup({
  title,
  children,
}: {
  readonly title: string;
  readonly children: readonly ReactElement[];
}): ReactElement {
  return (
    <Box component="section" aria-label={title}>
      <Typography
        component="h2"
        variant="subtitle2"
        sx={{ px: 2, pt: 1.5, pb: 0.5, color: "text.secondary" }}
      >
        {title}
      </Typography>
      <Box component="ul" sx={{ m: 0, p: 0, listStyle: "none" }}>
        {children}
      </Box>
    </Box>
  );
}

function QueueDisclosure({
  title,
  count,
  children,
}: {
  readonly title: string;
  readonly count: number;
  readonly children: readonly ReactElement[];
}): ReactElement {
  const id = useId();
  return (
    <Accordion
      disableGutters
      elevation={0}
      square
      slotProps={{ transition: { unmountOnExit: true } }}
      sx={{ borderTop: 1, borderColor: "divider", "&::before": { display: "none" } }}
    >
      <AccordionSummary
        id={`${id}-heading`}
        aria-controls={`${id}-rows`}
        expandIcon={<ExpandMoreRounded fontSize="small" />}
        sx={{ px: 2, minHeight: 44, "& .MuiAccordionSummary-content": { my: 1 } }}
      >
        <Typography component="span" variant="subtitle2">
          {title}{" "}
          <Box component="span" color="text.secondary" sx={{ ml: 0.75 }}>
            {count}
          </Box>
        </Typography>
      </AccordionSummary>
      <AccordionDetails sx={{ p: 0 }}>
        <Box component="ul" sx={{ m: 0, p: 0, listStyle: "none" }}>
          {children}
        </Box>
      </AccordionDetails>
    </Accordion>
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
  readonly onManual?: () => void;
  readonly startingManual?: boolean;
  readonly counting?: boolean;
  readonly countFor?: (sessionId: string) => ShelfCounts[number] | undefined;
  readonly onChooseShelf?: () => void;
  readonly shelfSummary?: ReactElement | null;
  readonly scanDisabled?: boolean;
  readonly draftName?: (session: RecognitionQueueRowView) => string | undefined;
  readonly onOpenSession: (session: RecognitionQueueRowView) => void;
  readonly onPhotographAgain: (session: RecognitionQueueRowView) => void;
  readonly onRemoveSession: (session: RecognitionQueueRowView) => void;
}

export function ReviewQueue({
  batch,
  locations,
  defaultLocationId,
  notice,
  error,
  onDefaultLocationChange,
  onDismissNotice,
  onScan,
  onManual,
  startingManual = false,
  counting = false,
  countFor,
  onChooseShelf,
  shelfSummary,
  scanDisabled = false,
  draftName,
  onOpenSession,
  onPhotographAgain,
  onRemoveSession,
}: ReviewQueueProps): ReactElement {
  const sessions = batch.sessions.filter((session) => session.status === "ReviewReady");
  const drafts = sessions.filter(
    (session) => session.photoCount === 0 || draftName?.(session) !== undefined,
  );
  const ready = sessions.filter((session) => !drafts.includes(session));
  const working = batch.sessions.filter((session) => workingStatuses.has(session.status));
  const stuck = batch.sessions.filter((session) => stuckStatuses.has(session.status));
  const stores = locations.filter((location) => location.kind === "Store" && location.isActive);
  const nothingQueued = sessions.length + working.length + stuck.length === 0;
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [storeOpen, setStoreOpen] = useState(false);
  const menuId = useId();
  const storeHeadingId = useId();

  return (
    <Stack spacing={2} sx={{ maxWidth: 1000 }}>
      <Stack
        direction="row"
        spacing={1}
        alignItems="center"
        justifyContent="space-between"
        sx={{ flexWrap: "wrap", rowGap: 1 }}
      >
        <Typography component="h1" variant="h2">
          Intake
        </Typography>
        <Stack direction="row" spacing={0.5} alignItems="center">
          <Button
            variant="contained"
            startIcon={<PhotoCameraRounded />}
            onClick={onScan}
            disabled={startingManual || scanDisabled}
          >
            {counting ? "Scan or photograph" : "Add photos"}
          </Button>
          <IconButton
            aria-label="More intake actions"
            aria-haspopup="menu"
            aria-expanded={menuAnchor !== null}
            aria-controls={menuAnchor === null ? undefined : menuId}
            onClick={(event) => setMenuAnchor(event.currentTarget)}
          >
            <MoreHorizRounded />
          </IconButton>
        </Stack>
      </Stack>
      <Menu
        id={menuId}
        anchorEl={menuAnchor}
        open={menuAnchor !== null}
        onClose={() => setMenuAnchor(null)}
      >
        {!counting && onChooseShelf !== undefined && (
          <MenuItem
            disabled={startingManual || scanDisabled}
            onClick={() => {
              setMenuAnchor(null);
              onChooseShelf();
            }}
          >
            Count a shelf
          </MenuItem>
        )}
        {!counting && onManual !== undefined && (
          <MenuItem
            disabled={startingManual}
            onClick={() => {
              setMenuAnchor(null);
              onManual();
            }}
          >
            Enter details manually
          </MenuItem>
        )}
        {!counting && stores.length > 0 && (
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              setStoreOpen(true);
            }}
          >
            Default store
          </MenuItem>
        )}
        <MenuItem component={RouterLink} to="/activity">
          Activity
        </MenuItem>
        <MenuItem component={RouterLink} to="/inventory">
          Back to inventory
        </MenuItem>
      </Menu>
      <Dialog
        open={storeOpen}
        onClose={() => setStoreOpen(false)}
        aria-labelledby={storeHeadingId}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle id={storeHeadingId}>Default store</DialogTitle>
        <DialogContent>
          <TextField
            select
            size="small"
            fullWidth
            label="Receiving into"
            value={stores.some(({ id }) => id === defaultLocationId) ? defaultLocationId : ""}
            helperText="New receipts start at this store. You can change it per receipt."
            sx={{ mt: 1 }}
            onChange={(event) => onDefaultLocationChange(event.target.value)}
          >
            <MenuItem value="">Choose per receipt</MenuItem>
            {stores.map((store) => (
              <MenuItem key={store.id} value={store.id}>
                {store.code} — {store.name}
              </MenuItem>
            ))}
          </TextField>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setStoreOpen(false)}>Done</Button>
        </DialogActions>
      </Dialog>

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

      {shelfSummary}

      <Paper variant="outlined" sx={{ overflow: "hidden" }}>
        {nothingQueued && (
          <Stack spacing={0.5} sx={{ p: 3, textAlign: "center" }}>
            <Typography variant="subtitle2">Nothing is waiting</Typography>
            <Typography variant="body2" color="text.secondary">
              {counting
                ? "Scan a barcode or photograph an item to start counting."
                : "Add photos to start a receipt."}
            </Typography>
            {!counting && onChooseShelf !== undefined && (
              <Button size="small" onClick={onChooseShelf} sx={{ alignSelf: "center" }}>
                Count a shelf
              </Button>
            )}
          </Stack>
        )}

        {ready.length > 0 && (
          <QueueGroup title="Ready to review">
            {ready.map((session) => (
              <QueueRow
                key={session.id}
                session={session}
                count={countFor?.(session.id)}
                onOpen={() => onOpenSession(session)}
                onRemove={() => onRemoveSession(session)}
              />
            ))}
          </QueueGroup>
        )}

        {drafts.length > 0 && (
          <QueueGroup title="Drafts">
            {drafts.map((session) => (
              <QueueRow
                key={session.id}
                session={session}
                count={countFor?.(session.id)}
                draftName={draftName?.(session) ?? ""}
                onOpen={() => onOpenSession(session)}
                onRemove={() => onRemoveSession(session)}
              />
            ))}
          </QueueGroup>
        )}

        {stuck.length > 0 && (
          <QueueDisclosure title="Needs attention" count={stuck.length}>
            {stuck.map((session) => (
              <QueueRow
                key={session.id}
                session={session}
                count={countFor?.(session.id)}
                onPhotographAgain={() => onPhotographAgain(session)}
                onRemove={() => onRemoveSession(session)}
              />
            ))}
          </QueueDisclosure>
        )}

        {working.length > 0 && (
          <QueueDisclosure title="Processing" count={working.length}>
            {working.map((session) => (
              <QueueRow
                key={session.id}
                session={session}
                count={countFor?.(session.id)}
                onRemove={() => onRemoveSession(session)}
              />
            ))}
          </QueueDisclosure>
        )}
      </Paper>
    </Stack>
  );
}
