import { Link } from "@mui/material";
import type { ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { PRIVACY_PATH, SUBPROCESSORS_PATH } from "../app/paths";
import { Body, LegalPage, Rows, Section } from "../legal/LegalPage";

export const COOKIE_POLICY_REVIEWED = "21 December 2026";

/**
 * Everything StockControl stores in a browser, and why none of it needs a
 * consent banner.
 *
 * The inventory below is the part that has to stay true. PECR regulation 6
 * covers local storage as well as cookies, so a "just a UUID in local storage"
 * is on this list too, and the guard test beside the web sources fails when
 * something is stored that this page does not name.
 */
export function CookiePolicyPage(): ReactElement {
  return (
    <LegalPage
      document="cookies"
      title="Cookies and similar technologies"
      reviewed={COOKIE_POLICY_REVIEWED}
      summary={[
        "One cookie, set when you sign in, keeps you signed in. It holds a random value and nothing else.",
        "If you use assisted stock capture, two reference numbers are also kept in your browser so a reload does not lose your place.",
        "If an engineer switches on offline mode, their phone also keeps the app, their jobs and the stock they use, and anything they book while out of signal, until it is sent. It is off unless they turn it on.",
        "There is no tracking, advertising or outside analytics, and nothing is stored on your device to count how the app is used, which is why there is no banner asking you to accept anything.",
      ]}
    >
      <Body>
        Cookies, and similar things like local storage, are small pieces of information a website
        keeps in your browser. StockControl keeps only what it needs to work. It does not use any
        cookie or storage for tracking, advertising or analytics. The anonymous counts of which
        screens and buttons are used are held in memory while a page is open, sent to this
        installation only, and never written to your browser.
      </Body>

      <Section title="What StockControl stores">
        <Rows
          rows={[
            [
              "Sign-in cookie (stockcontrol.session)",
              "Set when you sign in. It holds one random value that lets the server recognise you from one page to the next, and nothing else. It cannot be read by scripts, is only sent to this site, and is deleted when you sign out or after 12 hours, whichever comes first. On a connection protected by HTTPS the browser knows it as __Host-stockcontrol.session.",
            ],
            [
              "Stock capture progress (stockcontrol.capture.progress, local storage)",
              "Only if you use assisted stock capture. It holds your chosen receiving store, whether you have switched AI off for reading photos, and any quantities you have typed on the Goods in list, so you can finish on the same browser. It never holds photographs or upload credentials. Quantities are discarded when the item is added, removed or expires. You can clear this information any time by clearing this site's data in your browser.",
            ],
            [
              "Offline mode (stockcontrol-offline, a database in your browser, and a service worker)",
              "Only if an engineer switches on Working offline in their profile, or says yes when asked after losing signal. It keeps a copy of the app so it opens with no signal, the jobs assigned to you and the stock records you are likely to need (names, quantities and places, never costs or other people's details), a copy of who you are signed in as, and any booking, collection, put-back or finished job you made without signal, until it has been sent. Saved jobs and stock are removed when you sign out. Anything not yet sent stays so it is not lost, and is sent when you next sign in. Switching Working offline off removes all of it. You can also clear it by clearing this site's data in your browser.",
            ],
          ]}
        />
      </Section>

      <Section title="Why there is no consent banner">
        <Body>
          The law on cookies in the UK (the Privacy and Electronic Communications Regulations, as
          amended by the Data (Use and Access) Act 2025) and in the EU (the ePrivacy Directive)
          requires your agreement before a site stores something on your device, except where the
          storage is strictly necessary to provide something you have asked for. Staying signed in
          after you have signed in, resuming a capture you started, and keeping your work safe when
          you have asked to work offline, are exactly that. Offline mode is off until you turn it
          on, so nothing is stored for it that you have not asked for.
        </Body>
        <Body>
          Asking permission for something that is not optional would teach people that the question
          is meaningless, so StockControl does not ask. If a future version ever stored anything
          that is not strictly necessary, it would ask first, before storing it, and this page would
          change.
        </Body>
      </Section>

      <Section title="What StockControl does not do">
        <Body>
          No outside analytics, no advertising, no social media buttons, no embedded videos or maps
          from other sites, no fonts or scripts loaded from anyone else&apos;s servers, and no
          tracking of you across other sites. Your browser talks only to this site. Photographs you
          upload pass through it to the storage service described under{" "}
          <Link component={RouterLink} to={SUBPROCESSORS_PATH}>
            who else handles your information
          </Link>
          , so that service never sees your device.
        </Body>
        <Body>
          Your browser may ask whether this site can use your camera, to scan a barcode or take a
          photograph. That is a permission you control in the browser, not a cookie, and nothing is
          recorded from the camera unless you take a photograph.
        </Body>
      </Section>

      <Section title="Your choices">
        <Body>
          You can delete or block cookies in your browser settings. Because the sign-in cookie is
          what keeps you signed in, blocking it means you will not be able to sign in. Signing out
          removes it at once.
        </Body>
        <Body>
          More about what is recorded about you, and your rights, is in the{" "}
          <Link component={RouterLink} to={PRIVACY_PATH}>
            privacy notice
          </Link>
          .
        </Body>
      </Section>
    </LegalPage>
  );
}
