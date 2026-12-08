import BugReportRounded from "@mui/icons-material/BugReportRounded";
import LogoutRounded from "@mui/icons-material/LogoutRounded";
import MenuRounded from "@mui/icons-material/MenuRounded";
import PrivacyTipRounded from "@mui/icons-material/PrivacyTipRounded";
import {
  Alert,
  AppBar,
  Avatar,
  Box,
  Button,
  Chip,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  ListSubheader,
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
import { ScanFab } from "../components/ScanFab";
import { QUEUE_CHANGED_EVENT } from "../features/stock-capture/queue-events";
import { isLegalPath } from "../legal/documents";
import { LegalLinks } from "../legal/LegalLinks";
import { LEGAL_PATH } from "../app/paths";
import { navigationForUser, navigationItems } from "../navigation";

const drawerWidth = 272;
const drawerBackground = "#071B3A";
const drawerBackgroundClear = "rgba(7, 27, 58, 0)";
const QUEUE_COUNT_REFRESH_MS = 30_000;

/*
 * Pages that are not a menu section but still deserve to be named in the top
 * bar. Without this the bar fell back to the product name, which told a phone
 * user nothing about where they were.
 */
const OTHER_PAGE_TITLES: Readonly<Record<string, string>> = {
  "/profile": "Profile",
  "/change-password": "Change password",
};

/*
 * Shared by the workspace sections and the privacy entry beneath them, so the
 * two cannot drift into looking like different kinds of control.
 */
const navigationButtonSx = {
  mb: 0.25,
  /*
   * Rows no taller than a thumb needs (44px), so an Admin's sections fit a
   * typical phone without scrolling the list far.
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
const primaryNavigationPaths = new Set(["/dashboard", "/inventory", "/jobs", "/requests"]);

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
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
  const [reportIssueOpen, setReportIssueOpen] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const loadIssueReporting = useCallback(
    (signal: AbortSignal) => api.issueReportingConfiguration(signal),
    [api],
  );
  const issueReporting = useResource(loadIssueReporting);
  const issueReportingEnabled = issueReporting.data?.enabled === true;

  /*
   * How many photographed items are waiting on this person. Read when the page
   * opens, each time they move to another one, and every half minute while the
   * tab is in front of them so it does not go stale under the queue page. It
   * counts rows in a table and never touches the AI provider, which is why it
   * may run on a timer when nothing that costs money may.
   */
  const queueVisible =
    user !== null &&
    navigationForUser(user, features).some((item) => item.path === "/stock-capture");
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
  useEffect(() => {
    if (!queueVisible) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") reloadQueueSummary();
    }, QUEUE_COUNT_REFRESH_MS);
    window.addEventListener(QUEUE_CHANGED_EVENT, reloadQueueSummary);
    return (): void => {
      clearInterval(timer);
      window.removeEventListener(QUEUE_CHANGED_EVENT, reloadQueueSummary);
    };
  }, [queueVisible, reloadQueueSummary]);

  if (user === null) {
    return null;
  }

  /*
   * Signing out clears the remembered location as well as the session, so the
   * next sign-in starts at the dashboard rather than resuming wherever the last
   * person happened to stop.
   */
  const handleSignOut = (): void => {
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

  const roleNavigation = navigationForUser(user, features);
  const primaryNavigation = roleNavigation.filter((item) => primaryNavigationPaths.has(item.path));
  const secondaryNavigation = roleNavigation.filter(
    (item) => !primaryNavigationPaths.has(item.path),
  );
  /*
   * The map is the page: it runs edge to edge under the header, with nothing
   * round it, the way a mapping app does. The assistant keeps its padded
   * full-height frame.
   */
  const isMapPage = location.pathname === "/locations";
  const isLocationWorkspace = isMapPage || location.pathname === "/assistant";
  /*
   * The capture page opens the same scan sheet from inside its own batch, so a
   * floating button that opened a second, batch-less one would be the same
   * control doing quietly different things on the one screen.
   */
  const ownsItsOwnScanner = location.pathname === "/stock-capture";
  /*
   * Longest matching prefix, so a detail route such as /inventory/:id still
   * names its section rather than falling back to the product name.
   */
  const currentNavigationItem = navigationItems
    .filter(
      (item) => location.pathname === item.path || location.pathname.startsWith(`${item.path}/`),
    )
    .sort((left, right) => right.path.length - left.path.length)[0];
  const onLegalPage = isLegalPath(location.pathname, LEGAL_PATH);
  const pageTitle = onLegalPage
    ? "Privacy and legal"
    : (currentNavigationItem?.label ?? OTHER_PAGE_TITLES[location.pathname] ?? "StockControl");

  const renderNavigation = (items: typeof roleNavigation): ReactElement[] =>
    items.map((item) => {
      const Icon = item.icon;

      return (
        /*
         * `describeChild` matters: without it MUI makes the tooltip the
         * link's accessible name, so screen readers would announce the
         * description instead of the section it leads to.
         */
        <Tooltip key={item.path} title={item.description} placement="right" describeChild>
          <ListItemButton
            component={RouterLink}
            to={item.path}
            selected={
              location.pathname === item.path || location.pathname.startsWith(`${item.path}/`)
            }
            onClick={() => setMobileNavigationOpen(false)}
            sx={navigationButtonSx}
          >
            <ListItemIcon sx={{ minWidth: 40 }}>
              <Icon fontSize="small" />
            </ListItemIcon>
            <ListItemText
              primary={item.label}
              slotProps={{
                primary: {
                  fontSize: "0.9rem",
                  fontWeight: 700,
                },
              }}
            />
            {item.path === "/stock-capture" && waitingCount > 0 && (
              <Chip
                size="small"
                label={String(waitingCount)}
                aria-label={`${String(waitingCount)} waiting for you`}
                sx={{ bgcolor: "#FFB020", color: "#1A1A1A", fontWeight: 800, height: 22 }}
              />
            )}
          </ListItemButton>
        </Tooltip>
      );
    });

  const drawerContent = (
    <Stack sx={{ height: "100%" }} aria-label="Primary navigation">
      <Box sx={{ px: 2.5, pt: 2.25, pb: 1.75 }}>
        <Brand inverse />
      </Box>
      <Divider sx={{ borderColor: "rgba(255,255,255,0.1)" }} />
      <List
        component="nav"
        aria-label="Workspace"
        sx={{
          flex: 1,
          px: 1.5,
          py: 1,
          overflowY: "auto",
          /*
           * A shadow appears at whichever end has more to scroll to. Without
           * it nothing says the list goes on, and on a short phone the last
           * sections simply were not there.
           */
          background: `linear-gradient(${drawerBackground} 30%, ${drawerBackgroundClear}) 0 0 / 100% 40px no-repeat local,
            linear-gradient(${drawerBackgroundClear}, ${drawerBackground} 70%) 0 100% / 100% 40px no-repeat local,
            radial-gradient(farthest-side at 50% 0, rgba(0,0,0,0.5), rgba(0,0,0,0)) 0 0 / 100% 14px no-repeat scroll,
            radial-gradient(farthest-side at 50% 100%, rgba(0,0,0,0.5), rgba(0,0,0,0)) 0 100% / 100% 14px no-repeat scroll,
            ${drawerBackground}`,
        }}
      >
        {renderNavigation(primaryNavigation)}
        {secondaryNavigation.length > 0 && (
          <>
            <ListSubheader
              component="div"
              sx={{
                px: 1.5,
                pt: 1.25,
                pb: 0.5,
                color: "rgba(255,255,255,0.5)",
                bgcolor: "transparent",
                fontSize: "0.7rem",
                fontWeight: 800,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
              }}
            >
              More
            </ListSubheader>
            {renderNavigation(secondaryNavigation)}
          </>
        )}
        <Divider sx={{ borderColor: "rgba(255,255,255,0.1)", my: 1 }} />
        {/*
          Always in the menu, for every role: the notice is of no use if the
          only way to find it is a small link at the foot of a long page. It
          lives inside the scrolling list, not pinned beneath it, so on a short
          phone it cannot squeeze the sections above it out of sight.
        */}
        <ListItemButton
          component={RouterLink}
          to={LEGAL_PATH}
          selected={onLegalPage}
          onClick={() => setMobileNavigationOpen(false)}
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
            <Typography noWrap sx={{ color: "#FFFFFF", fontSize: "0.84rem", fontWeight: 750 }}>
              {user.displayName}
            </Typography>
            <Typography noWrap variant="caption" sx={{ color: "rgba(255,255,255,0.6)" }}>
              {user.role}
            </Typography>
          </Box>
          <Tooltip title="Sign out">
            <IconButton
              size="small"
              onClick={handleSignOut}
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
          {!desktopNavigation && (
            <IconButton
              edge="start"
              onClick={() => setMobileNavigationOpen(true)}
              aria-label="Open navigation"
              aria-controls="mobile-navigation"
              aria-expanded={mobileNavigationOpen}
              sx={{ mr: 1.5 }}
            >
              <MenuRounded />
            </IconButton>
          )}
          <Box sx={{ minWidth: 0, flex: 1 }}>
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
          <Stack direction="row" spacing={{ xs: 0.75, sm: 1.5 }} alignItems="center">
            <GlobalSearch />
            <AlertsBell />
            <PageHelp path={location.pathname} role={user.role} />
            {issueReportingEnabled && (
              <Button
                variant="outlined"
                color="primary"
                size="small"
                aria-label="Report an issue"
                startIcon={<BugReportRounded fontSize="small" />}
                onClick={() => setReportIssueOpen(true)}
                sx={{
                  minWidth: { xs: 44, sm: 0 },
                  minHeight: 44,
                  px: { xs: 1, sm: 1.5 },
                  /*
                   * Beside the plain help icon the outline made this one look
                   * switched on. The words come back at sm and up, and so does
                   * the outline that frames them.
                   */
                  [theme.breakpoints.down("sm")]: { border: 0 },
                  "& .MuiButton-startIcon": { mr: { xs: 0, sm: 0.75 } },
                }}
              >
                <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>
                  Report an issue
                </Box>
              </Button>
            )}
            <Chip
              label={user.role}
              color={user.role === "Admin" ? "secondary" : "primary"}
              variant="outlined"
              size="small"
            />
          </Stack>
        </Toolbar>
      </AppBar>

      <Drawer
        id="mobile-navigation"
        variant={desktopNavigation ? "permanent" : "temporary"}
        open={desktopNavigation || mobileNavigationOpen}
        onClose={() => setMobileNavigationOpen(false)}
        ModalProps={{ keepMounted: true }}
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

      <Box
        component="main"
        id="main-content"
        tabIndex={-1}
        sx={{
          minHeight: "100dvh",
          height: isLocationWorkspace ? "100dvh" : undefined,
          ml: { md: `${drawerWidth}px` },
          pt: { xs: "64px", sm: "70px" },
          overflow: isMapPage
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
            maxWidth: isMapPage ? "none" : 1480,
            mx: "auto",
            px: isMapPage ? 0 : { xs: 2, sm: 3, lg: 4 },
            py: isMapPage ? 0 : isLocationWorkspace ? { xs: 1.5, md: 2 } : { xs: 2.5, md: 4 },
            /*
             * The scan button floats over the bottom-right corner. Without this
             * it lands on the last row of a long table — the one you scrolled
             * all the way down to read.
             */
            pb: isMapPage ? 0 : isLocationWorkspace ? { xs: 1.5, md: 2 } : { xs: 12, md: 12 },
            height: isLocationWorkspace ? "100%" : undefined,
            display: isLocationWorkspace ? "flex" : undefined,
            flexDirection: isLocationWorkspace ? "column" : undefined,
            boxSizing: "border-box",
          }}
        >
          <Outlet />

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

      {!isLocationWorkspace && !ownsItsOwnScanner && <ScanFab />}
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
