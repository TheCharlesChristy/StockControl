import type { ReactElement } from "react";

import { contactOrFallback, readInstallation } from "../legal/installation";
import { Body, LegalPage, Section } from "../legal/LegalPage";

export const ACCESSIBILITY_REVIEWED = "4 December 2026";

/**
 * The in-app form of `docs/legal/accessibility-statement.md`. Change one and
 * change the other: a statement that claims more than the software delivers
 * is worse than none.
 */
export function AccessibilityPage(): ReactElement {
  const installation = readInstallation();

  return (
    <LegalPage
      document="accessibility"
      title="Accessibility"
      reviewed={ACCESSIBILITY_REVIEWED}
      summary={[
        "StockControl is built to WCAG 2.2 level AA. That is the aim, not a certificate.",
        "The map editor cannot yet be used fully from a keyboard, but everything except the drawing is available elsewhere.",
        "If something is in the way, tell your administrator. You should not have to explain yourself at length to get a reasonable adjustment.",
      ]}
    >
      <Body>
        StockControl is used on a phone in a van, on a tablet in a stockroom and on a desktop in an
        office, by people who are not sitting still and are sometimes wearing gloves. The aim is
        that everyone who works here can use all of it.
      </Body>

      <Section title="The standard it is built to">
        <Body>
          StockControl is built to the Web Content Accessibility Guidelines 2.2 at level AA. That is
          the aim, not a certificate: this page does not claim every part meets it. Pages use real
          headings, labels and landmarks, everything can be used from a keyboard, focus is visible,
          errors are announced as well as coloured, nothing relies on colour alone, and buttons are
          sized for a gloved finger. Automated checks run on every change.
        </Body>
      </Section>

      <Section title="What is known not to work well">
        <Body>
          The map editor is a drag-and-drop canvas, and drawing or positioning a location with only
          a keyboard is not practical yet. The same locations appear in lists and on item pages, and
          stock can be moved without opening a map, so everything except the drawing remains
          available. Barcode scanning needs a camera and reasonable light, and every item can be
          found by search instead. Automated checks catch what they can catch, which is not
          everything.
        </Body>
      </Section>

      <Section title="If something is in the way">
        <Body>
          Tell your administrator: {contactOrFallback(installation)} An employer has a legal duty to
          make reasonable adjustments for a disabled member of staff, and software you are required
          to use is part of that, so you should not have to explain yourself at length or file a
          public report to get one. If the fault is in the software itself, Report an issue files it
          — reports are public, so leave out anything personal.
        </Body>
      </Section>
    </LegalPage>
  );
}
