# Compliance audit — December 2026

What UK and EU law asks of this installation, what the software already did, what
this review added, and what only the business can supply. Written 4 December
2026 for a single-customer installation run by a UK small business on Railway in
an EU region.

> **Template, not legal advice.** The wording of the in-app pages and of these
> documents is a good-faith plain-English draft built from the regulators' own
> guidance. It has not been reviewed by a solicitor. The parts that most need
> one are listed under [Needs a solicitor](#needs-a-solicitor).
>
> Sources for the 2026 changes below (the Data (Use and Access) Act commencement
> dates, the AI Act omnibus, OpenAI's retention terms) were secondary
> summaries read on 4 December 2026. Check them against legislation.gov.uk,
> EUR-Lex and the providers' own pages before relying on them.

## Assumptions

- **Controller:** the business whose staff use the installation — Christy
  Plumbing, the customer — established in the UK. The company details the pages
  ask for are **its**, not the developer's.
- **The developer:** a sole developer with no company. Not a controller. If they
  host the installation or can reach live data, they are the customer's
  **processor** and need an Article 28 contract; see the [processor agreement
  template](./processor-agreement-template.md). Their own details do not go on
  the pages unless they choose to name themselves as the processor.
- **People:** employees and contractors with accounts. No consumers use the
  software, so consumer-law rules (distance selling, unfair terms in consumer
  contracts) do not apply.
- **Others in the data:** customers whose name or address appears in a job.
- **Hosting:** Railway, `europe-west4`; media in a Railway Bucket (Tigris
  behind it).
- **AI:** moving from self-hosted recognition to an external provider chosen by
  the business (OpenAI by default intent), every call started by a button press.

## Obligation by obligation

| Law                                                                           | Applies?                                                 | Status                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UK GDPR and Data Protection Act 2018 — principles, lawful basis, transparency | Yes                                                      | Done before this review (notice, records of processing, balancing test). Notice updated here.                                                                                                                 |
| UK GDPR Art 30 — record of processing                                         | Yes                                                      | Done. Updated for AI features, storage provider, server logs, customer data.                                                                                                                                  |
| UK GDPR Art 35 — DPIA                                                         | Yes (employee monitoring, new technology)                | Done. Updated for photographs sent to an external AI provider.                                                                                                                                                |
| UK GDPR Arts 15–21 — rights                                                   | Yes                                                      | Self-service export existed. Added: a rights section on the profile page that writes the request, and the procedure updated for the 2025 Act's timing rules.                                                  |
| Data (Use and Access) Act 2025 — controller complaints (s.164A DPA 2018)      | Yes, from 19 June 2026                                   | Added: the notice offers a complaint route to the business, acknowledged in 30 days. A complaint to the controller is **not** a precondition to going to the regulator.                                       |
| Data (Use and Access) Act 2025 — SAR timing (Art 12A UK GDPR)                 | Yes, for requests from 5 February 2026                   | Procedure updated: clock runs from receipt, may stop while identity or scope is being clarified, extension notice must be given inside the first month.                                                       |
| PECR reg 6 / ePrivacy Directive Art 5(3) — cookies and local storage          | Yes                                                      | One strictly necessary cookie and one local storage key, both exempt. No banner is needed and none was added. A cookie policy page lists both, and a test fails if another appears.                           |
| PECR fines                                                                    | Yes                                                      | Now up to £17.5m or 4% of turnover, so "we only set one cookie" has to stay true. The guard test is the control.                                                                                              |
| PECR reg 22 — electronic marketing                                            | No — nothing is sent to anybody                          | Re-check if marketing email is ever added.                                                                                                                                                                    |
| UK GDPR Arts 44–49 — international transfers                                  | Yes (Railway, OpenAI, GitHub are US companies)           | Documented: UK and EU standard clauses and UK addendum, or the Data Privacy Framework. EU region used for storage.                                                                                            |
| UK GDPR Art 32, Arts 33–34 — security and breach                              | Yes                                                      | Done before this review (`SECURITY.md`, breach procedure).                                                                                                                                                    |
| Data protection fee (2018 Regulations)                                        | Yes, unless exempt                                       | **Exempt** — the controller has confirmed it is exempt (December 2026). The pages say so. Re-check if the processing grows beyond staff administration, accounts and records, and marketing its own business. |
| EU GDPR                                                                       | Only if the business serves people in the EU             | The notice and procedures are written to satisfy both. An Art 27 EU representative is needed only if EU-based staff are in scope.                                                                             |
| EU AI Act                                                                     | See [AI features](./ai-features.md#the-eu-ai-act)        | Likely not directly applicable to a UK-only deployer. Treated as the standard to meet because it is cheap and because it applies if any EU staff or EU use appears.                                           |
| Equality Act 2010 (accessibility)                                             | Yes                                                      | Statement existed in the docs. Now also an in-app page. EAA and public-sector rules do not apply.                                                                                                             |
| Companies Act 2006 and E-Commerce Regulations 2002 — who is behind the site   | Yes in principle (it is a business-provided web service) | Controller name, number, registered office and contact now appear on the notice and terms, from configuration the business supplies.                                                                          |
| Employment law — monitoring and terms                                         | Yes                                                      | DPIA covers monitoring. Terms of use added as acceptable-use rules, expressly not part of any contract of employment. Staff should be told before they get an account.                                        |

## What changed in this review

**In the app**

- `/cookies` — cookie and storage policy, and why there is no banner.
- `/terms` — terms of use for staff.
- `/subprocessors` — who else handles information, and where.
- `/accessibility` — the accessibility statement.
- `/privacy` — rewritten for the AI provider, server logs, storage provider,
  customer data in jobs, the complaint route and the new response timings.
- Footer navigation on the sign-in screen and in the signed-in shell.
- A **Your rights** section on the profile page that prepares a request to the
  privacy contact.
- Five optional deployment settings so the pages state the controller's details
  rather than inventing them: `VITE_COMPANY_NUMBER`, `VITE_REGISTERED_OFFICE`,
  `VITE_ICO_REGISTRATION_NUMBER`, `VITE_HOSTING_REGION`, alongside the two that
  already existed.
- A guard test that fails if the web client stores anything in the browser, or
  links to any address, that the cookie policy does not account for.

**In the documents** — this audit, [AI features](./ai-features.md), a
[customer notice template](./customer-privacy-notice-template.md), and updates
to the privacy notice, records of processing, impact assessment, rights
procedure, retention schedule and README.

## Deliberately not done

- **No consent banner.** Nothing non-essential is stored, and a banner for
  essential storage is wrong, not just unnecessary. If analytics or anything
  else is ever added, consent has to be built first.
- **No server-side rights-request log.** A table of requests with due dates is
  the better design, but it needs a schema change and migration numbers were
  already being used by the AI work. Until then the procedure asks the
  business to keep the log, and the profile page leaves the person with their
  own email as proof of the date. See [follow-up](#recommended-follow-up).

## Facts only the business can supply

Nothing below has been guessed. Each is blank on the pages until supplied.
The first group comes from **Christy Plumbing**, the controller. The second is
for the **developer** (Charles). The third is a joint decision.

**Confirmed and found in public records (4 December 2026)**

The controller is **Christy Plumbing & Heating Limited**, company number
07172135, registered office 40 Kimbolton Road, Bedford, MK40 2NR, per
[Companies House](https://find-and-update.company-information.service.gov.uk/company/07172135)
and the company's website footer. A second company, Christy Plumbing & Heating
Services Ltd (14467288), shares that office; Charles has confirmed the first is
the controller. Suggested settings, still to be set by whoever owns the Railway
`web` service (the privacy contact and ICO exemption are confirmed by Charles
and should be confirmed by Christy Plumbing):

| Setting                     | Value                                            |
| --------------------------- | ------------------------------------------------ |
| `VITE_DATA_CONTROLLER_NAME` | `Christy Plumbing & Heating Limited`             |
| `VITE_COMPANY_NUMBER`       | `07172135`                                       |
| `VITE_REGISTERED_OFFICE`    | `40 Kimbolton Road, Bedford, MK40 2NR`           |
| `VITE_HOSTING_REGION`       | `Netherlands (europe-west4)`                     |
| `VITE_PRIVACY_CONTACT`      | `info@christyplumbing.co.uk`                     |
| `VITE_ICO_FEE_EXEMPT`       | `true` — the customer has confirmed it is exempt |

**ICO registration — exempt (confirmed).** Charles reports that Christy Plumbing is exempt from the fee. Set `VITE_ICO_FEE_EXEMPT=true` and leave the number blank, and the pages say "Exempt from the data protection fee". The decision belongs in the business's own records, with the date and who made it, and has to be re-checked if its processing changes: the exemption covers staff administration, advertising and marketing its own business, and accounts and records, and a feature outside those would end it. Notes on how to check, for the record:

**How to check.** Every UK controller must pay the ICO's data protection fee
unless an exemption applies. A limited company that processes personal data only
for staff administration, advertising and marketing its own business, and
accounts and records is generally exempt, but CCTV, for instance, takes a
business out of that exemption, and the ICO's own self-assessment is what
decides. The business is on the public register if it pays, under a number that
looks like `Z1234567` or `ZA123456`. To find out: search the
[ICO register](https://ico.org.uk/ESDWebPages/Search) for the company name or
postcode MK41 6AJ, check the payment emails and receipts, or run the
[self-assessment](https://ico.org.uk/for-organisations/data-protection-fee/self-assessment/).
If it is exempt, leave the setting blank and say so in the records of
processing, rather than leaving the question open.

**From Christy Plumbing**

- [ ] Whether the business is a limited company or a sole trader or partnership.
      That decides whether a company number and registered office exist; a sole
      trader gives its trading name and business address instead and leaves the
      company number blank.
- [ ] That the controller named above is the right entity.
- [ ] Companies House number (`VITE_COMPANY_NUMBER`).
- [ ] Registered office (`VITE_REGISTERED_OFFICE`).
- [x] Privacy contact: the general address `info@christyplumbing.co.uk`, an
      email address so the profile page can write the request for the person
      (`VITE_PRIVACY_CONTACT`). Charles confirmed it is acceptable; Christy
      Plumbing should confirm the inbox is read daily and that whoever reads it
      knows a request or complaint there starts the one-month and 30-day clocks.
- [x] ICO fee: exempt, confirmed. Record when and by whom, in the business's own
      files.
- [ ] Hosting region in words (`VITE_HOSTING_REGION`) — the Railway audit says
      `europe-west4`, which is the Netherlands.
- [ ] The person who answers requests and complaints (who has to be someone at
      the customer, not the developer).

**From the developer**

- [ ] Whether the developer or the customer owns the Railway project and the
      OpenAI account, and who holds each login. This decides who is whose
      processor and whose name the data processing terms must be in.
- [ ] Whether the developer can read live data (database, bucket, logs), and for
      what.
- [ ] That the developer has accepted Railway's, OpenAI's and GitHub's data
      processing terms on whichever account is theirs, and when.

**Jointly**

- [ ] A signed [processor agreement](./processor-agreement-template.md) between
      the customer and the developer, if the developer has any access to live
      data.
- [ ] Who handles DNS for `christyplumbingstock.com`, and whether a proxy such
      as Cloudflare sits in front of it. If one does, it is a processor and has
      to be added to the list.
- [ ] Whether any member of staff lives or works in the EU, or whether any
      customer is in the EU (affects EU GDPR and AI Act scope).
- [ ] The staff briefing that goes with an account.
- [ ] Whether staff have a handbook or contract clause the terms of use should
      point at.

## Needs a solicitor

- The **terms of use**, especially the liability clause and the choice of
  England and Wales law. Scotland and Northern Ireland differ.
- Whether the **balancing test** in the DPIA is how the business wants to
  justify monitoring, and whether staff representatives should be consulted.
- The **customer notice template** and how and when customers are given it.
- The **AI provider's data processing terms**, and the transfer mechanism, once
  the provider and project settings are fixed.
- Whether the six-year ledger retention is right for this business. HMRC's rule
  is six years for most records. The Companies Act itself requires three for a
  private company, so six is the longer, safer choice rather than the minimum.

## Recommended follow-up

1. **Confirm the data processing terms** with Railway, OpenAI and GitHub are
   accepted by the business, and keep a copy.
2. **Configure the OpenAI project deliberately.** Use a new project set to
   European data residency where the account is eligible, ask about zero data
   retention, confirm whether image inputs are covered, and note that API
   content is otherwise kept up to 30 days for abuse monitoring. None of this
   can be changed on an existing project.
3. **Keep the Railway project free of strays.** The Railway audit of 4 December
   2026 found an unattached 5 GB volume in `sfo` and a leftover `bootstrap`
   service holding a superuser database URL. Both were deleted the same day.
   Check for unattached volumes and old services whenever the project changes,
   because a copy of the database in a US region would contradict the
   [transfer register](./records-of-processing.md#international-transfers).
4. **Find out how long Railway keeps logs** on this plan, and record it.
   The notice currently says "the limited time its logs last".
5. **Schedule `pnpm db:retain`** if it is not yet running daily.
6. **Build the rights-request log** (table, admin queue, due dates) once the
   current migrations have landed. Include it in the personal data export and
   the retention schedule at the same time.
7. **Tighten the Content Security Policy.** `infra/railway/web-nginx.conf.template`
   still allows connections to `*.storageapi.dev`, but uploads now go through the
   same-origin API and the browser never contacts the storage provider. Removing
   the allowance makes "the browser reaches no third party" enforced rather than
   merely true. It is an infrastructure change, so it is left for a separate PR.
8. **Review the DPIA and these pages** at least annually, or when an AI feature
   is added or changed. The `Last reviewed` date is on every page.
