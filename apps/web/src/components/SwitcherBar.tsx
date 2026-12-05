import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import { Box, Button, Drawer, Stack, Typography } from "@mui/material";
import type { ReactElement, ReactNode } from "react";

/**
 * The one way a phone switches between the things a page keeps several of
 * (chats, intakes). It is a bar that says what you are in, with an arrow and a
 * count so it reads as a menu, not a field. Both pages use it so a person
 * learns the pattern once.
 */
export function SwitcherBar({
  kind,
  title,
  detail,
  count,
  pill,
  onOpen,
}: {
  readonly kind: string;
  readonly title: string;
  readonly detail?: string | undefined;
  /** What the list is called with its size, e.g. "Chats (12)". */
  readonly count: string;
  readonly pill?: string | undefined;
  readonly onOpen: () => void;
}): ReactElement {
  return (
    <Box>
      <Button
        variant="outlined"
        color="inherit"
        fullWidth
        onClick={onOpen}
        aria-haspopup="dialog"
        sx={{
          justifyContent: "space-between",
          textAlign: "left",
          textTransform: "none",
          minHeight: 56,
          borderColor: "primary.light",
          gap: 1,
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography
            variant="overline"
            color="text.secondary"
            component="span"
            sx={{ display: "block", lineHeight: 1.4 }}
          >
            {kind}
          </Typography>
          <Typography variant="subtitle1" component="span" sx={{ display: "block" }} noWrap>
            {title}
          </Typography>
        </Box>
        <Stack direction="row" alignItems="center" spacing={0.75} sx={{ flex: "none" }}>
          {pill !== undefined && (
            <Typography
              component="span"
              variant="caption"
              sx={{
                bgcolor: "warning.light",
                color: "warning.contrastText",
                borderRadius: 99,
                px: 1,
                py: 0.25,
                fontWeight: 700,
              }}
            >
              {pill}
            </Typography>
          )}
          <Typography variant="button" color="primary" component="span">
            {count}
          </Typography>
          <ExpandMoreRounded color="primary" aria-hidden />
        </Stack>
      </Button>
      {detail !== undefined && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
          {detail}
        </Typography>
      )}
    </Box>
  );
}

export function SwitcherSheet({
  open,
  title,
  onClose,
  children,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Drawer
      anchor="bottom"
      open={open}
      onClose={onClose}
      slotProps={{
        paper: {
          sx: { borderTopLeftRadius: 16, borderTopRightRadius: 16, maxHeight: "85dvh", p: 2 },
          "aria-label": title,
        },
      }}
    >
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
        <Typography component="h2" variant="h4">
          {title}
        </Typography>
        <Button onClick={onClose} sx={{ minHeight: 44 }}>
          Close
        </Button>
      </Stack>
      <Box sx={{ overflowY: "auto", minHeight: 0 }}>{children}</Box>
    </Drawer>
  );
}
