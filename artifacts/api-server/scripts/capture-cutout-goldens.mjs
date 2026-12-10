/**
 * @purpose Captures the face cut-out exactly as the browser draws it (Issue #1817; plan docs/plans/PLAN_FOTD_PICTURE.md, Testing Plan): the shared drawing (`@workspace/api-zod/faceCutout`) run in Chromium on an HTML canvas, with the site's own Oswald 700 file, for each fixture in src/__tests__/fixtures/cutoutParity.json, saved as PNG goldens the server's parity test compares its own drawing with. Re-run it when the drawing changes on purpose.
 * @subsystem public-site
 *
 * Usage (from artifacts/api-server): node scripts/capture-cutout-goldens.mjs
 */
import { build } from "esbuild";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// Playwright is the site's dev dependency (its browser suite), not the server's.
const { chromium } = createRequire(path.resolve(here, "../../overhype-me/package.json"))("@playwright/test");
const root = path.resolve(here, "..");
const fixtures = JSON.parse(fs.readFileSync(path.join(root, "src/__tests__/fixtures/cutoutParity.json"), "utf8"));
const font = fs.readFileSync(path.join(root, "src/assets/fonts/Oswald-Bold.woff2")).toString("base64");

const bundle = await build({
  entryPoints: [path.resolve(root, "../../lib/api-zod/src/faceCutout.ts")],
  bundle: true, write: false, format: "iife", globalName: "FaceCutout", platform: "browser",
});
const code = bundle.outputFiles[0].text;

// E2E_CHROMIUM_PATH as the browser suite reads it (playwright.config.ts); a pinned browser elsewhere.
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM_PATH || undefined });
const page = await browser.newPage();
await page.setContent("<!doctype html><html><body></body></html>");
await page.addScriptTag({ content: code });
await page.evaluate(async (b64) => {
  const face = new FontFace("Oswald", `url(data:font/woff2;base64,${b64})`, { weight: "700" });
  document.fonts.add(await face.load());
}, font);

for (const f of fixtures) {
  // The page's drawing, as MaskedExample paints it: the picture's natural pixels under one transform.
  const dataUrl = await page.evaluate((f) => {
    const scale = Math.min(1, f.maxWidth / f.natural.w);
    const w = Math.max(1, Math.round(f.natural.w * scale)), h = Math.max(1, Math.round(f.natural.h * scale));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = f.ground;
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    globalThis.FaceCutout.drawCutout(ctx, f.mask, f.natural.w, f.natural.h);
    ctx.restore();
    return c.toDataURL("image/png");
  }, f);
  const out = path.join(root, "src/__tests__/fixtures", `cutout-golden-${f.name}.png`);
  fs.writeFileSync(out, Buffer.from(dataUrl.split(",")[1], "base64"));
  console.log("wrote", path.relative(root, out));
}
await browser.close();
