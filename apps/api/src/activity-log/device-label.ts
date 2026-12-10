/*
 * "Chrome on Android" and nothing more. The raw header is long, changes with
 * every browser update and, kept whole, is a fingerprint. A label this coarse
 * is stable enough to notice a browser nobody has used before and too coarse
 * to single anybody out.
 */

const UNKNOWN_DEVICE = "Unknown device";

const browserOf = (agent: string): string | null => {
  if (/Edg(?:e|A|iOS)?\//.test(agent)) return "Edge";
  if (/OPR\/|Opera/.test(agent)) return "Opera";
  if (/SamsungBrowser/.test(agent)) return "Samsung Internet";
  if (/Firefox\/|FxiOS/.test(agent)) return "Firefox";
  if (/Chrome\/|CriOS/.test(agent)) return "Chrome";
  if (/Safari\//.test(agent)) return "Safari";
  return null;
};

/* Order matters: an iPhone says "like Mac OS X" and an Android phone says "Linux". */
const systemOf = (agent: string): string | null => {
  if (/iPhone/.test(agent)) return "iPhone";
  if (/iPad/.test(agent)) return "iPad";
  if (/Android/.test(agent)) return "Android";
  if (/Windows/.test(agent)) return "Windows";
  if (/CrOS/.test(agent)) return "ChromeOS";
  if (/Macintosh|Mac OS X/.test(agent)) return "Mac";
  if (/Linux/.test(agent)) return "Linux";
  return null;
};

export function deviceLabelFrom(userAgent: string | undefined): string {
  if (userAgent === undefined) return UNKNOWN_DEVICE;
  const browser = browserOf(userAgent);
  const system = systemOf(userAgent);

  if (browser !== null && system !== null) return `${browser} on ${system}`;
  return browser ?? system ?? UNKNOWN_DEVICE;
}

export function isPhoneLabel(label: string): boolean {
  return label.endsWith("iPhone") || label.endsWith("Android");
}
