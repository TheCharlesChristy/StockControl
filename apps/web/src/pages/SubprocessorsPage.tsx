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
    <LegalPage
      document="subprocessors"
      title="Who else handles your information"
      reviewed={SUBPROCESSORS_REVIEWED}
      summary={[
        "Railway hosts the application and the database, and photographs are stored privately through Tigris. They are always involved.",
        "OpenAI, an AI provider and GitHub only handle anything if that feature is switched on or you use it, and only what the feature says it sends.",
        "Nobody else: no analytics company, advertising network or content delivery network sits between you and StockControl.",
      ]}
    >
      <Body>
        These companies do work for the business running this copy of StockControl, and in doing it
        they handle some of the information described in the{" "}
        <Link component={RouterLink} to={PRIVACY_PATH}>
          privacy notice
        </Link>
        . The business relies on each one&apos;s data processing terms, which limit it to acting on
        the business&apos;s instructions. The first group is always involved. The second group is
        involved only if your installation has switched the feature on.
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
                ". Railway is a United States company, so its staff can reach the data from outside the UK and EU; that relies on the standard contractual clauses and UK addendum in its data processing terms.",
            ],
            [
              "Whoever runs StockControl for the business",
              "The developer who maintains this installation can reach the information when fixing a fault or restoring a backup, and does so only on the business's instructions, under a written agreement with it.",
            ],
            [
              "Tigris Data — photograph storage (through Railway)",
              "Provides the storage behind Railway's storage buckets. The StockControl server writes your photographs to it over an encrypted connection. Your browser does not connect to it.",
            ],
          ]}
        />
      </Section>

      <Section title="Only if the feature is switched on">
        <Rows
          rows={[
            [
              "The AI provider the business has set up — the Assistant page",
              "Receives what the Assistant page sends: text somebody typed, a photograph they attached and the stock figures looked up to answer them, and never anybody's name. Nothing is sent unless the feature has been switched on for this installation and somebody presses Send, and the provider is named beside the message box. If it is a United States company such as OpenAI, the transfer relies on the safeguards in its data processing terms. Do not photograph or type about people, and do not put customer details into an AI request.",
            ],
            [
              "The AI provider the business has set up — reading supplier invoices",
              "Receives one supplier invoice, a photograph or a PDF, and the names of the parts on its order, when somebody presses Read this invoice. Nothing is sent when an invoice is only added. A photograph has its location and time removed first; a PDF is sent as it is. An invoice can name a person at the supplier. The provider is named on the invoice page. If it is a United States company such as OpenAI, the transfer relies on the safeguards in its data processing terms.",
            ],
            [
              "OpenAI — the ChatGPT assistant",
              "Only if your installation is connected to ChatGPT: it receives what you ask the assistant to do. OpenAI is a United States company; the transfer relies on the safeguards in its data processing terms.",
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
