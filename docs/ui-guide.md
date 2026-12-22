# UI guide

See it drawn with the real colours and components: [`ui-guide.html`](ui-guide.html).

How StockControl looks and how a UI change gets made. It records decisions the
product owner has already made, mostly in review, so they are not asked for
twice. Where this page and a screen disagree, the screen is probably wrong;
where this page and the owner disagree, the owner wins and this page changes.

**The first rule: clarity beats minimalism.** Soft, quiet styling is there to
make a screen easier to read. Where it makes something harder to see, tell
apart or press, choose clarity. The redesign of December 2026 went too far
towards soft and was pulled back; do not drift there again.

The tokens live in `apps/web/src/theme.ts`. Use them. Do not write a hex colour
in a component.

## Look

| Thing                            | Rule                                                                                                                                                                                   |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Colours                          | White panels on a light grey page, the company blue `#00309D`, the navy `#071B3A` sidebar. Not white and black.                                                                        |
| Amber                            | Only for "this needs somebody". Never decoration.                                                                                                                                      |
| Red                              | Only for destructive or rejecting actions, and always as text, never as a fill.                                                                                                        |
| Lists and tables                 | A white panel with a border (`panel`, `listPanelSx`, `foldedPanelSx` in `components/Rows.tsx`), so where it starts and ends is never a guess. No gradients, no card shadows.           |
| Page titles                      | DM Serif Display, slate `#3F4858`, the page name once (`layout/PageChrome.tsx`). Not blue.                                                                                             |
| Body text                        | Atkinson Hyperlegible Next. Both fonts are self-hosted; the browser reaches no third party.                                                                                            |
| Links, tabs, shelf labels        | Blue, because blue means "you can press this" or "this is where you are".                                                                                                              |
| Sign-in page, sidebar, phone bar | Keep the established ones: navy sidebar, the sign-in page with its artwork, the phone bottom bar with the raised round scan button. On a computer the scan button floats bottom right. |

## Buttons

- **One solid blue button** per area: the one that does the next job. It may
  repeat down the rows of a list.
- **Every other button is transparent with a blue edge** and fills with a faint
  tint when pointed at. The edge is deliberate: a phone has no hover, so the
  edge alone has to say "press me".
- **No pale blue filled buttons.** The only pale blue shapes are status chips,
  which are fully round and cannot be pressed.
- **Reject** is red text on a transparent button that fills with a faint red on
  hover. Close job keeps its orange outline.
- **Buttons near each other are one width**, whatever they say. Use
  `components/even-buttons.ts` (`SAME_WIDTH`, `evenOnPhoneSx`), do not size them
  by eye. Check Home, request rows, job headers and dialogs.
- Touch targets are 44px on a phone. The theme already does this; keep it.

## Places and parts

- A place is shown only by `ShelfLabel`, so it can be found by eye on any page.
  Labels are one width and in the same spot on every row of a list.
- Every part row has the name, its shelf label and its number.
- One search box per screen (`PageSearch` takes over the top bar), except Jobs.
- Never write "ea"; use `formatAmount`.

## Words

Plain English a stockroom would use, one word per thing, the same on a phone and
a computer. One main button per page. Say less.

| Say                                                   | Not                         |
| ----------------------------------------------------- | --------------------------- |
| Free to take                                          | Available, Ready to use     |
| Set aside                                             | Committed, Reserved         |
| Take to site                                          | Collect to site             |
| Bring back to the store, Don't need the rest          | Put back, Release remaining |
| I've finished this job (engineer), Close job (Office) | Finish, Sign off            |
| Add stock                                             | Receive, Goods in           |
| Move to another store                                 | Transfer between stores     |
| Fix the count                                         | Correct count               |

An error says what happened and what to do, in the same words as the screen.

## Making a UI change

1. **Propose first.** Before building, post a short design for approval: a
   mockup or a description of the screen and the flow, on phone and computer. Say
   which rule in this guide it follows, and which it bends and why.
2. **Verify, don't guess.** Check external APIs against their documentation or a
   live call. Look at the real screen before and after.
3. **Build with what exists.** Use the theme, `panel`, `ShelfLabel`,
   `even-buttons` and `PageChrome` before adding anything new. A new shared
   style goes in `theme.ts` or `components/`, not into one page.
4. **Run it and use it.** Loading, empty, error and offline states, a phone
   width and a computer width. `pnpm sweep` shows every screen.
5. **Screenshots in the pull request**, desktop and phone, for what is new or
   changed, before and after where it replaces something. Keep the image
   addresses short.
6. **Check against this page** before handing back: colours, buttons, widths,
   labels, words. The pull request template has the list.

## Traps

- MUI multiplies a numeric `borderRadius` in `sx` by the theme's 12; write
  `"12px"`.
- Do not use `:first-child` or `:nth-child` in `sx`: Emotion logs a console
  error in development, the error notice repeats it without end, and the
  browser journey fails while the built app passes.
- The browser reaches no third party: no CDN, analytics or external fonts.
