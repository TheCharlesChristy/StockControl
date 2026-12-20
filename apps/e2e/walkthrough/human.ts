import type { Locator, Page } from "@playwright/test";

import { settings } from "./settings.js";

/*
 * Makes a recorded browser move like a person is using it. A scripted click
 * teleports the pointer and a scripted fill drops the whole text in at once,
 * which is hard to follow on video. Here the pointer glides to each target,
 * typing happens a character at a time, and scrolling is smooth.
 *
 * It patches Locator once for the process, but acts only on pages that were
 * handed to `humanise`, so nothing else in a test run changes.
 */

interface Pointer {
  x: number;
  y: number;
}

const humanised = new WeakMap<Page, Pointer>();

const wait = (page: Page, ms: number): Promise<void> =>
  page.waitForTimeout(Math.max(1, Math.round(ms * settings.pace)));

const ease = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Moves the pointer along a curve, with a pause between small steps so a recording shows the path. */
export async function glide(page: Page, toX: number, toY: number): Promise<void> {
  const from = humanised.get(page) ?? { x: toX, y: toY };
  const distance = Math.hypot(toX - from.x, toY - from.y);
  const duration = Math.min(1100, Math.max(350, 250 + distance * 0.9)) * settings.pace;
  const steps = Math.max(10, Math.round(duration / 16));
  /* A slight bow in the path, as a hand makes, rather than a ruled line. */
  const bow = Math.min(40, distance * 0.08) * (toX >= from.x ? -1 : 1);

  for (let step = 1; step <= steps; step += 1) {
    const t = ease(step / steps);
    const x = from.x + (toX - from.x) * t;
    const y = from.y + (toY - from.y) * t + Math.sin(Math.PI * t) * bow;
    await page.mouse.move(x, y);
    await page.waitForTimeout(16);
  }
  await page.mouse.move(toX, toY);
  humanised.set(page, { x: toX, y: toY });
}

/** Scrolls by `dy` pixels in small steps, about 1,100 pixels a second. */
export async function smoothScroll(page: Page, dy: number): Promise<void> {
  const size = page.viewportSize() ?? { width: 1200, height: 800 };
  const at = humanised.get(page) ?? { x: size.width / 2, y: size.height / 2 };
  await page.mouse.move(at.x, Math.min(Math.max(at.y, 120), size.height - 120));
  const direction = dy < 0 ? -1 : 1;
  for (let done = 0; done < Math.abs(dy); done += 18) {
    await page.mouse.wheel(0, direction * 18);
    await page.waitForTimeout(Math.max(1, Math.round(16 * settings.pace)));
  }
  await wait(page, 250);
}

/** Brings a target into the middle of the screen by scrolling, if it is not in view. */
async function reveal(locator: Locator, page: Page): Promise<void> {
  const size = page.viewportSize();
  const box = await locator.boundingBox();
  if (size === null || box === null) {
    return;
  }
  /* Only when it is actually clipped: a fixed button near the bottom edge is in
     view already, and scrolling for it moves the page for nothing. */
  if (box.y < 0 || box.y + box.height > size.height) {
    await smoothScroll(page, box.y + box.height / 2 - size.height / 2);
  }
}

async function approach(locator: Locator): Promise<void> {
  const page = locator.page();
  if (!humanised.has(page)) {
    return;
  }
  /* The same wait, and the same strict-mode check, that the real click would do. */
  await locator.waitFor({ state: "visible" });
  await reveal(locator, page);
  const box = await locator.boundingBox();
  if (box !== null) {
    await glide(page, box.x + box.width / 2, box.y + box.height / 2);
    await wait(page, 180);
  }
}

type Methods = Pick<Locator, "click" | "fill" | "check" | "hover">;
let patched = false;

function install(page: Page): void {
  if (patched) {
    return;
  }
  patched = true;

  /* Locator is not exported as a value, so its prototype is taken from a live one. */
  const proto = Object.getPrototypeOf(page.locator("html")) as Methods;
  const original = {
    click: proto.click,
    fill: proto.fill,
    check: proto.check,
    hover: proto.hover,
  };

  proto.click = async function click(this: Locator, options?: Parameters<Locator["click"]>[0]) {
    await approach(this);
    await original.click.call(this, options);
  };
  proto.hover = async function hover(this: Locator, options?: Parameters<Locator["hover"]>[0]) {
    await approach(this);
    await original.hover.call(this, options);
  };
  proto.check = async function check(this: Locator, options?: Parameters<Locator["check"]>[0]) {
    await approach(this);
    await original.check.call(this, options);
  };
  proto.fill = async function fill(
    this: Locator,
    value: string,
    options?: Parameters<Locator["fill"]>[1],
  ) {
    if (!humanised.has(this.page())) {
      await original.fill.call(this, value, options);
      return;
    }
    await approach(this);
    await original.click.call(this);
    await original.fill.call(this, "", options);
    await this.pressSequentially(value, {
      delay: value.length > 40 ? 12 : 55 + (value.length % 4) * 20,
    });
  };
}

/** Starts the human-like pointer, typing and scrolling for this page. */
export function humanise(page: Page): void {
  install(page);
  const size = page.viewportSize() ?? { width: 1200, height: 800 };
  humanised.set(page, { x: size.width / 2, y: size.height / 2 });
}

/**
 * A visible pointer for a recording, installed with `context.addInitScript`
 * before any page loads. It follows the real mouse, so it shows exactly what
 * `glide` does, and it remembers where it was across page loads. A phone gets a
 * round finger mark instead of an arrow. Each press leaves a ripple.
 */
export function cursorScript(touch: boolean): string {
  return `
(() => {
  const TOUCH = ${String(touch)};
  const KEY = "human-cursor-position";
  let cursor;
  const make = (css) => {
    const el = document.createElement("div");
    el.style.cssText = css;
    document.documentElement.appendChild(el);
    return el;
  };
  const ensure = () => {
    if (cursor && cursor.isConnected) return cursor;
    cursor = make("position:fixed;left:0;top:0;z-index:2147483646;pointer-events:none;will-change:transform;opacity:0;transition:opacity .25s,transform 70ms linear");
    cursor.innerHTML = TOUCH
      ? '<div style="position:absolute;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;background:rgba(15,23,42,.28);border:3px solid rgba(255,255,255,.95);box-shadow:0 2px 8px rgba(0,0,0,.35);transition:transform .15s" data-finger></div>'
      : '<svg width="26" height="28" viewBox="0 0 26 28" style="position:absolute;left:-5px;top:-3px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))"><path d="M5 3 L5 22 L10 17.5 L13.5 25 L17 23.5 L13.7 16.2 L20.5 16 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    return cursor;
  };
  const place = (x, y, instant) => {
    const el = ensure();
    el.style.transitionDuration = instant ? "0ms" : "";
    el.style.transform = "translate(" + x + "px," + y + "px)";
    el.style.opacity = "1";
  };
  document.addEventListener("mousemove", (e) => {
    place(e.clientX, e.clientY, false);
    try { sessionStorage.setItem(KEY, e.clientX + "," + e.clientY); } catch (error) {}
  }, true);
  document.addEventListener("DOMContentLoaded", () => {
    let saved = null;
    try { saved = sessionStorage.getItem(KEY); } catch (error) {}
    if (saved) { const [x, y] = saved.split(",").map(Number); place(x, y, true); }
  });
  document.addEventListener("pointerdown", (e) => {
    const ring = make("position:fixed;left:" + e.clientX + "px;top:" + e.clientY + "px;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;border:3px solid #f97316;background:rgba(249,115,22,.35);z-index:2147483645;pointer-events:none;transition:transform .55s ease-out,opacity .55s ease-out");
    requestAnimationFrame(() => { ring.style.transform = "scale(2.8)"; ring.style.opacity = "0"; });
    setTimeout(() => ring.remove(), 650);
    const finger = cursor && cursor.querySelector("[data-finger]");
    if (finger) { finger.style.transform = "scale(.7)"; setTimeout(() => { finger.style.transform = ""; }, 220); }
  }, true);
})();
`;
}

/** Dims everything but one control for a moment, so a voice can point at it. */
export async function spotlight(page: Page, target: Locator, milliseconds: number): Promise<void> {
  await reveal(target, page);
  const box = await target.boundingBox();
  if (box === null) {
    return;
  }
  await page.evaluate(
    ({ x, y, w, h, ms }) => {
      const frame = document.createElement("div");
      frame.style.cssText = `position:fixed;left:${x - 6}px;top:${y - 6}px;width:${w + 12}px;height:${h + 12}px;border-radius:10px;border:4px solid #f97316;box-shadow:0 0 0 9999px rgba(15,23,42,.35);z-index:2147483644;pointer-events:none;opacity:0;transition:opacity .35s`;
      document.documentElement.appendChild(frame);
      requestAnimationFrame(() => {
        frame.style.opacity = "1";
      });
      setTimeout(() => {
        frame.style.opacity = "0";
        setTimeout(() => frame.remove(), 400);
      }, ms);
    },
    { x: box.x, y: box.y, w: box.width, h: box.height, ms: milliseconds },
  );
  await page.waitForTimeout(Math.round((milliseconds + 400) * settings.pace));
}
