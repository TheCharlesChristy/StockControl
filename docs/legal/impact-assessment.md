# Data protection impact assessment

## Whether one is needed

Article 35 requires a DPIA where processing is likely to result in a high risk
to people's rights. The ICO's list of triggers includes the systematic
monitoring of employees and the use of innovative technology.

StockControl records every stock movement against the person who made it,
continuously, for as long as they are employed. That is systematic monitoring
of workers, regardless of the fact that its purpose is stock control rather
than supervision. Where assisted capture is enabled it also uses machine
learning on photographs taken in the workplace.

**A DPIA is required.** This is it. It is deliberately short: the processing is
narrow and the honest answer to most of it is "this is what an inventory
system does".

## What is processed

Set out in the [records of processing](./records-of-processing.md). The part
this assessment is about is activity 2 — the ledger — and activity 3, assisted
capture.

## Necessity and proportionality

The purpose is knowing what the business owns and what happened to it. Stock
goes missing, counts drift, and an engineer needs to know whether a part is in
the van or the store. None of that can be answered by a system that records
quantities without recording who moved them: a count that changed with nobody
attached is not a record, it is a rumour.

Alternatives considered:

- **Do not record the person.** Rejected. It removes the ability to resolve a
  discrepancy at all, and makes the ledger useless for the accounting purpose
  it also serves.
- **Record the person, but delete it sooner than the quantities.** Not done:
  the accounting obligation is itemised and names who did what for six years.
  What is done is to anonymise at the end of the six years. The ledger rows
  stay and the quantities with them, and a leaver's name is replaced with
  "Former employee"; see the [retention
  schedule](./retention-schedule.md#what-happens-at-six-years-anonymise-do-not-delete).
- **Aggregate rather than itemise.** Rejected. The accounting obligation is
  itemised.

What is deliberately **not** done, and should stay that way:

- No productivity metric, ranking, league table or scoring of any kind.
- No location tracking. A location is a place stock sits, not a place a person
  is.
- No timing of individuals, no idle detection, no keystroke or screen capture.
- No automated decision-making about a person, so Article 22 is not engaged.
- No prompts stored from the assistant — the record is what was done, not what
  was typed.

### The sign-in and change record

Added with the Sign-ins and alerts, Who did what and Team use tabs. It records who tried to
sign in (time, outcome, network address, a short browser label) and who made
each change. It is monitoring of staff, so it is held to the same test as the
ledger:

- **Necessary.** Failed sign-ins are the only way to notice somebody guessing
  at an account, and a changed role or switched-off account has to be
  attributable. Neither can be answered from the stock ledger.
- **Proportionate.** It records changes, not reads. It holds no GPS, no
  fingerprint and no full browser string. The network address is kept for 90
  days and is not stored against changes at all. Usage insight is team totals
  only.
- **Transparent.** The privacy notice says what is recorded, who sees it and for
  how long, and each person sees their own sign-ins in their profile.
- **Who sees it.** Admins only. The business owner (the controller) decides who
  holds an Admin account, including any person who maintains the software for
  them, and that access belongs in the processor agreement.

### Anonymous usage counts

Added with the Usage statistics tab. It counts which screens and buttons are
used, how long a few everyday jobs take and whether they are finished or given
up, and which kinds of error appear, so the app can be improved from evidence
rather than guesses. See [usage-statistics.md](./usage-statistics.md).

- **Necessary.** Screenshots and a walk-through only show what somebody thought
  to look at. Where people give up, or take three times as long on a phone, is
  visible only in counts.
- **Proportionate.** A row holds the role (Engineer or Office), phone or
  computer, the hour, and a random code that lives in memory only while the
  page is open. No user id, no network address, no free text, no item or job.
  Nothing is stored in the browser. Groups under ten are hidden. Because no row
  can be tied to a person, this is statistics about the app and not monitoring
  of staff, which is why it is a separate decision from the ledger.
- **Transparent.** The privacy notice and cookie policy describe it; a one-line
  notice appears on first use; the profile has a switch that stops that device
  counting, and nobody can see who has switched it off.
- **Who sees it.** The Maintainer role only. The business owner (the controller)
  decides who holds it. The use is written into the processor agreement.
- **Law.** The count is read from the device, so PECR regulation 6 applies. It
  relies on the statistical-purposes exception added by the Data (Use and
  Access) Act 2025 (sole purpose of statistics to improve the service, not
  shared, clear information, a simple free way to object). For a customer in
  the EU the ePrivacy rules have no such exception, so the customer should ask
  first. Solicitor review of the wording is still outstanding.

## The balancing test

The ledger runs on legitimate interests, so Article 6(1)(f) needs its three
parts answered.

**Is the interest legitimate?** Yes. Knowing what your own stock is doing is a
core business interest, and for the accounting portion it is close to a legal
obligation.

**Is the processing necessary for it?** Yes, as above. There is no less
intrusive way to attribute a movement than to record who made it.

**Is it overridden by the individual's interests?** No, on balance, for these
reasons:

- It is what a person would expect. Anybody who has worked a stockroom expects
  their name against what they signed out. There is no surprise here, which is
  the factor that most often decides these.
- It is narrow. It records an action taken at work on the employer's property,
  and nothing about the person beyond that.
- It is not used against them by design. There is no scoring and no automated
  decision, and this document is the place to notice if that ever changes.
- It is transparent. The [privacy notice](./privacy-notice.md) says plainly
  that this is recorded and that it cannot be switched off.
- They can see it. Anybody can download their whole record from their profile
  page, without asking anyone's permission.

**Conclusion:** legitimate interests is available and the balance favours
processing. The right to object under Article 21 still applies and must be
considered on its merits if exercised — see [responding to a
request](./data-subject-rights.md).

This test should be re-run if the product ever grows a feature that reports on
people rather than on stock. That is the change that would flip it.

## Risks and what is done about them

| Risk                                                                | Likelihood                                       | Impact                                                                            | What reduces it                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The ledger is used to performance-manage staff                      | Medium                                           | High — it would be processing for a purpose nobody was told about                 | No feature supports it. The notice says what it is for. A reporting feature about people would need this assessment redone                                                                                                                                     |
| Records kept indefinitely                                           | Was **high** — nothing deleted anything          | Medium                                                                            | A scheduled retention job now enforces the schedule, and the windows are documented and previewable                                                                                                                                                            |
| Somebody who breaches the API erases the evidence                   | Low                                              | High                                                                              | The runtime role holds no delete on audit tables. Purging is a separate credential                                                                                                                                                                             |
| A stockroom photograph catches a colleague                          | Medium                                           | Low                                                                               | Not taken for that and never searched for people. Deleted within 30 days. Treated as evidence, not a business record                                                                                                                                           |
| Staff identity published to a public issue tracker                  | Was **certain** — the name and role were sent    | Medium                                                                            | Only an opaque digest is sent now. The dialog says the report is public before anything is typed                                                                                                                                                               |
| Every page load discloses a user's IP to a third party              | Was **certain** — fonts loaded from Google's CDN | Low                                                                               | Fonts are served by the application. The CSP no longer permits an external font host                                                                                                                                                                           |
| Free-text notes accumulate special category data                    | Medium                                           | High                                                                              | Cannot be prevented technically. Tell staff not to; it is in the notice and the report dialog                                                                                                                                                                  |
| The sign-in record is used to watch individuals' working patterns   | Medium                                           | High — more intrusive than the ledger, and about the person rather than the stock | Admins only. Usage is shown as team totals with no person on them, by construction. "Unusual hour" is a prompt for a conversation, not a measure. Reads and page views are not recorded. A feature ranking or scoring people would need this assessment redone |
| A device or location is recorded more precisely than security needs | Low                                              | High                                                                              | No GPS, no stored browser string, no device cookie and no fingerprint. A short label ("Chrome on Android") and the network address only. The address is kept 90 days and is not stored on the change record at all                                             |
| A password typed into the username box ends up in a log             | Medium                                           | High                                                                              | A name that matches no account is never stored; the row says only that it was unknown                                                                                                                                                                          |
| A subject access request cannot be answered completely              | Was medium                                       | Medium                                                                            | The export is generated from a list checked against the live schema by an integration test, so a new table cannot quietly fall out of it                                                                                                                       |

The four "was" rows are the findings this assessment was written alongside.
They are recorded as they were, rather than tidied away, because a DPIA that
shows only the finished state is not evidence of anything.

## Photographs sent to an external AI provider

Added 4 December 2026, alongside the move from self-hosted recognition to an
external AI provider the business configures. This changes the assisted capture
risk above: a photograph used to stay on services the installation ran, and now
leaves it, for a processor in another jurisdiction.

What does not change: the purpose (identify stock), the basis, and the fact that
nothing is decided about a person. What does:

| Risk                                                              | Likelihood | Impact | What reduces it                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------- | ---------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A photograph shows a colleague, customer, vehicle plate or house  | Medium     | Medium | Staff are told to photograph stock, not people. Images should be resized and stripped of metadata before sending (to be confirmed for every button that sends one). The provider keeps nothing under zero data retention, or up to 30 days otherwise |
| Data is used to train the provider's models                       | Low        | High   | API data is not used for training by default; the project is configured not to opt in                                                                                                                                                                |
| Spend or data leaves the installation without anybody choosing it | Low        | Medium | Every call is started by a button press. No background, timed or automatic-retry calls. Usage is logged with no content                                                                                                                              |
| Transfer to a country without UK or EU adequacy                   | Medium     | Medium | European data residency on a new API project where eligible; otherwise the standard clauses with the UK addendum, or the Data Privacy Framework                                                                                                      |
| Staff cannot tell what was sent                                   | Medium     | Low    | The sub-processor page and the notice name the provider and what it receives. The usage log is in each person's export                                                                                                                               |

The rules that keep these true are in [AI features](./ai-features.md). Breaking
one means redoing this section first.

## The EU AI Act

Assisted stock capture, delivery-note reading and the other AI buttons use a
third-party AI model to suggest which catalogue item a photograph shows, or what
a piece of text means for the stock. Where the integration is enabled, the business is a
**deployer** of an AI system.

Whether the Act applies to a UK-only deployer is covered in [AI
features](./ai-features.md#the-eu-ai-act); the position below holds either way.

**Classification: minimal risk.** It recognises objects on a shelf. It is not
listed in Annex III, it makes no decision about a person, it does not infer
emotion, and it performs no biometric identification — it is asked about stock items, not
people. The prohibitions in Article 5 are not
engaged and the high-risk obligations in Chapter III do not apply.

Two things still do:

- **Article 4, AI literacy**, in force since 2 February 2025 and softened by
  the 2026 omnibus to a duty to take measures that _support_ staff
  understanding. Deployers should still help staff use an AI system sensibly. In practice: tell people the suggestions are guesses, that
  confidence is shown as a band rather than a number precisely so it is not
  read as certainty, and that they are expected to check before confirming.
  The [user guide](../user-guide/add-stock.md) is where that belongs.
- **Article 50, transparency**, from 2 August 2026. AI output is labelled as
  AI where a person sees it, and nothing presents itself as a person.
- **Not misrepresenting it.** The product already refuses to show a fusion
  score as a probability to a person, which is the right instinct and worth
  keeping.

If the AI is ever pointed at people, or its output used to assess
anybody, this classification is void and the assessment must be redone before
that ships.

## Outcome

Processing may proceed. The residual risk after the measures above is low, and
no prior consultation with the ICO under Article 36 is required.

Review this document when: a feature reports on people rather than stock; the
recogniser's purpose changes; a new processor is added; or the six-year ledger
boundary first falls due. Otherwise, annually.

|             |                |
| ----------- | -------------- |
| Assessed    | _installation_ |
| Reviewed by | _installation_ |
| Next review | _installation_ |
