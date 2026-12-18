import fs from "node:fs";
import path from "node:path";

import type { ScreenResult } from "./check.js";
import { settings } from "./settings.js";

const escape = (text: string): string =>
  text.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c,
  );

function load(): ScreenResult[] {
  const folder = path.join(settings.outputDir, ".results");
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .flatMap(
      (name) => JSON.parse(fs.readFileSync(path.join(folder, name), "utf8")) as ScreenResult[],
    );
}

function card(result: ScreenResult): string {
  const picture =
    result.screenshot === undefined
      ? `<div class="none">no picture</div>`
      : `<a href="${escape(result.screenshot)}"><img loading="lazy" src="${escape(result.screenshot)}" alt="${escape(result.label)}"></a>`;
  const problems =
    result.problems.length === 0
      ? ""
      : `<ul>${result.problems.map((p) => `<li>${escape(p)}</li>`).join("")}</ul>`;
  return `<figure class="${result.outcome}">${picture}<figcaption><b>${escape(result.label)}</b><code>${escape(result.path)}</code><span class="tag">${result.outcome.toUpperCase()}</span>${problems}</figcaption></figure>`;
}

/** One page with every screenshot, grouped by role, and the problems beside the screens that have them. */
export default function globalTeardown(): void {
  const results = load();
  if (results.length === 0) return;

  const count = (outcome: ScreenResult["outcome"]): number =>
    results.filter((result) => result.outcome === outcome).length;

  const sections: string[] = [];
  for (const role of ["admin", "office", "engineer"] as const) {
    for (const viewport of ["desktop", "mobile"] as const) {
      const own = results.filter((result) => result.role === role && result.viewport === viewport);
      if (own.length === 0) continue;
      const bad = own.filter((result) => result.outcome !== "pass").length;
      sections.push(
        `<details ${bad > 0 ? "open" : ""}><summary>${role} on ${viewport}: ${String(own.length)} screens, ${bad === 0 ? "all fine" : `${String(bad)} to look at`}</summary><div class="grid ${viewport}">${own.map(card).join("")}</div></details>`,
      );
    }
  }

  const html = `<!doctype html><meta charset="utf-8"><title>StockControl sweep</title>
<style>
body{font:15px system-ui,sans-serif;margin:24px;color:#111}
summary{font-size:18px;font-weight:600;margin:16px 0;cursor:pointer}
.grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}
.grid.mobile{grid-template-columns:repeat(auto-fill,minmax(170px,1fr))}
figure{margin:0;border:2px solid #ccc;border-radius:8px;overflow:hidden;background:#fff}
figure.fail{border-color:#c0392b}figure.skipped{border-color:#d4a017}figure.pass{border-color:#2e8b57}
img{width:100%;height:260px;object-fit:cover;object-position:top;display:block;background:#eee}
.none{height:80px;display:grid;place-items:center;background:#eee}
figcaption{padding:8px;display:flex;flex-direction:column;gap:3px;font-size:13px}
code{color:#555;word-break:break-all}.tag{font-weight:700;font-size:11px}
figure.fail .tag{color:#c0392b}figure.skipped .tag{color:#9a7400}figure.pass .tag{color:#2e8b57}
ul{margin:4px 0 0;padding-left:18px;color:#c0392b}figure.skipped ul{color:#9a7400}
</style>
<h1>StockControl sweep</h1>
<p>${escape(settings.baseUrl)} · ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC ·
<b>${String(count("pass"))} fine</b>, <b>${String(count("fail"))} with problems</b>, <b>${String(count("skipped"))} skipped</b>. Click a picture for full size.</p>
${sections.join("\n")}`;

  fs.writeFileSync(path.join(settings.outputDir, "index.html"), html);
  fs.writeFileSync(
    path.join(settings.outputDir, "report.md"),
    [
      `# Sweep of ${settings.baseUrl}`,
      "",
      `${String(count("pass"))} fine, ${String(count("fail"))} with problems, ${String(count("skipped"))} skipped.`,
      "",
      ...results
        .filter((result) => result.outcome !== "pass")
        .map(
          (result) =>
            `- **${result.outcome.toUpperCase()}** ${result.role} / ${result.viewport} / ${result.label} (${result.path}): ${result.problems.join("; ")}`,
        ),
      "",
    ].join("\n"),
  );
  console.log(`\nSweep report: ${path.join(settings.outputDir, "index.html")}`);
}
