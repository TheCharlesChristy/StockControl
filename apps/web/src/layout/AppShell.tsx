import AutoAwesomeRounded from "@mui/icons-material/AutoAwesomeRounded";
import BugReportRounded from "@mui/icons-material/BugReportRounded";
import LogoutRounded from "@mui/icons-material/LogoutRounded";
import PrivacyTipRounded from "@mui/icons-material/PrivacyTipRounded";
import {
  Alert,
  AppBar,
  Avatar,
  Box,
  Button,
  Chip,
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
  Toolbar,
  Tooltip,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useCallback, useEffect, useState, type ReactElement } from "react";
import { Link as RouterLink, Outlet, useLocation, useNavigate } from "react-router-dom";

import { useApi, useResource } from "../api/ApiContext";
import { useAuth } from "../auth/AuthContext";
import { AlertsBell } from "../components/AlertsBell";
import { Brand } from "../components/Brand";
import { ConsoleErrorNotifications } from "../components/ConsoleErrorNotifications";
import { GlobalSearch } from "../components/GlobalSearch";
import { ImagePreview } from "../components/ImagePreview";
import { PageHelp } from "../components/PageHelp";
import { ReportIssueDialog } from "../components/ReportIssueDialog";
import { ScanFab, ScanSheetHost } from "../components/ScanFab";
import { QUEUE_CHANGED_EVENT } from "../features/stock-capture/queue-events";
import { isLegalPath } from "../legal/documents";
import { LegalLinks } from "../legal/LegalLinks";
import { useOffline } from "../offline/OfflineContext";
import { OfflinePrompt, OfflineStatusBar } from "../offline/OfflineUi";
import { LEGAL_PATH } from "../app/paths";
import { placeRoute, sectionsForUser, type SectionId } from "../navigation";
import { BOTTOM_BAR_HEIGHT, BottomBar } from "./BottomBar";
import { HeaderSlotContext } from "./HeaderSlot";
import { GOODS_IN_PATH, SectionTabs } from "./SectionTabs";

const drawerWidth = 272;
const drawerBackground = "#071B3A";
const QUEUE_COUNT_REFRESH_MS = 30_000;
const BAR_CLEARANCE = `calc(${String(BOTTOM_BAR_HEIGHT)}px + env(safe-area-inset-bottom))`;

/*
 * Pages that are not part of a section but still deserve to be named in the
 * top bar. Without this the bar fell back to the product name, which told a
 * phone user nothing about where they were.
 */
const OTHER_PAGE_TITLES: Readonly<Record<string, string>> = {
  "/profile": "Profile",
  "/change-password": "Change password",
  "/activity": "Your activity",
};

/*
 * Shared by the workspace sections and the privacy entry beneath them, so the
 * two cannot drift into looking like different kinds of control.
 */
const navigationButtonSx = {
  mb: 0.25,
  /*
   * Rows no taller than a thumb needs (44px).
   */
  minHeight: 44,
  color: "rgba(255,255,255,0.72)",
  "& .MuiListItemIcon-root": {
    color: "inherit",
  },
  "&:hover": {
    color: "#FFFFFF",
    bgcolor: "rgba(255,255,255,0.08)",
  },
  "&.Mui-selected": {
    color: "#FFFFFF",
    bgcolor: "rgba(234, 240, 252, 0.14)",
    boxShadow: "inset 3px 0 0 #FFFFFF",
    "&:hover": {
      bgcolor: "rgba(234, 240, 252, 0.2)",
    },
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
  const pageTitle = onLegalPage
    ? "Privacy and legal"
    : (placement?.section?.label ??
      placement?.title ??
      OTHER_PAGE_TITLES[location.pathname] ??
      /* An Engineer's item pages have no tab of their own, but they belong to Stock. */
      (location.pathname.startsWith("/inventory/") ? "Stock" : undefined) ??
      "StockControl");
  const showTabs =
    placement?.section !== undefined &&
    placement.tab !== undefined &&
    placement.section.visibleTabs.length > 1;
  const sectionBadges: Partial<Record<SectionId, number>> = { jobs: pendingRequestCount };

  const drawerContent = (
    <Stack sx={{ height: "100%" }} aria-label="Primary navigation">
      <Box sx={{ px: 2.5, pt: 2.25, pb: 1.75 }}>
        <Brand inverse />
      </Box>
      <Divider sx={{ borderColor: "rgba(255,255,255,0.1)" }} />
      <List
        component="nav"
        aria-label="Workspace"
        sx={{ flex: 1, px: 1.5, py: 1, overflowY: "auto", bgcolor: drawerBackground }}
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
                <ListItemIcon sx={{ minWidth: 40 }}>
                  <Icon fontSize="small" />
                </ListItemIcon>
                <ListItemText
                  primary={section.label}
                  slotProps={{ primary: { fontSize: "0.9rem", fontWeight: 700 } }}
                />
                {count > 0 && (
                  <Chip
                    size="small"
                    label={String(count)}
                    aria-label={`${String(count)} waiting for a decision`}
                    sx={{ bgcolor: "#FFB020", color: "#1A1A1A", fontWeight: 800, height: 22 }}
                  />
                )}
              </ListItemButton>
            </Tooltip>
          );
        })}
        <Divider sx={{ borderColor: "rgba(255,255,255,0.1)", my: 1 }} />
        {/*
          Always in the menu, for every role: the notice is of no use if the
          only way to find it is a small link at the foot of a long page.
        */}
        <ListItemButton
          component={RouterLink}
          to={LEGAL_PATH}
          selected={onLegalPage}
          sx={navigationButtonSx}
        >
          <ListItemIcon sx={{ minWidth: 40 }}>
            <PrivacyTipRounded fontSize="small" />
          </ListItemIcon>
          <ListItemText
            primary="Privacy and legal"
            slotProps={{ primary: { fontSize: "0.9rem", fontWeight: 700 } }}
          />
        </ListItemButton>
      </List>
      <Box sx={{ p: 1.5 }}>
        <Stack
          direction="row"
          alignItems="center"
          spacing={1.25}
          sx={{
            p: 1.25,
            borderRadius: 2,
            bgcolor: "rgba(255,255,255,0.07)",
            border: "1px solid rgba(255,255,255,0.09)",
          }}
        >
          <ImagePreview src={user.profilePhotoUrl} alt={`${user.displayName} profile photo`}>
            <Avatar
              src={user.profilePhotoUrl ?? undefined}
              alt={`${user.displayName} profile photo`}
              sx={{
                width: 38,
                height: 38,
                color: "primary.dark",
                bgcolor: "primary.light",
                fontSize: "0.85rem",
                fontWeight: 800,
                textDecoration: "none",
              }}
            >
              {initials(user.displayName)}
            </Avatar>
          </ImagePreview>
          {/* Named so the two lines are announced as one fact, not two stray strings. */}
          <Box role="group" aria-label="Signed in as" sx={{ minWidth: 0, flex: 1 }}>
            {/* The way to your own profile, which had no link anywhere before. */}
            <Box
              component={RouterLink}
              to="/profile"
              title="Your profile"
              sx={{ display: "block", textDecoration: "none" }}
            >
              <Typography noWrap sx={{ color: "#FFFFFF", fontSize: "0.84rem", fontWeight: 750 }}>
                {user.displayName}
              </Typography>
              <Typography noWrap variant="caption" sx={{ color: "rgba(255,255,255,0.6)" }}>
                {user.role}
              </Typography>
            </Box>
          </Box>
          <Tooltip title="Sign out">
            <IconButton
              size="small"
              onClick={() => handleSignOut()}
              aria-label="Sign out"
              sx={{ color: "rgba(255,255,255,0.72)" }}
            >
              <LogoutRounded fontSize="small" />
            </IconButton>
          </Tooltip>
        </Stack>
      </Box>
    </Stack>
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
        sx={{
          width: { md: `calc(100% - ${drawerWidth}px)` },
          ml: { md: `${drawerWidth}px` },
          borderBottom: "1px solid",
          borderColor: "divider",
          bgcolor: "rgba(255,255,255,0.92)",
          backdropFilter: "blur(12px)",
        }}
      >
        <Toolbar sx={{ minHeight: { xs: 64, sm: 70 } }}>
          <Stack direction="row" alignItems="center" spacing={1.5} sx={{ minWidth: 0, flex: 1 }}>
            <Box sx={{ minWidth: 0, flex: "0 1 auto" }}>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{
                  display: "block",
                  fontWeight: 750,
                  letterSpacing: "0.04em",
                }}
              >
                StockControl
              </Typography>
              <Typography noWrap component="p" sx={{ fontWeight: 800, lineHeight: 1.25 }}>
                {pageTitle}
              </Typography>
            </Box>
            {/* A page may put its own "which one" control here; see HeaderSlot. */}
            <Box ref={setTitleSlot} sx={{ minWidth: 0, flex: "0 1 auto", display: "flex" }} />
          </Stack>
          <Stack direction="row" spacing={{ xs: 0.25, sm: 1 }} alignItems="center">
            <GlobalSearch />
            {isOffice && (
              <Tooltip title="Ask the Assistant">
                <IconButton
                  component={RouterLink}
                  to="/assistant"
                  aria-label="Ask the Assistant"
                  data-track="assistant.open"
                  sx={{ minWidth: 44, minHeight: 44, color: "primary.main" }}
                >
                  <AutoAwesomeRounded fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
            <AlertsBell />
            {/* Help and reporting live in the account menu on a phone, where the bar has no room. */}
            <PageHelp
              path={location.pathname}
              role={user.role}
              hideTrigger={!desktopNavigation}
              open={desktopNavigation ? undefined : helpOpen}
              onOpenChange={setHelpOpen}
            />
            {desktopNavigation && issueReportingEnabled && (
              <Tooltip title="Report an issue">
                <IconButton
                  aria-label="Report an issue"
                  onClick={() => setReportIssueOpen(true)}
                  sx={{ minWidth: 44, minHeight: 44, color: "primary.main" }}
                >
                  <BugReportRounded fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
            {desktopNavigation ? (
              <Chip
                label={user.role}
                color={
                  user.role === "Admin" || user.role === "Maintainer" ? "secondary" : "primary"
                }
                variant="outlined"
                size="small"
              />
            ) : (
              <IconButton
                onClick={(event) => setAccountMenuAnchor(event.currentTarget)}
                aria-label="Your account"
                aria-haspopup="menu"
                aria-expanded={accountMenuAnchor !== null}
                sx={{ p: 0.5, minWidth: 44, minHeight: 44 }}
              >
                <Avatar
                  src={user.profilePhotoUrl ?? undefined}
                  alt=""
                  sx={{
                    width: 32,
                    height: 32,
                    color: "primary.dark",
                    bgcolor: "primary.light",
                    fontSize: "0.75rem",
                    fontWeight: 800,
                  }}
                >
                  {initials(user.displayName)}
                </Avatar>
              </IconButton>
            )}
          </Stack>
        </Toolbar>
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
        <MenuItem
          onClick={() => {
            setAccountMenuAnchor(null);
            setHelpOpen(true);
          }}
          sx={{ minHeight: 48 }}
        >
          How to use this page
        </MenuItem>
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
                color: "#FFFFFF",
                borderRight: 0,
                bgcolor: drawerBackground,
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
          ml: { md: `${drawerWidth}px` },
          pt: { xs: "64px", sm: "70px" },
          overflow:
            isMapPage || isAssistantPage
              ? "hidden"
              : isLocationWorkspace
                ? { xs: "auto", lg: "hidden" }
                : undefined,
          backgroundImage:
            "radial-gradient(circle at 95% 2%, rgba(0,48,157,0.06), transparent 28%)",
        }}
      >
        <Box
          sx={{
            width: "100%",
            maxWidth: isMapPage || isAssistantPage ? "none" : 1480,
            mx: "auto",
            px: isMapPage || isAssistantPage ? 0 : { xs: 2, sm: 3, lg: 4 },
            py:
              isMapPage || isAssistantPage
                ? 0
                : isLocationWorkspace
                  ? { xs: 1.5, md: 2 }
                  : { xs: 2.5, md: 4 },
            /*
             * Room for what floats over the bottom of the page: the bar on a
             * phone, the scan button on a desktop. Without it the last row of a
             * long table is the one you scrolled all the way down to read and
             * cannot.
             */
            pb:
              isMapPage || isAssistantPage
                ? 0
                : isLocationWorkspace
                  ? { xs: 1.5, md: 2 }
                  : { xs: `calc(${BAR_CLEARANCE} + 24px)`, md: 12 },
            height: isLocationWorkspace ? "100%" : undefined,
            display: isLocationWorkspace ? "flex" : undefined,
            flexDirection: isLocationWorkspace ? "column" : undefined,
            boxSizing: "border-box",
          }}
        >
          <OfflineStatusBar />
          {showTabs && (
            <SectionTabs
              section={placement.section}
              activePath={placement.tab.path}
              badges={{ "/requests": pendingRequestCount }}
              addStock={
                placement.section.id === "stock" && isOffice
                  ? { waiting: queueVisible ? waitingCount : 0 }
                  : undefined
              }
              edgeToEdge={isMapPage}
            />
          )}
          <HeaderSlotContext.Provider value={titleSlot}>
            <Outlet />
          </HeaderSlotContext.Provider>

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

      {desktopNavigation ? (
        !isLocationWorkspace && !ownsItsOwnScanner && <ScanFab onOpen={() => setScanOpen(true)} />
      ) : (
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
