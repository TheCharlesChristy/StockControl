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
  if (box.y < 90 || box.y + box.height > size.height - 40) {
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
