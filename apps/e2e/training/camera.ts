import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { chromium } from "@playwright/test";

import { settings } from "./config.js";

/*
 * A real scan needs something in front of the camera. The test browser's own
 * fake camera shows a green test pattern, which would look like a fault in a
 * training video, so this draws a cardboard box with a parts label on it and
 * hands that to the browser as the camera picture. The barcode on the label is
 * the item's real one, so the app genuinely reads it, exactly as it would on a
 * phone pointed at a box.
 */

const LEFT = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
];
const SECOND = [
  "0100111",
  "0110011",
  "0011011",
  "0100001",
  "0011101",
  "0111001",
  "0000101",
  "0010001",
  "0001001",
  "0010111",
];
const RIGHT = [
  "1110010",
  "1100110",
  "1101100",
  "1000010",
  "1011100",
  "1001110",
  "1010000",
  "1000100",
  "1001000",
  "1110100",
];
const PARITY = [
  "LLLLLL",
  "LLGLGG",
  "LLGGLG",
  "LLGGGL",
  "LGLLGG",
  "LGGLLG",
  "LGGGLL",
  "LGLGLG",
  "LGLGGL",
  "LGGLGL",
];

/** The bars of an EAN-13 barcode as a string of 1 (bar) and 0 (space). */
export function ean13Modules(code: string): string {
  if (!/^\d{13}$/u.test(code)) {
    throw new Error(`"${code}" is not a 13-digit EAN barcode.`);
  }
  const digits = [...code].map(Number);
  const first = digits[0] ?? 0;
  const pattern = PARITY[first] ?? "";
  let bars = "101";
  for (let index = 0; index < 6; index += 1) {
    const digit = digits[index + 1] ?? 0;
    bars += (pattern[index] === "L" ? LEFT : SECOND)[digit] ?? "";
  }
  bars += "01010";
  for (let index = 7; index < 13; index += 1) {
    bars += RIGHT[digits[index] ?? 0] ?? "";
  }
  return `${bars}101`;
}

function barcodeSvg(code: string): string {
  const modules = ean13Modules(code);
  const quiet = 9;
  const rects = [...modules]
    .map((bit, index) =>
      bit === "1" ? `<rect x="${String(index + quiet)}" y="0" width="1" height="60" />` : "",
    )
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(modules.length + quiet * 2)} 60" width="400" height="${String(
    Math.round((60 * 400) / (modules.length + quiet * 2)),
  )}" shape-rendering="crispEdges" fill="#000">${rects}</svg>`;
}

function sceneHtml(options: {
  readonly code: string;
  readonly name: string;
  readonly reference: string;
  readonly label: boolean;
}): string {
  const label = options.label
    ? `<div style="position:absolute;left:110px;top:430px;width:500px;background:#fff;border-radius:6px;padding:26px 20px 18px;box-shadow:0 8px 24px rgba(0,0,0,.35);font-family:Arial,Helvetica,sans-serif;color:#111;text-align:center">
         <div style="font-size:28px;font-weight:700;line-height:1.2">${options.name}</div>
         <div style="font-size:24px;margin:6px 0 16px;color:#444">${options.reference}</div>
         <div style="display:flex;justify-content:center">${barcodeSvg(options.code)}</div>
         <div style="font-size:26px;letter-spacing:5px;margin-top:6px">${options.code}</div>
       </div>`
    : "";
  return `<body style="margin:0;width:720px;height:1280px;overflow:hidden;background:linear-gradient(#8d7a64,#6f5f4c);position:relative">
    <div style="position:absolute;left:30px;top:300px;width:660px;height:760px;background:linear-gradient(135deg,#c79a5f,#b88748);border-radius:10px;box-shadow:0 14px 40px rgba(0,0,0,.45)"></div>
    <div style="position:absolute;left:30px;top:300px;width:660px;height:70px;background:rgba(255,255,255,.12);border-radius:10px 10px 0 0"></div>
    ${label}
  </body>`;
}

export interface CameraScene {
  readonly code: string;
  readonly name: string;
  readonly reference: string;
}

/**
 * Builds the camera picture: a box with no label for about two seconds, then
 * the label with the barcode, looping. Returns the file to hand to the browser.
 */
export async function buildCameraFeed(scene: CameraScene): Promise<string> {
  const folder = path.join(settings.outputDir, ".camera");
  fs.mkdirSync(folder, { recursive: true });
  const feed = path.join(folder, `${scene.reference}.mjpeg`);
  const browser = await chromium.launch(
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE === undefined
      ? {}
      : { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE },
  );
  try {
    const page = await browser.newPage({ viewport: { width: 720, height: 1280 } });
    for (const label of [false, true]) {
      await page.setContent(sceneHtml({ ...scene, label }));
      await page.screenshot({
        path: path.join(folder, `${scene.reference}-${label ? "label" : "bare"}.png`),
      });
    }
  } finally {
    await browser.close();
  }
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-loop",
      "1",
      "-t",
      "2.5",
      "-r",
      "15",
      "-i",
      path.join(folder, `${scene.reference}-bare.png`),
      "-loop",
      "1",
      "-t",
      "8",
      "-r",
      "15",
      "-i",
      path.join(folder, `${scene.reference}-label.png`),
      "-filter_complex",
      "[0:v][1:v]concat=n=2:v=1:a=0,format=yuvj420p",
      "-c:v",
      "mjpeg",
      "-q:v",
      "3",
      "-f",
      "mjpeg",
      feed,
    ],
    { stdio: "inherit" },
  );
  return feed;
}
