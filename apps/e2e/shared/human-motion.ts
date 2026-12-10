import type { Locator, Page } from "@playwright/test";

/*
 * Moves around a page the way a person watching over your shoulder expects.
 *
 * Playwright's own mouse.move({ steps }) fires every step within a few
 * milliseconds, so a pointer that follows mousemove still jumps from one place
 * to the next in a recording at 25 frames a second. Here the visible pointer is
 * an element moved by a CSS transition, so the glide is drawn by the browser and
 * shows up in the video however fast Playwright's own events happen to be. The
 * real click is made only once the pointer has arrived.
 *
 * Shared by the walkthrough and the training videos so they move the same way.
 */

/** Installed before any page script runs; survives navigation by remembering where the pointer was. */
export function humanMotionScript(touch: boolean): string {
  return `
(() => {
  const TOUCH = ${String(touch)};
  const KEY = "human-motion-position";
  let cursor;
  const make = (css) => {
    const el = document.createElement("div");
    el.style.cssText = css;
    document.documentElement.appendChild(el);
    return el;
  };
  const ensure = () => {
    if (cursor && cursor.isConnected) return cursor;
    cursor = make("position:fixed;left:0;top:0;z-index:2147483646;pointer-events:none;will-change:transform;opacity:0;transition:opacity .25s");
    cursor.innerHTML = TOUCH
      ? '<div style="position:absolute;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;background:rgba(15,23,42,.28);border:3px solid rgba(255,255,255,.95);box-shadow:0 2px 8px rgba(0,0,0,.35);transition:transform .15s" data-finger></div>'
      : '<svg width="26" height="28" viewBox="0 0 26 28" style="position:absolute;left:-5px;top:-3px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))"><path d="M5 3 L5 22 L10 17.5 L13.5 25 L17 23.5 L13.7 16.2 L20.5 16 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    return cursor;
  };
  const place = (x, y, ms) => {
    const el = ensure();
    el.style.transition = "opacity .25s, transform " + ms + "ms cubic-bezier(.45,0,.2,1)";
    el.style.transform = "translate(" + x + "px," + y + "px)";
    el.style.opacity = "1";
    try { sessionStorage.setItem(KEY, x + "," + y); } catch (e) {}
  };
  const restore = () => {
    let saved = null;
    try { saved = sessionStorage.getItem(KEY); } catch (e) {}
    if (saved) { const [x, y] = saved.split(",").map(Number); place(x, y, 0); }
  };
  document.addEventListener("DOMContentLoaded", restore);

  const ring = (x, y) => {
    const dot = make("position:fixed;left:" + x + "px;top:" + y + "px;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;border:3px solid #f97316;background:rgba(249,115,22,.35);z-index:2147483645;pointer-events:none;transition:transform .55s ease-out,opacity .55s ease-out");
    requestAnimationFrame(() => { dot.style.transform = "scale(2.8)"; dot.style.opacity = "0"; });
    setTimeout(() => dot.remove(), 650);
  };
  document.addEventListener("pointerdown", (e) => {
    ring(e.clientX, e.clientY);
    const finger = cursor && cursor.querySelector("[data-finger]");
    if (finger) { finger.style.transform = "scale(.7)"; setTimeout(() => { finger.style.transform = ""; }, 220); }
  }, true);

  const ease = (t) => (t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
  window.__humanMotion = {
    move: place,
    scroll: (pixels, ms) => new Promise((resolve) => {
      const root = document.scrollingElement || document.documentElement;
      const from = root.scrollTop;
      const start = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - start) / ms);
        root.scrollTop = from + pixels * ease(t);
        if (t < 1) requestAnimationFrame(step); else resolve();
      };
      requestAnimationFrame(step);
    }),
    spot: (x, y, w, h, ms) => {
      const box = make("position:fixed;left:" + (x - 6) + "px;top:" + (y - 6) + "px;width:" + (w + 12) + "px;height:" + (h + 12) + "px;border-radius:10px;border:4px solid #f97316;box-shadow:0 0 0 9999px rgba(15,23,42,.35);z-index:2147483644;pointer-events:none;opacity:0;transition:opacity .35s");
      requestAnimationFrame(() => { box.style.opacity = "1"; });
      setTimeout(() => { box.style.opacity = "0"; setTimeout(() => box.remove(), 400); }, ms);
    },
  };
})();
`;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

const lastPoint = new WeakMap<Page, Point>();

/** A person covers a short distance quickly and a long one in about a second. */
function glideMilliseconds(from: Point | undefined, to: Point): number {
  const distance = from === undefined ? 600 : Math.hypot(to.x - from.x, to.y - from.y);
  return Math.round(Math.min(1100, 380 + distance * 0.85));
}

export async function glideTo(page: Page, to: Point): Promise<void> {
  const milliseconds = glideMilliseconds(lastPoint.get(page), to);
  await page.evaluate(
    ({ x, y, ms }) => {
      (
        window as unknown as { __humanMotion: { move: (x: number, y: number, ms: number) => void } }
      ).__humanMotion.move(x, y, ms);
    },
    { x: to.x, y: to.y, ms: milliseconds },
  );
  lastPoint.set(page, to);
  await page.waitForTimeout(milliseconds + 120);
}

/** Glides to the middle of the control, rests a beat as a person does, then presses it. */
export async function humanTap(page: Page, target: Locator, touch: boolean): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (box !== null) {
    await glideTo(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await page.waitForTimeout(180);
  }
  if (touch) {
    await target.tap();
  } else {
    await target.click();
  }
}

/** Presses the field, then types one key at a time at an uneven, human pace. */
export async function humanType(
  page: Page,
  target: Locator,
  text: string,
  touch: boolean,
): Promise<void> {
  await humanTap(page, target, touch);
  for (const character of text) {
    await page.keyboard.type(character);
    const spaceOrStop = character === " " || character === "." ? 90 : 0;
    await page.waitForTimeout(85 + Math.random() * 70 + spaceOrStop);
  }
  await page.waitForTimeout(250);
}

/** Eases the page by some pixels over a second or so; negative scrolls up. */
export async function humanScroll(page: Page, pixels: number): Promise<void> {
  const milliseconds = Math.round(Math.min(2000, 700 + Math.abs(pixels) * 0.9));
  await page.evaluate(
    ({ px, ms }) =>
      (
        window as unknown as {
          __humanMotion: { scroll: (px: number, ms: number) => Promise<void> };
        }
      ).__humanMotion.scroll(px, ms),
    { px: pixels, ms: milliseconds },
  );
  await page.waitForTimeout(250);
}

/** Dims everything but one control for a moment, so a voice can point at it. */
export async function spotlight(page: Page, target: Locator, milliseconds: number): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (box === null) {
    return;
  }
  await page.evaluate(
    ({ x, y, w, h, ms }) => {
      (
        window as unknown as { __humanMotion: { spot: (...args: number[]) => void } }
      ).__humanMotion.spot(x, y, w, h, ms);
    },
    { x: box.x, y: box.y, w: box.width, h: box.height, ms: milliseconds },
  );
  await page.waitForTimeout(milliseconds + 400);
}
