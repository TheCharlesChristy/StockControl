import { Box, Button, Container, Stack, Typography } from "@mui/material";
import type { ReactElement } from "react";
import { Link as RouterLink, Outlet } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";
import { Brand } from "../components/Brand";
import { FullPageLoading } from "../components/RouteStates";
import { AppShell } from "../layout/AppShell";

/**
 * What a signed-out reader sees around a legal page: enough to know whose
 * software this is and a way in, and nothing that suggests they are inside.
 */
function PublicFrame(): ReactElement {
  return (
    <Box
      sx={{
        minHeight: "100dvh",
        bgcolor: "background.default",
        backgroundImage: "radial-gradient(circle at 95% 2%, rgba(0,48,157,0.06), transparent 28%)",
      }}
    >
      <Box
        component="a"
        href="#main-content"
        sx={{
          position: "fixed",
          zIndex: 1,
          top: 8,
          left: 8,
          px: 2,
          py: 1,
          color: "#FFFFFF",
          bgcolor: "primary.dark",
          borderRadius: 1,
          transform: "translateY(-150%)",
          transition: "transform 120ms ease",
          "&:focus": { transform: "translateY(0)" },
        }}
      >
        Skip to main content
      </Box>
      <Box
        component="header"
        sx={{ bgcolor: "background.paper", borderBottom: 1, borderColor: "divider" }}
      >
        <Container maxWidth="lg">
          <Stack
            direction="row"
            alignItems="center"
            justifyContent="space-between"
            spacing={2}
            sx={{ minHeight: 84 }}
          >
            <Stack direction="row" alignItems="center" spacing={2} sx={{ minWidth: 0 }}>
              <Brand />
              <Typography
                variant="subtitle2"
                color="text.secondary"
                sx={{ display: { xs: "none", sm: "block" } }}
              >
                Privacy and legal
              </Typography>
            </Stack>
            <Button component={RouterLink} to="/sign-in" variant="contained" size="small">
              Sign in
            </Button>
          </Stack>
        </Container>
      </Box>
      <Box component="main" id="main-content" tabIndex={-1} sx={{ outline: 0 }}>
        <Container maxWidth="lg" sx={{ py: { xs: 2.5, md: 4 }, pb: { xs: 6, md: 8 } }}>
          <Outlet />
        </Container>
      </Box>
    </Box>
  );
}

/**
 * Wraps every legal page in the chrome the reader is already used to.
 *
 * A signed-in person stays inside the app — same menu, same header — so
 * reading the privacy notice does not feel like having been thrown out of it.
 * Anyone else gets a plain frame with a way to sign in. Either way the page is
 * reachable: this decides what it is dressed in, never whether it is shown, so
 * it must not turn into a guard.
 *
 * A person who has to change their password first stays in the plain frame:
 * the app around them would lead nowhere until they have.
 */
export function LegalFrame(): ReactElement {
  const { status, user } = useAuth();

  /*
   * Wait for the answer rather than guess: showing the plain frame first and
   * swapping to the app around a signed-in reader would remount the page, throw
   * away their scroll position, and flash the wrong chrome on every load. A
   * failed lookup settles as signed out, so this cannot wait forever on its own.
   */
  if (status === "checking") {
    return <FullPageLoading />;
  }

  if (status === "authenticated" && user !== null && !user.mustChangePassword) {
    return <AppShell />;
  }

  return <PublicFrame />;
}
