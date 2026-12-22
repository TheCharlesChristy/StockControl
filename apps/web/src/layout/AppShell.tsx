import ChatBubbleOutlineRounded from "@mui/icons-material/ChatBubbleOutlineRounded";
import QrCodeScannerRounded from "@mui/icons-material/QrCodeScannerRounded";
import UnfoldMoreRounded from "@mui/icons-material/UnfoldMoreRounded";
import {
  Alert,
  AppBar,
  Avatar,
  Box,
  Button,
  ButtonBase,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Snackbar,
  Stack,
  Tooltip,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { Link as RouterLink, Outlet, useLocation, useNavigate } from "react-router-dom";

import { useApi, useResource } from "../api/ApiContext";
import { useAuth } from "../auth/AuthContext";
import { AlertsBell } from "../components/AlertsBell";
import { Brand } from "../components/Brand";
import { ConsoleErrorNotifications } from "../components/ConsoleErrorNotifications";
import { GlobalSearch } from "../components/GlobalSearch";
import { PageHelp } from "../components/PageHelp";
import { ReportIssueDialog } from "../components/ReportIssueDialog";
import { ScanSheetHost } from "../components/ScanSheetHost";
import { QUEUE_CHANGED_EVENT } from "../features/stock-capture/queue-events";
import { isLegalPath } from "../legal/documents";
import { LegalLinks } from "../legal/LegalLinks";
import { useOffline } from "../offline/OfflineContext";
import { OfflinePrompt, OfflineStatusBar } from "../offline/OfflineUi";
import { LEGAL_PATH } from "../app/paths";
import { placeRoute, sectionsForUser, type SectionId } from "../navigation";
import { colours } from "../theme";
import { BAR_CLEARANCE, BottomBar } from "./BottomBar";
import { CountBadge } from "./CountBadge";
import { HeaderSlotContext } from "./HeaderSlot";
import { BackLinkButton, PageChromeContext, type BackTarget, type PageChrome } from "./PageChrome";
import { GOODS_IN_PATH, PageActionsSlot, pageActionsRowSx, SectionTabs } from "./SectionTabs";

const drawerWidth = 216;
const PHONE_BAR_HEIGHT = 60;
const DESKTOP_BAR_HEIGHT = 72;
const QUEUE_COUNT_REFRESH_MS = 30_000;
/** Wide enough for a table, narrow enough that a row is still one line to the eye. */
const CONTENT_WIDTH = 1360;

/*
 * Pages that are not part of a section but have one fixed name. Anything that
 * is neither here nor a tab is a page about one thing (a part, a job, an
 * order), and that page says what it is called itself.
 */
const OTHER_PAGE_TITLES: Readonly<Record<string, string>> = {
  "/profile": "Profile",
  "/activity": "Your activity",
  "/assistant": "Assistant",
};

/*
 * Shared by the workspace sections and the privacy entry beneath them, so the
 * two cannot drift into looking like different kinds of control.
 */
const navigationButtonSx = {
  flex: "none",
  minHeight: 46,
  px: 1.5,
  gap: 1.5,
  borderRadius: "8px",
  color: "rgba(255,255,255,0.78)",
  "& .MuiListItemIcon-root": { minWidth: 0, color: "inherit" },
  "& .MuiListItemText-primary": { fontSize: "1.0625rem", fontWeight: 500 },
  "&:hover": { color: "#FFFFFF", bgcolor: "rgba(255,255,255,0.08)" },
  "&.Mui-focusVisible": { outlineColor: "#FFFFFF", outlineOffset: -3 },
  "&.Mui-selected": {
    color: "#FFFFFF",
    bgcolor: "rgba(234,240,252,0.14)",
    boxShadow: "inset 3px 0 0 #FFFFFF",
    "&:hover": { bgcolor: "rgba(234,240,252,0.2)" },
    "& .MuiListItemText-primary": { fontWeight: 700 },
  },
} as const;

function initials(displayName: string): string {
  return displayName
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

export function AppShell(): ReactElement | null {
  const api = useApi();
  const { user, features, signOut } = useAuth();
  const theme = useTheme();
  const desktopNavigation = useMediaQuery(theme.breakpoints.up("md"));
  const location = useLocation();
  const navigate = useNavigate();
  const [scanOpen, setScanOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  const [searchSlot, setSearchSlot] = useState<HTMLElement | null>(null);
  const [tabsSlot, setTabsSlot] = useState<HTMLElement | null>(null);
  const [menuSlot, setMenuSlot] = useState<HTMLElement | null>(null);
  const [back, setBack] = useState<BackTarget | null>(null);
  const [searchClaims, setSearchClaims] = useState(0);
  const claimSearch = useCallback(() => {
    setSearchClaims((claims) => claims + 1);

    return (): void => setSearchClaims((claims) => claims - 1);
  }, []);
  const [accountMenuAnchor, setAccountMenuAnchor] = useState<HTMLElement | null>(null);
  const [reportIssueOpen, setReportIssueOpen] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const offline = useOffline();
  const loadIssueReporting = useCallback(
    (signal: AbortSignal) => api.issueReportingConfiguration(signal),
    [api],
  );
  const issueReporting = useResource(loadIssueReporting);
  const issueReportingEnabled = issueReporting.data?.enabled === true;

  const sections = user === null ? [] : sectionsForUser(user, features);
  const placement = user === null ? undefined : placeRoute(user, location.pathname, features);
  const currentSection: SectionId | undefined = placement?.section?.id;
  const isOffice = user !== null && user.role !== "Engineer";

  /*
   * How many photographed items are waiting on this person, and how many stock
   * requests are waiting for a decision. Read when the page opens, each time
   * they move to another one, and every half minute while the tab is in front
   * of them so they do not go stale under the page. Both count rows in a table
   * and never touch the AI provider, which is why they may run on a timer when
   * nothing that costs money may.
   */
  const queueVisible = isOffice && features.stockCapture;
  const currentPath = location.pathname;
  const loadQueueSummary = useCallback(
    (signal: AbortSignal) =>
      queueVisible && currentPath !== ""
        ? api.getCaptureQueueSummary(signal)
        : Promise.resolve(null),
    [api, queueVisible, currentPath],
  );
  const queueSummary = useResource(loadQueueSummary);
  const waitingCount = queueSummary.data?.ready ?? 0;
  const reloadQueueSummary = queueSummary.reload;
  const loadPendingRequests = useCallback(
    (signal: AbortSignal) =>
      isOffice && currentPath !== ""
        ? api.listStockRequests({ status: "Pending", limit: 1 }, signal)
        : Promise.resolve(null),
    [api, isOffice, currentPath],
  );
  const pendingRequests = useResource(loadPendingRequests);
  const pendingRequestCount = pendingRequests.data?.total ?? 0;
  const reloadPendingRequests = pendingRequests.reload;
  useEffect(() => {
    if (!queueVisible && !isOffice) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        reloadQueueSummary();
        reloadPendingRequests();
      }
    }, QUEUE_COUNT_REFRESH_MS);
    window.addEventListener(QUEUE_CHANGED_EVENT, reloadQueueSummary);
    return (): void => {
      clearInterval(timer);
      window.removeEventListener(QUEUE_CHANGED_EVENT, reloadQueueSummary);
    };
  }, [queueVisible, isOffice, reloadQueueSummary, reloadPendingRequests]);

  const firstName = user?.displayName.split(" ")[0] ?? "";
  /* Undefined on a page about one thing, which has a name of its own. */
  const pageTitle =
    placement?.tab === undefined
      ? OTHER_PAGE_TITLES[location.pathname]
      : placement.section?.id === "home"
        ? `Hello ${firstName}`
        : placement.section?.label;
  const named = pageTitle !== undefined;
  const chrome = useMemo<PageChrome>(
    () => ({
      named,
      compact: !desktopNavigation,
      actionsSlot,
      searchSlot,
      menuSlot,
      tabsSlot,
      setBack,
      claimSearch,
    }),
    [named, desktopNavigation, actionsSlot, searchSlot, menuSlot, tabsSlot, claimSearch],
  );

  if (user === null) {
    return null;
  }

  /*
   * Signing out clears the remembered location as well as the session, so the
   * next sign-in starts at the dashboard rather than resuming wherever the last
   * person happened to stop.
   */
  const handleSignOut = (confirmed = false): void => {
    setAccountMenuAnchor(null);
    if (!confirmed && offline.queue.length > 0) {
      setConfirmSignOut(true);

      return;
    }
    signOut().then(
      () => {
        void navigate("/sign-in", { replace: true, state: null });
      },
      () => {
        /*
         * The server never heard, so the session is still live. Going to the
         * sign-in page anyway looked like signing out, then bounced straight
         * back in: on a shared phone that left the next person in the account.
         */
        setSignOutFailed(true);
      },
    );
  };

  /*
   * The map is the page: it runs edge to edge under the header, with nothing
   * round it, the way a mapping app does. The assistant keeps its padded
   * full-height frame.
   */
  const isMapPage = location.pathname === "/locations";
  const isAssistantPage = location.pathname === "/assistant";
  const isLocationWorkspace = isMapPage || isAssistantPage;
  /*
   * The capture page opens the same scan sheet from inside its own batch, so a
   * scan button that opened a second, batch-less one would be the same control
   * doing quietly different things on the one screen.
   */
  const ownsItsOwnScanner = location.pathname === GOODS_IN_PATH;
  const onLegalPage = isLegalPath(location.pathname, LEGAL_PATH);
  /*
   * An Engineer's item pages have no tab of their own, but they belong to
   * Stock. Known before the page has loaded, so there is a way back even from
   * a page that never does.
   */
  const backTarget: BackTarget =
    back ??
    (location.pathname.startsWith("/inventory/") && user.role === "Engineer"
      ? { to: "/stock", label: "Stock" }
      : placement?.section !== undefined
        ? { to: placement.section.landingPath, label: placement.section.label }
        : { to: "/dashboard", label: "Home" });
  /* The search on this page has the map beside it, which is the only other tab. */
  const mapIsBesideSearch = !desktopNavigation && location.pathname === "/stock";
  const showTabs =
    !mapIsBesideSearch &&
    placement?.section !== undefined &&
    placement.tab !== undefined &&
    placement.section.visibleTabs.length > 1;
  const sectionBadges: Partial<Record<SectionId, number>> = { jobs: pendingRequestCount };

  const avatar = (
    <Avatar
      src={user.profilePhotoUrl ?? undefined}
      alt=""
      sx={{
        width: 34,
        height: 34,
        color: "primary.main",
        bgcolor: "primary.light",
        fontSize: "0.875rem",
        fontWeight: 700,
      }}
    >
      {initials(user.displayName)}
    </Avatar>
  );

  const drawerContent = (
    <Stack sx={{ height: "100%", px: 1.75, pt: 2, pb: 1.5 }} aria-label="Primary navigation">
      <Box sx={{ mb: 2 }}>
        <Brand compact inverse />
      </Box>
      <List
        component="nav"
        aria-label="Workspace"
        disablePadding
        sx={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          gap: 0.5,
          overflowY: "auto",
        }}
      >
        {sections.map((section) => {
          const Icon = section.icon;
          const count = sectionBadges[section.id] ?? 0;

          return (
            /*
             * `describeChild` matters: without it MUI makes the tooltip the
             * link's accessible name, so screen readers would announce the
             * description instead of the section it leads to.
             */
            <Tooltip key={section.id} title={section.description} placement="right" describeChild>
              <ListItemButton
                component={RouterLink}
                to={section.landingPath}
                selected={currentSection === section.id}
                sx={navigationButtonSx}
              >
                <ListItemIcon>
                  <Icon />
                </ListItemIcon>
                <ListItemText primary={section.label} />
                {count > 0 && (
                  <CountBadge count={count} label={`${String(count)} waiting for a decision`} />
                )}
              </ListItemButton>
            </Tooltip>
          );
        })}
        {/*
          Always in the menu, for every role: the notice is of no use if the
          only way to find it is a small link at the foot of a long page.
        */}
        <ListItemButton
          component={RouterLink}
          to={LEGAL_PATH}
          selected={onLegalPage}
          sx={{
            ...navigationButtonSx,
            mt: "auto",
            minHeight: 40,
            "& .MuiListItemText-primary": { fontSize: "0.9375rem" },
          }}
        >
          <ListItemText primary="Privacy and legal" />
        </ListItemButton>
      </List>
      <ButtonBase
        onClick={(event) => setAccountMenuAnchor(event.currentTarget)}
        aria-label={`Your account. Signed in as ${user.displayName}, ${user.role}`}
        aria-haspopup="menu"
        aria-expanded={accountMenuAnchor !== null}
        sx={{
          flex: "none",
          mt: 1,
          p: 1,
          gap: 1.25,
          justifyContent: "flex-start",
          textAlign: "left",
          borderRadius: "10px",
          color: "#FFFFFF",
          bgcolor: "rgba(255,255,255,0.07)",
          border: "1px solid rgba(255,255,255,0.09)",
          "&:hover": { bgcolor: "rgba(255,255,255,0.12)" },
          "&.Mui-focusVisible": { outlineColor: "#FFFFFF" },
        }}
      >
        {avatar}
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography noWrap sx={{ fontWeight: 700, lineHeight: 1.25 }}>
            {user.displayName}
          </Typography>
          <Typography
            noWrap
            variant="caption"
            component="p"
            sx={{ color: "rgba(255,255,255,0.72)" }}
          >
            {user.role}
          </Typography>
        </Box>
        <UnfoldMoreRounded fontSize="small" sx={{ color: "rgba(255,255,255,0.72)" }} />
      </ButtonBase>
    </Stack>
  );

  const tabs = showTabs ? (
    <SectionTabs
      section={placement.section}
      activePath={placement.tab.path}
      badges={{ "/requests": pendingRequestCount }}
      addStock={
        placement.section.id === "stock" && queueVisible
          ? {
              waiting: waitingCount,
              /* These two have a main button of their own. */
              main: !["/vans", "/stocktakes"].includes(placement.tab.path),
            }
          : undefined
      }
      actionsRef={setActionsSlot}
    />
  ) : (
    <>
      <Box
        ref={setTabsSlot}
        sx={{
          minWidth: 0,
          maxWidth: "100%",
          width: { xs: "100%", md: "auto" },
          "&:empty": { display: "none" },
        }}
      />
      <Box sx={pageActionsRowSx}>
        <PageActionsSlot actionsRef={setActionsSlot} />
      </Box>
    </>
  );

  return (
    <Box sx={{ minHeight: "100dvh", bgcolor: "background.default" }}>
      <Box
        component="a"
        href="#main-content"
        sx={{
          position: "fixed",
          zIndex: theme.zIndex.modal + 1,
          top: 8,
          left: 8,
          px: 2,
          py: 1,
          color: "#FFFFFF",
          bgcolor: "primary.dark",
          borderRadius: 1,
          transform: "translateY(-150%)",
          transition: "transform 120ms ease",
          "&:focus": {
            transform: "translateY(0)",
          },
        }}
      >
        Skip to main content
      </Box>

      <AppBar
        position="fixed"
        color="inherit"
        elevation={0}
        className="no-print"
        sx={{
          width: { md: `calc(100% - ${String(drawerWidth)}px)` },
          ml: { md: `${String(drawerWidth)}px` },
          bgcolor: "#FFFFFF",
        }}
      >
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: { xs: 0, md: 1 },
            height: { xs: PHONE_BAR_HEIGHT, md: DESKTOP_BAR_HEIGHT },
            maxWidth: { md: CONTENT_WIDTH },
            boxSizing: "border-box",
            pl: { xs: 2, sm: 3, md: 4 },
            pr: { xs: 0.75, sm: 2, md: 4 },
          }}
        >
          {desktopNavigation ? (
            <Box sx={{ flex: 1, minWidth: 0, maxWidth: 520 }}>
              <Box ref={setSearchSlot} sx={{ "&:empty": { display: "none" } }} />
              {searchClaims === 0 && <GlobalSearch />}
            </Box>
          ) : (
            <Box sx={{ flex: 1, minWidth: 0 }}>
              {named ? (
                <Typography component="h1" variant="h1" noWrap sx={{ fontSize: "1.75rem" }}>
                  {pageTitle}
                </Typography>
              ) : (
                <Box sx={{ ml: -0.75 }}>
                  <BackLinkButton {...backTarget} />
                </Box>
              )}
            </Box>
          )}
          <Stack
            direction="row"
            spacing={{ xs: 0, md: 0.5 }}
            alignItems="center"
            sx={{ ml: "auto", flex: "none" }}
          >
            {desktopNavigation && !ownsItsOwnScanner && (
              <Button
                startIcon={<QrCodeScannerRounded />}
                aria-label="Scan an item"
                data-help-target="scan-item"
                data-track="scan.open"
                onClick={() => setScanOpen(true)}
                sx={{ minHeight: 44 }}
              >
                Scan
              </Button>
            )}
            {desktopNavigation && isOffice && (
              <Button
                component={RouterLink}
                to="/assistant"
                startIcon={<ChatBubbleOutlineRounded />}
                aria-label="Ask the Assistant"
                data-track="assistant.open"
                sx={{ minHeight: 44 }}
              >
                Ask
              </Button>
            )}
            <Box ref={setMenuSlot} sx={{ "&:empty": { display: "none" } }} />
            <AlertsBell />
            {/* Help lives in the account menu on a phone, where the bar has no room. */}
            <PageHelp
              path={location.pathname}
              role={user.role}
              hideTrigger={!desktopNavigation}
              open={desktopNavigation ? undefined : helpOpen}
              onOpenChange={setHelpOpen}
            />
            {!desktopNavigation && (
              <IconButton
                onClick={(event) => setAccountMenuAnchor(event.currentTarget)}
                aria-label="Your account"
                aria-haspopup="menu"
                aria-expanded={accountMenuAnchor !== null}
                sx={{ p: 0.5, minWidth: 44, minHeight: 44 }}
              >
                {avatar}
              </IconButton>
            )}
          </Stack>
        </Box>
      </AppBar>

      <Menu
        anchorEl={accountMenuAnchor}
        open={accountMenuAnchor !== null}
        onClose={() => setAccountMenuAnchor(null)}
        slotProps={{ list: { "aria-label": "Your account" } }}
      >
        <Box sx={{ px: 2, py: 1 }}>
          <Typography sx={{ fontWeight: 800 }}>{user.displayName}</Typography>
          <Typography variant="caption" color="text.secondary">
            {user.role}
          </Typography>
        </Box>
        <Divider />
        <MenuItem
          component={RouterLink}
          to="/profile"
          onClick={() => setAccountMenuAnchor(null)}
          sx={{ minHeight: 48 }}
        >
          Profile and alerts
        </MenuItem>
        {user.role === "Engineer" && (
          <MenuItem
            component={RouterLink}
            to="/activity"
            onClick={() => setAccountMenuAnchor(null)}
            sx={{ minHeight: 48 }}
          >
            My activity
          </MenuItem>
        )}
        {!desktopNavigation && (
          <MenuItem
            onClick={() => {
              setAccountMenuAnchor(null);
              setHelpOpen(true);
            }}
            sx={{ minHeight: 48 }}
          >
            How to use this page
          </MenuItem>
        )}
        {issueReportingEnabled && (
          <MenuItem
            onClick={() => {
              setAccountMenuAnchor(null);
              setReportIssueOpen(true);
            }}
            sx={{ minHeight: 48 }}
          >
            Report an issue
          </MenuItem>
        )}
        <MenuItem
          component={RouterLink}
          to={LEGAL_PATH}
          onClick={() => setAccountMenuAnchor(null)}
          sx={{ minHeight: 48 }}
        >
          Privacy and legal
        </MenuItem>
        <Divider />
        <MenuItem onClick={() => handleSignOut()} sx={{ minHeight: 48, color: "error.main" }}>
          Sign out
        </MenuItem>
      </Menu>

      {desktopNavigation && (
        <Drawer
          id="primary-navigation"
          variant="permanent"
          open
          slotProps={{
            paper: {
              sx: {
                width: drawerWidth,
                boxSizing: "border-box",
                borderRight: 0,
                bgcolor: colours.navy,
              },
            },
          }}
        >
          {drawerContent}
        </Drawer>
      )}

      <Box
        component="main"
        id="main-content"
        tabIndex={-1}
        sx={{
          /*
           * The chat pins its box to the bottom of the page, so on a phone the
           * page must end where the bar begins; 100dvh would run it underneath.
           */
          minHeight: isAssistantPage
            ? { xs: `calc(100dvh - ${BAR_CLEARANCE})`, md: "100dvh" }
            : "100dvh",
          height: isLocationWorkspace
            ? { xs: `calc(100dvh - ${BAR_CLEARANCE})`, md: "100dvh" }
            : undefined,
          ml: { md: `${String(drawerWidth)}px` },
          pt: { xs: `${String(PHONE_BAR_HEIGHT)}px`, md: `${String(DESKTOP_BAR_HEIGHT)}px` },
          overflow:
            isMapPage || isAssistantPage
              ? "hidden"
              : isLocationWorkspace
                ? { xs: "auto", lg: "hidden" }
                : undefined,
        }}
      >
        <Box
          sx={{
            width: "100%",
            maxWidth: isMapPage || isAssistantPage ? "none" : CONTENT_WIDTH,
            px: isMapPage || isAssistantPage ? 0 : { xs: 2, sm: 3, md: 4 },
            py:
              isMapPage || isAssistantPage
                ? 0
                : isLocationWorkspace
                  ? { xs: 1.5, md: 2 }
                  : { xs: 1, md: 1 },
            /*
             * Room for the bar that floats over the bottom of the page on a
             * phone. Without it the last row of a long table is the one you
             * scrolled all the way down to read and cannot.
             */
            pb:
              isMapPage || isAssistantPage
                ? 0
                : isLocationWorkspace
                  ? { xs: 1.5, md: 2 }
                  : { xs: `calc(${BAR_CLEARANCE} + 24px)`, md: 6 },
            height: isLocationWorkspace ? "100%" : undefined,
            display: isLocationWorkspace ? "flex" : undefined,
            flexDirection: isLocationWorkspace ? "column" : undefined,
            boxSizing: "border-box",
          }}
        >
          <OfflineStatusBar />
          {!named && desktopNavigation && (
            <Box sx={{ ml: -0.75 }}>
              <BackLinkButton {...backTarget} />
            </Box>
          )}
          {named && (
            <Box
              className="no-print"
              sx={{
                flex: "none",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                columnGap: 3.5,
                rowGap: 1,
                /* The map and the chat run to the edges, so their heading keeps its own margin. */
                px: isLocationWorkspace ? { xs: 2, sm: 3, md: 4 } : 0,
                pt: { md: 1 },
                pb: { xs: 1, md: 1.5 },
              }}
            >
              {desktopNavigation && (
                <Typography component="h1" variant="h1" noWrap sx={{ flex: "none" }}>
                  {pageTitle}
                </Typography>
              )}
              {/* A page may put its own "which one" control here; see HeaderSlot. */}
              <Box
                ref={setTitleSlot}
                sx={{ minWidth: 0, display: "flex", "&:empty": { display: "none" } }}
              />
              {tabs}
            </Box>
          )}
          <PageChromeContext.Provider value={chrome}>
            <HeaderSlotContext.Provider value={titleSlot}>
              <Outlet />
            </HeaderSlotContext.Provider>
          </PageChromeContext.Provider>

          {/*
            Where a person looks for it. The notice is no use to anybody if
            the only way to reach it is to know the URL.
          */}
          {!isLocationWorkspace && (
            <Box component="footer" sx={{ mt: 6, pt: 2, borderTop: 1, borderColor: "divider" }}>
              <LegalLinks />
            </Box>
          )}
        </Box>
      </Box>

      {!desktopNavigation && (
        <BottomBar
          sections={sections}
          currentSection={currentSection}
          isEngineer={user.role === "Engineer"}
          badges={sectionBadges}
          onScan={() => setScanOpen(true)}
          scanDisabled={ownsItsOwnScanner}
          assistantAvailable={isOffice}
          assistantSelected={location.pathname === "/assistant"}
        />
      )}
      <ScanSheetHost open={scanOpen} onClose={() => setScanOpen(false)} />
      <OfflinePrompt />
      <Dialog open={confirmSignOut} onClose={() => setConfirmSignOut(false)}>
        <DialogTitle>Sign out with things still to send?</DialogTitle>
        <DialogContent>
          <Typography>
            {offline.queue.length === 1
              ? "One action is saved on this phone and has not been sent."
              : `${String(offline.queue.length)} actions are saved on this phone and have not been sent.`}{" "}
            They stay here and are sent the next time you sign in with a signal.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmSignOut(false)}>Stay signed in</Button>
          <Button
            color="error"
            onClick={() => {
              setConfirmSignOut(false);
              handleSignOut(true);
            }}
          >
            Sign out anyway
          </Button>
        </DialogActions>
      </Dialog>
      {issueReportingEnabled && reportIssueOpen && (
        <ReportIssueDialog page={location.pathname} onClose={() => setReportIssueOpen(false)} />
      )}
      <Snackbar
        open={signOutFailed}
        autoHideDuration={8000}
        onClose={() => setSignOutFailed(false)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      >
        <Alert severity="error" onClose={() => setSignOutFailed(false)}>
          You are still signed in. StockControl could not be reached, so try signing out again when
          you have a signal.
        </Alert>
      </Snackbar>
      <ConsoleErrorNotifications
        page={location.pathname}
        reportingEnabled={issueReportingEnabled}
      />
    </Box>
  );
}
