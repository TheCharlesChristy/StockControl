# App walkthrough (recorded)

A Playwright script that uses the whole app the way a person testing it by hand
would, and records it on video so you can watch instead of click. It runs three
roles in turn (Admin, Office, Engineer), once at desktop size (1440×900) and once
as a phone (390×844, touch). Every step has a caption burned into the video, and
there is a screenshot of every step.

It is not part of CI and it is not a pass/fail gate. It points at any running
copy of StockControl.

## Run it

```bash
cd apps/e2e
npx playwright install chromium        # once

WALKTHROUGH_URL=https://<your-staging-web-url> \
WALKTHROUGH_PASSWORD='<the password of the test users>' \
pnpm walkthrough
```

Only one size: `pnpm walkthrough --project=desktop` or `--project=mobile`.
Only one role: `pnpm walkthrough -g admin` (Office needs the job Admin finishes,
so run Admin first).

| Variable                         | Default                 | What it does                                                       |
| -------------------------------- | ----------------------- | ------------------------------------------------------------------ |
| `WALKTHROUGH_URL`                | `http://localhost:5173` | The web address to test. Must be the address the API allows.       |
| `WALKTHROUGH_PASSWORD`           | `demo-password`         | Password for all three accounts.                                   |
| `WALKTHROUGH_ADMIN`              | `admin.owner`           | Admin username.                                                    |
| `WALKTHROUGH_OFFICE`             | `office.desk`           | Office username.                                                   |
| `WALKTHROUGH_ENGINEER`           | `engineer.one`          | Engineer username.                                                 |
| `WALKTHROUGH_AI`                 | on                      | Set to `0` to skip the two paid AI steps (see below).              |
| `WALKTHROUGH_PACE`               | `1`                     | Multiplies every pause: `0.5` is twice as fast, `2` twice as slow. |
| `WALKTHROUGH_OUTPUT`             | `walkthrough-output`    | Output folder, relative to `apps/e2e`.                             |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE` | (Playwright's own)      | Use an already installed Chromium instead of downloading one.      |

## What you get

```
apps/e2e/walkthrough-output/
  desktop/admin.webm  office.webm  engineer.webm
  desktop/admin-steps.md ...          every step, OK or FAILED, with the reason
  desktop/screens/<role>/NN-step.png  one screenshot per step
  mobile/ ...                         the same for the phone
```

A step that cannot find its button is recorded as FAILED (the caption turns to
"PROBLEM", and the screenshot is prefixed `failed-`) and the tour carries on.
A FAILED step is either a real bug or the app having changed since the script was
written: look at the screenshot to tell which. The command exits non-zero if any
step failed.

The videos are `.webm`; Chrome, Firefox and VLC play them. To convert:
`ffmpeg -i admin.webm admin.mp4`.

## What it covers

**Admin:** sign in, Overview, menu, Inventory (search, open an item, create an
item, receive, transfer, correct a count), import page, Goods in page, Assistant,
Jobs (create, reserve, collect to site, finish), Stock requests, Activity (and the
ChatGPT tab), Locations map and search, Vans (open or create one), **Stock
counts** (start, count, finish, review, post), **Purchasing** (create a supplier,
add a part, raise an order, mark it sent, receive the delivery, **add a supplier
invoice, read it, confirm the figures**), Reports, Team (open a person, the New
user form), Costs, Profile, change-password page, all legal pages, a missing
page, sign out.

**Office:** the same shell without Team or Costs, **signs off the job Admin
finished**, stock requests, vans, stock counts, purchasing, reports, and checks
that Team and Costs are refused.

**Engineer:** the stock list as Overview, jobs, asking for stock, van, stock
counts, locations, own activity, and checks that every Office page is refused.

## Paid AI

Two steps spend AI credit, and both run by default because you are running it
yourself: the Assistant question ("What is running low on stock?") and **Read
this invoice** on a drawn sample invoice. Each is one call, a few pence. Set
`WALKTHROUGH_AI=0` to skip both; the screens are still shown. Nothing else in
the script touches the AI provider.

## What it leaves behind

Everything it creates is named `Walkthrough <date time> ...` (an item, a job, a
supplier and its order and invoice, a van if there were none, a stock count) so
you can find and delete it. A posted stock count adjusts the quantity of the
walkthrough's own item only. The "New user" form is opened and cancelled; no
account is created.

## Not covered

Anything that needs a real camera (the scan sheet, Goods in capture), real
file-picker uploads other than the sample invoice, and email.
