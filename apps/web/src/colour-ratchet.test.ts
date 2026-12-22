import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Where a colour is written out by hand instead of taken from theme.ts. These
 * are the places that already do (charts, the map editor, the camera view, the
 * sign-in artwork), where the colour is data or has to match an image.
 *
 * It is a ratchet: a count may fall, never rise, and a file not listed here
 * may not add one. A colour that is not in the theme is a colour somebody
 * will have to find again when the brand changes; see docs/ui-guide.md.
 */
const HAND_WRITTEN: Readonly<Record<string, number>> = {
  "components/Board.tsx": 2,
  "components/DataStates.tsx": 1,
  "components/GlobalSearch.tsx": 1,
  "components/PageHelp.tsx": 2,
  "components/ShelfLabel.tsx": 1,
  "components/ai/ai-images.ts": 1,
  "features/assistant/ActionCard.tsx": 1,
  "features/assistant/AssistantPage.tsx": 1,
  "features/assistant/Composer.tsx": 2,
  "features/assistant/motion.ts": 3,
  "features/billing/BillingCharts.tsx": 9,
  "features/scan/ScanSheet.tsx": 6,
  "features/scan/Viewfinder.tsx": 14,
  "layout/AppShell.tsx": 17,
  "layout/BottomBar.tsx": 2,
  "layout/PageChrome.tsx": 2,
  "legal/LegalFrame.tsx": 1,
  "pages/JobsPage.tsx": 1,
  "pages/LegalHubPage.tsx": 1,
  "pages/LocationsPage.tsx": 2,
  "pages/SignInPage.tsx": 14,
  "pages/item/ShelfPlan.tsx": 2,
  "pages/locations/DrawPreviewLayer.tsx": 2,
  "pages/locations/EditPanels.tsx": 2,
  "pages/locations/MapCanvas.tsx": 2,
  "pages/locations/MapLocationShape.tsx": 2,
  "pages/locations/MapQuantityBadge.tsx": 3,
  "pages/locations/SelectionHandles.tsx": 1,
  "pages/locations/constants.ts": 16,
  "pages/locations/editor-state.ts": 1,
  "pages/locations/stock-presentation.ts": 12,
  "pages/stocktake/CountingView.tsx": 1,
};

const COLOUR = /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|\brgba?\(|\bhsla?\(/g;
const sourceRoot = path.resolve(import.meta.dirname);

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) return name === "test" ? [] : sourceFiles(full);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) && name !== "theme.ts" ? [full] : [];
  });
}

describe("colours written by hand", () => {
  const counts = new Map(
    sourceFiles(sourceRoot).map((file) => [
      path.relative(sourceRoot, file).split(path.sep).join("/"),
      (readFileSync(file, "utf8").match(COLOUR) ?? []).length,
    ]),
  );

  it("do not spread: a colour belongs in theme.ts, so the next brand change finds it", () => {
    const over = [...counts]
      .filter(([file, count]) => count > (HAND_WRITTEN[file] ?? 0))
      .map(
        ([file, count]) => `${file}: ${String(count)} (allowed ${String(HAND_WRITTEN[file] ?? 0)})`,
      );
    expect(over).toEqual([]);
  });

  it("are listed no higher than they are, so the allowance only ever shrinks", () => {
    const slack = Object.entries(HAND_WRITTEN)
      .filter(([file, allowed]) => (counts.get(file) ?? 0) < allowed)
      .map(
        ([file, allowed]) =>
          `${file}: lower ${String(allowed)} to ${String(counts.get(file) ?? 0)}`,
      );
    expect(slack).toEqual([]);
  });
});
