# Anonymous usage counts (Usage statistics)

_Last reviewed 21 December 2026. The wording still needs a solicitor's review._

StockControl counts how the app is used so it can be improved from evidence.
This page says exactly what is counted, why it is allowed, and the limits that
keep it that way.

## What a count holds

One row per event in `usage_events`:

- the hour (never the minute),
- the role collapsed to **Engineer** or **Office** (Admin and Maintainer count as Office),
- **phone** or **desktop**, worked out on the server from the browser's own label,
- a random 16-character code made when the page opens and kept only in memory,
- the kind (screen opened, button tapped, task started, finished or left,
  error, empty search), and one value from a fixed list: a screen's route
  template such as `/jobs/:jobId`, a named button, a named task, an error
  kind, or a task duration.

The lists are fixed in `packages/contracts/src/usage-statistics.ts`. The server
drops anything not on them.

## What is never held

No user id, username, name, network address, search words or any typed text,
item or job id, customer, or exact time. Nothing is written to the browser: no
cookie, no local storage, no session storage. The visit code is lost when the
page closes. The browser reaches no third party; counts go to this
installation's own API only.

## Why it is allowed (UK)

Reading information from a device falls under PECR regulation 6. The statistical
purposes exception (Data (Use and Access) Act 2025, PECR Schedule A1 para 5)
applies when:

1. the sole purpose is statistics on how the service is used, to improve it;
2. the information is not shared except to make that improvement;
3. people get clear and comprehensive information, and
4. a simple, free way to object.

Those are met by: this page and the privacy notice; a one-line notice on first
use; the **Help improve the app** switch in the profile; and the code limits
above. ICO guidance asks for aggregate statistics, not visitor logs, which is
why a row carries no person.

For a customer in the EU the ePrivacy Directive has no such exception
(EDPB Guidelines 2/2023 treat code that reads device information as within
Article 5(3)), so such a customer should ask first. Christy Plumbing is in the
UK and is the controller; the developer is its processor, so the use is written
into the [processor agreement](./processor-agreement-template.md).

## Controls

- **Per-person switch** (`users.usage_statistics_enabled`). Off means the device
  sends nothing. Nobody, including a Maintainer, can see who has switched off.
- **Master switch**: `USAGE_STATISTICS_ENABLED=false` makes the API refuse counts
  and hides the switch.
- **Groups under ten events are hidden** (`USAGE_MINIMUM_GROUP`), so a small
  team cannot be picked apart.
- **Maintainer only.** The Usage statistics tab needs the `viewUsageStatistics`
  capability, which only the Maintainer role holds.
- **Retention**: 400 days (`RETENTION_USAGE_DAYS`), then deleted by `pnpm db:retain`.
- **Not audited as a staff action**: the area is in `NOT_AUDITED_AREAS` because
  recording each tap against a person would defeat the point.

## Not personal data, but treated carefully

Because no row can be tied to a person, `usage_events` is not in
`PERSONAL_DATA_SOURCES` and is not part of an access request or a leaver's
erasure. If a future change adds anything that can identify a person to a row,
that stops being true: it would need the table added there, a fresh impact
assessment and, in the EU, consent.
