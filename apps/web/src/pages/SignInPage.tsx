import VisibilityOffRounded from "@mui/icons-material/VisibilityOffRounded";
import VisibilityRounded from "@mui/icons-material/VisibilityRounded";
import {
  Alert,
  Box,
  Button,
  IconButton,
  InputAdornment,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { normaliseUsername, usernameFormatErrors } from "@stockcontrol/contracts";
import { useState, type FormEvent, type ReactElement } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { LegalLinks } from "../legal/LegalLinks";
import { AuthRequestError } from "../auth/AuthClient";
import { useAuth } from "../auth/AuthContext";
import { Brand } from "../components/Brand";
import { PageHelp } from "../components/PageHelp";

interface RedirectState {
  readonly from?: string;
}

/**
 * Signing in lands on the dashboard. The one exception is a link to a specific
 * record: scanning an item's QR code while signed out has to come back to that
 * item once you have signed in, which requirements section 7 asks for. Anything
 * else — including whichever page you happened to be on when you signed out —
 * gives way to the dashboard, so a new session always starts from the top.
 */
const DEEP_LINK_PATTERNS: readonly RegExp[] = [/^\/inventory\/[^/]+$/u, /^\/jobs\/[^/]+$/u];

const OAUTH_AUTHORIZE_PATH = "/oauth/authorize";
const OAUTH_AUTHORIZE_RESUME_PATH = "/oauth/authorize/resume";

export const DEFAULT_SIGNED_IN_PATH = "/dashboard";

/** The query parameter carrying the page a signed-out visitor was trying to reach. */
export const REDIRECT_QUERY_KEY = "next";

/** Returns the candidate if it is a safe in-app deep link, otherwise null. */
function safeDeepLink(candidate: unknown): string | null {
  if (
    typeof candidate !== "string" ||
    !candidate.startsWith("/") ||
    candidate.startsWith("//") ||
    candidate.includes("\\") ||
    candidate === "/sign-in"
  ) {
    return null;
  }

  const resolvedUrl = new URL(candidate, window.location.origin);

  if (resolvedUrl.origin !== window.location.origin) {
    return null;
  }

  const isRecordDeepLink = DEEP_LINK_PATTERNS.some((pattern) => pattern.test(resolvedUrl.pathname));
  const isOAuthAuthorization =
    resolvedUrl.pathname === OAUTH_AUTHORIZE_PATH ||
    resolvedUrl.pathname === OAUTH_AUTHORIZE_RESUME_PATH;

  if (!isRecordDeepLink && !isOAuthAuthorization) {
    return null;
  }

  return `${resolvedUrl.pathname}${resolvedUrl.search}${resolvedUrl.hash}`;
}

/**
 * Where to land after signing in.
 *
 * The destination is read from the query string first and from router history
 * state second. History state does not survive a full page load, which is
 * exactly how someone arrives here from a scanned QR code, so the query string
 * is what makes the deep link dependable; the state branch stays for in-app
 * navigations that predate it.
 */
export function getRedirectPath(state: unknown, search = ""): string {
  const fromQuery = new URLSearchParams(search).get(REDIRECT_QUERY_KEY);
  const fromState =
    typeof state === "object" && state !== null ? (state as RedirectState).from : undefined;

  return safeDeepLink(fromQuery) ?? safeDeepLink(fromState) ?? DEFAULT_SIGNED_IN_PATH;
}

/** Builds the sign-in URL that remembers where the visitor was headed. */
export function signInPathFor(attemptedPath: string): string {
  return safeDeepLink(attemptedPath) === null
    ? "/sign-in"
    : `/sign-in?${REDIRECT_QUERY_KEY}=${encodeURIComponent(attemptedPath)}`;
}

/** OAuth is served by the API, so the SPA must hand it back to the server. */
export function requiresDocumentNavigation(destination: string): boolean {
  const pathname = new URL(destination, window.location.origin).pathname;
  return pathname === OAUTH_AUTHORIZE_PATH || pathname === OAUTH_AUTHORIZE_RESUME_PATH;
}

/*
 * Only a 401 means the details were wrong. Saying so for every failure told
 * people on a poor signal that their password was wrong, and told someone who
 * had been rate-limited to keep trying.
 */
function signInFailureMessage(caught: unknown): string {
  if (caught instanceof AuthRequestError) {
    if (caught.status === 401) {
      return "We could not sign you in. Check your details and try again.";
    }
    if (caught.status === 429) {
      return "There have been too many attempts. Wait a few minutes, then try again.";
    }
  }
  return "StockControl could not be reached, so we could not check your details. Check your signal and try again.";
}

export function SignInPage(): ReactElement {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setErrorMessage(null);

    const normalizedUsername = normaliseUsername(username);
    const usernameErrors = usernameFormatErrors(normalizedUsername);

    if (usernameErrors.length > 0) {
      setErrorMessage(usernameErrors[0] ?? "Enter your username.");
      return;
    }

    if (password.length === 0) {
      setErrorMessage("Enter your password.");
      return;
    }

    setSubmitting(true);

    void signIn(normalizedUsername, password)
      .then(() => {
        const destination = getRedirectPath(location.state, location.search);
        if (requiresDocumentNavigation(destination)) {
          window.location.assign(destination);
          return;
        }
        void navigate(destination, { replace: true });
      })
      .catch((caught: unknown) => {
        setErrorMessage(signInFailureMessage(caught));
      })
      .finally(() => {
        setSubmitting(false);
      });
  };

  return (
    <Box
      component="main"
      id="main-content"
      tabIndex={-1}
      sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", bgcolor: "#FFFFFF" }}
    >
      <Box
        sx={{ position: "fixed", top: { xs: 12, sm: 20 }, right: { xs: 12, sm: 24 }, zIndex: 1 }}
      >
        <PageHelp path="/sign-in" />
      </Box>
      <Box
        component="section"
        aria-labelledby="sign-in-title"
        sx={{ width: "100%", maxWidth: 420, px: { xs: 2.5, sm: 0 }, py: { xs: 4, sm: 7 } }}
      >
        <Brand />
        <Typography id="sign-in-title" component="h1" variant="h1" sx={{ mt: 4, mb: 3 }}>
          Sign in to StockControl
        </Typography>
        <Box component="form" noValidate onSubmit={handleSubmit}>
          <Stack spacing={2.5}>
            {errorMessage !== null && (
              <Alert severity="error" role="alert">
                {errorMessage}
              </Alert>
            )}
            <Stack spacing={0.75}>
              <Typography component="label" htmlFor="username" sx={{ fontWeight: 700 }}>
                Username
              </Typography>
              <TextField
                id="username"
                data-help-target="sign-in-username"
                type="text"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="username"
                required
                fullWidth
                disabled={submitting}
                slotProps={{
                  input: { sx: { minHeight: 52 } },
                }}
              />
            </Stack>
            <Stack spacing={0.75}>
              <Typography component="label" htmlFor="password" sx={{ fontWeight: 700 }}>
                Password
              </Typography>
              <TextField
                id="password"
                data-help-target="sign-in-password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                required
                fullWidth
                disabled={submitting}
                slotProps={{
                  input: {
                    sx: { minHeight: 52 },
                    endAdornment: (
                      <InputAdornment position="end">
                        <IconButton
                          edge="end"
                          onClick={() => setShowPassword((visible) => !visible)}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                        >
                          {showPassword ? <VisibilityOffRounded /> : <VisibilityRounded />}
                        </IconButton>
                      </InputAdornment>
                    ),
                  },
                }}
              />
            </Stack>
            <Button
              data-help-target="sign-in-submit"
              type="submit"
              variant="contained"
              size="large"
              fullWidth
              disabled={submitting}
              sx={{ minHeight: 52 }}
            >
              {submitting ? "Signing in…" : "Sign in"}
            </Button>
          </Stack>
        </Box>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 4, mb: 0.5 }}>
          No account yet? Ask whoever looks after StockControl at your business.
        </Typography>
        <LegalLinks />
      </Box>
    </Box>
  );
}
