/**
 * The web app's Content Security Policy is enforced, not only reported
 * (launch Phase 15, increment 3f).
 *
 * Runs only in the enforced-CSP lane, against `e2e/servers/builtSite.mjs`:
 * the production build answered by the published web server's own handler.
 * It refuses to run anywhere else (Vite sends no policy, so every assertion
 * would be meaningless there), failing with the reason rather than skipping.
 *
 * What it proves, on the probe page (any path serves the app; this one is
 * named so its deliberate violation is the only one the lane tolerates,
 * `assertNoCspReports.mjs`):
 *   1. the page carries the policy as `Content-Security-Policy`, with no
 *      report-only copy;
 *   2. the build's own scripts still run under it (the app renders);
 *   3. a script the policy does not admit — inline, and from a host it does
 *      not name — is blocked, not run;
 *   4. the browser reports the block to the collector's path.
 */
import { expect, test } from "@playwright/test";
import { cspReportOf, readReports, PROBE_PATH } from "./servers/assertNoCspReports.mjs";

function reportLog(): string {
  const file = process.env["CSP_REPORT_LOG"];
  if (!file) throw new Error("enforcedWebCsp.spec.ts runs only against e2e/servers/builtSite.mjs; set CSP_REPORT_LOG to its report log");
  return file;
}

test("a script the web policy does not admit is blocked and reported, while the app's own scripts run", async ({ page }) => {
  const log = reportLog();
  const response = await page.goto(PROBE_PATH);
  expect(response?.status()).toBe(200);
  const headers = response!.headers();
  expect(headers["content-security-policy-report-only"]).toBeUndefined();
  expect(headers["content-security-policy"]).toContain("script-src 'self'");
  expect(headers["content-security-policy"]).toContain("report-uri /api/csp-report/web");

  // The build's own bundle ran: React mounted something into #root.
  await expect.poll(() => page.locator("#root *").count()).toBeGreaterThan(0);

  const before = readReports(log).length;
  const ran = await page.evaluate(async () => {
    const w = window as unknown as Record<string, unknown>;
    const inline = document.createElement("script");
    inline.textContent = "window.__cspProbeInlineRan = true;";
    document.head.appendChild(inline);
    const external = document.createElement("script");
    external.src = "https://example.com/csp-probe.js";
    const settled = new Promise<string>((resolve) => {
      external.onload = () => resolve("loaded");
      external.onerror = () => resolve("blocked");
    });
    document.head.appendChild(external);
    return { inline: w["__cspProbeInlineRan"] === true, external: await settled };
  });
  expect(ran).toEqual({ inline: false, external: "blocked" });

  await expect
    .poll(() =>
      readReports(log)
        .slice(before)
        .map((r) => {
          const report = cspReportOf(r);
          return `${String(report["disposition"])} ${String(report["effective-directive"])} ${String(report["blocked-uri"])}`;
        }),
    )
    .toEqual(
      expect.arrayContaining([
        "enforce script-src-elem inline",
        expect.stringMatching(/^enforce script-src-elem https:\/\/example\.com/),
      ]),
    );
});
