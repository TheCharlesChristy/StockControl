# Training videos, with voice-over

Short screen recordings of one task each, made by a Playwright script that uses
the real app, plus a voice-over script timed to the picture. You generate the
voice with any text-to-speech provider; this folder makes everything else.

There are 14 videos. Engineers are recorded phone-sized, because that is how
they use it; Office and Admin are recorded at desktop size.

| Video                              | For      | Shows                                                                |
| ---------------------------------- | -------- | -------------------------------------------------------------------- |
| `engineer-getting-around`          | Engineer | Signing in, the stock list, the menu, jobs, the help button          |
| `engineer-book-out`                | Engineer | Scanning a barcode and booking stock out to a job                    |
| `engineer-put-back`                | Engineer | Putting unused stock back from a job                                 |
| `engineer-ask-for-stock`           | Engineer | Asking the office for stock                                          |
| `engineer-finish-job`              | Engineer | Saying what was used and returned, and finishing a job               |
| `engineer-stock-count`             | Engineer | Counting the stock in their van                                      |
| `office-receive-and-move-stock`    | Office   | New part, receive, transfer, correct a count                         |
| `office-requests-and-sign-off`     | Office   | Approving or rejecting requests; signing off a finished job          |
| `office-order-and-receive`         | Office   | Supplier, order, mark sent, book in the delivery                     |
| `office-supplier-invoice`          | Office   | Adding an invoice, photo or typed, and reading it (**paid AI call**) |
| `office-stock-count`               | Office   | A whole count: start, count, review, post                            |
| `admin-team-and-access`            | Admin    | Roles, adding people, switching people off                           |
| `admin-reports-activity-and-costs` | Admin    | Reports, the four Activity tabs, Costs                               |
| `admin-assistant`                  | Admin    | Asking the Assistant a question (**paid AI call**)                   |

## Record them

```bash
cd apps/e2e
npx playwright install chromium        # once
sudo apt install ffmpeg                # once; on a Mac: brew install ffmpeg. Recording fails without it

TRAINING_URL=https://<your-staging-web-url> \
TRAINING_PASSWORD='<the password of the test users>' \
pnpm training
```

One video: `pnpm training -g engineer-book-out`. One role: `pnpm training -g engineer`.
`TRAINING_AI=0` skips the two videos that spend AI credit. The settings
`WALKTHROUGH_URL`, `WALKTHROUGH_PASSWORD` and the user-name variables from the
walkthrough are understood too, so one set of variables serves both.

| Variable                                   | Default                                      | What it does                                                                   |
| ------------------------------------------ | -------------------------------------------- | ------------------------------------------------------------------------------ |
| `TRAINING_URL`                             | `http://localhost:5173`                      | The web address to record. Must be the address the API allows.                 |
| `TRAINING_PASSWORD`                        | `demo-password`                              | Password for the three demo accounts.                                          |
| `TRAINING_ADMIN` / `_OFFICE` / `_ENGINEER` | `admin.owner`, `office.desk`, `engineer.one` | The accounts to sign in as.                                                    |
| `TRAINING_WORKERS`                         | half the cores, up to 4                      | Videos recorded at once. See "Fast" below.                                     |
| `TRAINING_ENGINEER2`                       | the engineer with `1` changed to `2`         | The second engineer, for videos recorded together.                             |
| `TRAINING_AI`                              | on                                           | `0` skips the two videos that make a paid AI call.                             |
| `TRAINING_WPM`                             | `150`                                        | How fast the voice is assumed to speak. See "Timing" below.                    |
| `TRAINING_AUDIO`                           | none                                         | A folder of generated clips; makes each step last exactly as long as its clip. |
| `TRAINING_OUTPUT`                          | `training-output`                            | Output folder, relative to `apps/e2e`.                                         |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE`           | (Playwright's own)                           | Use an already installed Chromium.                                             |

### Fast: videos are recorded several at a time

`TRAINING_WORKERS` sets how many (default: half your processor cores, at most 4).
Each is a real browser recording in real time, so more than your machine can
drive makes the pictures stutter. The collisions that would cause are handled:

- Old `Training ...` jobs and vans are cleared once, before any video starts, and each
  video removes what it made when it ends. Nothing is cleared in the middle of a run.
- A video that puts jobs or a van on an engineer takes one of the two demo engineers
  for its whole run, because an engineer's own jobs are capped at three on the scan
  sheet. The second is `TRAINING_ENGINEER2`, or the first with its `1` changed to `2`
  (`demo.engineer1` gives `demo.engineer2`). With only one engineer those videos run
  one at a time.
- A part that only one video may own (one with a barcode) is made fresh instead of
  edited in place, and if the app has fewer than three parts with plenty in stock the
  scene makes the missing ones.

### Everything in one go

```bash
OPENAI_API_KEY=sk-... pnpm training:all
```

Runs the four steps below in order (record, voice, record again to the voice's
timing, mux) and stops at the first that fails. `-- -g engineer` after it limits the
recording to some videos. `--reuse` skips the first recording when the narration
from an earlier one is there and has not changed; the voice step keeps clips that
are up to date, so a second run spends nothing.

A video that fails part-way is **not written**: a recording that no longer
matches its narration is worse than none. A screenshot of where it stopped is
left in `training-output/failed/`.

## What you get

For every video, in `training-output/`. The silent videos are in `silent/` and the
voiced ones, once you have made them, in `voiced/`, under the same name:

| File                  | What it is                                                      |
| --------------------- | --------------------------------------------------------------- |
| `silent/<id>.mp4`     | The picture, no sound, H.264, ready to play in a browser        |
| `voiced/<id>.mp4`     | The same with the voice on it (after `training:mux`)            |
| `<id>.narration.json` | The voice-over cues with their start and end times (the source) |
| `<id>.narration.txt`  | The whole voice-over as plain text, one paragraph per cue       |
| `<id>.vtt`            | Subtitles with the same times, for captions in the app          |
| `<id>.poster.jpg`     | A still, for the picture shown before play                      |

and, covering all of them: `voice-over-scripts.md` (every script on one page
to read or review) and `catalogue.json` (title, role, length and file names, for
whatever will list the videos in the app).

The picture has no burned-in words, only a ring that follows the pointer and a
ripple where a finger lands, so what the voice says is the only text and the
subtitles can be turned off.

## Making the voice

### With one OpenAI key

```bash
cd apps/e2e
OPENAI_API_KEY=sk-... pnpm training:voice --dry-run     # what it would make, sends nothing
OPENAI_API_KEY=sk-... pnpm training:voice               # makes every clip
TRAINING_AUDIO=training-output/audio pnpm training      # record again, steps timed to the clips
pnpm training:mux --audio training-output/audio         # writes voiced/<id>.mp4
```

It sends each cue's text to OpenAI's speech API (`POST /v1/audio/speech`) and saves
`training-output/audio/<video id>/<cue id>.mp3`. A clip that is already up to
date is kept, so changing one cue and running again pays for one clip. This
spends money, so it only runs when you run it. Options: `--voice` (default
`marin`; others are cedar, alloy, ash, ballad, coral, echo, fable, nova, onyx,
sage, shimmer, verse), `--model` (default `gpt-4o-mini-tts`), `--speed`,
`--instructions` (how it should sound; this is what sets the British accent and the
flat, non-salesy tone), `--parallel <n>` (clips made at once, default 6; OpenAI's docs
put the lowest paid tier at 2,000 requests a minute, and the script waits as long as
OpenAI's Retry-After asks if it is told to slow down), `--only <video id>`, `--limit <n>` (first n cues only), `--force`.
To audition a voice cheaply: `pnpm training:voice --only engineer-book-out --limit 2 --voice cedar --audio /tmp/try`.

OpenAI's usage policy requires telling listeners the voice is AI-generated, so
say so near the videos in the app. OpenAI lists `gpt-4o-mini-tts` as deprecated
with a shutdown date of 6 January 2027; if it has gone, pass `--model` with
whichever speech model the `/v1/audio/speech` reference lists then.

### With another provider

1. Open `voice-over-scripts.md`. Each line is one cue and has an id such as
   `engineer-book-out-03`.
2. Generate one audio clip per cue with your provider. Cues are short (under
   about 300 characters) so every provider accepts them. The text is written to
   be spoken: UK English, no symbols, numbers as words where they are said.
3. Save each as `<audio folder>/<video id>/<cue id>.mp3` (`.wav`, `.m4a`, `.ogg`,
   `.opus` and `.flac` also work), for example
   `audio/engineer-book-out/engineer-book-out-03.mp3`.
4. Put the voice on the picture:

   ```bash
   pnpm training:mux --audio path/to/audio
   ```

   which writes `voiced/<id>.mp4` for each silent video. `--only <id>` does
   one video.

If your provider only produces one long recording per video, `narration.txt`
is the text to give it, and `narration.json` has the time each cue should start.

### Timing

While the real voice does not exist, each step is held on screen for as long as
the words would take at `TRAINING_WPM`. Real voices differ, so `training:mux`
tells you about any clip that runs into the next step. The fix is to record
again with the clips available:

```bash
TRAINING_AUDIO=path/to/audio pnpm training
pnpm training:mux --audio path/to/audio
```

Now every step lasts exactly as long as its clip, and the timings in
`narration.json` say "measured from the voice-over clips". If you change the
words of a cue, generate that clip again and record again.

## What it leaves behind

Everything is named `Training <date time> ...` so it is easy to find and delete
in a staging copy: jobs, a van and its stock count, a supplier with an order and
an invoice, a new part, and the stock movements they cause. Before it makes a
job, van or count the run starts by closing the open `Training ...` jobs and
retiring the `Training ...` vans earlier runs left, and each video closes its own
jobs and retires its own van when it ends, so the engineer's lists stay short. It
also posts one stock count of its own van, and approves, rejects, orders and
receives stock for parts that already exist, so run it on staging, not on
production.

## Not covered

The real camera (the scan video draws a box with the part's real barcode and
gives that to the browser as the camera picture, so the app really reads it),
and Goods in, which needs `STOCK_CAPTURE_ENABLED`.

## Changing a video

Each video is one file in `videos/`. A step is
`await rec.say("what the voice says", async () => { /* what the screen does */ })`.
The voice starts first, the action follows half a second later, and the next step
waits until the voice would have finished. `rec.tap`, `rec.type`, `rec.scroll`
and `rec.spotlight` move a visible pointer so the viewer can follow. The movement
(a pointer that glides, typing one key at a time, eased scrolling) is
`walkthrough/human.ts`, the same code the walkthrough uses; `WALKTHROUGH_PACE`
scales it. Do not write a second version. Narration
that a voice would read badly (symbols, long numbers, a link) is refused when
the video runs.
