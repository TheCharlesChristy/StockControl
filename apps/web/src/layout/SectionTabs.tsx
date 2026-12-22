import AddRounded from "@mui/icons-material/AddRounded";
import { Box, Button, Tab, Tabs } from "@mui/material";
import { useState, type ReactElement, type Ref } from "react";
import { Link as RouterLink, useLocation } from "react-router-dom";

import type { VisibleSection } from "../navigation";
import { CountBadge } from "./CountBadge";

export const GOODS_IN_PATH = "/stock-capture";

interface SectionTabsProps {
  readonly section: VisibleSection;
  readonly activePath: string;
  /** Counts shown on a tab, keyed by the tab's address. A zero shows nothing. */
  readonly badges?: Readonly<Record<string, number>>;
  /**
   * The one main action of the Stock section. It is a button beside the tabs,
   * not a tab, because it starts a piece of work rather than showing a list.
   */
  readonly addStock?: { readonly waiting: number; readonly main: boolean } | undefined;
  /** Where the page on show puts its own buttons, just before Add stock. */
  readonly actionsRef: Ref<HTMLElement>;
}

/** The row the buttons sit in. It takes no room on a page that has none. */
export const pageActionsRowSx = {
  display: "flex",
  flexWrap: "wrap",
  gap: 1.25,
  width: { xs: "100%", md: "auto" },
  ml: { md: "auto" },
  mb: { xs: 0.75, md: 0 },
  "& > .MuiButton-root, & > div > .MuiButton-root": { flex: { xs: "1 1 140px", md: "none" } },
  "&:not(:has(a, button))": { display: "none" },
} as const;

/** Where a page's own buttons land in that row. */
export function PageActionsSlot({
  actionsRef,
}: {
  readonly actionsRef: Ref<HTMLElement>;
}): ReactElement {
  return (
    <Box
      ref={actionsRef}
      sx={{
        /* On a phone they join the section's own button in one row of equals. */
        display: { xs: "contents", md: "flex" },
        flexWrap: "wrap",
        gap: 1.25,
        "&:empty": { display: "none" },
      }}
    />
  );
}

/**
 * The tabs along the top of a section's pages. Pages that used to be separate
 * menu entries sit here, one tap apart, in every role's own order.
 *
 * It stays mounted as the person moves between the tabs of one section, which
 * is what lets the logs put back the filters they had when the person returns
 * to them instead of wiping one list's filters to look at another.
 */
export function SectionTabs({
  section,
  activePath,
  badges = {},
  addStock,
  actionsRef,
}: SectionTabsProps): ReactElement {
  const location = useLocation();
  const [remembered, setRemembered] = useState<Readonly<Record<string, string>>>({});
  const remembersHere = section.visibleTabs.some(
    (tab) => tab.path === activePath && tab.remembersFilters === true,
  );

  // Adjusting state while rendering is the supported way to keep a value in
  // step with the URL without an effect that renders twice.
  if (remembersHere && remembered[activePath] !== location.search) {
    setRemembered({ ...remembered, [activePath]: location.search });
  }

  return (
    <>
      <Tabs
        value={activePath}
        aria-label={`${section.label} pages`}
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        sx={{
          minWidth: 0,
          maxWidth: "100%",
          /* On a phone the strip is the full width, so it needs its own line to sit on. */
          width: { xs: "100%", md: "auto" },
          borderBottom: { xs: 1, md: 0 },
          borderColor: { xs: "divider", md: "divider" },
        }}
      >
        {section.visibleTabs.map((tab) => {
          const count = badges[tab.path] ?? 0;
          const label =
            count > 0 ? (
              <Box
                component="span"
                sx={{ display: "inline-flex", alignItems: "center", gap: 0.75 }}
              >
                {tab.label}
                <CountBadge count={count} />
              </Box>
            ) : (
              tab.label
            );

          return (
            <Tab
              key={tab.path}
              value={tab.path}
              label={label}
              aria-label={count > 0 ? `${tab.label}, ${String(count)} waiting` : undefined}
              component={RouterLink}
              to={`${tab.path}${remembered[tab.path] ?? ""}`}
              sx={{ minHeight: 48, minWidth: 64 }}
            />
          );
        })}
      </Tabs>
      <Box sx={pageActionsRowSx}>
        <PageActionsSlot actionsRef={actionsRef} />
        {addStock !== undefined && (
          <Button
            component={RouterLink}
            to={GOODS_IN_PATH}
            variant={addStock.main ? "contained" : "outlined"}
            aria-label={
              addStock.waiting > 0
                ? `Add stock, ${String(addStock.waiting)} waiting for you`
                : "Add stock"
            }
            startIcon={<AddRounded />}
            sx={{ minHeight: { xs: 44, md: 48 } }}
          >
            Add stock
            {addStock.waiting > 0 && (
              <Box component="span" sx={{ ml: 1, display: "inline-flex" }}>
                <CountBadge count={addStock.waiting} />
              </Box>
            )}
          </Button>
        )}
      </Box>
    </>
  );
}
