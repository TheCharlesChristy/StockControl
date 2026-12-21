import { useEffect, useRef, type ReactElement } from "react";
import { useLocation } from "react-router-dom";
import { CHANGE_PASSWORD_PATH } from "../auth/RouteGuards";
import { navigationSections } from "../navigation";
import {
  ACCESSIBILITY_PATH,
  COOKIES_PATH,
  LEGAL_PATH,
  PRIVACY_PATH,
  SUBPROCESSORS_PATH,
  TERMS_PATH,
} from "./paths";

const fixedRouteTitles: Readonly<Record<string, string>> = {
  "/sign-in": "Sign in",
  "/loading": "Loading",
  "/error": "Error",
  "/profile": "Profile",
  "/stock-capture": "Goods in",
  "/book-in": "Book in a delivery",
  "/assistant": "Assistant",
  [CHANGE_PASSWORD_PATH]: "Change password",
  [LEGAL_PATH]: "Privacy and legal",
  [PRIVACY_PATH]: "Privacy notice",
  [COOKIES_PATH]: "Cookie policy",
  [TERMS_PATH]: "Terms of use",
  [SUBPROCESSORS_PATH]: "Sub-processors",
  [ACCESSIBILITY_PATH]: "Accessibility",
};

/*
 * A record route (e.g. /jobs/:jobId) has no nav entry of its own, so it
 * falls back to the section that opens it rather than reading "Page not
 * found" for every item, job and person the app actually knows about.
 */
const detailRouteSections: ReadonlyArray<readonly [prefix: string, title: string]> = [
  ["/inventory/", "Parts"],
  ["/vans/", "Vans"],
  ["/stocktakes/", "Stock counts"],
  ["/purchasing/", "Buying"],
  ["/reports/", "Reports"],
  ["/jobs/", "Jobs"],
  ["/team/", "Team & access"],
];

function titleForPath(pathname: string): string {
  const tab = navigationSections
    .flatMap((section) => section.tabs)
    .find((candidate) => candidate.path === pathname);

  if (tab !== undefined) {
    return tab.title;
  }

  const fixedTitle = fixedRouteTitles[pathname];

  if (fixedTitle !== undefined) {
    return fixedTitle;
  }

  const detailSection = detailRouteSections.find(([prefix]) => pathname.startsWith(prefix));

  return detailSection?.[1] ?? "Page not found";
}

export function RouteTransitionManager(): ReactElement | null {
  const { pathname } = useLocation();
  const previousPathname = useRef<string | null>(null);

  useEffect(() => {
    document.title = `${titleForPath(pathname)} · StockControl`;

    if (previousPathname.current !== null && previousPathname.current !== pathname) {
      document.querySelector<HTMLElement>("#main-content, main")?.focus();
    }

    previousPathname.current = pathname;
  }, [pathname]);

  return null;
}
