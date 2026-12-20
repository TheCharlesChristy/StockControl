import CheckCircleRounded from "@mui/icons-material/CheckCircleRounded";
import RadioButtonUncheckedRounded from "@mui/icons-material/RadioButtonUncheckedRounded";
import { Box, Button, Divider, Paper, Stack, Typography } from "@mui/material";
import type { OfficeDashboardResponse } from "@stockcontrol/contracts";
import { useState, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { useCapability } from "../auth/useCapability";

interface SetupStep {
  readonly label: string;
  readonly hint: string;
  readonly done: boolean;
  readonly to: string;
  readonly action: string;
}

/**
 * Shown to Office and Admin until the three things a new installation cannot
 * work without exist: somewhere to keep stock, some items, and some stock. It
 * reads what is in the database rather than remembering what was clicked, so it
 * cannot drift, and it needs no storage on the device: the cookie policy
 * promises there is none beyond what it lists, so "hide it" lasts one visit.
 */
export function SetupChecklist({
  setup,
}: {
  readonly setup: OfficeDashboardResponse["setup"];
}): ReactElement | null {
  const [hidden, setHidden] = useState(false);
  const canManageUsers = useCapability("manageUsers");
  const canManageLocations = useCapability("manageLocations");

  const steps: readonly SetupStep[] = [
    {
      label: "Add your first location",
      hint: canManageLocations
        ? "Draw a store on the map, such as your main store or a shelf."
        : "An Admin draws stores on the map.",
      done: setup.hasStore,
      to: "/locations",
      action: "Open locations",
    },
    {
      label: "Add your parts",
      hint: "Import them from a spreadsheet, or add them one at a time.",
      done: setup.hasItems,
      to: "/inventory/import",
      action: "Import a spreadsheet",
    },
    {
      label: "Put stock on your shelves",
      hint: "Include an opening quantity and a location in the spreadsheet, or receive stock from an item.",
      done: setup.hasStock,
      to: "/inventory/import",
      action: "Import with quantities",
    },
    {
      label: "Invite a teammate",
      hint: canManageUsers
        ? "Give each engineer their own sign-in."
        : "An Admin can add engineers and office staff.",
      done: setup.hasTeammate,
      to: "/team",
      action: "Open team",
    },
  ];

  const essentials = steps.slice(0, 3);

  if (hidden || essentials.every((step) => step.done)) {
    return null;
  }

  const doneCount = steps.filter((step) => step.done).length;
  const next = steps.find((step) => !step.done);

  return (
    <Paper variant="outlined" data-help-target="setup-checklist" aria-label="Getting started">
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        spacing={1}
        sx={{ px: 2.5, py: 2 }}
      >
        <Typography variant="h3" component="h2">
          Getting started{" "}
          <Typography component="span" color="text.secondary">
            {doneCount} of {steps.length}
          </Typography>
        </Typography>
        <Button size="small" onClick={() => setHidden(true)} sx={{ minHeight: 44 }}>
          Hide for now
        </Button>
      </Stack>
      <Divider />
      <Stack divider={<Divider />}>
        {steps.map((step) => (
          <Stack
            key={step.label}
            direction="row"
            spacing={1.5}
            alignItems="center"
            useFlexGap
            flexWrap="wrap"
            sx={{ px: 2.5, py: 1.5 }}
          >
            {step.done ? (
              <CheckCircleRounded color="success" aria-label="Done" />
            ) : (
              <RadioButtonUncheckedRounded color="disabled" aria-label="Not done yet" />
            )}
            <Box sx={{ flex: "1 1 220px", minWidth: 0 }}>
              <Typography fontWeight={step === next ? 700 : 500}>{step.label}</Typography>
              {!step.done && (
                <Typography variant="body2" color="text.secondary">
                  {step.hint}
                </Typography>
              )}
            </Box>
            {step === next && (
              <Button
                component={RouterLink}
                to={step.to}
                variant="contained"
                size="small"
                sx={{ minHeight: 44, flexShrink: 0, ml: { xs: 4.5, sm: 0 } }}
              >
                {step.action}
              </Button>
            )}
          </Stack>
        ))}
      </Stack>
    </Paper>
  );
}
