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
  pages: PAGES.map((p) => ({ id: p.id, title: p.title, states: p.states, ...(p.sizes ? { sizes: p.sizes } : {}) })),
}, null, 2));

export interface CellResult {
  page: string;
  title: string;
  state: State;
  engine: string;
  size: string;
  /** fail: a layout rule fired. no-picture: the rules passed but the first-view screenshot could not be taken. */
  status: "pass" | "fail" | "not-reached" | "no-picture";
  violations: Violation[];
  reason?: string;
  /** Why a screenshot is missing; the first view is required, the whole page supplementary. */
  captureError?: string;
  /** What a person sees first, at the screen's size. */
  screenshot: string | null;
  /** The whole document, scrolled; misleading where the page is a fixed full-screen sheet. */
  fullPage: string | null;
  /**
   * How far the page was scrolled once it was ready and when its first view
   * was photographed, both before any rule ran: a first view that is not at
   * the top says the page moved itself on arrival.
   */
  scrolledAtReady?: number;
  scrolledAtShot?: number;
}

/**
 * Two engine limits of Playwright's Linux builds, corrected so each cell shows
 * what that browser shows a real visitor; neither touches the page's layout.
 *
 * WebKit drops a cookie marked Secure when the address is plain http, which the
 * local stack is, so a sign-in never sticks (Chromium and Firefox keep Secure
 * cookies on localhost). Real Safari reaches the site over https and keeps them,
 * so in WebKit the API's cookies arrive without the Secure mark.
 *
 * Firefox has no mobile emulation: its screen reports the test machine's
 * landscape orientation whatever the size, so an upright phone-sized screen
 * reads as a phone turned sideways. Its orientation is reported from the
 * emulated screen's own shape, as a real device's is.
 */
async function emulateRealDevice(page: Page, engine: string): Promise<void> {
  if (engine === "webkit") {
    await page.route(/\/api\//, async (route) => {
      const res = await route.fetch({ maxRedirects: 0 });
      const headers = { ...res.headers() };
      delete headers["set-cookie"];
      const cookies = res.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie")
        .map((h) => h.value.replace(/;\s*Secure/gi, "").replace(/;\s*SameSite=None/gi, "; SameSite=Lax"));
      if (cookies.length) headers["set-cookie"] = cookies.join("\n");
      await route.fulfill({ response: res, headers });
    });
  }
  if (engine === "firefox") {
    await page.addInitScript(() => {
      const type = screen.height >= screen.width ? "portrait-primary" : "landscape-primary";
      try {
        Object.defineProperty(ScreenOrientation.prototype, "type", { configurable: true, get: () => type });
        Object.defineProperty(ScreenOrientation.prototype, "angle", { configurable: true, get: () => 0 });
      } catch { /* no ScreenOrientation: the app reads unknown as not landscape */ }
    });
  }
}

/** Long enough for a slow engine, short enough to leave the test time to photograph a page that never arrived. */
const STEP_TIMEOUT = 45_000;

async function open(page: Page, p: RenderPage, state: State, engine: string): Promise<void> {
  const entry = entryFor(p.id);
  const long = state === "long" ? p.long : undefined;
  await emulateRealDevice(page, engine);
  if (entry.firstVisit) {
    await page.context().clearCookies();
    await page.addInitScript(() => { try { localStorage.clear(); } catch { /* storage blocked */ } });
  } else {
    await seedIdentity(page, long?.name === "browser" ? LONG_NAME : undefined);
  }
  if (entry.account === "admin") {
    expect((await page.context().request.post("/api/auth/dev-admin-login")).ok(), "dev admin sign-in").toBe(true);
  }
  if (entry.account === "free" || entry.account === "paid") await signedIn(page, entry.account);
  await entry.prepare?.(page);
  await long?.prepare(page);
  await page.goto(entry.url, { timeout: STEP_TIMEOUT });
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

// A request the page fires as it closes (a view ping, say) can still be in
// WebKit's cookie route when the test ends; it no longer matters, so it is
// dropped rather than reported as the cell's failure.
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: "ignoreErrors" }); });

for (const p of PAGES) {
  for (const state of p.states) {
    test(`${p.id} — ${state}`, async ({ page }, info) => {
      const engine = String(info.project.metadata["engine"]);
      const size = String(info.project.metadata["size"]);
      test.skip(!!p.sizes && !p.sizes.includes(size as never), `${p.title} is checked at ${p.sizes?.join(" and ")} only`);
      const dir = path.join(GALLERY_DIR, engine, size);
      fs.mkdirSync(dir, { recursive: true });
      const base = `${p.id}--${state}`;
      const result: CellResult = { page: p.id, title: p.title, state, engine, size, status: "pass", violations: [], screenshot: null, fullPage: null };
      const write = () => fs.writeFileSync(path.join(dir, `${base}.json`), JSON.stringify(result, null, 2));
      // The first view is photographed as soon as the page is ready, before any
      // rule scrolls it: a page that reacts to scrolling (the hero list snaps a
      // card into place) is otherwise photographed where the rules left it, not
      // where a visitor lands. A full-page capture resizes the viewport while it
      // runs, which re-lays out fixed sheets, so it waits until the rules have
      // measured.
      const firstLine = (err: unknown) => (err instanceof Error ? err.message : String(err)).split("\n")[0]!.slice(0, 300);
      const errors: string[] = [];
      const shootFirstView = async () => {
        result.scrolledAtShot = await page.evaluate(() => Math.round(window.scrollY)).catch(() => undefined);
        try {
          await page.screenshot({ path: path.join(dir, `${base}.png`), animations: "disabled", timeout: 30_000 });
          result.screenshot = `${engine}/${size}/${base}.png`;
        } catch (err) { errors.push(`first view: ${firstLine(err)}`); }
      };
      const shootWholePage = async () => {
        try {
          await page.screenshot({ path: path.join(dir, `${base}.full.png`), fullPage: true, animations: "disabled", timeout: 30_000 });
          result.fullPage = `${engine}/${size}/${base}.full.png`;
        } catch (err) { errors.push(`whole page: ${firstLine(err)}`); }
        if (errors.length) result.captureError = errors.join("; ");
        // The first view is what the cell is judged by; without it a clean
        // measurement is not a reviewable cell. A failed or not-reached cell
        // keeps its status, which already fails the test.
        if (!result.screenshot && result.status === "pass") result.status = "no-picture";
      };

      try {
        await open(page, p, state, engine);
        result.scrolledAtReady = await page.evaluate(() => Math.round(window.scrollY));
      } catch (err) {
        result.status = "not-reached";
        result.reason = (err instanceof Error ? err.message : String(err)).split("\n")[0]!.slice(0, 400);
        await shootFirstView();
        await shootWholePage();
        write();
        throw err;
      }

      await shootFirstView();
      try {
        result.violations = await checkLayout(page, { keys: p.keys, composites: p.composites, exceptions: p.exceptions });
        result.status = result.violations.length ? "fail" : "pass";
      } catch (err) {
        result.status = "not-reached";
        result.reason = `the rules could not run: ${(err instanceof Error ? err.message : String(err)).split("\n")[0]!.slice(0, 300)}`;
      }
      await shootWholePage();
      write();
      if (result.status === "not-reached") throw new Error(result.reason);
      if ((result.status as CellResult["status"]) === "no-picture") throw new Error(`the first-view screenshot could not be taken: ${result.captureError}`);

      expect(result.violations.map((v) => `${v.rule} ${RULE_TITLES[v.rule]}: ${v.element}: ${v.detail}`),
        `${p.title} (${state}), ${engine} ${size}`).toEqual([]);
    });
  }
}
