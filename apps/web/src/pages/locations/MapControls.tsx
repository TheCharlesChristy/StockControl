import AddRounded from "@mui/icons-material/AddRounded";
import EditRounded from "@mui/icons-material/EditRounded";
import FitScreenRounded from "@mui/icons-material/FitScreenRounded";
import RemoveRounded from "@mui/icons-material/RemoveRounded";
import { Divider, IconButton, Paper, Tooltip } from "@mui/material";
import { memo, type ReactElement } from "react";

interface MapControlsProps {
  readonly canEdit: boolean;
  readonly editing: boolean;
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onFit: () => void;
  readonly onToggleEditing: () => void;
}

const buttonSx = { width: 44, height: 44, borderRadius: 0 } as const;

/** The map's own buttons: zoom, show everything, and (for those who may) edit. */
export const MapControls = memo(function MapControls({
  canEdit,
  editing,
  onZoomIn,
  onZoomOut,
  onFit,
  onToggleEditing,
}: MapControlsProps): ReactElement {
  return (
    <Paper
      elevation={3}
      sx={{
        position: "absolute",
        right: 12,
        top: 12,
        zIndex: 3,
        overflow: "hidden",
        borderRadius: 2,
      }}
    >
      <Tooltip title="Zoom in" placement="left">
        <IconButton aria-label="Zoom in" onClick={onZoomIn} sx={buttonSx}>
          <AddRounded />
        </IconButton>
      </Tooltip>
      <Divider />
      <Tooltip title="Zoom out" placement="left">
        <IconButton aria-label="Zoom out" onClick={onZoomOut} sx={buttonSx}>
          <RemoveRounded />
        </IconButton>
      </Tooltip>
      <Divider />
      <Tooltip title="Show everything" placement="left">
        <IconButton aria-label="Show everything" onClick={onFit} sx={buttonSx}>
          <FitScreenRounded />
        </IconButton>
      </Tooltip>
      {canEdit && (
        <>
          <Divider sx={{ borderBottomWidth: 6, borderColor: "action.hover" }} />
          <Tooltip title={editing ? "Finish editing" : "Edit the map"} placement="left">
            <IconButton
              aria-label="Edit the map"
              aria-pressed={editing}
              data-help-target="locations-edit"
              onClick={onToggleEditing}
              sx={{
                ...buttonSx,
                ...(editing
                  ? { bgcolor: "primary.main", color: "primary.contrastText" }
                  : { color: "primary.main" }),
                "&:hover": editing ? { bgcolor: "primary.dark" } : undefined,
              }}
            >
              <EditRounded />
            </IconButton>
          </Tooltip>
        </>
      )}
    </Paper>
  );
});
