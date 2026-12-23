import os from "node:os";
import { defineConfig } from "@playwright/test";
import { dismissedNoticesState } from "./e2e/helpers/dismissedNotices";
import { ACCOUNT_COPIES } from "./e2e/helpers/testAccounts";
import { loadLanes, specPattern } from "./e2e/lanes.mjs";

const baseURL = process.env["E2E_BASE_URL"]
  ?? (process.env["REPLIT_DEV_DOMAIN"] ? `https://${process.env["REPLIT_DEV_DOMAIN"]}` : "http://localhost:5173");

/**
 * Workers (CI Phase 2a, Issue #1971): one per CPU the runner has, never more
 * than the seeded copies of the ordinary accounts (each worker signs in as its
 * own: e2e/helpers/testAccounts.ts). E2E_WORKERS overrides it, within the same
 * ceiling. Spec files are shared out across workers; the tests inside a file
 * keep their order on one worker unless the file says otherwise.
 */
function workerCount(): number {
  const asked = Number(process.env["E2E_WORKERS"] || os.availableParallelism());
  return Math.max(1, Math.min(ACCOUNT_COPIES, Math.floor(asked)));
}

// Every spec's lane, from the one classification (e2e/lanes.json; e2e/lanes.mjs).
const lanes = loadLanes();
const laneSpecs = (lane: "parallel" | "serial") =>
  Object.entries(lanes.specs).filter(([, e]) => e.lane === lane).map(([f]) => specPattern(f));

const chromium = {
  browserName: "chromium" as const,
  // Escape hatch for environments with a system-provided Chromium at a
  // fixed path (e.g. Claude Code's remote container, where downloading
  // browsers is disabled and the pinned Playwright build may not match
  // the preinstalled one). Unset/empty → Playwright's own managed
  // browser, as before (Replit and CI both use that path).
  launchOptions: { executablePath: process.env["E2E_CHROMIUM_PATH"] || undefined },
};

export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  // A leftover `test.only` would skip the rest of its file and still pass.
  forbidOnly: !!process.env["CI"],
  workers: workerCount(),
  // Merges the capture set's per-worker manifests once every worker has stopped.
  globalTeardown: "./e2e/globalTeardown.ts",
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL,
    // Every test starts with the analytics notice already dismissed, so the
    // fixed card never covers a control it clicks (e2e/helpers/dismissedNotices.ts).
    storageState: dismissedNoticesState(baseURL),
    ignoreHTTPSErrors: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  // The two lanes (e2e/lanes.json). Run a job with `node e2e/run-job.mjs <job>`
  // (the e2e:* scripts), which runs the parallel lane and then the serial lane:
  // a bare `playwright test` would run both at once, and a serial spec would no
  // longer have the stack to itself.
  projects: [
    { name: "parallel", testMatch: laneSpecs("parallel"), use: chromium },
    // Specs that change admin-owned or server-wide state, or read what another
    // spec writes: one worker, after the parallel lane.
    { name: "serial", testMatch: laneSpecs("serial"), workers: 1, use: chromium },
  ],
});
