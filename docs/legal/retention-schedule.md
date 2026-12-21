# Retention schedule

Personal data may be kept no longer than it is needed for what it was
collected for. That is Article 5(1)(e), and it is the principle most often
broken by simply never deleting anything.

This schedule is enforced by `pnpm db:retain`, which is the only thing that
enforces it. The windows live in
`packages/platform/database/src/retention/schedule.ts`; this document is why
they are what they are.

## What is kept, and for how long

| Record                                                            | Kept for  | Why that long                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stock movements (`transactions`)                                  | 6 years   | Accounting records. HMRC's six-year rule for business records sets this, not us.                                                                                                                                                                                                        |
| Finished-job records (`job_finishes`, `job_finish_lines`)         | 6 years   | Part of the job's own history: who said a job was done and what was left on site. Kept with the stock movements beside it.                                                                                                                                                              |
| Purchase orders (`purchase_orders`, `purchase_order_lines`)       | 6 years   | Accounting records: what was ordered, from whom, at what price, and who raised it. Kept with the stock movements their receipts created.                                                                                                                                                |
| Leaver's email address and profile photograph                     | At once   | Deleted the moment an account is switched off. Nothing is ever sent to the address, and a photograph of somebody who has left has no purpose.                                                                                                                                           |
| Leaver's name and username (`users`)                              | 6 years   | Kept beside the stock they moved, because the ledger has to say who. Six years after their last record they become "Former employee" (see below).                                                                                                                                       |
| Customer name on a closed job (`jobs.customer`)                   | 6 years   | Six years after the job closed the name is replaced with "Customer name removed". The job, its number and its stock movements stay.                                                                                                                                                     |
| Stocktakes (`stocktakes`, `stocktake_lines`)                      | 6 years   | The evidence behind an Adjust line: what was counted, what the ledger said at that moment, who counted it and who posted it. Kept with the stock movements it produced.                                                                                                                 |
| Supplier invoices (`supplier_invoices`, `supplier_invoice_lines`) | 6 years   | A supplier's invoice and the file it came from, kept against the purchase order. An invoice is a tax record, so it is held with the ledger. Nothing deletes the file or the row today; the six-year review covers them together.                                                        |
| User accounts (`users`)                                           | See below | Held while the ledger that points at them is held.                                                                                                                                                                                                                                      |
| Assistant activity (`mcp_*`)                                      | 12 months | Long enough to investigate a disputed action. Committed to in ADR 0010.                                                                                                                                                                                                                 |
| Assistant grant history (`oauth_grant_events`)                    | 12 months | Same window; it is the record of who connected what.                                                                                                                                                                                                                                    |
| Map edits (`map_edit_events`)                                     | 12 months | Operational history. A year covers "who moved this and when" and no business need runs past it.                                                                                                                                                                                         |
| AI usage log (`ai_usage_events`)                                  | 12 months | Who sent an AI message, when, and what it cost. No prompt or photograph is kept.                                                                                                                                                                                                        |
| Assistant chats (`assistant_conversations`, `assistant_messages`) | 90 days   | What a person and the assistant said. Private to that person, and a chat is only useful while it is being picked up again. Photographs sent in a chat are never stored.                                                                                                                 |
| Sign-in record (`security_events`)                                | 90 days   | Who tried to sign in, from what network address and browser. Useful for weeks; it holds an IP address, so it is kept shorter than the audit trail.                                                                                                                                      |
| Changes made in the app (`audit_events`)                          | 12 months | Who changed what outside the stock ledger, from which browser. A year covers a disputed change. Holds no IP address.                                                                                                                                                                    |
| Anonymous usage counts (`usage_events`)                           | 400 days  | Counts of screens, buttons and task times with no person on the row. A little over a year lets a change be compared with the same season last year. Nothing here can be tied to a person, so this is a product-improvement window, not a protection one. Set by `RETENTION_USAGE_DAYS`. |
| In-app alerts (`alerts`)                                          | 90 days   | A short message that something needed looking at. The request, job or stock level it names is its own record.                                                                                                                                                                           |
| Offline command receipts (`command_receipts`)                     | 12 months | Proves a booking sent from a phone, possibly more than once, took effect once. A phone retries within days; the audit window is used because it is the existing idempotency-record window (`mcp_command_receipts`).                                                                     |
| Assistant proposed changes (`assistant_actions`)                  | 12 months | The record of a change the assistant proposed and whether it was confirmed. Kept with the audit window, not the chat window, because it explains a stock movement.                                                                                                                      |
| Capture session working state                                     | 90 days   | The receipt is in `transactions`; this is the working-out. A quarter covers a disputed count.                                                                                                                                                                                           |
| Capture photographs (object storage)                              | ≤ 30 days | Enforced separately by the worker's expiry sweep, against `delete_after`.                                                                                                                                                                                                               |
| Sign-in sessions (`sessions`)                                     | To expiry | Swept hourly by the API once expired.                                                                                                                                                                                                                                                   |
| Assistant sign-in attempts                                        | Minutes   | Short-lived by construction; swept continuously.                                                                                                                                                                                                                                        |
| Backups                                                           | See below | Set by the platform, not by this schedule.                                                                                                                                                                                                                                              |

Why six rather than the three that Companies Act 2006 s.388 requires of a
private company: HMRC expects most business records for six years, and a
ledger that is kept for the longer period satisfies both. Revisit if a
solicitor or accountant advises a shorter period; a shorter one would need the
schema change described below.

## What happens at six years: anonymise, do not delete

**The stock ledger is never deleted from.** `transactions` is both the
company's accounting record and the record of who moved what, so it cannot be
aged out on a twelve-month monitoring clock — the six-year obligation wins. It
is also append-only by database grant, and `stock_levels` is derived from it,
so deleting a row would quietly falsify a count rather than remove a record.

What can go, without touching a quantity, is the part that makes a line about a
person. `pnpm db:retain` therefore does two things once six years have passed:

- **A leaver becomes "Former employee".** An account that is switched off, and
  whose last record on any six-year table (stock movement, job finish or
  sign-off, purchase order, reservation or stock request) is more than six
  years old, has its name replaced with "Former employee", its username with a
  placeholder, its email address cleared, its password hash replaced and its
  alert settings deleted. The row stays, because the ledger points at it, and it
  can no longer be switched back on. Six years are counted from the later of the
  day the account was switched off and the person's last record, so somebody who
  moved stock the year before they left is not anonymised while that movement is
  inside its six years. A profile photograph that is somehow still stored holds
  the row back until an Admin removes it, because this job cannot delete
  objects from storage.
- **A closed job's customer is blanked.** Six years after a job closed its
  customer field is replaced with "Customer name removed". Job names are not
  changed, so staff should not put a customer's name or address in one.

Switching an account off does the rest at the time. It ends the person's
sessions, deletes their email address and profile photograph, and records the
date. The row survives because every table recording what a person did
references it with `on delete restrict`; the database refuses to erase anybody
with history, deliberately. An account with no history can be, and is, deleted
outright.

Both positions are recorded in the schedule file itself so that the next
person to read the code finds the reasoning without coming here.

## Running it

```bash
pnpm db:retain -- --dry-run   # what is out of policy (and what would be made anonymous), changing nothing
pnpm db:retain                # apply it
pnpm db:retain:prod           # the built entrypoint, from a local checkout
```

The scheduled job in production runs the same built entrypoint directly —
`node packages/platform/database/dist/retain.js` — because the packaged
Railway image has no `pnpm` workspace root for `db:retain:prod` to resolve
against. See
[Railway deployment](../operations/railway-deployment.md#data-protection-configuration).

It runs under `DATABASE_MIGRATOR_URL`, not the API's credential. This is the
point: the audit tables are append-only to the runtime role on purpose, so
that somebody who reaches the API cannot erase the record of what they did.
Granting the API delete so a nightly sweep could work would give away exactly
what the append-only grant was protecting.

The whole run is one transaction. Every foreign key these rules touch is
`on delete restrict`, so a half-applied purge would leave children whose
parents survived and the next run would fail rather than repair itself. A row
still held up by something outside this schedule's own hierarchy — a session
whose photograph bytes the worker has not yet confirmed deleted, say — is
simply left out of that run rather than attempted and failed; see the
conditions noted against the affected rules in `schedule.ts`.

Schedule it **daily**, off-peak. It is idempotent, and a run with nothing to do
costs one query per table.

## Changing a window

The windows are environment variables — `RETENTION_AUDIT_DAYS`,
`RETENTION_CAPTURE_DAYS`, `RETENTION_CHAT_DAYS`, `RETENTION_ALERT_DAYS`, `RETENTION_SECURITY_DAYS` and `RETENTION_USAGE_DAYS`. A malformed value is refused rather than defaulted,
because a job that reports success while keeping records for a period nobody
chose is worse than one that fails.

Before changing one:

1. Run `pnpm db:retain -- --dry-run` with the new value to see what it would
   destroy. Deletion is not reversible outside a backup restore.
2. Shortening a window past a live investigation or a pending subject access
   request destroys evidence you are obliged to keep. Check first.
3. Update the table above and the
   [privacy notice](./privacy-notice.md#how-long-it-is-kept), which tells
   people these periods. Changing the code and not the notice makes the notice
   untrue.

## Server logs

Request logs (the connecting IP address, path, status and timing) are kept by
Railway, not by the application, for as long as the plan keeps them. This job
cannot shorten that. Record the actual period in the [records of
processing](./records-of-processing.md) and in the notice; today the notice says
only that the hosting company keeps them for the limited time its logs last.

## Backups

Backups are outside this job's reach, and deleting a record from the live
database does not delete it from a backup taken before the deletion. This is
accepted rather than solved: the ICO's position is that backup data may be put
"beyond use" while it ages out on its own cycle, provided it is not restored
selectively to bring a deleted record back.

What that requires in practice: a backup is restored whole or not at all, and
the retention job runs after any restore. The
[backup and restore runbook](../operations/backup-and-restore.md) is where the
cycle length is recorded.
