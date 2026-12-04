import { Link } from "@mui/material";
import type { ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { PRIVACY_PATH } from "../app/paths";
import { readInstallation } from "../legal/installation";
import { Body, ControllerDetails, LegalPage, Rows, Section } from "../legal/LegalPage";

export const SUBPROCESSORS_REVIEWED = "4 December 2026";

/**
 * Every company that handles personal data for this installation, what it
 * handles, and where.
 *
 * Kept in step with the processors table in
 * `docs/legal/records-of-processing.md`. A processor missing from here but
 * present in the code is the failure this page exists to prevent, so adding an
 * integration that sends data to a new company means adding it here.
 */
export function SubprocessorsPage(): ReactElement {
  const installation = readInstallation();

  return (
    <LegalPage title="Who else handles your information" reviewed={SUBPROCESSORS_REVIEWED}>
      <Body>
        These companies do work for the business running this copy of StockControl, and in doing it
        they handle some of the information described in the{" "}
        <Link component={RouterLink} to={PRIVACY_PATH}>
          privacy notice
        </Link>
        . They act on the business&apos;s instructions and do not use the information for their own
        purposes, and each is bound by a written data processing agreement. The first group is
        always involved. The second group is involved only if your installation has switched the
        feature on.
      </Body>

      <Section title="The business responsible">
        <ControllerDetails />
      </Section>

      <Section title="Always involved">
        <Rows
          rows={[
            [
              "Railway Corporation — hosting",
              "Runs the application, the database and the private storage that holds photographs. It holds everything described in the privacy notice. Hosting region for this installation: " +
                (installation.hostingRegion ?? "not yet recorded") +
                ". Railway is a United States company, so its staff can reach the data from outside the UK and EU; that rests on the standard contractual clauses and UK addendum in its data processing agreement.",
            ],
            [
              "Whoever runs StockControl for the business",
              "The developer who maintains this installation can reach the information when fixing a fault or restoring a backup, and does so only on the business's instructions, under a written agreement with it.",
            ],
            [
              "Tigris Data — photograph storage (through Railway)",
              "Provides the storage behind Railway's storage buckets. Photographs you upload travel directly from your browser to it over an encrypted connection using a short-lived, single-use address, so it can see your device's address while they upload.",
            ],
          ]}
        />
      </Section>

      <Section title="Only if the feature is switched on">
        <Rows
          rows={[
            [
              "OpenAI — AI features and the ChatGPT assistant",
              "Receives what is sent to an AI feature, which can include a photograph of stock or the text of a question about stock, and what you ask the ChatGPT assistant to do. Nothing is sent to OpenAI unless the feature has been switched on for this installation. OpenAI is a United States company; the transfer rests on the safeguards in its data processing agreement. Do not photograph or type about people, and do not put customer details into an AI request.",
            ],
            [
              "GitHub (Microsoft) — issue reports",
              "If you use Report an issue, what you write is published on a public issue tracker that anyone can read. Your name is not attached. Do not put customer details in a report.",
            ],
          ]}
        />
      </Section>

      <Body>
        Nobody else. There is no analytics company, advertising network, error-reporting service or
        content delivery network between you and StockControl. If a company is ever added to this
        list, this page changes first.
      </Body>
    </LegalPage>
  );
}
