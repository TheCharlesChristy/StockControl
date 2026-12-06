import { useEffect } from "react";
import { useLocation } from "react-router-dom";

/**
 * Takes the page to the section its link named.
 *
 * The browser does this on its own for a page that is already in the document,
 * but these pages are drawn after the link is followed — and, for the profile
 * page, after the person has signed in — so by the time the target exists the
 * browser has already given up looking for it.
 */
export function useScrollToHash(): void {
  const { hash, pathname } = useLocation();

  useEffect(() => {
    if (hash.length < 2) {
      return;
    }

    const target = document.getElementById(decodeURIComponent(hash.slice(1)));
    target?.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [hash, pathname]);
}
