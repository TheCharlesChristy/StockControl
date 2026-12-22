import ChevronLeftRounded from "@mui/icons-material/ChevronLeftRounded";
import ClearRounded from "@mui/icons-material/ClearRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import { Box, Button, IconButton, InputAdornment, TextField } from "@mui/material";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Link as RouterLink } from "react-router-dom";

import { colours } from "../theme";
import { BAR_CLEARANCE } from "./BottomBar";

export interface BackTarget {
  readonly to: string;
  readonly label: string;
}

/**
 * The parts of the frame a page can fill in. The frame draws the page's name,
 * its tabs and the search box once, always in the same place; a page only says
 * what goes in them. Outside the frame (the sign-in page, and a page rendered
 * on its own in a test) this is null and each piece draws itself in the page.
 */
export interface PageChrome {
  /** True where the frame has already named the page, so the page must not do it again. */
  readonly named: boolean;
  readonly compact: boolean;
  readonly actionsSlot: HTMLElement | null;
  readonly searchSlot: HTMLElement | null;
  readonly menuSlot: HTMLElement | null;
  readonly tabsSlot: HTMLElement | null;
  readonly setBack: (back: BackTarget | null) => void;
  /** Returns what puts the everywhere search back when the page goes. */
  readonly claimSearch: () => () => void;
}

export const PageChromeContext = createContext<PageChrome | null>(null);

export const usePageChrome = (): PageChrome | null => useContext(PageChromeContext);

/** The buttons that belong to the whole page, on the same row as its name. */
export function PageActions({ children }: { readonly children: ReactNode }): ReactElement | null {
  const chrome = usePageChrome();

  if (chrome === null) {
    return (
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.25, justifyContent: "flex-end", mb: 2 }}>
        {children}
      </Box>
    );
  }

  return chrome.actionsSlot === null ? null : createPortal(children, chrome.actionsSlot);
}

/** Tabs a page runs itself, drawn beside its name just like a section's. */
export function PageTabs({ children }: { readonly children: ReactNode }): ReactElement | null {
  const chrome = usePageChrome();

  if (chrome === null) return <>{children}</>;

  return chrome.tabsSlot === null ? null : createPortal(children, chrome.tabsSlot);
}

/** The "..." for a page: beside the bell on a phone, where a row of buttons has no room. */
export function PageMenuSlot({ children }: { readonly children: ReactNode }): ReactElement | null {
  const chrome = usePageChrome();

  return chrome?.compact === true ? (
    chrome.menuSlot === null ? null : (
      createPortal(children, chrome.menuSlot)
    )
  ) : (
    <>{children}</>
  );
}

export function BackLinkButton({ to, label }: BackTarget): ReactElement {
  return (
    <Button
      component={RouterLink}
      to={to}
      startIcon={<ChevronLeftRounded sx={{ fontSize: "26px !important" }} />}
      className="no-print"
      aria-label={`Back to ${label}`}
      sx={{
        minHeight: 44,
        px: 0.5,
        pr: 1.25,
        fontSize: "1.0625rem",
        "& .MuiButton-startIcon": { mr: 0.25, ml: 0 },
      }}
    >
      {label}
    </Button>
  );
}

/**
 * Where "back" goes from here. The frame already offers the page's section, so
 * this is only for a page that came from somewhere more exact, such as the
 * search it was found in.
 */
export function BackLink({ to, label }: BackTarget): ReactElement | null {
  const chrome = usePageChrome();
  const setBack = chrome?.setBack;

  useLayoutEffect(() => {
    if (setBack === undefined) return undefined;
    setBack({ to, label });

    return (): void => setBack(null);
  }, [setBack, to, label]);

  return chrome === null ? <BackLinkButton to={to} label={label} /> : null;
}

/**
 * The one main thing to do on a page, held just above the bottom bar on a phone
 * so it is under the thumb however long the list is. On a desktop it follows
 * the content like any other button.
 */
export function StickyAction({ children }: { readonly children: ReactNode }): ReactElement {
  const compact = usePageChrome()?.compact === true;

  if (!compact) {
    return <Box sx={{ display: "flex", gap: 1.25, mt: 2.5 }}>{children}</Box>;
  }

  return (
    <>
      {/* The room it covers, so the last row can still be scrolled clear of it. */}
      <Box aria-hidden="true" sx={{ height: 86 }} />
      <Box
        className="no-print"
        sx={{
          position: "fixed",
          left: 0,
          right: 0,
          bottom: BAR_CLEARANCE,
          zIndex: (theme) => theme.zIndex.appBar - 1,
          display: "flex",
          gap: 1.25,
          px: { xs: 2, sm: 3 },
          pt: 1.25,
          /* The scan button stands up out of the bar below; this keeps it off these buttons. */
          pb: 3,
          bgcolor: "#FFFFFF",
          borderTop: `1px solid ${colours.line}`,
          "& > .MuiButton-contained": { flex: 1, minHeight: 52, fontSize: "1.0625rem" },
        }}
      >
        {children}
      </Box>
    </>
  );
}

/**
 * Whether the keystroke belongs to somebody typing. Without this the "/"
 * shortcut would steal a slash from every text box on the page.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** Stands the search in the top bar down while a page has a search box of its own. */
export function useClaimSearch(): void {
  const claimSearch = usePageChrome()?.claimSearch;

  useLayoutEffect(() => claimSearch?.(), [claimSearch]);
}

/**
 * The search box of a page that is itself a list. On a desktop it takes the
 * place of the search in the top bar, so there is only ever one box and it is
 * always in the same corner; on a phone it sits at the top of the list.
 */
export function PageSearch({
  label,
  placeholder,
  value,
  onChange,
  helpTarget,
}: {
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly helpTarget?: string;
}): ReactElement | null {
  const chrome = usePageChrome();
  const input = useRef<HTMLInputElement>(null);
  const inBar = chrome !== null && !chrome.compact;

  useClaimSearch();

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);

    return (): void => window.removeEventListener("keydown", onKey);
  }, []);

  const field = (
    <TextField
      type="search"
      fullWidth
      inputRef={input}
      placeholder={placeholder}
      value={value}
      data-help-target={helpTarget}
      onChange={(event) => onChange(event.target.value)}
      slotProps={{
        input: {
          startAdornment: (
            <InputAdornment position="start">
              <SearchRounded />
            </InputAdornment>
          ),
          /* Our own button, so it looks and behaves the same in every browser. */
          endAdornment:
            value.length > 0 ? (
              <InputAdornment position="end">
                <IconButton
                  size="small"
                  aria-label="Clear the search box"
                  onClick={() => onChange("")}
                >
                  <ClearRounded fontSize="small" />
                </IconButton>
              </InputAdornment>
            ) : undefined,
        },
        htmlInput: { "aria-label": label },
      }}
      sx={searchBoxSx}
    />
  );

  if (!inBar) return field;

  return chrome.searchSlot === null ? null : createPortal(field, chrome.searchSlot);
}

/** The one look of a search box, whichever component draws it. */
export const searchBoxSx = {
  "& .MuiOutlinedInput-root": {
    height: { xs: 52, md: 46 },
    bgcolor: colours.wash,
    fontSize: "1.0625rem",
    "& .MuiInputAdornment-root": { color: colours.mute },
  },
  "& .MuiOutlinedInput-notchedOutline": { borderWidth: 1.5 },
  "& input": { textOverflow: "ellipsis" },
  "& input::placeholder": { color: colours.mute, opacity: 1 },
  "& input::-webkit-search-cancel-button": { display: "none" },
} as const;
