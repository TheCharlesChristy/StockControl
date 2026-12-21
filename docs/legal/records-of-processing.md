# Records of processing

Article 30 requires a written record of what is processed and why. The
small-organisation exemption in Article 30(5) does **not** apply here: it is
lifted where processing is not occasional, and where it includes regular and
systematic monitoring. Recording every stock movement against the person who
made it is both.

Rows marked _installation_ have to be filled in per deployment. The rest are
true of the software wherever it runs. Last reviewed 4 December 2026; see the
[compliance audit](./compliance-audit.md) for what changed and what is open.

## Controller

| Field                      | Value                                                                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Controller                 | _installation_ — the business running it                                                                                             |
| Contact for data questions | _installation_ — also set as `VITE_PRIVACY_CONTACT`                                                                                  |
| Data protection officer    | Not required. A small business doing this is unlikely to meet the Article 37 threshold; record the decision rather than assuming it. |
| Representative in the EU   | _installation_ — required by Article 27 only if the business is outside the EU and serves people in it                               |

The software vendor is not a controller. Where the vendor operates an
installation on the customer's behalf, or can reach its live data, they are a
processor and need an Article 28 contract: see the [processor agreement
template](./processor-agreement-template.md). Where the vendor is a sole
developer, the controller is still the customer, and it is the customer's
details that go on every page.

## Processing activities

Railway underlies every activity below as the hosting processor described
under [Processors](#processors) — it stores the database and object storage
behind all of them. "Shared with" in each activity means recipients beyond
that hosting relationship, not a claim that Railway is excluded from it.

### 1. Running staff accounts

|                 |                                                                                                                       |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Why**         | To give people access, and to know who is who                                                                         |
| **People**      | Employees and contractors with accounts                                                                               |
| **Data**        | Username, display name, role, optional email address, password hash, profile photograph if uploaded, sign-in sessions |
| **Basis**       | Article 6(1)(b) — necessary to perform the contract of employment; Article 6(1)(f) for keeping the account secure     |
| **Kept**        | While employed; see [retention](./retention-schedule.md)                                                              |
| **Shared with** | Nobody beyond the hosting processor above                                                                             |

### 2. Recording stock movements

The central one, and the one that is monitoring.

|                 |                                                                                                                                              |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Why**         | To know what the business owns, where it is, and what happened to it                                                                         |
| **People**      | Anybody who moves stock                                                                                                                      |
| **Data**        | Every receipt, issue, transfer, adjustment, reservation, collection and release, with the item, quantity, location, job, time and the person |
| **Basis**       | Article 6(1)(f) — legitimate interests. Balanced in the [impact assessment](./impact-assessment.md#the-balancing-test)                       |
| **Kept**        | 6 years — accounting record                                                                                                                  |
| **Shared with** | Colleagues, within the application                                                                                                           |

Also covered: stock requests raised and decided, job assignments, reservations,
and edits to location maps. Same basis, same reasoning, shorter retention.

### 3. Assisted stock capture — _only where `STOCK_CAPTURE_ENABLED=true`_

|            |                                                                                                                                                                                                                                                                |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Why**    | To identify stock from a photograph instead of typing it in                                                                                                                                                                                                    |
| **People** | Whoever takes the photograph, and anybody incidentally in shot                                                                                                                                                                                                 |
| **Data**   | Photographs of a stockroom, what the AI provider proposed, and whether the person accepted it. The photographs are sent to the provider only when a person presses Identify on the Goods in list                                                               |
| **Basis**  | Article 6(1)(f) — legitimate interests in an accurate, quickly captured inventory                                                                                                                                                                              |
| **Kept**   | Photographs ≤ 30 days; session records 90 days                                                                                                                                                                                                                 |
| **Note**   | A photograph taken in a working stockroom can catch a colleague in the background. It is not taken for that, is not searched for people, and is deleted quickly — which is why the retention job treats these rows as evidence rather than as business records |

### 4. The ChatGPT assistant — _only where `MCP_ENABLED=true`_

|                 |                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Why**         | To let a person ask operational questions and issue confirmed commands                                           |
| **People**      | The member of staff who connects an account                                                                      |
| **Data**        | Which tool was called, the validated arguments, what it produced, and who asked. Deliberately **not** the prompt |
| **Basis**       | Article 6(1)(f) — legitimate interests in an auditable record of assistant-mediated activity                     |
| **Kept**        | 12 months                                                                                                        |
| **Shared with** | OpenAI — see below                                                                                               |

### 5. The Assistant page — _only where `AI_API_URL`, `AI_API_KEY` and `AI_MODEL` are set_

|                 |                                                                                                                                                                                                                                                                                        |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Why**         | To read delivery notes, suggest parts for a job, suggest reorders, answer questions about stock and tidy the catalogue                                                                                                                                                                 |
| **People**      | Office and Admin staff who press Send; customer names if they are in a job description they typed                                                                                                                                                                                      |
| **Data**        | What the person typed or attached, plus the item names and stock figures the assistant looks up to answer. Never usernames. The application records who sent it, when, the model and the cost, and keeps the person's own chat for 90 days (private to them; photographs are not kept) |
| **Basis**       | Article 6(1)(f) — legitimate interests in faster, more accurate stock handling                                                                                                                                                                                                         |
| **Kept**        | The usage record 12 months. Prompts and answers are not kept by StockControl; at the provider, up to 30 days for abuse monitoring by default or none under zero data retention, governed by its terms                                                                                  |
| **Shared with** | The AI provider the installation configures — named beside the message box and in the privacy notice                                                                                                                                                                                   |
| **Note**        | Nothing is sent unless a person presses Send. Free-text fields can contain personal data, which is why the page says what it sends and the guide tells people to keep it out. Photographs can show colleagues, customers or vehicles by accident: see [AI features](./ai-features.md)  |

### 5a. Supplier invoices — _reading them only where AI is set up_

|                 |                                                                                                                                                                                                                                                                        |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Why**         | To keep each supplier invoice with its purchase order, check it against what was ordered and received, and record whether it has been paid                                                                                                                             |
| **People**      | Office and Admin staff who upload, read, check or mark an invoice; any person named on a supplier's invoice (a contact, a salesperson)                                                                                                                                 |
| **Data**        | The invoice file (photograph or PDF) and the figures typed or read from it; who uploaded it, who pressed Read and who confirmed it. When Read is pressed, the file and the names of the order's parts go to the AI provider; nothing is sent when a file is only added |
| **Basis**       | Article 6(1)(f) — legitimate interests in paying what is owed and nothing else; Article 6(1)(c) for keeping a tax record                                                                                                                                               |
| **Kept**        | Six years with the purchase order (HMRC's period). The usage record of a Read is kept 12 months. The file is private, checked against its digest when shown, and nothing deletes it before the six years are up                                                        |
| **Shared with** | The AI provider the installation configures, only when somebody presses Read this invoice                                                                                                                                                                              |
| **Note**        | A photograph is redrawn in the browser first, which removes where and when it was taken; a PDF is sent as it is. The model is asked to copy printed figures only and is given no tools                                                                                 |

### 6. Issue reports

|           |                                                                                                                                                                             |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Why**   | To let staff report faults                                                                                                                                                  |
| **Data**  | What the reporter writes, the page, and a digest standing in for their identity                                                                                             |
| **Basis** | Article 6(1)(f) — legitimate interests in fixing the software                                                                                                               |
| **Note**  | Published to a world-readable tracker. The reporter's name and role are not sent. The dialog says so before they write anything, and asks them to keep customer details out |

### 6a. Sign-in and change record

|                 |                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Why**         | Security (noticing an account being guessed at or used from somewhere unexpected) and answering "who changed that"                                                                                                                                                                                                                                                                                                                            |
| **People**      | Everyone with an account, and anybody who tries to sign in                                                                                                                                                                                                                                                                                                                                                                                    |
| **Data**        | Sign-ins: time, outcome, the account (none, for a name that matches nobody), network address, a short device label such as "Chrome on Android", and three flags worked out against the person's own earlier sign-ins. Changes: time, who, which area, a one-line description, the record concerned, the device label. Not the browser's full identification string, not what was typed, not which pages were viewed, no GPS or other location |
| **Basis**       | Article 6(1)(f) — legitimate interests in the security of the service and the integrity of business records. See the balancing test in the [impact assessment](./impact-assessment.md)                                                                                                                                                                                                                                                        |
| **Kept**        | Sign-ins 90 days (`RETENTION_SECURITY_DAYS`), changes 12 months (`RETENTION_AUDIT_DAYS`)                                                                                                                                                                                                                                                                                                                                                      |
| **Seen by**     | Admins only, on the Sign-ins and alerts and Who did what tabs. A person sees their own sign-ins in their profile. Usage totals are team-wide and name nobody                                                                                                                                                                                                                                                                                  |
| **Shared with** | Nobody beyond the hosting processor above                                                                                                                                                                                                                                                                                                                                                                                                     |

### 6b. Anonymous usage counts

|                 |                                                                                                                                                                                                                 |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Why**         | Finding where the app is awkward (give-up rates, slow tasks, repeated errors, empty searches) so it can be improved                                                                                             |
| **People**      | Anyone using the app who has not switched counting off                                                                                                                                                          |
| **Data**        | Hour, role (Engineer or Office), phone or computer, a random code that lives only while the page is open, and the screen, button, task, duration or error kind. No account, network address, text or record id  |
| **Basis**       | Not personal data as stored, because no row can be tied to a person. The device read is covered by the statistical-purposes exception to PECR regulation 6; see the [impact assessment](./impact-assessment.md) |
| **Kept**        | 400 days (`RETENTION_USAGE_DAYS`)                                                                                                                                                                               |
| **Seen by**     | The Maintainer role only, on the Usage statistics tab. Groups under ten are hidden                                                                                                                              |
| **Shared with** | Nobody beyond the hosting processor above                                                                                                                                                                       |

### 7. Server logs

|                 |                                                                                                                                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Why**         | Security, and finding and fixing faults                                                                                                                    |
| **Data**        | The IP address of the connecting device, the path requested, status and timing. Error logs carry the error's name, never its message                       |
| **Basis**       | Article 6(1)(f) — legitimate interests in securing the service                                                                                             |
| **Kept**        | For as long as Railway keeps platform logs on this plan — _installation_, confirm and record here. The API does not write them to the application database |
| **Shared with** | Railway, as the hosting processor                                                                                                                          |

## Categories of personal data

No special category data under Article 9 is processed, and none should be. No
criminal offence data under Article 10. No children's data. If a customer starts
recording, say, a health reason in a stock request note, that changes and the
assessment has to be redone — free-text fields are where this goes wrong.

Note that `jobs.customer` frequently holds the name and implied address of a
domestic customer, which is personal data about somebody who is not a member of
staff. It is held under Article 6(1)(b) as part of performing that customer's
job, and it falls under the same six-year accounting retention, after which the
nightly retention job replaces it with "Customer name removed". The business owes
those customers a notice too — see the
[customer notice template](./customer-privacy-notice-template.md).

## Processors

| Processor          | What they do                                                                                                                       | Where                                                                                    | Contract                                             |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Railway            | Hosts the application, the database and the object storage                                                                         | _installation_ — confirm the region                                                      | Railway's DPA                                        |
| Tigris Data        | Provides the object storage behind Railway's Buckets; the StockControl server writes photographs to it; the browser never connects | US company; data location follows the Railway Bucket                                     | Sub-processor of Railway — confirm on Railway's list |
| GitHub (Microsoft) | Receives issue reports; hosts the source                                                                                           | US                                                                                       | GitHub's DPA                                         |
| OpenAI             | Receives assistant requests and AI feature requests, where either is on                                                            | US; European residency available for new API projects                                    | OpenAI's DPA and the customer's own terms            |
| The AI provider    | Receives what the Assistant page sends and, when somebody presses Read this invoice, a supplier invoice, where AI is switched on   | _installation_ — as configured; European residency available for new OpenAI API projects | The provider's DPA and the customer's own terms      |

Also to confirm, as the Railway audit leaves it open: who handles DNS and TLS
for the installation's domain. If a proxy or CDN sits in front of it, add it
here. Nobody else is known. There is no outside analytics provider, no error-reporting service, no
advertising network, no CDN, and no third-party font host — the fonts are
served by the application itself, which is enforced by the Content Security
Policy rather than by remembering.

## International transfers

Railway, GitHub and OpenAI are US companies. Transfers to them rely on the
UK IDTA or the UK Addendum to the EU Standard Contractual Clauses, as
incorporated in each of their data processing agreements, together with the EU
and UK adequacy decisions for the US Data Privacy Framework where the provider
is certified under it.

Two practical points that matter more than the paperwork:

- **Check for strays.** The Railway audit of 4 December 2026 found an unattached
  5 GB volume in `sfo`, probably a former database. It was deleted the same day.
  A copy of the database left in another region would be a transfer this
  register does not describe, so look for unattached volumes whenever the
  project changes.
- **Pick the region deliberately.** Railway offers EU regions. An installation
  serving UK or EU staff should use one, which turns the largest transfer into
  no transfer at all. Record the chosen region here.
- **The issue tracker is not a transfer problem, it is a publication
  problem.** Content posted there is public worldwide. That is why the
  reporter's identity is not sent, and why the dialog warns about customer
  details.

## Security

Summarised in [`SECURITY.md`](../../SECURITY.md), which is the maintained
version. The Article 32 relevant points: authentication default-closed,
authorisation on the server through a single gate, scrypt password hashing,
random session tokens stored as digests in `__Host-` cookies, per-account and
per-source sign-in throttling, a least-privilege runtime database role that
cannot change the schema or erase the audit trail, TLS enforced, uploads
validated by magic bytes and stored privately, and error messages never
serialised into logs or responses.
