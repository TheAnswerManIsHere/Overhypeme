/**
 * @purpose The rendering checks' gallery (Issue #1839, plan PLAN_CROSS_BROWSER_RENDERING.md): reads every cell's result from a gallery directory (all engines merged), and writes one self-contained index.html — every page by engine by size, each labelled pass, fail, not reached or no picture (a page that names its sizes, such as admin, only at those), the violations under a failure, and every expected cell that never reported — plus a Markdown pass/fail table for the CI job summary.
 * @subsystem public-site
 *
 * Usage: node e2e/rendering/gallery.mjs <gallery dir> [summary.md]
 */
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve(process.argv[2] ?? "rendering-gallery");
const summaryPath = process.argv[3];

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const expectedPath = path.join(dir, "expected.json");
const expected = fs.existsSync(expectedPath) ? JSON.parse(fs.readFileSync(expectedPath, "utf8")) : null;

/** Every cell result on disk, keyed engine/size/page/state. */
const results = new Map();
for (const engine of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
  const ed = path.join(dir, engine);
  if (!fs.statSync(ed).isDirectory()) continue;
  for (const size of fs.readdirSync(ed)) {
    const sd = path.join(ed, size);
    if (!fs.statSync(sd).isDirectory()) continue;
    for (const f of fs.readdirSync(sd).filter((x) => x.endsWith(".json"))) {
      const r = JSON.parse(fs.readFileSync(path.join(sd, f), "utf8"));
      results.set(`${r.engine}/${r.size}/${r.page}/${r.state}`, r);
    }
  }
}

const engines = expected?.engines ?? [...new Set([...results.values()].map((r) => r.engine))];
const sizes = expected?.sizes ?? [...new Set([...results.values()].map((r) => r.size))].map((id) => ({ id }));
const pages = expected?.pages ?? [];

const cells = [];
/** A page that names its sizes is checked at those only (admin: laptop and desktop). */
const checkedAt = (p, size) => !p.sizes || p.sizes.includes(size.id);
for (const p of pages) for (const state of p.states) for (const engine of engines) for (const size of sizes) {
  if (!checkedAt(p, size)) continue;
  cells.push({ page: p, state, engine, size, result: results.get(`${engine}/${size.id}/${p.id}/${state}`) ?? null });
}
const missing = cells.filter((c) => !c.result);
const count = (status) => cells.filter((c) => c.result?.status === status).length;
const totals = { pass: count("pass"), fail: count("fail"), "not-reached": count("not-reached"), "no-picture": count("no-picture"), missing: missing.length };

const ENGINE_LABEL = { chromium: "Chromium (Chrome, Edge, Opera, Samsung)", webkit: "WebKit (Safari engine)", firefox: "Firefox (Gecko)" };
const badge = (r) => (!r ? `<span class="b missing">missing</span>` : `<span class="b ${r.status}">${r.status}</span>`);

let html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rendering gallery</title>
<style>
body{font:14px/1.45 system-ui,sans-serif;margin:16px;background:#111;color:#eee}
h1{font-size:20px;margin:0 0 4px} h2{font-size:17px;margin:28px 0 8px;border-top:1px solid #333;padding-top:16px}
.note{color:#bbb;max-width:900px} table{border-collapse:collapse;margin:8px 0}
td,th{border:1px solid #333;padding:4px 8px;text-align:left;vertical-align:top}
.grid{display:grid;grid-template-columns:repeat(${sizes.length},minmax(160px,1fr));gap:10px;margin:6px 0 14px}
.cell{background:#1b1b1b;border:1px solid #333;border-radius:6px;padding:6px}
.cell img{width:100%;height:auto;display:block;border:1px solid #444;background:#000}
.b{display:inline-block;border-radius:4px;padding:0 6px;font-weight:600;font-size:12px}
.pass{background:#1e5d2c}.fail{background:#8a1f1f}.not-reached{background:#7a5a00}.no-picture{background:#6a3d8a}.missing{background:#555}
.v{color:#f3b0b0;font-size:12px;margin:4px 0 0;padding-left:16px} .r{color:#f0d68a;font-size:12px}
small{color:#999}
</style></head><body>
<h1>Rendering gallery</h1>
<p class="note">Engine checks on Linux, not real devices: Playwright's Chromium, WebKit and Firefox builds at each screen size. WebKit here is the engine Safari uses, not Safari on an iPhone or a Mac, so iOS-only behaviour (native form controls, browser toolbars, viewport resizing) is not shown. Firefox's phone sizes run with touch but without mobile mode, which Playwright's Firefox does not offer.</p>
<p class="note">pass: every rule held and the page was photographed. fail: a layout rule fired. not reached: the page never got to the state the cell checks. no picture: the rules held but the screen could not be photographed. missing: no result was written.</p>
<table><tr><th>pass</th><th>fail</th><th>not reached</th><th>no picture</th><th>missing</th></tr>
<tr><td>${totals.pass}</td><td>${totals.fail}</td><td>${totals["not-reached"]}</td><td>${totals["no-picture"]}</td><td>${totals.missing}</td></tr></table>`;

if (!expected) html += `<p class="r">No expected.json was found, so cells that never reported cannot be named.</p>`;
if (missing.length) {
  html += `<h2>Missing cells (${missing.length})</h2><p class="note">Expected by the matrix, but no result was written: the engine's run never reached them.</p><ul>`;
  for (const c of missing) html += `<li>${esc(c.page.title)} (${c.state}) — ${c.engine} ${c.size.id}</li>`;
  html += `</ul>`;
}

for (const p of pages) for (const state of p.states) {
  html += `<h2>${esc(p.title)} <small>${state} content</small></h2>`;
  for (const engine of engines) {
    html += `<div><b>${esc(ENGINE_LABEL[engine] ?? engine)}</b></div><div class="grid">`;
    for (const size of sizes) {
      if (!checkedAt(p, size)) { html += `<div class="cell"><small>${esc(size.id)} — not checked at this size</small></div>`; continue; }
      const r = results.get(`${engine}/${size.id}/${p.id}/${state}`);
      html += `<div class="cell"><div>${badge(r)} <small>${esc(size.id)}${size.width ? ` ${size.width}×${size.height}` : ""}${size.standsFor ? ` — ${esc(size.standsFor)}` : ""}</small></div>`;
      const shot = r?.screenshot ?? r?.fullPage;
      if (shot) html += `<a href="${esc(r.fullPage ?? r.screenshot)}" title="Open the whole page"><img loading="lazy" src="${esc(shot)}" alt="${esc(`${p.title}, ${state}, ${engine}, ${size.id}`)}"></a>`;
      if (r && !r.screenshot) html += `<div class="r">No first-view screenshot${r.fullPage ? "; the whole page is shown instead" : ""}.</div>`;
      if (r?.reason) html += `<div class="r">Not reached: ${esc(r.reason)}</div>`;
      if (r?.captureError) html += `<div class="r">Screenshot failed: ${esc(r.captureError)}</div>`;
      if (r?.violations?.length) html += `<ul class="v">${r.violations.map((v) => `<li>${esc(v.rule)} — ${esc(v.element)}: ${esc(v.detail)}</li>`).join("")}</ul>`;
      html += `</div>`;
    }
    html += `</div>`;
  }
}
html += `</body></html>\n`;
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, "index.html"), html);

// The job summary: one row per page and state, one column per engine and size.
const mark = (r) => (!r ? "—" : r.status === "pass" ? "✅" : r.status === "fail" ? `❌ ${r.violations.length}` : r.status === "no-picture" ? "📷" : "⚠️");
let md = `## Rendering checks\n\nEngine checks on Linux, not real devices. ✅ pass · ❌ fail (violations) · ⚠️ not reached · 📷 no picture · — missing · blank: not checked at that size (admin: laptop and desktop only)\n\n`;
md += `**${totals.pass} pass, ${totals.fail} fail, ${totals["not-reached"]} not reached, ${totals["no-picture"]} no picture, ${totals.missing} missing** of ${cells.length} cells. The screenshots are in the \`rendering-gallery\` artifact: download it and open \`index.html\`.\n\n`;
md += `| Page | ${engines.flatMap((e) => sizes.map((s) => `${e} ${s.id}`)).join(" | ")} |\n|---|${engines.flatMap(() => sizes.map(() => "---")).join("|")}|\n`;
for (const p of pages) for (const state of p.states) {
  md += `| ${p.title} (${state}) | ${engines.flatMap((e) => sizes.map((s) => (checkedAt(p, s) ? mark(results.get(`${e}/${s.id}/${p.id}/${state}`)) : " ")))).join(" | ")} |\n`;
}
const failures = cells.filter((c) => c.result && c.result.status !== "pass");
if (failures.length) {
  md += `\n### What failed\n\n`;
  for (const c of failures) {
    const parts = [];
    if (c.result.reason) parts.push(`not reached — ${c.result.reason}`);
    if (c.result.violations?.length) parts.push(c.result.violations.map((v) => `${v.rule} ${v.element}: ${v.detail}`).join("; "));
    if (c.result.captureError) parts.push(`screenshot failed — ${c.result.captureError}`);
    md += `- **${c.page.title} (${c.state}), ${c.engine} ${c.size.id}**: ${parts.join(" · ")}\n`;
  }
}
if (summaryPath) fs.appendFileSync(summaryPath, md);
console.log(`gallery: ${totals.pass} pass, ${totals.fail} fail, ${totals["not-reached"]} not reached, ${totals["no-picture"]} no picture, ${totals.missing} missing → ${path.join(dir, "index.html")}`);
