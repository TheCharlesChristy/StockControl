# Sweep: every screen, checked and photographed

A fast Playwright run that opens **every screen** of the app as Admin, Office and
Engineer, at desktop size (1440×900) and as a phone (390×844), checks each one
loaded properly, and saves a screenshot of it. Then it tests offline mode on a
phone. It is meant to replace the page-by-page manual check before a release.

It is not the recorded walkthrough (`pnpm walkthrough`): that one is slow on
purpose, has captions and video, and creates and changes records. The sweep only
looks, apart from one offline booking that it puts back.

## Run it

```bash
cd apps/e2e
npx playwright install chromium        # once

SWEEP_URL=https://web-staging-c8b9.up.railway.app \
SWEEP_ADMIN=demo.admin SWEEP_OFFICE=demo.office SWEEP_ENGINEER=demo.engineer1 \
pnpm sweep
```

About three minutes. It reads the same `WALKTHROUGH_URL`, `WALKTHROUGH_PASSWORD`,
`WALKTHROUGH_ADMIN`, `WALKTHROUGH_OFFICE` and `WALKTHROUGH_ENGINEER` variables as
the walkthrough, so the command you already use works with `SWEEP_` swapped for
`WALKTHROUGH_` or left as it is. `SWEEP_` wins if both are set. The password
defaults to `demo-password`; set a role to `skip` to leave it out.

| Command                 | What it runs                             |
| ----------------------- | ---------------------------------------- |
| `pnpm sweep`            | everything                               |
| `pnpm sweep:desktop`    | desktop only                             |
| `pnpm sweep:mobile`     | phone only, including offline mode       |
| `pnpm sweep -g admin`   | one role (`admin`, `office`, `engineer`) |
| `pnpm sweep -g offline` | the offline check on its own             |

Other variables: `SWEEP_WORKERS` (default 3), `SWEEP_OUTPUT` (default
`sweep-output`), `PLAYWRIGHT_CHROMIUM_EXECUTABLE`.

## What you get

Open **`sweep-output/index.html`**. It shows every screenshot as a thumbnail,
grouped by role and size, coloured green, red or amber, with the problem written
under each red one. Click a picture for full size. Screens with problems are
open by default. `report.md` lists only the ones to look at. The command exits
with an error if any screen has a problem.

## What it checks on each screen

- It opens, and a heading appears (an empty page counts as a failure).
- The app's own error pages ("This view could not be loaded" and the like) are
  not showing.
- The page title is right, and where it is known, the heading too.
- No request to the API failed (anything 4xx or 5xx), and nothing was logged as
  a script error in the browser console.
- Nothing is stuck on a loading spinner after 20 seconds.
- The page is not wider than the screen (the usual phone problem).
- Pages a role must not see show "Access restricted", or send the role back to
  the movements, as designed.

It also opens the first record of each list (an item, a job, a van, a stock
count, an order, an invoice, a supplier, a person, up to eight reports). If a
list is empty it says **skipped** in amber rather than quietly passing, so an
empty copy of the app does not look fully tested.

## Offline mode (phone, Engineer)

It walks the real sequence: lose signal before offline mode is on (the prompt
appears, decline it), switch offline mode on in the profile and wait for the save,
then cut the network and reload the job, Home, Jobs, Vans and Stock list from
what the phone saved. With no signal it books one part out through the scan
sheet (a typed code stands in for the camera), checks the bar counts it as
waiting, restores signal, waits for it to be sent, checks the job page shows one
more on site, and puts it back.

The network is cut with the browser's offline switch, which is what airplane
mode does to a page, but it is not a real phone. Safari on iOS and a real
airplane-mode phone are not covered. "Collect to site" on the job page is not
saved for later (only the scan sheet's book out, put back and finish are), so the
sweep does not try it.

It needs an Engineer with an open job that still has stock to collect. If there
is none it says so and skips the booking part.

## What it leaves behind

One extra booking and its put-back in the activity log for that engineer's job,
plus the engineer's phone profile switch (per browser, so nothing on the server).
Nothing else is created.

## Keeping it up to date

A new screen gets one line in `sweep/pages.ts`. A screen missing from the list is
not visited. A test that opens a screen not in the list should add it.
