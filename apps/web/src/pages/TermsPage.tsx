import { Link } from "@mui/material";
import type { ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { COOKIES_PATH, PRIVACY_PATH } from "../app/paths";
import { contactOrFallback, controllerOrFallback, readInstallation } from "../legal/installation";
import { Body, ControllerDetails, LegalPage, Rows, Section } from "../legal/LegalPage";

export const TERMS_REVIEWED = "4 December 2026";

/**
 * The rules for using this copy of StockControl, written for the staff it
 * gives accounts to.
 *
 * This is a template. It is plain-English and covers what such terms usually
 * cover, but it has not been reviewed by a solicitor, and the clauses that
 * allocate risk (liability, governing law) are the ones that most need one.
 * `docs/legal/compliance-audit.md` lists what is open.
 */
export function TermsPage(): ReactElement {
  const installation = readInstallation();

  return (
    <LegalPage
      document="terms"
      title="Terms of use"
      reviewed={TERMS_REVIEWED}
      summary={[
        "Your account is yours alone: do not share your password, because everything done in it is recorded as you.",
        "Keep the stock record honest, keep personal information out of free text, and photograph stock rather than people.",
        "AI features make suggestions, never decisions. Check them before you confirm them.",
        "These terms do not take away any right you have by law.",
      ]}
    >
      <Body>
        These are the rules for using StockControl at {controllerOrFallback(installation)}. By
        signing in you agree to them. They sit alongside your contract of employment or engagement,
        and they do not take away any right you have by law.
      </Body>

      <Section title="Who runs this">
        <ControllerDetails />
      </Section>

      <Section title="Your account">
        <Rows
          rows={[
            [
              "It is yours alone",
              "Do not share your password or sign in as somebody else. Everything done in your account is recorded as you, and the record is only worth keeping if it is true.",
            ],
            [
              "Keep it secret",
              "Choose a password nobody could guess, and change it if you think somebody knows it. Tell your administrator at once if you think your account has been used by anyone else.",
            ],
            [
              "It can be switched off",
              "An administrator can suspend or close an account, for instance when somebody leaves, and doing so ends access immediately.",
            ],
          ]}
        />
      </Section>

      <Section title="Using it properly">
        <Rows
          rows={[
            [
              "Keep the record honest",
              "Record stock when it moves and as it moves, and record what actually happened. If you make a mistake, correct it with a further movement rather than hiding it.",
            ],
            [
              "Keep personal information out of free text",
              "Notes, job names and requests are not the place for anyone's health, family, money or other private details, and a customer's name and address belong in a job only where the job needs them.",
            ],
            [
              "Photographs",
              "Photograph stock and shelves, not people. If a colleague or customer is in the picture, retake it.",
            ],
            [
              "Do not interfere with it",
              "Do not try to get round the security of StockControl, look at information you have not been given access to, overload it, or use it to harm anyone or anything else.",
            ],
            [
              "Reports of faults are public",
              "Report an issue publishes what you write on a public website. Do not put customer details, passwords or anything private in one.",
            ],
          ]}
        />
      </Section>

      <Section title="AI features">
        <Body>
          Where your installation has switched on features that use artificial intelligence, such as
          recognising stock in a photograph, they make suggestions. They can be wrong. A suggestion
          is never a decision: check it before you confirm it, and you stay responsible for what you
          confirm. Do not put personal information about people into any request to an AI feature.
          StockControl does not use AI to assess, rank or make decisions about you.
        </Body>
      </Section>

      <Section title="What is recorded about you">
        <Body>
          Using StockControl means the business records what you do with stock and when you sign in.
          The{" "}
          <Link component={RouterLink} to={PRIVACY_PATH}>
            privacy notice
          </Link>{" "}
          explains what, why and for how long, and the{" "}
          <Link component={RouterLink} to={COOKIES_PATH}>
            cookie policy
          </Link>{" "}
          explains what is kept in your browser.
        </Body>
      </Section>

      <Section title="Availability and accuracy">
        <Body>
          The business works to keep StockControl running and backed up, but cannot promise it will
          never be unavailable or free of faults. Keep to the business&apos;s own procedure for
          recording stock if it is down, and enter what happened afterwards.
        </Body>
      </Section>

      <Section title="Ownership">
        <Body>
          The stock records belong to the business. The software and its design belong to the people
          who made it and are made available to the business under its own licence, which does not
          pass to you.
        </Body>
      </Section>

      <Section title="Liability">
        <Body>
          Nothing in these terms limits anyone&apos;s liability for death or personal injury caused
          by negligence, for fraud, or for anything else that cannot be limited by law. Beyond that,
          StockControl is provided as a working tool for the business&apos;s own stock control, and
          the business is not liable to you for losses that were not a foreseeable result of using
          it as intended.
        </Body>
      </Section>

      <Section title="Changes, and the law that applies">
        <Body>
          These terms can change. The date at the top shows when they last did, and a change that
          matters to you will be brought to your attention. They are governed by the law of England
          and Wales, and the courts of England and Wales have jurisdiction, though if you live
          elsewhere in the UK or the EU you keep the protection of the mandatory law where you live.
          Questions: {contactOrFallback(installation)}
        </Body>
      </Section>
    </LegalPage>
  );
}
