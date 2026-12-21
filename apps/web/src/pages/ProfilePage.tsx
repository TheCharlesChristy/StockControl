import { AlertSettings } from "./profile/AlertSettings";
import { ProfileSection } from "./profile/ProfileSection";
import { OwnSignIns } from "./profile/OwnSignIns";
import { UsageSwitch } from "./profile/UsageSwitch";
import { useUsagePreference } from "../usage/UsageProvider";
import { useOffline } from "../offline/OfflineContext";
import { OfflineSettings } from "../offline/OfflineUi";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import DownloadRounded from "@mui/icons-material/DownloadRounded";
import LockResetRounded from "@mui/icons-material/LockResetRounded";
import PhotoCameraRounded from "@mui/icons-material/PhotoCameraRounded";
import { Alert, Avatar, Box, Button, Divider, Paper, Stack, Typography } from "@mui/material";
import { useState, type ChangeEvent, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { LEGAL_PATH, PRIVACY_PATH } from "../app/paths";

import { ApiError } from "../api/ApiClient";
import { useApi } from "../api/ApiContext";
import { useAuth } from "../auth/AuthContext";
import { CHANGE_PASSWORD_PATH } from "../auth/RouteGuards";
import { PageHeader } from "../components/DataStates";
import { ImagePreview } from "../components/ImagePreview";
import { useScrollToHash } from "../legal/useScrollToHash";
import { YourRights } from "../legal/YourRights";
import { readImageFile } from "../components/photo-files";

function initials(displayName: string): string {
  return displayName
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

export function ProfilePage(): ReactElement {
  useScrollToHash();
  const api = useApi();
  const { user, refresh } = useAuth();
  const offline = useOffline();
  const usagePreference = useUsagePreference();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);

  if (user === null) return <></>;

  const downloadPersonalData = (): void => {
    setBusy(true);
    setMessage(undefined);
    setError(undefined);

    api
      .personalDataExport(user.id)
      .then((blob) => {
        /*
         * Handed straight to the browser's download machinery. The alternative
         * — opening it in a tab — leaves a person's whole record sitting in
         * history on a device that may be shared in a van.
         */
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `stockcontrol-my-data-${user.username}.json`;
        document.body.append(link);
        link.click();
        link.remove();
        /*
         * Revoking the URL in the same tick as the click can cancel the
         * download in some browsers, which have not necessarily started
         * reading the blob yet. A moment's delay is enough to let that
         * begin without leaving the object alive for any real length of time.
         */
        setTimeout(() => URL.revokeObjectURL(url), 0);
        setMessage("Your copy has been downloaded.");
      })
      .catch((cause: unknown) => {
        setError(
          cause instanceof ApiError
            ? cause.message
            : "Your copy could not be prepared. Please try again.",
        );
      })
      .finally(() => setBusy(false));
  };

  const upload = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    setBusy(true);
    setMessage(undefined);
    setError(undefined);
    void readImageFile(file)
      .then((input) => api.uploadProfilePhoto(user.id, input))
      .then(async () => {
        await refresh();
        setMessage("Profile photo saved.");
      })
      .catch((caught: unknown) =>
        setError(
          caught instanceof ApiError
            ? caught.message
            : caught instanceof Error
              ? caught.message
              : "Photo upload failed.",
        ),
      )
      .finally(() => setBusy(false));
  };

  const remove = (): void => {
    setBusy(true);
    setMessage(undefined);
    setError(undefined);
    void api
      .deleteProfilePhoto(user.id)
      .then(async () => {
        await refresh();
        setMessage("Profile photo removed.");
      })
      .catch((caught: unknown) =>
        setError(caught instanceof ApiError ? caught.message : "Photo could not be removed."),
      )
      .finally(() => setBusy(false));
  };

  return (
    <Box>
      <PageHeader
        eyebrow="Your account"
        title="Profile"
        description="Keep the picture your team sees next to your name up to date."
      />
      <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 4 }, maxWidth: 640 }}>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={3} alignItems={{ sm: "center" }}>
          <ImagePreview src={user.profilePhotoUrl} alt={`${user.displayName} profile photo`}>
            <Avatar
              src={user.profilePhotoUrl ?? undefined}
              alt={`${user.displayName} profile photo`}
              sx={{
                width: 112,
                height: 112,
                fontSize: "2rem",
                bgcolor: "primary.light",
                color: "primary.dark",
              }}
            >
              {initials(user.displayName)}
            </Avatar>
          </ImagePreview>
          <Stack spacing={1}>
            <Typography variant="h3" component="h2">
              {user.displayName}
            </Typography>
            <Typography color="text.secondary">{user.username}</Typography>
            <Typography color="text.secondary">{user.email ?? "No email address"}</Typography>
            <Typography variant="body2" color="text.secondary">
              {user.role}
            </Typography>
            <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
              <Button
                component="label"
                variant="contained"
                data-help-target="profile-photo"
                startIcon={<PhotoCameraRounded />}
                disabled={busy}
              >
                {busy ? "Saving…" : "Choose photo"}
                <input hidden type="file" accept="image/png,image/jpeg" onChange={upload} />
              </Button>
              {user.profilePhotoUrl !== null && (
                <Button
                  variant="outlined"
                  color="error"
                  data-help-target="profile-remove"
                  startIcon={<DeleteOutlineRounded />}
                  onClick={remove}
                  disabled={busy}
                >
                  Remove
                </Button>
              )}
            </Stack>
          </Stack>
        </Stack>
        {message !== undefined && (
          <Alert severity="success" sx={{ mt: 3 }}>
            {message}
          </Alert>
        )}
        {error !== undefined && (
          <Alert severity="error" sx={{ mt: 3 }}>
            {error}
          </Alert>
        )}
        <Divider sx={{ my: 3 }} />
        <Stack spacing={1} alignItems="flex-start">
          <Typography variant="h4" component="h3">
            Password
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Changing it signs out every other device you are signed in on.
          </Typography>
          <Button
            component={RouterLink}
            to={CHANGE_PASSWORD_PATH}
            variant="outlined"
            startIcon={<LockResetRounded />}
            sx={{ mt: 1 }}
          >
            Change password
          </Button>
        </Stack>
        <Divider sx={{ mt: 3 }} />
        <ProfileSection id="alerts" title="Alerts">
          <AlertSettings />
        </ProfileSection>
        {offline.available && (
          <ProfileSection id="offline" title="Working offline">
            <OfflineSettings />
          </ProfileSection>
        )}
        {usagePreference?.preference.available === true && (
          <ProfileSection id="usage" title="Help improve the app">
            <UsageSwitch />
          </ProfileSection>
        )}
        <ProfileSection id="sign-ins" title="Your recent sign-ins">
          <OwnSignIns />
        </ProfileSection>
        <ProfileSection id="your-information" title="Your information">
          <Stack spacing={1} alignItems="flex-start">
            <Typography variant="body2" color="text.secondary">
              You can take a copy of everything StockControl holds about you, at any time and
              without asking anyone. The <RouterLink to={PRIVACY_PATH}>privacy notice</RouterLink>{" "}
              explains what is kept, why, and for how long, and{" "}
              <RouterLink to={LEGAL_PATH}>privacy and legal</RouterLink> has everything else in one
              place.
            </Typography>
            <Button
              variant="outlined"
              startIcon={<DownloadRounded />}
              onClick={downloadPersonalData}
              disabled={busy}
              sx={{ mt: 1 }}
            >
              Download my information
            </Button>
          </Stack>
        </ProfileSection>
        <ProfileSection id="your-rights" title="Your rights">
          <YourRights username={user.username} hideHeading />
        </ProfileSection>
      </Paper>
    </Box>
  );
}
