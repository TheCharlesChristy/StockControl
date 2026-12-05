import AddRounded from "@mui/icons-material/AddRounded";
import ExpandLessRounded from "@mui/icons-material/ExpandLessRounded";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import {
  Box,
  Button,
  CircularProgress,
  Collapse,
  List,
  ListItemButton,
  Stack,
  Typography,
} from "@mui/material";
import { useState } from "react";
import type { ReactElement } from "react";

import { SwitcherBar, SwitcherSheet } from "../../components/SwitcherBar";
import type { IntakeTone } from "./intakes";

/** One line of the list. Everything on it is already worded for a person. */
export interface IntakeRow {
  readonly id: string;
  readonly name: string;
  readonly where: string;
  readonly status: string;
  readonly tone: IntakeTone;
  /** How many of its lines are waiting on the person. */
  readonly needsYou: number;
}

interface RowsProps {
  readonly active: readonly IntakeRow[];
  readonly history: readonly IntakeRow[];
  readonly selectedId: string;
  readonly onSelect: (id: string) => void;
  readonly onNew: () => void;
  /** In the phone's sheet the title and Close sit above, and New is full width. */
  readonly inSheet?: boolean;
}

const dotColour = (tone: IntakeTone): string => {
  switch (tone) {
    case "working":
      return "primary.main";
    case "you":
      return "warning.main";
    case "done":
      return "success.main";
    case "idle":
      return "text.disabled";
  }
};

function Dot({ tone }: { readonly tone: IntakeTone }): ReactElement {
  if (tone === "working") {
    return <CircularProgress size={12} thickness={6} aria-hidden sx={{ mt: 0.6, flex: "none" }} />;
  }
  return (
    <Box
      aria-hidden
      sx={{
        width: 10,
        height: 10,
        borderRadius: "50%",
        bgcolor: dotColour(tone),
        mt: 0.75,
        flex: "none",
      }}
    />
  );
}

function Row({
  row,
  selected,
  onSelect,
}: {
  readonly row: IntakeRow;
  readonly selected: boolean;
  readonly onSelect: (id: string) => void;
}): ReactElement {
  return (
    <ListItemButton
      selected={selected}
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(row.id)}
      sx={{ alignItems: "flex-start", gap: 1.25, borderRadius: 1.5, minHeight: 56 }}
    >
      <Dot tone={row.tone} />
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="subtitle2" component="span" sx={{ display: "block" }} noWrap>
          {row.name}
        </Typography>
        <Typography
          variant="body2"
          color="text.secondary"
          component="span"
          sx={{ display: "block" }}
          noWrap
        >
          {row.where}
        </Typography>
        <Typography
          variant="body2"
          component="span"
          sx={{
            display: "block",
            fontWeight: 600,
            color:
              row.tone === "you"
                ? "warning.dark"
                : row.tone === "working"
                  ? "primary.main"
                  : "text.secondary",
          }}
        >
          {row.status}
        </Typography>
      </Box>
    </ListItemButton>
  );
}

function Rows({
  active,
  history,
  selectedId,
  onSelect,
  onNew,
  inSheet = false,
}: RowsProps): ReactElement {
  const [historyOpen, setHistoryOpen] = useState(true);

  return (
    <Stack spacing={0.5}>
      {inSheet ? (
        <Button
          variant="contained"
          size="large"
          fullWidth
          startIcon={<AddRounded />}
          onClick={onNew}
          sx={{ minHeight: 48 }}
        >
          New intake
        </Button>
      ) : (
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          sx={{ px: 0.5, pb: 0.5 }}
        >
          <Typography component="h2" variant="h4">
            Intakes
          </Typography>
          <Button size="small" variant="contained" startIcon={<AddRounded />} onClick={onNew}>
            New intake
          </Button>
        </Stack>
      )}

      <Typography variant="overline" color="text.secondary" sx={{ px: 0.5 }}>
        {`Open (${String(active.length)})`}
      </Typography>
      <List disablePadding aria-label="Active intakes" sx={{ display: "grid", gap: 0.5 }}>
        {active.map((row) => (
          <Row key={row.id} row={row} selected={row.id === selectedId} onSelect={onSelect} />
        ))}
      </List>

      {history.length > 0 && (
        <>
          <Button
            color="inherit"
            onClick={() => setHistoryOpen((open) => !open)}
            aria-expanded={historyOpen}
            endIcon={historyOpen ? <ExpandLessRounded /> : <ExpandMoreRounded />}
            sx={{ justifyContent: "space-between", color: "text.secondary", mt: 1 }}
          >
            History ({history.length})
          </Button>
          <Collapse in={historyOpen}>
            <List disablePadding aria-label="Finished intakes" sx={{ display: "grid", gap: 0.5 }}>
              {history.map((row) => (
                <Row key={row.id} row={row} selected={row.id === selectedId} onSelect={onSelect} />
              ))}
            </List>
          </Collapse>
        </>
      )}
    </Stack>
  );
}

/** Beside the page on a wide screen. */
export function IntakeSidebar(props: RowsProps): ReactElement {
  return (
    <Box component="nav" aria-label="Intakes" sx={{ position: { md: "sticky" }, top: { md: 16 } }}>
      <Rows {...props} />
    </Box>
  );
}

/**
 * On a phone the list is out of the way: the current intake is one button, and
 * it says if another intake is waiting for you, so nothing is missed behind it.
 */
export function IntakeSwitcher(props: RowsProps): ReactElement {
  const [open, setOpen] = useState(false);
  const all = [...props.active, ...props.history];
  const current = all.find((row) => row.id === props.selectedId);
  const waiting = props.active.filter((row) => row.id !== props.selectedId && row.needsYou > 0);

  return (
    <>
      <SwitcherBar
        kind="Intake"
        title={current?.name ?? "Intakes"}
        detail={current === undefined ? undefined : `${current.where} · ${current.status}`}
        count={String(all.length)}
        pill={waiting.length === 0 ? undefined : `${String(waiting.length)} needs you`}
        onOpen={() => setOpen(true)}
      />
      <SwitcherSheet open={open} title="Your intakes" onClose={() => setOpen(false)}>
        <Rows
          {...props}
          inSheet
          onSelect={(id) => {
            props.onSelect(id);
            setOpen(false);
          }}
          onNew={() => {
            props.onNew();
            setOpen(false);
          }}
        />
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          Other intakes keep reading while you look at this one.
        </Typography>
      </SwitcherSheet>
    </>
  );
}
