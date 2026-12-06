import AddAPhotoRounded from "@mui/icons-material/AddAPhotoRounded";
import AddRounded from "@mui/icons-material/AddRounded";
import CheckCircleRounded from "@mui/icons-material/CheckCircleRounded";
import ImageOutlined from "@mui/icons-material/ImageOutlined";
import MoreVertRounded from "@mui/icons-material/MoreVertRounded";
import RemoveRounded from "@mui/icons-material/RemoveRounded";
import ReplayRounded from "@mui/icons-material/ReplayRounded";
import {
  Box,
  Button,
  Chip,
  IconButton,
  LinearProgress,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useRef, useState } from "react";
import type { ChangeEvent, ReactElement } from "react";

import { CAPTURE_MAX_PHOTOS } from "@stockcontrol/contracts";

import { decimalText } from "../../components/decimal-input";
import { useCatalogueMatches } from "./catalogue-matches";
import { isQuantity, type GoodsLine } from "./goods-in";
import {
  alternativesFor,
  draftFor,
  MAX_ALTERNATIVES,
  selectionForItem,
  selectionName,
  type ReceiptSelection,
} from "./selection";

export interface GoodsLineActions {
  readonly onQuantity: (quantity: string) => void;
  readonly onRemove: () => void;
  readonly onChoose: (selection: ReceiptSelection) => void;
  readonly onAccept: () => void;
  readonly onAttachPhotos: (files: readonly File[]) => void;
  readonly onReadAgain: () => void;
  /** The person types what this is instead of sending its photographs to the AI. */
  readonly onTypeInstead: (selection: ReceiptSelection) => void;
  /** Sends this line's photographs again after a failure. */
  readonly onRetry: () => void;
  readonly onUseExisting: () => void;
  readonly onAddAnyway: () => void;
}

interface GoodsInLineProps extends GoodsLineActions {
  readonly line: GoodsLine;
  /** Whether the Identify press exists at all on this installation. */
  readonly canIdentify: boolean;
  /** Another send or add is in flight, so a second press would overlap it. */
  readonly retryDisabled: boolean;
}

const stepQuantity = (quantity: string, by: number): string => {
  const next = (isQuantity(quantity) ? Number(quantity) : 0) + by;
  return String(Math.max(1, Math.round(next * 1000) / 1000));
};

function QuantityField({
  line,
  onQuantity,
}: {
  readonly line: GoodsLine;
  readonly onQuantity: (quantity: string) => void;
}): ReactElement {
  const invalid = !isQuantity(line.quantity);
  const unit =
    line.choice === null
      ? "item"
      : line.choice.unit.trim() === ""
        ? "item"
        : line.choice.unit.trim();

  return (
    <Stack direction="row" alignItems="center" spacing={0.5}>
      <IconButton
        size="small"
        aria-label="One fewer"
        onClick={() => onQuantity(stepQuantity(line.quantity, -1))}
      >
        <RemoveRounded fontSize="small" />
      </IconButton>
      <TextField
        value={line.quantity}
        onChange={(event) => onQuantity(decimalText(event.target.value))}
        error={invalid}
        size="small"
        slotProps={{
          htmlInput: {
            inputMode: "decimal",
            "aria-label": `Quantity in ${unit}`,
            style: { textAlign: "center", width: 44, padding: "6px 4px" },
          },
        }}
      />
      <IconButton
        size="small"
        aria-label="One more"
        onClick={() => onQuantity(stepQuantity(line.quantity, 1))}
      >
        <AddRounded fontSize="small" />
      </IconButton>
    </Stack>
  );
}

/** The editable fields of a new item. A name is the only one that can stop an add. */
function NewItemFields({
  selection,
  onChoose,
}: {
  readonly selection: Extract<ReceiptSelection, { kind: "NewItem" }>;
  readonly onChoose: (selection: ReceiptSelection) => void;
}): ReactElement {
  return (
    <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ pt: 0.5 }}>
      <TextField
        label="Name"
        size="small"
        value={selection.name}
        onChange={(event) => onChoose({ ...selection, name: event.target.value })}
        sx={{ flex: 2 }}
      />
      <TextField
        label="Counted in"
        size="small"
        value={selection.unit}
        onChange={(event) => onChoose({ ...selection, unit: event.target.value })}
        sx={{ flex: 1 }}
      />
      <TextField
        label="Part number"
        size="small"
        value={selection.partNumber ?? ""}
        onChange={(event) =>
          onChoose({
            ...selection,
            partNumber: event.target.value.trim() === "" ? null : event.target.value,
          })
        }
        sx={{ flex: 1 }}
      />
    </Stack>
  );
}

/**
 * One thing that arrived.
 *
 * Everything this row can ask of a person is a tap on something already
 * proposed: accept the guess, pick another, or retype the name. A form appears
 * only if they ask for "Edit details", because the aim of the page is that
 * almost nobody ever does.
 */
export function GoodsInLine({
  line,
  canIdentify,
  onQuantity,
  onRemove,
  onChoose,
  onAccept,
  onAttachPhotos,
  onReadAgain,
  onRetry,
  onTypeInstead,
  retryDisabled,
  onUseExisting,
  onAddAnyway,
}: GoodsInLineProps): ReactElement {
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [editing, setEditing] = useState(false);
  const [brokenThumbnail, setBrokenThumbnail] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const { choice } = line;
  const name = choice === null ? "" : selectionName(choice);
  // Only a line about to create something new can be a duplicate of something old.
  const catalogueMatches = useCatalogueMatches(
    name,
    choice?.kind === "NewItem" && line.phase === "Reviewed",
  );
  const busy = line.phase === "Sending" || line.phase === "Reading" || line.phase === "Adding";
  const added = line.phase === "Added";
  const photoCount = line.photos.length + (line.session?.photos.length ?? 0);
  const thumbnail =
    line.photos[0]?.previewUrl ?? line.session?.photos[0]?.url ?? line.thumbnailUrl ?? null;
  // The photographs never got there, or got there and the AI provider could not
  // answer. Neither says anything about the item, so asking again is the fix.
  const failedToRead =
    (line.phase === "Held" && line.error !== null) ||
    (line.phase === "Reviewed" && choice === null && line.problem !== null);
  const needsCheck = line.phase === "Reviewed" && choice !== null && !line.checked;
  const alternatives =
    line.session === null
      ? []
      : alternativesFor(line.session)
          .filter(
            (alternative) =>
              choice === null ||
              alternative.selection.candidateId !== choice.candidateId ||
              alternative.selection.kind !== choice.kind,
          )
          .slice(0, MAX_ALTERNATIVES);

  const handleFiles = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    if (files.length > 0) onAttachPhotos(files);
  };

  let title: string;
  let detail: ReactElement | null = null;

  if (added) {
    title = line.addedSummary ?? name;
  } else if (line.phase === "Held") {
    title = line.photos.length > 0 ? "Not identified yet" : name !== "" ? name : "Unknown code";
    detail = (
      <Typography variant="body2" color="text.secondary">
        {line.photos.length > 0
          ? `${String(line.photos.length)} photo${line.photos.length === 1 ? "" : "s"} on this device${
              line.photos.some((photo) => photo.localCodes.length > 0)
                ? ", with a barcode the catalogue does not know"
                : ""
            }.${canIdentify ? "" : " Type what it is."}`
          : line.code === null
            ? "Add a photo or type what it is."
            : `Nothing uses “${line.code}”. Add a photo or type what it is.`}
      </Typography>
    );
  } else if (line.phase === "Sending") {
    title = "Sending…";
  } else if (line.phase === "Reading") {
    title = "Reading…";
  } else if (choice === null) {
    title = failedToRead ? "The AI could not read this" : "Could not tell what this is";
  } else {
    title = name === "" ? "Name this item" : needsCheck ? `${name}?` : name;
  }

  const describeChoice = (): ReactElement | null => {
    if (choice === null || added || line.phase === "Held" || busy) return null;
    return (
      <Stack direction="row" alignItems="center" spacing={0.75} useFlexGap flexWrap="wrap">
        {needsCheck ? (
          <Chip
            size="small"
            color="warning"
            variant="outlined"
            label={
              line.proposal?.source === "Assistant" ? "Suggested by the Assistant" : "Check this"
            }
          />
        ) : (
          <Chip
            size="small"
            color="success"
            variant="outlined"
            icon={<CheckCircleRounded />}
            label={choice.kind === "ExistingItem" ? "In catalogue" : "New item"}
          />
        )}
        <Typography variant="body2" color="text.secondary">
          {choice.kind === "ExistingItem"
            ? `${choice.reference} · ${choice.onHand} ${choice.unit} on hand now`
            : `Will be created, counted in ${choice.unit.trim() === "" ? "…" : choice.unit}`}
        </Typography>
      </Stack>
    );
  };

  return (
    <Paper
      variant="outlined"
      sx={{ p: 1.5, opacity: added ? 0.75 : 1 }}
      data-testid="goods-line"
      aria-busy={busy}
    >
      <Box
        sx={{
          display: "grid",
          columnGap: 1.5,
          rowGap: 1,
          alignItems: "start",
          /* The quantity drops under the item on a phone: beside it, a name
           * like "Isolating valve 22mm" is squeezed into three short lines. */
          gridTemplateColumns: { xs: "56px 1fr auto", sm: "56px 1fr auto auto" },
          gridTemplateAreas: {
            xs: '"thumb body menu" ". qty qty"',
            sm: '"thumb body qty menu"',
          },
        }}
      >
        <Box
          sx={{
            gridArea: "thumb",
            width: 56,
            height: 56,
            flex: "0 0 auto",
            borderRadius: 1.5,
            bgcolor: "action.hover",
            display: "grid",
            placeItems: "center",
            overflow: "hidden",
          }}
        >
          {thumbnail === null || thumbnail === brokenThumbnail ? (
            <ImageOutlined color="disabled" />
          ) : (
            <Box
              component="img"
              src={thumbnail}
              alt=""
              loading="lazy"
              onError={() => setBrokenThumbnail(thumbnail)}
              sx={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          )}
        </Box>

        <Stack spacing={0.75} sx={{ gridArea: "body", minWidth: 0 }}>
          <Typography
            component="p"
            variant="subtitle1"
            sx={{ fontWeight: 600, overflowWrap: "anywhere" }}
          >
            {title}
          </Typography>

          {detail}
          {describeChoice()}

          {busy && (
            <LinearProgress
              aria-label={line.phase === "Adding" ? "Adding to stock" : "Reading the photo"}
              sx={{ borderRadius: 1 }}
            />
          )}

          {line.phase === "Reviewed" && line.problem !== null && choice === null && (
            <Typography variant="body2" color="text.secondary">
              {line.problem}
            </Typography>
          )}

          {line.error !== null && (
            <Typography variant="body2" color="error" role="alert">
              {line.error}
            </Typography>
          )}

          {canIdentify && line.photos.length > 0 && failedToRead && (
            <Box>
              <Button
                size="small"
                variant="contained"
                disabled={retryDisabled}
                onClick={onRetry}
                startIcon={<ReplayRounded />}
              >
                Try again
              </Button>
            </Box>
          )}

          {line.duplicateOf !== null && (
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
              <Button size="small" variant="contained" onClick={onUseExisting}>
                Use {line.duplicateOf.reference} {line.duplicateOf.name}
              </Button>
              <Button size="small" onClick={onAddAnyway}>
                Add as a new item anyway
              </Button>
            </Stack>
          )}

          {line.phase === "Reviewed" && (
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
              {needsCheck && (
                <Chip
                  clickable
                  color="primary"
                  label="Yes, that's it"
                  icon={<CheckCircleRounded />}
                  onClick={onAccept}
                />
              )}
              {alternatives.map((alternative) => (
                <Chip
                  key={alternative.key}
                  clickable
                  variant="outlined"
                  label={selectionName(alternative.selection)}
                  onClick={() => onChoose(alternative.selection)}
                />
              ))}
              {choice === null && (
                <Chip
                  clickable
                  variant="outlined"
                  label="Type the name"
                  onClick={() => {
                    setEditing(true);
                    // The recogniser's draft is a better start than a blank, and
                    // it is only ever a start: it is the person's to change.
                    const draft = draftFor(line.session);
                    onChoose({
                      kind: "NewItem",
                      candidateId: null,
                      reference: null,
                      name: draft?.name ?? line.hint?.name ?? "",
                      unit: draft?.unit ?? "each",
                      barcode: draft?.barcode ?? null,
                      partNumber: draft?.partNumber ?? line.hint?.partNumber ?? null,
                    });
                  }}
                />
              )}
            </Stack>
          )}

          {line.phase === "Held" && line.photos.length > 0 && (
            <Stack direction="row" spacing={1}>
              <Chip
                clickable
                variant="outlined"
                label="Type it myself"
                onClick={() => {
                  setEditing(true);
                  onTypeInstead({
                    kind: "NewItem",
                    candidateId: null,
                    reference: null,
                    name: "",
                    unit: "each",
                    barcode: line.photos.flatMap((photo) => photo.localCodes)[0]?.value ?? null,
                    partNumber: null,
                  });
                }}
              />
            </Stack>
          )}

          {line.phase === "Held" && line.photos.length === 0 && (
            <Stack direction="row" spacing={1}>
              <Chip
                clickable
                variant="outlined"
                label="Type the name"
                onClick={() => {
                  setEditing(true);
                  onChoose({
                    kind: "NewItem",
                    candidateId: null,
                    reference: null,
                    name: "",
                    unit: "each",
                    barcode: line.code,
                    partNumber: null,
                  });
                }}
              />
            </Stack>
          )}

          {editing && choice?.kind === "NewItem" && !added && (
            <NewItemFields selection={choice} onChoose={onChoose} />
          )}

          {catalogueMatches.length > 0 && (
            <Stack spacing={0.5}>
              <Typography variant="caption" color="text.secondary">
                Already in your catalogue?
              </Typography>
              {/* Buttons, not chips: three parts can share a name, and the
                  reference and stock count are what tell them apart, which a
                  chip would cut off on a phone. */}
              {catalogueMatches.map((item) => (
                <Button
                  key={item.id}
                  variant="outlined"
                  size="small"
                  aria-label={`${item.name}, ${item.reference}, ${item.onHand} ${item.unit} in stock`}
                  sx={{
                    justifyContent: "flex-start",
                    textAlign: "left",
                    textTransform: "none",
                    flexDirection: "column",
                    alignItems: "flex-start",
                  }}
                  onClick={() => {
                    setEditing(false);
                    onChoose(selectionForItem(item));
                  }}
                >
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {item.name}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {item.reference} · {item.onHand} {item.unit} in stock
                  </Typography>
                </Button>
              ))}
            </Stack>
          )}
        </Stack>

        {!added && (
          <Box sx={{ gridArea: "qty", justifySelf: { xs: "start", sm: "end" } }}>
            <QuantityField line={line} onQuantity={onQuantity} />
          </Box>
        )}
        {!added && (
          <Box sx={{ gridArea: "menu" }}>
            <IconButton
              size="small"
              aria-label="More for this item"
              aria-haspopup="menu"
              onClick={(event) => setMenuAnchor(event.currentTarget)}
            >
              <MoreVertRounded fontSize="small" />
            </IconButton>
            <Menu
              anchorEl={menuAnchor}
              open={menuAnchor !== null}
              onClose={() => setMenuAnchor(null)}
            >
              {photoCount < CAPTURE_MAX_PHOTOS && (
                <MenuItem
                  disabled={busy}
                  onClick={() => {
                    setMenuAnchor(null);
                    fileInput.current?.click();
                  }}
                >
                  <ListItemIcon>
                    <AddAPhotoRounded fontSize="small" />
                  </ListItemIcon>
                  <ListItemText>Add another photo</ListItemText>
                </MenuItem>
              )}
              {canIdentify && line.photos.length > 0 && line.phase === "Reviewed" && (
                <MenuItem
                  onClick={() => {
                    setMenuAnchor(null);
                    onReadAgain();
                  }}
                >
                  <ListItemText>Read again</ListItemText>
                </MenuItem>
              )}
              {choice?.kind === "NewItem" && (
                <MenuItem
                  onClick={() => {
                    setMenuAnchor(null);
                    setEditing((current) => !current);
                  }}
                >
                  <ListItemText>{editing ? "Hide details" : "Edit details"}</ListItemText>
                </MenuItem>
              )}
              <MenuItem
                disabled={line.phase === "Adding"}
                onClick={() => {
                  setMenuAnchor(null);
                  onRemove();
                }}
              >
                <ListItemText>Remove from the list</ListItemText>
              </MenuItem>
            </Menu>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              multiple
              hidden
              data-testid="line-photo-input"
              onChange={handleFiles}
            />
          </Box>
        )}
      </Box>
    </Paper>
  );
}
