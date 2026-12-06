import AccessibilityNewRounded from "@mui/icons-material/AccessibilityNewRounded";
import AccountTreeRounded from "@mui/icons-material/AccountTreeRounded";
import CookieRounded from "@mui/icons-material/CookieRounded";
import GavelRounded from "@mui/icons-material/GavelRounded";
import PrivacyTipRounded from "@mui/icons-material/PrivacyTipRounded";
import type { SvgIconProps } from "@mui/material/SvgIcon";
import type { ComponentType } from "react";

import {
  ACCESSIBILITY_PATH,
  COOKIES_PATH,
  PRIVACY_PATH,
  SUBPROCESSORS_PATH,
  TERMS_PATH,
} from "../app/paths";

export type LegalDocumentId = "privacy" | "cookies" | "subprocessors" | "terms" | "accessibility";

export interface LegalDocument {
  readonly id: LegalDocumentId;
  readonly path: string;
  /** What the page is called in a menu, where the full heading would be too long. */
  readonly label: string;
  /** One sentence, in the words a stockroom would use, saying what the page answers. */
  readonly question: string;
  readonly icon: ComponentType<SvgIconProps>;
}

/**
 * The reading order is the order a person is likely to need them in: what is
 * recorded about me, what is kept in my browser, who else sees it, the rules,
 * and what to do if the software gets in my way. The hub, the side menu and
 * the previous/next links all follow it, so they cannot disagree.
 */
export const LEGAL_DOCUMENTS: readonly LegalDocument[] = [
  {
    id: "privacy",
    path: PRIVACY_PATH,
    label: "How your information is used",
    question: "What StockControl records about you, why, for how long, and what you can ask for.",
    icon: PrivacyTipRounded,
  },
  {
    id: "cookies",
    path: COOKIES_PATH,
    label: "Cookies",
    question: "What is kept in your browser, and why nobody has to click “accept”.",
    icon: CookieRounded,
  },
  {
    id: "subprocessors",
    path: SUBPROCESSORS_PATH,
    label: "Who else handles your information",
    question: "The companies that host or process your information, and where they are.",
    icon: AccountTreeRounded,
  },
  {
    id: "terms",
    path: TERMS_PATH,
    label: "Terms of use",
    question: "The rules for using StockControl, written for the staff who use it.",
    icon: GavelRounded,
  },
  {
    id: "accessibility",
    path: ACCESSIBILITY_PATH,
    label: "Accessibility",
    question: "What is built to work for everyone, what is not there yet, and who to tell.",
    icon: AccessibilityNewRounded,
  },
];

export const legalDocument = (id: LegalDocumentId): LegalDocument => {
  const found = LEGAL_DOCUMENTS.find((candidate) => candidate.id === id);

  if (found === undefined) {
    throw new Error(`Unknown legal document: ${id}`);
  }

  return found;
};

/**
 * A heading's anchor, derived from its text so the wording and the link
 * cannot drift apart. Headings are plain English, so there is nothing to
 * transliterate: anything that is not a letter or digit becomes a hyphen.
 */
export const anchorFor = (heading: string): string =>
  heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");

/** True when the path is one of the legal pages or the hub itself. */
export const isLegalPath = (pathname: string, hubPath: string): boolean =>
  pathname === hubPath || LEGAL_DOCUMENTS.some((candidate) => candidate.path === pathname);
