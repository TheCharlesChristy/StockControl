import AddRounded from "@mui/icons-material/AddRounded";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import GridOnRounded from "@mui/icons-material/GridOnRounded";
import NearMeRounded from "@mui/icons-material/NearMeRounded";
import PolylineRounded from "@mui/icons-material/PolylineRounded";
import UploadFileRounded from "@mui/icons-material/UploadFileRounded";
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Collapse,
  IconButton,
  Paper,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { useState, type ReactElement } from "react";

import type { EditorMode } from "./editor-state";
import type { MapRuleViolation } from "./map-rules";

/** Words beside an icon, dropped on a phone where the icon alone has to do. */
function Label({ children }: { readonly children: string }): ReactElement {
  return (
    <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>
      {children}
    </Box>
  );
}

interface EditToolbarProps {
  readonly mode: EditorMode;
  readonly snapEnabled: boolean;
  readonly onModeChange: (mode: EditorMode) => void;
  readonly onToggleSnap: () => void;
  readonly onAdd: () => void;
  readonly onUploadClick: () => void;
}

/** The drawing tools. Shown only while editing, so looking at the map stays uncluttered. */
export function EditToolbar({
  mode,
  snapEnabled,
  onModeChange,
  onToggleSnap,
  onAdd,
  onUploadClick,
}: EditToolbarProps): ReactElement {
  return (
    <Paper
      component="nav"
      elevation={3}
      aria-label="Map editing tools"
      data-help-target="locations-drawing-tools"
      sx={{ borderRadius: 3, maxWidth: "100%", overflowX: "auto" }}
    >
      <Stack
        direction="row"
        alignItems="center"
        spacing={0.5}
        sx={{ p: 0.5, width: "max-content" }}
      >
        <ToggleButtonGroup
          exclusive
          size="small"
          value={mode === "select" || mode === "rectangle" || mode === "polygon" ? mode : null}
          onChange={(_, value: EditorMode | null) => {
            if (value !== null) onModeChange(value);
          }}
          aria-label="Drawing tools"
        >
          <ToggleButton
            value="select"
            aria-label="Select and move"
            sx={{ minHeight: 44, px: { xs: 1.25, sm: 1.5 }, gap: 0.75 }}
          >
            <NearMeRounded fontSize="small" />
            <Label>Select</Label>
          </ToggleButton>
          <ToggleButton
            value="rectangle"
            aria-label="Draw rectangle"
            sx={{ minHeight: 44, px: { xs: 1.25, sm: 1.5 }, gap: 0.75 }}
          >
            <Box
              component="span"
              sx={{ width: 16, height: 12, border: "2px solid currentColor" }}
            />
            <Label>Box</Label>
          </ToggleButton>
          <ToggleButton
            value="polygon"
            aria-label="Draw polygon"
            sx={{ minHeight: 44, px: { xs: 1.25, sm: 1.5 }, gap: 0.75 }}
          >
            <PolylineRounded fontSize="small" />
            <Label>Shape</Label>
          </ToggleButton>
        </ToggleButtonGroup>
        <Button
          startIcon={<AddRounded />}
          onClick={onAdd}
          sx={{ minHeight: 44, whiteSpace: "nowrap" }}
        >
          Add by name
        </Button>
        <Button
          aria-label="Floor plan"
          startIcon={<UploadFileRounded />}
          onClick={onUploadClick}
          sx={{
            minHeight: 44,
            whiteSpace: "nowrap",
            minWidth: 44,
            "& .MuiButton-startIcon": { mr: { xs: 0, sm: 1 }, ml: { xs: 0, sm: -0.5 } },
          }}
        >
          <Label>Floor plan</Label>
        </Button>
        <ToggleButton
          value="snap"
          selected={snapEnabled}
          onChange={onToggleSnap}
          size="small"
          aria-label="Snap to grid"
          title="Snap to grid (hold Alt to override)"
          sx={{ minHeight: 44, minWidth: 44 }}
        >
          <GridOnRounded fontSize="small" />
        </ToggleButton>
      </Stack>
    </Paper>
  );
}

interface SaveBarProps {
  readonly saving: boolean;
  readonly onSave: () => void;
  readonly onRevert: () => void;
}

/** Appears whenever the map has changes that are not saved yet, whichever view you are in. */
export function SaveBar({ saving, onSave, onRevert }: SaveBarProps): ReactElement {
  return (
    <Paper
      elevation={3}
      role="status"
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 1.5,
        px: 1.5,
        py: 0.75,
        borderRadius: 3,
        bgcolor: "#FFF1DC",
        color: "#8A4B00",
      }}
    >
      <Typography variant="body2" sx={{ fontWeight: 700 }}>
        Unsaved changes
      </Typography>
      <Stack direction="row" spacing={1}>
        <Button size="small" color="inherit" disabled={saving} onClick={onRevert}>
          Revert
        </Button>
        <Button
          size="small"
          variant="contained"
          data-help-target="locations-save"
          disabled={saving}
          onClick={onSave}
        >
          {saving ? "Saving…" : "Save"}
        </Button>
      </Stack>
    </Paper>
  );
}

/** What stops the map being saved, kept short until you ask for the detail. */
export function RuleViolations({
  violations,
}: {
  readonly violations: readonly MapRuleViolation[];
}): ReactElement {
  const [expanded, setExpanded] = useState(false);
  return (
    <Alert severity="error" sx={{ py: 0.5, px: 1.25, borderRadius: 3 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1}>
        <AlertTitle sx={{ m: 0 }}>
          {violations.length} map rule violation{violations.length === 1 ? "" : "s"}
        </AlertTitle>
        <IconButton
          size="small"
          color="inherit"
          aria-label={expanded ? "Collapse map rule violations" : "Expand map rule violations"}
          onClick={() => {
            setExpanded((value) => !value);
          }}
          sx={{
            transform: expanded ? "rotate(180deg)" : "none",
            transition: "transform 150ms ease",
          }}
        >
          <ExpandMoreRounded />
        </IconButton>
      </Stack>
      <Collapse in={expanded} unmountOnExit>
        <Box component="ul" sx={{ m: "6px 0 0", pl: 2.25 }}>
          {violations.map((violation) => (
            <Box component="li" key={`${violation.code}-${violation.locationIds.join("-")}`}>
              {violation.shortMessage}
            </Box>
          ))}
        </Box>
      </Collapse>
    </Alert>
  );
}

export interface MapNotice {
  readonly severity: "success" | "error" | "warning" | "info";
  readonly message: string;
  readonly action?: { readonly label: string; readonly run: () => void };
}

export function Notice({
  notice,
  onClose,
}: {
  readonly notice: MapNotice;
  readonly onClose: () => void;
}): ReactElement {
  return (
    <Alert
      severity={notice.severity}
      variant="filled"
      onClose={onClose}
      action={
        notice.action === undefined ? undefined : (
          <Button color="inherit" size="small" onClick={notice.action.run}>
            {notice.action.label}
          </Button>
        )
      }
      sx={{ borderRadius: 3, alignItems: "center" }}
    >
      {notice.message}
    </Alert>
  );
}
