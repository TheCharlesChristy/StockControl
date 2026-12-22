import { lazy, Suspense, type ReactElement } from "react";

/*
 * The decoder is a large dependency and most sessions never open it, so it
 * loads the first time somebody presses the button rather than on every page.
 */
const ScanSheet = lazy(async () => {
  const module = await import("../features/scan/ScanSheet");

  return { default: module.ScanSheet };
});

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
