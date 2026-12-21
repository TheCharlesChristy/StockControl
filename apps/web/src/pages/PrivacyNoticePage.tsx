import { Link } from "@mui/material";
import type { ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { COOKIES_PATH, SUBPROCESSORS_PATH } from "../app/paths";
import { contactOrFallback, controllerOrFallback, readInstallation } from "../legal/installation";
import { Body, ControllerDetails, LegalPage, Rows, Section } from "../legal/LegalPage";

export const PRIVACY_NOTICE_REVIEWED = "21 December 2026";

/**
 * What StockControl records about the people who use it, in the words they
 * would use themselves.
 *
 * Reachable without signing in, deliberately. Somebody deciding whether to
 * take a job, or who has just been handed an account, should be able to read
 * this before they are inside — and a notice you can only see once you have
 * agreed to be recorded is not much of a notice.
 *
 * `docs/legal/privacy-notice.md` is the source text. Change one and change the
 * other.
 */
export function PrivacyNoticePage(): ReactElement {
  const installation = readInstallation();

  return (
    <LegalPage
      document="privacy"
      title="How StockControl uses your information"
      reviewed={PRIVACY_NOTICE_REVIEWED}
      summary={[
        "StockControl records what you do with stock — what moved, where, and that it was you — and keeps your account details so you can sign in.",
        "The stock record is the company’s accounting record, so it is kept for six years. Most other things are deleted sooner.",
        "Nothing about you is scored, ranked or decided by a machine.",
        "You can download everything held about you from your profile, and ask for a correction, for deletion, or to object. You will have an answer within one month.",
      ]}
    >
      <Body>
        StockControl keeps track of stock: what the business has, where it is, and who moved it.
        Keeping that record means keeping some information about you. This page explains what, why,
        and what you can do about it. It is written to be read, not filed.
      </Body>

      <Section title="Who is responsible">
        <Body>
          {controllerOrFallback(installation)} decides what StockControl records and why, and is
          answerable for it under UK and EU data protection law. Questions, or any of the requests
          below: {contactOrFallback(installation)}
        </Body>
        <ControllerDetails />
      </Section>

      <Section title="What is recorded about you">
        <Rows
          rows={[
            [
              "Your account",
              "Your username, the name shown to your colleagues, your role, and an email address if you gave one. Your password is stored scrambled in a way that cannot be turned back into a password.",
            ],
            [
              "Your photograph",
              "Only if you or an Admin uploads one. You can remove it from your profile at any time.",
            ],
            [
              "When you sign in",
              "Enough to keep you signed in and to stop somebody guessing their way into your account. Each sign-in, and each failed attempt, is recorded with the time, the network address, and a short description of your browser such as “Chrome on Android”. Nothing more is kept about your browser, and nothing about where you physically are. It is kept for 90 days. Your Admin can see it, so that an account being guessed at, or used from a browser nobody has used before, can be noticed. You can see your own recent sign-ins in your profile.",
            ],
            [
              "Changes you make in the app",
              "Every change made in StockControl is recorded with who made it, when, and the same short browser description: for example that an account was turned off, or a job was closed. This record does not say which pages you looked at, how long you spent anywhere, or what you typed into a form. Your Admin can see it, and it is kept for 12 months. It is used to answer “who changed that”, not to measure how hard anybody is working.",
            ],
            [
              "How the app is used, with no name on it",
              "To find the places where the app is awkward, StockControl counts which screens and buttons are used, how long everyday jobs such as taking stock to site take, whether they are finished or given up, and which errors appear. A count is stored with only your role (Engineer or Office), whether the device was a phone or a computer, the hour, and a random code that exists only while the page is open. It holds no name, account, network address, search words, item or job. Anything counted by fewer than ten counts is not shown. Only the person who maintains the software sees the totals, kept for 400 days, and they are used only to improve the app, never to look at an individual. Because the counts hold nothing that points to you, they cannot be looked up or taken out afterwards. You can stop your device counting at any time in your profile under Help improve the app.",
            ],
            [
              "Your connection",
              "Like any website, the servers see the address of the device you connect from and the page you asked for. That is used to keep the service secure and to find faults. It is not used to look at what you personally are doing, and the hosting company keeps it only for the limited time its logs last.",
            ],
            [
              "What you do with stock",
              "Every time stock is received, issued, moved, adjusted, reserved or collected, StockControl records what moved, where, and that it was you. This is the part of the record that matters most, and the part you cannot switch off — it is how a business knows what it owns.",
            ],
            [
              "Requests and jobs",
              "Stock you asked for, decisions you made on someone else's request, and the jobs you were assigned to. A job can carry a customer's name and address. That is the customer's information, so type only what the job needs.",
            ],
            [
              "Changes you make to a map",
              "Who moved a location, and what it looked like beforehand.",
            ],
            [
              "Photographs you take to identify stock",
              "If your installation has assisted stock capture switched on. The photographs are deleted within 30 days of the session ending — usually straight away, always by then — and only the stock they produced stays. Photograph stock, not people.",
            ],
            [
              "Supplier invoices",
              "If your office uses them. The invoice file and its figures are kept with the purchase order for six years, with who added, read and confirmed it. If your installation has AI switched on, pressing Read this invoice sends that one invoice to the AI provider so the figures can be filled in; adding a file sends nothing. An invoice can name a person at the supplier.",
            ],
            [
              "What you say to the Assistant page",
              "If your installation has AI switched on, whatever you type or attach when you press Send, together with the stock information it looks up to answer you, goes to the AI provider named beside the message box. Your chats are saved so you can pick them up again; only you can see them, you can delete one at any time, and they are deleted automatically after 90 days. A photograph you send is passed on and not kept. The fact that you sent a message, and what it cost, is also recorded. Do not put information about people in it.",
            ],
            [
              "Anything you ask an assistant to do",
              "If your installation is connected to ChatGPT. What you asked it to do is recorded here; what you typed into ChatGPT is not.",
            ],
          ]}
        />
      </Section>

      <Section title="Why it is allowed">
        <Body>
          Most of this is recorded because the business has a legitimate interest in knowing what
          happened to its own stock — who took what, and when — and because it has to keep accurate
          accounting records. Your account details are recorded because there is no way to give you
          access without them. None of it rests on you agreeing to it, so withdrawing agreement is
          not something you need to do; if you object to a particular use of it, say so and it has
          to be considered on its merits. You cannot use StockControl without the account details
          and the stock record.
        </Body>
        <Body>
          StockControl is not used to score you, rank you, rate your productivity, or make any
          decision about you automatically.
        </Body>
      </Section>

      <Section title="How long it is kept">
        <Rows
          rows={[
            [
              "Stock movements",
              "Six years. They are the company's accounting records, and the law sets that period, not us.",
            ],
            ["Your Assistant chats", "Ninety days, or sooner if you delete them."],
            ["Assistant activity and map changes", "Twelve months, then deleted automatically."],
            ["Anonymous counts of how the app is used", "400 days, then deleted automatically."],
            [
              "Photographs taken to identify stock",
              "Deleted within thirty days at the latest, and usually as soon as the session finishes.",
            ],
            ["Sign-in sessions", "Removed once they expire."],
            [
              "Your account",
              "Kept while you work here. When you leave it is switched off, which ends your access at once and deletes your email address and profile photograph. Your name stays beside the stock you moved, because those records have to be kept, and six years after your last record it is replaced with “Former employee”.",
            ],
            [
              "Customer names on jobs",
              "Six years after a job is closed, the customer's name is removed from it. The job and its stock movements stay.",
            ],
          ]}
        />
      </Section>

      <Section title="Who else sees it">
        <Rows
          rows={[
            [
              "Your colleagues",
              "Your name shows against stock you moved and requests you raised. Admins can see your account and your activity.",
            ],
            [
              "The company running the servers",
              "StockControl is hosted on Railway, which stores the database and the photographs. They do not use any of it for their own purposes.",
            ],
            [
              "GitHub",
              "If you use Report an issue, what you write is published on a public issue tracker that anyone can read. Your name is not attached — a reference code is, so the team can come back to you. Do not put customer details in a report.",
            ],
            [
              "OpenAI",
              "Only if your installation is connected to ChatGPT, and only what you ask it. Nothing is sent there unless somebody connects an account deliberately.",
            ],
            [
              "The AI provider",
              "Only if your installation has AI switched on, and only when somebody presses Send on the Assistant page, or Read this invoice on a supplier invoice. That sends what they typed or attached and the stock information looked up to answer it, or the invoice and the names of the parts on its order, and never anybody's name. Which provider it is shows beside the message box.",
            ],
          ]}
        />
        <Body>
          The full list, with where each one operates, is on the{" "}
          <Link component={RouterLink} to={SUBPROCESSORS_PATH}>
            sub-processors page
          </Link>
          . Some of these are outside the UK and the EU. Where that is the case, the transfer relies
          on the safeguards those companies have in place for it: the UK and EU standard contractual
          clauses, or the data privacy framework where the company is certified under it. You can
          ask for a copy of the safeguards.
        </Body>
      </Section>

      <Section title="Cookies">
        <Body>
          StockControl sets one cookie, and only once you sign in. It is what keeps you signed in,
          it holds nothing but a random value, and it is deleted when you sign out. If you use
          assisted stock capture it also keeps two reference numbers in your browser so a reload
          does not lose your place. There is no tracking, no advertising and no outside analytics
          here. The only counting is the anonymous count of how the app is used, described above,
          which is held in memory while a page is open and stores nothing on your device. That is
          why there is no banner asking you to accept anything. The{" "}
          <Link component={RouterLink} to={COOKIES_PATH}>
            cookie policy
          </Link>{" "}
          lists everything.
        </Body>
      </Section>

      <Section title="What you can ask for">
        <Rows
          rows={[
            [
              "A copy of your information",
              "Download it yourself from your profile page, whenever you like. You do not need to ask permission.",
            ],
            [
              "A correction",
              "If your name or details are wrong, an Admin can fix them. Stock movements cannot be rewritten — a mistake is corrected by a further movement, so the record stays honest.",
            ],
            [
              "Deletion",
              "Your account can be removed if it has no stock activity against it. Where it has, the movements have to stay for the six years above, and the account stays with them. When you leave, your email address and photograph are deleted at once, and your name is replaced after the six years.",
            ],
            [
              "To object, or to restrict how it is used",
              "Say so, and it has to be considered. You will get a reason either way.",
            ],
            [
              "Not to be decided about by a machine",
              "Nothing about you is decided automatically, so there is nothing to opt out of.",
            ],
          ]}
        />
        <Body>
          Your profile page has a section that sets out each of these and how to ask. A request does
          not have to use any particular words and does not have to be in writing. Requests are
          answered within one month, and the time can be extended by up to two more for a complex
          request, in which case you will be told why before the first month is up.
        </Body>
      </Section>

      <Section title="If you are not happy">
        <Body>
          Please tell us first if you can: {contactOrFallback(installation)} A complaint is
          acknowledged within 30 days and you will be kept up to date until it is dealt with. You do
          not have to come to us first. You can complain straight to the Information
          Commissioner&apos;s Office at{" "}
          <Link href="https://ico.org.uk/make-a-complaint/" target="_blank" rel="noreferrer">
            ico.org.uk
          </Link>
          , or to the data protection authority where you live, and you can ask a court to enforce
          your rights.
        </Body>
      </Section>

      <Section title="If something goes wrong">
        <Body>
          If information is lost or exposed, and it is likely to put anyone at risk, the regulator
          is told within 72 hours and the people affected are told without delay. If you think
          something has gone wrong, say so early — you will not be in trouble for raising it.
        </Body>
      </Section>
    </LegalPage>
  );
}
