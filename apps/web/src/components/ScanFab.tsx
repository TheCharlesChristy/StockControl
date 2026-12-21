import QrCodeScannerRounded from "@mui/icons-material/QrCodeScannerRounded";
import { Fab, Tooltip } from "@mui/material";
import { lazy, Suspense, useEffect, useState, type ReactElement } from "react";

/*
 * The decoder is a large dependency and most sessions never open it, so it
 * loads the first time somebody presses the button rather than on every page.
 */
const ScanSheet = lazy(async () => {
  const module = await import("../features/scan/ScanSheet");

  return { default: module.ScanSheet };
});

/**
 * True while the person is reading down the page. The button then slides out
 * of the way instead of sitting over the row they are about to read, and comes
 * back the moment they scroll up, which is when they are looking for it.
 */
function useHiddenWhileScrollingDown(): boolean {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let last = window.scrollY;
    const onScroll = (): void => {
      const current = window.scrollY;
      const delta = current - last;

      // Small jitters (momentum, address bar resizing) must not flicker it.
      if (Math.abs(delta) < 8) {
        return;
      }
      setHidden(delta > 0 && current > 80);
      last = current;
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  return hidden;
}

/**
 * Always within reach on a desktop screen, for every role. Pointing a phone at
 * an item is the fastest way into it when you are stood in front of it, to read
 * the record, to put stock in, or to ask what the thing even is. All three
 * start here, which is why there is one button and not three.
 *
 * On a phone the same action is the middle of the bottom bar instead, where it
 * has a permanent place and covers nothing. The sheet it opens is shared, so
 * the shell owns whether it is open.
 */
export function ScanFab({ onOpen }: { readonly onOpen: () => void }): ReactElement {
  const hidden = useHiddenWhileScrollingDown();

  return (
    <Tooltip title="Scan, type or photograph an item">
      <Fab
        color="primary"
        aria-label="Scan an item"
        data-help-target="scan-item"
        data-track="scan.open"
        className="no-print"
        onClick={onOpen}
        sx={{
          position: "fixed",
          right: { xs: 16, sm: 24 },
          bottom: { xs: 16, sm: 24 },
          zIndex: (theme) => theme.zIndex.appBar,
          transition: "transform 180ms ease, opacity 180ms ease",
          "@media (prefers-reduced-motion: reduce)": { transition: "none" },
          ...(hidden ? { transform: "translateY(96px)", opacity: 0, pointerEvents: "none" } : {}),
        }}
      >
        <QrCodeScannerRounded />
      </Fab>
    </Tooltip>
  );
}

/** The sheet itself, mounted only while open so the decoder stays unloaded. */
export function ScanSheetHost({
  open,
  onClose,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
}): ReactElement | null {
  if (!open) return null;

  return (
    <Suspense fallback={null}>
      <ScanSheet open onClose={onClose} />
    </Suspense>
  );
}
