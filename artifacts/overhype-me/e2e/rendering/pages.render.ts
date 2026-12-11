/**
 * @purpose The cross-browser rendering checks on real pages (Issue #1839, plan PLAN_CROSS_BROWSER_RENDERING.md): every page in pages.ts, in each content state it declares, opened in the project's engine and size, screenshotted for the gallery, then held to the layout rules. One test per cell, so one failure never skips the rest; the screenshot and result are written before any rule is asserted.
 * @subsystem public-site
 *
 * Run (dev stack up, E2E accounts seeded):
 *   pnpm exec playwright test -c playwright.rendering.config.ts pages
 * Output: $RENDER_GALLERY_DIR (default ./rendering-gallery)/<engine>/<size>/<page>--<state>.{png,json}
 */
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { signedIn, settle } from "../a11y/open";
import { seedIdentity } from "../helpers/identity";
import { checkLayout, RULE_TITLES, type Violation } from "./rules";
import { entryFor, LONG_NAME, PAGES, type RenderPage, type State } from "./pages";
import { ENGINES, SIZES } from "../../playwright.rendering.config";

export const GALLERY_DIR = path.resolve(process.env["RENDER_GALLERY_DIR"] ?? "rendering-gallery");

// Every cell the matrix owes, so the gallery can name any that never reported.
// The same list from every engine's run; written before any test starts.
fs.mkdirSync(GALLERY_DIR, { recursive: true });
fs.writeFileSync(path.join(GALLERY_DIR, "expected.json"), JSON.stringify({
  engines: ENGINES,
  sizes: SIZES.map((s) => ({ id: s.id, width: s.width, height: s.height, standsFor: s.standsFor, firefoxMobile: false, mobile: s.mobile, touch: s.touch })),
  pages: PAGES.map((p) => ({ id: p.id, title: p.title, states: p.states })),
}, null, 2));

export interface CellResult {
  page: string;
  title: string;
  state: State;
  engine: string;
  size: string;
  status: "pass" | "fail" | "not-reached";
  violations: Violation[];
  reason?: string;
  /** What a person sees first, at the screen's size. */
  screenshot: string | null;
  /** The whole document, scrolled; misleading where the page is a fixed full-screen sheet. */
  fullPage: string | null;
}

async function open(page: Page, p: RenderPage, state: State): Promise<void> {
  const entry = entryFor(p.id);
  const long = state === "long" ? p.long : undefined;
  if (entry.firstVisit) {
    await page.context().clearCookies();
    await page.addInitScript(() => { try { localStorage.clear(); } catch { /* storage blocked */ } });
  } else {
    await seedIdentity(page, long?.name === "browser" ? LONG_NAME : undefined);
  }
  if (entry.account === "admin") throw new Error("admin pages are outside the rendering checks");
  if (entry.account === "free" || entry.account === "paid") await signedIn(page, entry.account);
  await entry.prepare?.(page);
  await long?.prepare(page);
  await page.goto(entry.url);
  await entry.ready(page);
  await long?.after?.(page);
  await p.ready?.(page);
  await long?.ready(page);
  await settle(page);
  // Pictures on screen finish loading before anything is measured.
  await page.waitForFunction(() => [...document.images].every((i) => {
    const r = i.getBoundingClientRect();
    const onScreen = r.bottom > 0 && r.top < innerHeight && r.width > 0;
    return !onScreen || i.complete;
  }), undefined, { timeout: 10_000 }).catch(() => { /* measured as it stands; the screenshot shows it */ });
}

for (const p of PAGES) {
  for (const state of p.states) {
    test(`${p.id} — ${state}`, async ({ page }, info) => {
      const engine = String(info.project.metadata["engine"]);
      const size = String(info.project.metadata["size"]);
      const dir = path.join(GALLERY_DIR, engine, size);
      fs.mkdirSync(dir, { recursive: true });
      const base = `${p.id}--${state}`;
      const result: CellResult = { page: p.id, title: p.title, state, engine, size, status: "pass", violations: [], screenshot: null, fullPage: null };
      const write = () => fs.writeFileSync(path.join(dir, `${base}.json`), JSON.stringify(result, null, 2));
      // A full-page capture resizes the viewport while it runs, which re-lays
      // out fixed sheets, so the rules measure first and the captures follow.
      const shoot = async () => {
        try {
          await page.screenshot({ path: path.join(dir, `${base}.png`), animations: "disabled", timeout: 30_000 });
          result.screenshot = `${engine}/${size}/${base}.png`;
        } catch { /* recorded as missing in the gallery */ }
        try {
          await page.screenshot({ path: path.join(dir, `${base}.full.png`), fullPage: true, animations: "disabled", timeout: 30_000 });
          result.fullPage = `${engine}/${size}/${base}.full.png`;
        } catch { /* the first-view capture stands alone */ }
      };

      try {
        await open(page, p, state);
      } catch (err) {
        result.status = "not-reached";
        result.reason = (err instanceof Error ? err.message : String(err)).split("\n")[0]!.slice(0, 400);
        await shoot();
        write();
        throw err;
      }

      try {
        result.violations = await checkLayout(page, { keys: p.keys, composites: p.composites, exceptions: p.exceptions });
        result.status = result.violations.length ? "fail" : "pass";
      } catch (err) {
        result.status = "not-reached";
        result.reason = `the rules could not run: ${(err instanceof Error ? err.message : String(err)).split("\n")[0]!.slice(0, 300)}`;
      }
      await shoot();
      write();
      if (result.status === "not-reached") throw new Error(result.reason);

      expect(result.violations.map((v) => `${v.rule} ${RULE_TITLES[v.rule]}: ${v.element}: ${v.detail}`),
        `${p.title} (${state}), ${engine} ${size}`).toEqual([]);
    });
  }
}
