import MoreHorizRounded from "@mui/icons-material/MoreHorizRounded";
import AutoAwesomeRounded from "@mui/icons-material/AutoAwesomeRounded";
import QrCodeScannerRounded from "@mui/icons-material/QrCodeScannerRounded";
import {
  Badge,
  Box,
  ButtonBase,
  Drawer,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Paper,
  Typography,
} from "@mui/material";
import { useRef, useState, type PointerEvent, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import type { SectionId, VisibleSection } from "../navigation";

/** Tall enough for a thumb; the page and the map leave this much room beneath them. */
export const BOTTOM_BAR_HEIGHT = 64;
/** The room the bar takes, with the strip a phone keeps for its own home bar. */
export const BAR_CLEARANCE = `calc(${String(BOTTOM_BAR_HEIGHT)}px + env(safe-area-inset-bottom))`;

const slotSx = {
  flex: 1,
  minWidth: 0,
  minHeight: BOTTOM_BAR_HEIGHT,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 0.25,
  color: "text.secondary",
  fontSize: "0.72rem",
  fontWeight: 700,
  "&.Mui-focusVisible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -4 },
  '&[aria-current="page"]': { color: "primary.main" },
} as const;

/** Far enough to be a decision rather than a wobble of the thumb. */
const DRAG_DECISION_PIXELS = 60;

interface BottomBarProps {
  readonly sections: readonly VisibleSection[];
  readonly currentSection: SectionId | undefined;
  readonly isEngineer: boolean;
  /** Counts on a section, such as requests waiting for Office. */
  readonly badges: Readonly<Partial<Record<SectionId, number>>>;
  readonly onScan: () => void;
  /** The Goods in page has its own scanner; a second one would do something different. */
  readonly scanDisabled: boolean;
  readonly assistantAvailable: boolean;
  readonly assistantSelected: boolean;
}

/**
 * The phone's way around: the places somebody works, within thumb reach, with
 * Scan in the middle where it covers nothing. It replaces the hamburger menu
 * and the floating scan button.
 *
 * An Engineer's whole app fits in the bar. Office and Admin have a fifth slot,
 * "More", for the sections they open less often.
 */
export function BottomBar({
  sections,
  currentSection,
  isEngineer,
  badges,
  onScan,
  scanDisabled,
  assistantAvailable,
  assistantSelected,
}: BottomBarProps): ReactElement {
  const [moreOpen, setMoreOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef<number | null>(null);
  const byId = (id: SectionId): VisibleSection | undefined =>
    sections.find((section) => section.id === id);
  const leftIds: readonly SectionId[] = isEngineer ? ["home", "jobs"] : ["home", "stock"];
  const rightIds: readonly SectionId[] = isEngineer ? ["stock", "van"] : ["jobs"];
  const moreSections = sections.filter((section) =>
    ["buying", "reports", "admin"].includes(section.id),
  );
  const moreSelected =
    assistantSelected ||
    (currentSection !== undefined && moreSections.some((section) => section.id === currentSection));

  const closeMore = (): void => {
    setMoreOpen(false);
    setExpanded(false);
    setDragOffset(0);
  };

  // Pointer capture keeps the drag alive when the finger leaves the handle,
  // which it always does on a phone.
  const startDrag = (event: PointerEvent<HTMLElement>): void => {
    dragStart.current = event.clientY;
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: PointerEvent<HTMLElement>): void => {
    if (dragStart.current === null) return;
    const offset = event.clientY - dragStart.current;

    // Dragging up past the top does nothing visible: the sheet grows on release.
    setDragOffset(Math.max(offset, 0));
  };
  const endDrag = (event: PointerEvent<HTMLElement>): void => {
    if (dragStart.current === null) return;
    const offset = event.clientY - dragStart.current;

    dragStart.current = null;
    setDragging(false);
    setDragOffset(0);
    if (offset > DRAG_DECISION_PIXELS) {
      if (expanded) setExpanded(false);
      else closeMore();
    } else if (offset < -DRAG_DECISION_PIXELS) {
      setExpanded(true);
    }
  };
  const cancelDrag = (): void => {
    dragStart.current = null;
    setDragging(false);
    setDragOffset(0);
  };

  const renderSection = (id: SectionId): ReactElement | null => {
    const section = byId(id);

    if (section === undefined) return null;
    const Icon = section.icon;
    const count = badges[id] ?? 0;

    return (
      <ButtonBase
        key={id}
        component={RouterLink}
        to={section.landingPath}
        aria-current={currentSection === id ? "page" : undefined}
        aria-label={count > 0 ? `${section.label}, ${String(count)} waiting` : section.label}
        sx={slotSx}
      >
        <Badge color="warning" badgeContent={count} max={99}>
          <Icon />
        </Badge>
        {section.label}
      </ButtonBase>
    );
  };

  return (
    <>
      <Paper
        component="nav"
        aria-label="Main"
        elevation={0}
        className="no-print"
        sx={{
          position: "fixed",
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: (theme) => theme.zIndex.appBar,
          borderTop: 1,
          borderColor: "divider",
          borderRadius: 0,
          // Under the iPhone's home bar rather than behind it.
          pb: "env(safe-area-inset-bottom)",
          bgcolor: "background.paper",
        }}
      >
        <Box sx={{ display: "flex", alignItems: "stretch" }}>
          {leftIds.map(renderSection)}

          <Box sx={{ flex: 1, minWidth: 0, display: "flex", justifyContent: "center" }}>
            <ButtonBase
              aria-label="Scan an item"
              aria-disabled={scanDisabled}
              data-help-target="scan-item"
              data-track="scan.open"
              onClick={() => {
                if (!scanDisabled) onScan();
              }}
              sx={{
                width: 56,
                height: 56,
                mt: -2.5,
                borderRadius: "50%",
                color: "#FFFFFF",
                bgcolor: scanDisabled ? "action.disabled" : "primary.main",
                border: "4px solid",
                borderColor: "background.paper",
                boxShadow: scanDisabled ? "none" : "0 3px 10px rgba(0,0,0,0.25)",
                "&.Mui-focusVisible": { outline: "3px solid", outlineColor: "primary.main" },
              }}
            >
              <QrCodeScannerRounded />
            </ButtonBase>
          </Box>

          {rightIds.map(renderSection)}

          {!isEngineer && (
            <ButtonBase
              aria-label="More"
              aria-haspopup="dialog"
              aria-current={moreSelected ? "page" : undefined}
              onClick={() => setMoreOpen(true)}
              sx={slotSx}
            >
              <MoreHorizRounded />
              More
            </ButtonBase>
          )}
        </Box>
      </Paper>

      <Drawer
        anchor="bottom"
        open={moreOpen}
        onClose={closeMore}
        slotProps={{
          paper: {
            "aria-label": "More sections",
            ...{ "data-expanded": expanded },
            sx: {
              borderTopLeftRadius: 20,
              borderTopRightRadius: 20,
              pb: "env(safe-area-inset-bottom)",
              minHeight: expanded ? "85dvh" : undefined,
              maxHeight: "95dvh",
              transform: dragOffset > 0 ? `translateY(${String(dragOffset)}px)` : undefined,
              // Following the finger needs no easing; settling afterwards does.
              transition: (theme) =>
                dragging
                  ? "none"
                  : theme.transitions.create(["transform", "min-height"], { duration: 200 }),
            },
          },
        }}
      >
        {/* Without touch-action: none the browser claims a vertical drag for
            scrolling and the pointer events stop after a few pixels. */}
        <Box
          data-testid="more-sheet-handle"
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={cancelDrag}
          sx={{ touchAction: "none", cursor: "grab", pb: 0.5 }}
        >
          <Box
            aria-hidden="true"
            sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: "divider", mx: "auto", mt: 1.5 }}
          />
          <Typography
            variant="overline"
            component="div"
            sx={{ px: 3, pt: 1, pb: 1, fontWeight: 800 }}
            color="text.secondary"
          >
            More
          </Typography>
        </Box>
        <List sx={{ pt: 0, pb: 2, overflowY: "auto" }}>
          {moreSections.map((section) => {
            const Icon = section.icon;

            return (
              <ListItemButton
                key={section.id}
                component={RouterLink}
                to={section.landingPath}
                selected={currentSection === section.id}
                onClick={closeMore}
                sx={{ minHeight: 56, px: 3 }}
              >
                <ListItemIcon>
                  <Icon />
                </ListItemIcon>
                <ListItemText primary={section.label} secondary={section.description} />
              </ListItemButton>
            );
          })}
          {assistantAvailable && (
            <ListItemButton
              component={RouterLink}
              to="/assistant"
              selected={assistantSelected}
              onClick={closeMore}
              sx={{ minHeight: 56, px: 3 }}
            >
              <ListItemIcon>
                <AutoAwesomeRounded />
              </ListItemIcon>
              <ListItemText
                primary="Assistant"
                secondary="Ask about your stock, or ask it to make a change."
              />
            </ListItemButton>
          )}
        </List>
      </Drawer>
    </>
  );
}
