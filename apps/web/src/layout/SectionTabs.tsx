import AddRounded from "@mui/icons-material/AddRounded";
import { Box, Button, Tab, Tabs } from "@mui/material";
import { useState, type ReactElement } from "react";
import { Link as RouterLink, useLocation } from "react-router-dom";

import type { VisibleSection } from "../navigation";

export const GOODS_IN_PATH = "/stock-capture";
export const BOOK_IN_PATH = "/book-in";

interface SectionTabsProps {
  readonly section: VisibleSection;
  readonly activePath: string;
  /** Counts shown on a tab, keyed by the tab's address. A zero shows nothing. */
  readonly badges?: Readonly<Record<string, number>>;
  /**
   * The one main action of the Stock section. It is a button beside the tabs,
   * not a tab, because it starts a piece of work rather than showing a list.
   */
  readonly addStock?: { readonly waiting: number } | undefined;
  /** The map runs edge to edge, so its strip pads and rules itself off. */
  readonly edgeToEdge?: boolean;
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
  edgeToEdge = false,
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
    <Box
      className="no-print"
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1,
        mb: edgeToEdge ? 0 : 2,
        px: edgeToEdge ? { xs: 1, sm: 2 } : 0,
        flex: "none",
        borderBottom: 1,
        borderColor: "divider",
        ...(edgeToEdge ? { bgcolor: "background.paper" } : {}),
      }}
    >
      <Tabs
        value={activePath}
        aria-label={`${section.label} pages`}
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        sx={{ flex: 1, minWidth: 0 }}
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
                <Box
                  component="span"
                  aria-hidden="true"
                  sx={{
                    px: 0.75,
                    borderRadius: 99,
                    bgcolor: "#FFB020",
                    color: "#1A1A1A",
                    fontSize: "0.72rem",
                    fontWeight: 800,
                    lineHeight: 1.6,
                  }}
                >
                  {count}
                </Box>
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
      {addStock !== undefined && (
        <Button
          component={RouterLink}
          to={BOOK_IN_PATH}
          variant="contained"
          size="small"
          aria-label={
            addStock.waiting > 0
              ? `Book in a delivery, ${String(addStock.waiting)} waiting for you`
              : "Book in a delivery"
          }
          startIcon={<AddRounded />}
          sx={{
            flex: "none",
            minHeight: 40,
            minWidth: 40,
            px: { xs: 1, sm: 1.75 },
            "& .MuiButton-startIcon": { mr: { xs: 0, sm: 0.5 }, ml: { xs: 0, sm: -0.5 } },
          }}
        >
          <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>
            Book in a delivery
          </Box>
          <Box component="span" sx={{ display: { xs: "inline", sm: "none" } }}>
            Book in
          </Box>
          {addStock.waiting > 0 && (
            <Box
              component="span"
              aria-hidden="true"
              sx={{
                ml: 0.75,
                px: 0.75,
                borderRadius: 99,
                bgcolor: "#FFB020",
                color: "#1A1A1A",
                fontSize: "0.72rem",
                fontWeight: 800,
              }}
            >
              {addStock.waiting}
            </Box>
          )}
        </Button>
      )}
    </Box>
  );
}
