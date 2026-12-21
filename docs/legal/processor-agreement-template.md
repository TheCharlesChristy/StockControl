# Processor agreement — template

Article 28 UK GDPR (and EU GDPR) requires a **written contract** whenever one
party processes personal data on another's behalf. If the person who built and
runs StockControl can reach the customer's data — to host it, fix a fault, run a
migration, restore a backup or support a user — they are the customer's
**processor** and the customer is the **controller**. Both need this in place
**before** the installation holds real data.

This is a template, not legal advice, and it has not been reviewed by a
solicitor. Get one to review it before it is signed. It is written for a
sole-developer processor and a small-business controller. Replace every
`[square bracket]`.

## Who needs it

| If…                                                                                                                   | Then                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The developer owns the Railway project, deploys, and can read the database                                            | Developer is a processor. Railway (and OpenAI, if the developer holds that account) are the developer's sub-processors, which the customer must authorise. |
| The customer owns the Railway account and OpenAI account, and the developer only has occasional administrative access | Developer is still a processor for that access. Railway and OpenAI are then the **customer's** own processors, contracted directly.                        |
| The developer delivers code and never touches live data                                                               | Probably no processing at all. Keep it that way deliberately, and say so in writing.                                                                       |

Decide which of these is true and write it down. It also decides whose name the
data processing terms with Railway, OpenAI and GitHub must be in.

## Agreement

**Between** [Customer legal name], [company number or "sole trader"], of
[address] (the **Controller**), and [Developer name], of [address] (the
**Processor**).

**1. What this covers.** The Processor hosts, operates and supports the
StockControl stock control system for the Controller. The processing is
described in the Controller's [records of processing](./records-of-processing.md).

| Item                      | Detail                                                                                                                                          |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Subject matter and nature | Hosting, storing, backing up, maintaining and supporting the system                                                                             |
| Purpose                   | To let the Controller keep a record of its stock and who moved it                                                                               |
| Duration                  | While the Processor operates the system, and until data is returned or deleted under clause 9                                                   |
| Personal data             | Staff account details, stock movements against named staff, optional profile photographs, sign-in records, customer names and addresses in jobs |
| People                    | The Controller's employees and contractors; the Controller's customers named in jobs                                                            |
| Special category data     | None, and the Processor must not be asked to process any                                                                                        |

**2. Instructions.** The Processor acts only on the Controller's documented
instructions, including for transfers outside the UK, unless the law requires
otherwise (in which case the Processor says so first, if allowed). This
agreement and the Controller's later written requests are the instructions. The
Processor tells the Controller if an instruction seems to break data protection
law.

**3. Confidentiality.** Everyone the Processor lets reach the data is bound by
confidentiality.

**4. Security.** The Processor applies appropriate measures under Article 32,
at least those in `SECURITY.md`: least-privilege database roles, TLS, hashed
passwords, private storage, no secrets in logs, separate migration credentials,
and keeping production access to those who need it. The Processor does not copy
production data to a personal machine or to a test environment.

**5. Sub-processors.** The Controller gives general authorisation for the
sub-processors on the [sub-processors page](../../apps/web/src/pages/SubprocessorsPage.tsx)
(today [Railway, Tigris through Railway, OpenAI, GitHub — confirm against the
page]). The Processor tells the Controller [30] days before adding or replacing
one, and the Controller may object on reasonable grounds. The Processor puts the
same obligations on each sub-processor and stays responsible for them.

**6. Helping with rights.** The Processor helps the Controller answer requests
from people about their data — the profile page export does most of this — and
passes on any request it receives directly, within [2] working days, without
answering it.

**7. Breaches.** The Processor tells the Controller **without undue delay and in
any case within [24] hours** of becoming aware of a personal data breach, with
what it knows, so the Controller can meet its 72-hour duty to the regulator.
The [personal data breach procedure](../operations/personal-data-breach.md)
applies.

**8. Assessments and audits.** The Processor gives the Controller what it
reasonably needs to check compliance with this agreement, including the
[compliance audit](./compliance-audit.md), and allows reasonable audits on
[14] days' notice.

**9. End of the service.** At the Controller's choice the Processor returns the
data (a database export and the stored photographs) and then deletes it,
including from the live system, within [30] days, and confirms in writing.
Backups age out on the platform's own cycle and are not restored selectively.

**10. Anonymous usage counts.** The system counts which screens and buttons
are used and how long everyday jobs take, with no name, account, network
address, text or record on any count (see [usage-statistics.md](./usage-statistics.md)).
The Controller instructs the Processor to use those counts to improve the
system. They are not shared with anyone else, nobody can be identified from
them, and the Controller may switch counting off with `USAGE_STATISTICS_ENABLED`.
The Controller decides who holds the Maintainer role that can read them.
[Customers in the EU: the Controller must obtain consent for the count unless
it has taken its own legal advice that an exception applies.]

**11. Records.** The Processor keeps the record of processing a processor must
keep under Article 30(2).

**11. Liability, term, governing law.** [A solicitor to settle. Liability caps
and indemnities are the most contested terms in a processor agreement, and a
sole developer should have them considered carefully.]

Signed for the Controller: ______________ Date: ________
Signed for the Processor: ______________ Date: ________
