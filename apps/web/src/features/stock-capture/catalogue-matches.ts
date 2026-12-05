import { useEffect, useState } from "react";

import type { ItemSummaryView } from "@stockcontrol/contracts";

import { useApi } from "../../api/ApiContext";

/** Long enough that a person has stopped to think, short enough to feel live. */
export const MATCH_DELAY_MS = 350;
/** "El" matches half the catalogue; three letters starts to mean something. */
export const MATCH_MIN_LENGTH = 3;
export const MATCH_LIMIT = 3;

/**
 * Items already in the catalogue that a typed or recognised name might be.
 *
 * The aim is to stop the same part being created twice under slightly
 * different names, which the server cannot catch (it only compares part
 * numbers). It is an ordinary catalogue search, so it costs nothing and runs
 * while a person types, unlike the AI reading. A failed search shows nothing
 * rather than an error: the matches are a help, and adding does not wait on them.
 */
export function useCatalogueMatches(text: string, enabled: boolean): readonly ItemSummaryView[] {
  const api = useApi();
  const query = text.trim();
  const [found, setFound] = useState<{
    readonly query: string;
    readonly items: readonly ItemSummaryView[];
  }>({ query: "", items: [] });
  const searching = enabled && query.length >= MATCH_MIN_LENGTH;

  useEffect(() => {
    if (!searching) return undefined;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      api
        // Archived items are returned too and cannot receive stock, so the
        // page is asked for a few more than are shown.
        .listItems({ search: query, limit: MATCH_LIMIT * 3 }, controller.signal)
        .then((page) => {
          if (controller.signal.aborted) return;
          setFound({
            query,
            items: page.rows.filter((item) => item.isActive).slice(0, MATCH_LIMIT),
          });
        })
        .catch(() => {
          // Deliberately silent; see above.
        });
    }, MATCH_DELAY_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [api, query, searching]);

  return searching && found.query === query ? found.items : [];
}
