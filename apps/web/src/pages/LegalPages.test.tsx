import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { YourRights } from "../legal/YourRights";
import { AccessibilityPage } from "./AccessibilityPage";
import { CookiePolicyPage } from "./CookiePolicyPage";
import { SubprocessorsPage } from "./SubprocessorsPage";
import { TermsPage } from "./TermsPage";

const renderInRouter = (page: React.ReactElement): void => {
  render(<MemoryRouter>{page}</MemoryRouter>);
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the cookie policy", () => {
  it("lists what is stored and says why nobody is asked", () => {
    renderInRouter(<CookiePolicyPage />);

    expect(
      screen.getByRole("heading", { name: "Cookies and similar technologies" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Sign-in cookie \(stockcontrol\.session\)/u)).toBeInTheDocument();
    expect(screen.getByText(/stockcontrol\.capture\.progress/u)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Why there is no consent banner" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /accept/iu })).not.toBeInTheDocument();
  });
});

describe("the sub-processor list", () => {
  /*
   * A processor that is in the code but not on this page is the failure the
   * page exists to prevent, so the names are asserted rather than assumed.
   */
  it("names every company that can handle personal data", () => {
    renderInRouter(<SubprocessorsPage />);

    for (const name of [/Railway/u, /Tigris/u, /OpenAI/u, /GitHub/u]) {
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    }
  });

  it("says where it is hosted only once the business has said", () => {
    renderInRouter(<SubprocessorsPage />);
    expect(
      screen.getByText(/Hosting region for this installation: not yet recorded/u),
    ).toBeVisible();
  });

  it("shows the hosting region the business gave", () => {
    vi.stubEnv("VITE_HOSTING_REGION", "Netherlands (europe-west4)");
    renderInRouter(<SubprocessorsPage />);
    expect(
      screen.getByText(/Hosting region for this installation: Netherlands \(europe-west4\)/u),
    ).toBeVisible();
  });
});

describe("the controller's details", () => {
  /*
   * A company number or ICO registration that is invented, or silently
   * blank, is worse than one that says nobody supplied it.
   */
  it("says plainly which have not been recorded", () => {
    renderInRouter(<TermsPage />);

    expect(screen.getAllByText("Not yet recorded for this installation")).toHaveLength(5);
  });

  it("shows what the business supplied", () => {
    vi.stubEnv("VITE_DATA_CONTROLLER_NAME", "Example Plumbing Ltd");
    vi.stubEnv("VITE_PRIVACY_CONTACT", "privacy@example.invalid");
    vi.stubEnv("VITE_COMPANY_NUMBER", "01234567");
    vi.stubEnv("VITE_REGISTERED_OFFICE", "1 Example Street, Exampleton");
    vi.stubEnv("VITE_ICO_REGISTRATION_NUMBER", "ZA000000");

    renderInRouter(<TermsPage />);

    expect(screen.getByText("01234567")).toBeVisible();
    expect(screen.getByText("1 Example Street, Exampleton")).toBeVisible();
    expect(screen.getByText("ZA000000")).toBeVisible();
    expect(screen.queryByText("Not yet recorded for this installation")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("the data protection fee", () => {
  it("says the business is exempt when it has decided that, rather than showing a gap", () => {
    vi.stubEnv("VITE_ICO_FEE_EXEMPT", "true");
    renderInRouter(<TermsPage />);

    expect(screen.getByText("Exempt from the data protection fee")).toBeVisible();
    expect(screen.getAllByText("Not yet recorded for this installation")).toHaveLength(4);
  });

  it("prefers a registration number to the exemption when both are given", () => {
    vi.stubEnv("VITE_ICO_FEE_EXEMPT", "true");
    vi.stubEnv("VITE_ICO_REGISTRATION_NUMBER", "ZA000000");
    renderInRouter(<TermsPage />);

    expect(screen.getByText("ZA000000")).toBeVisible();
    expect(screen.queryByText("Exempt from the data protection fee")).not.toBeInTheDocument();
  });
});

describe("the terms of use", () => {
  it("tell staff that AI suggestions are not decisions", () => {
    renderInRouter(<TermsPage />);

    expect(screen.getByText(/A suggestion is never a decision/u)).toBeVisible();
    expect(
      screen.getByText(/does not use AI to assess, rank or make decisions about you/u),
    ).toBeVisible();
  });
});

describe("the accessibility statement", () => {
  it("is honest about what does not work", () => {
    renderInRouter(<AccessibilityPage />);

    expect(screen.getByRole("heading", { name: "What is known not to work well" })).toBeVisible();
    expect(screen.getByText(/map editor/u)).toBeVisible();
  });
});

describe("making a request about your own information", () => {
  it("writes an email to the privacy contact, naming the person", () => {
    vi.stubEnv("VITE_PRIVACY_CONTACT", "privacy@example.invalid");
    renderInRouter(<YourRights username="sam" />);

    const link = screen.getByRole("link", { name: "Write the email" });
    const href = link.getAttribute("href") ?? "";

    expect(href.startsWith("mailto:privacy@example.invalid?")).toBe(true);
    expect(decodeURIComponent(href)).toContain("My StockControl username is sam");
  });

  /*
   * A contact that is not an email address cannot be turned into a mail link,
   * and a button that opens a blank message to nobody would be worse than
   * saying where to go.
   */
  it("shows the contact as text when it is not an email address", () => {
    vi.stubEnv("VITE_PRIVACY_CONTACT", "Ask Jo in the office");
    renderInRouter(<YourRights username="sam" />);

    expect(screen.queryByRole("link", { name: "Write the email" })).not.toBeInTheDocument();
    expect(screen.getByText(/Send your request to Ask Jo in the office/u)).toBeVisible();
  });

  it("says where to ask when nobody has been named", () => {
    vi.stubEnv("VITE_PRIVACY_CONTACT", "");
    renderInRouter(<YourRights username="sam" />);

    expect(screen.getByText(/Ask your manager/u)).toBeVisible();
  });
});
