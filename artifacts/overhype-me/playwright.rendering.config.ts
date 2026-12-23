/**
 * @purpose The cross-browser rendering checks' own Playwright config (Issue #1839, plan PLAN_CROSS_BROWSER_RENDERING.md): three engines (Chromium, WebKit, Firefox) by five screen sizes, running only the `*.render.ts` files under e2e/rendering. The main config never matches those files, so no existing command changes.
 * @subsystem public-site
 *
 * Run (dev stack up, E2E accounts seeded, as for the other suites):
 *   pnpm exec playwright test -c playwright.rendering.config.ts
 *   pnpm exec playwright test -c playwright.rendering.config.ts --project 'webkit-*'
 */
import { defineConfig, type PlaywrightTestConfig } from "@playwright/test";
import { dismissedNoticesState } from "./e2e/helpers/dismissedNotices";

const baseURL = process.env["E2E_BASE_URL"]
  ?? (process.env["REPLIT_DEV_DOMAIN"] ? `https://${process.env["REPLIT_DEV_DOMAIN"]}` : "http://localhost:5173");

export type Engine = "chromium" | "webkit" | "firefox";
export const ENGINES: Engine[] = ["chromium", "webkit", "firefox"];

export interface Size {
  id: "phone-ios" | "phone-android" | "tablet" | "laptop" | "desktop";
  width: number;
  height: number;
  scale: number;
  touch: boolean;
  /** Mobile mode where the engine has one; Playwright's Firefox refuses `isMobile`. */
  mobile: boolean;
  standsFor: string;
}

/** The plan's matrix, every cell run. Portrait only, as Phase 1's selection. */
export const SIZES: Size[] = [
  { id: "phone-ios", width: 390, height: 844, scale: 3, touch: true, mobile: true, standsFor: "iPhone 14/15/16 class" },
  { id: "phone-android", width: 412, height: 915, scale: 2.625, touch: true, mobile: true, standsFor: "Pixel / Galaxy class" },
  { id: "tablet", width: 820, height: 1180, scale: 2, touch: true, mobile: false, standsFor: "iPad, portrait" },
  { id: "laptop", width: 1366, height: 768, scale: 1, touch: false, mobile: false, standsFor: "common Windows laptop" },
  { id: "desktop", width: 1440, height: 900, scale: 2, touch: false, mobile: false, standsFor: "Mac laptop / large monitor" },
];

const projects: PlaywrightTestConfig["projects"] = ENGINES.flatMap((engine) => SIZES.map((size) => ({
  name: `${engine}-${size.id}`,
  metadata: { engine, size: size.id },
  use: {
    browserName: engine,
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: size.scale,
    hasTouch: size.touch,
    isMobile: engine === "firefox" ? false : size.mobile,
    // The same escape hatch as the main config: a system Chromium where downloads are disabled.
    ...(engine === "chromium" ? { launchOptions: { executablePath: process.env["E2E_CHROMIUM_PATH"] || undefined } } : {}),
  },
})));

export default defineConfig({
  testDir: "./e2e/rendering",
  testMatch: "**/*.render.ts",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  forbidOnly: !!process.env["CI"],
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL,
    storageState: dismissedNoticesState(baseURL),
    ignoreHTTPSErrors: true,
    trace: "off",
    screenshot: "off",
  },
  projects,
});
