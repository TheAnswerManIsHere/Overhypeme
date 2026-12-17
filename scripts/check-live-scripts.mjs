#!/usr/bin/env node
/**
 * Does the live site send visitors' browsers only where the Privacy page says?
 * (Issue #1134, the next step recorded on Issue #1124).
 * ────────────────────────────────────────────────────────────────────────────
 * Two scripts reached every production page after our HTML left our server —
 * Replit's analytics tracker (a publish-pane switch) and Cloudflare's email
 * decoder (an edge feature) — and no test in the repository could see them,
 * because neither was in our source. This check looks at what a real browser
 * does on the live site, so it sees what the platform and the edge add.
 *
 * In headless Chromium, on each page in PAGES, it records every `<script>` in
 * the page, every request the page makes to a host other than overhype.me
 * (any kind: script, fetch, image, frame), and every Content Security Policy
 * violation the browser logs. Then:
 *
 *   1. every outside host must belong to a provider in DISCLOSED;
 *   2. every provider in DISCLOSED must be named on the live Privacy page,
 *      read as the visitor sees it, so the allowance here cannot outlive the
 *      disclosure it stands for;
 *   3. `/unavailable` — the page shown to the EEA and UK visitors we refuse —
 *      has no script at all and contacts no outside host;
 *   4. no script was blocked by the policy: a blocked script did not run, but
 *      something put it in the page, which is the drift this check is for.
 *
 * It reads only what anyone on the internet sees, and visits no page that
 * needs an account. Run daily and by hand by `.github/workflows/live-site-check.yml`;
 * a failure is a red run, which GitHub reports to the repository's owner.
 *
 *   node scripts/check-live-scripts.mjs            # against https://overhype.me
 *   SITE=https://… node scripts/check-live-scripts.mjs
 *
 * Needs the web app's `@playwright/test` and its Chromium (or CHROMIUM_PATH). Exit 1 when
 * anything differs. A difference means either something was added to the site
 * — turn it off, or disclose it and add it here in the same change — or the
 * record here is stale.
 */
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

export const SITE = process.env.SITE ?? "https://overhype.me";

/**
 * A visitor's desktop Chrome. Headless Chromium's own user agent says
 * "HeadlessChrome", which the Cloudflare Worker counts as a crawler: on
 * /facts/:id it would get the share-preview page, whose meta refresh points
 * at itself, and reload forever (measured 2026-12-07).
 */
const VISITOR_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/**
 * The outside hosts a page may contact, by the provider the Privacy page names
 * for them. A `*.` prefix matches any subdomain. `www.google.com` is Google
 * Analytics 4's second collection host (measured under the enforced policy:
 * artifacts/overhype-me/server/serve.mjs, THIRD_PARTY.connect).
 */
export const DISCLOSED = [
  { provider: "Google Analytics", hosts: ["www.googletagmanager.com", "*.google-analytics.com", "*.analytics.google.com", "www.google.com"] },
  { provider: "PostHog", hosts: ["us.i.posthog.com", "us-assets.i.posthog.com"] },
  { provider: "Sentry", hosts: ["*.ingest.sentry.io", "*.ingest.us.sentry.io"] },
  { provider: "Cloudflare", hosts: ["challenges.cloudflare.com"] },
  // The checkout page's embedded form (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2): Stripe.js from js.stripe.com, and the
  // hosts its frames reach, measured 2026-12-15 (its fraud checks included). /checkout needs an account, so this
  // check does not visit it; the entry keeps the record complete for the day it does.
  { provider: "Stripe", hosts: ["js.stripe.com", "*.stripe.com", "*.stripe.network", "*.stripecdn.com", "*.hcaptcha.com", "hcaptcha.com"] },
];

/** The page whose rule is "no script at all". */
export const SCRIPT_FREE = "/unavailable";

/**
 * Public pages that need no account, one of each kind a visitor lands on.
 * `/facts/:id` is filled from the live API, so it is a fact that exists.
 */
export const PAGES = ["/", SCRIPT_FREE, "/privacy", "/terms", "/pricing", "/discover", "/hot", "/help", "/signup", "/facts/:id"];

/** Does `host` match `pattern` (exact, or `*.domain` for any subdomain)? */
export function hostMatches(host, pattern) {
  if (pattern.startsWith("*.")) return host.endsWith(pattern.slice(1));
  return host === pattern;
}

/** The provider an outside host belongs to, or null when no disclosed provider covers it. */
export function providerOf(host, disclosed = DISCLOSED) {
  return disclosed.find((d) => d.hosts.some((p) => hostMatches(host, p)))?.provider ?? null;
}

/**
 * What one page did wrong.
 * @param {{ path: string, ownHost: string, scripts: string[], requests: { type: string, host: string }[], cspViolations: string[] }} seen
 *   `scripts` holds each `<script>`'s absolute src, or "inline" for one without.
 */
export function pageFailures(seen, disclosed = DISCLOSED) {
  const failures = [];
  const outside = [...new Set(seen.requests.filter((r) => r.host !== seen.ownHost).map((r) => r.host))].sort();
  if (seen.path === SCRIPT_FREE) {
    if (seen.scripts.length > 0) failures.push(`${seen.path} has ${seen.scripts.length} script(s), and must have none: ${seen.scripts.join(", ")}`);
    if (seen.requests.some((r) => r.type === "script")) failures.push(`${seen.path} requested a script file, and must request none`);
    if (outside.length > 0) failures.push(`${seen.path} contacted ${outside.join(", ")}, and must contact no outside host`);
  } else {
    const scriptHosts = seen.scripts.filter((s) => s !== "inline").map((s) => new URL(s).host).filter((h) => h !== seen.ownHost);
    for (const host of [...new Set([...outside, ...scriptHosts])].sort()) {
      if (!providerOf(host, disclosed)) failures.push(`${seen.path} contacted ${host}, which belongs to no provider the Privacy page names`);
    }
  }
  for (const v of seen.cspViolations) failures.push(`${seen.path}: the page's policy blocked something put in it — ${v}`);
  return failures;
}

/** Every provider allowed here must be named in the Privacy page's text as the visitor reads it. */
export function disclosureFailures(privacyText, disclosed = DISCLOSED) {
  if (!privacyText || privacyText.length < 500) return ["the live Privacy page did not render its text, so nothing could be checked against it"];
  return disclosed.filter((d) => !privacyText.includes(d.provider)).map((d) => `this check allows ${d.provider}, but the live Privacy page no longer names it`);
}

// ── Live run ─────────────────────────────────────────────────────────────────

function loadChromium() {
  // Playwright is the web app's dev dependency; resolve it from there so this
  // script needs no install of its own.
  const require = createRequire(new URL("../artifacts/overhype-me/package.json", import.meta.url));
  return require("@playwright/test").chromium;
}

async function firstFactId() {
  const r = await fetch(`${SITE}/api/facts?limit=1`);
  const id = (await r.json())?.facts?.[0]?.id;
  if (!id) throw new Error(`${SITE}/api/facts?limit=1 returned no fact (HTTP ${r.status})`);
  return id;
}

async function visit(browser, path) {
  const ownHost = new URL(SITE).host;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, userAgent: VISITOR_UA });
  const page = await context.newPage();
  const requests = [];
  const cspViolations = [];
  page.on("request", (r) => requests.push({ type: r.resourceType(), host: new URL(r.url()).host }));
  page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) cspViolations.push(m.text().slice(0, 240)); });
  // Not "networkidle": a fact page keeps a connection open, so it never idles.
  const response = await page.goto(`${SITE}${path}`, { waitUntil: "load", timeout: 60_000 });
  // Analytics and error reporting start after the app renders; give them time.
  await page.waitForTimeout(8_000);
  // A page may move itself on (a client-side redirect); read the page it settled on.
  await page.waitForLoadState("load");
  const scripts = await page.$$eval("script", (els) => els.map((s) => s.src || "inline"));
  const text = path === "/privacy" ? await page.locator("body").innerText() : null;
  if (new URL(page.url()).pathname !== path) console.log(`${path} moved on to ${page.url()}`);
  await context.close();
  return { path, ownHost, status: response?.status() ?? 0, scripts, requests, cspViolations, text };
}

async function main() {
  const factId = await firstFactId();
  // CHROMIUM_PATH: a browser other than the one this Playwright version installs.
  const browser = await loadChromium().launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const failures = [];
  try {
    for (const path of PAGES.map((p) => p.replace(":id", String(factId)))) {
      const seen = await visit(browser, path);
      if (seen.status !== 200) failures.push(`${path} answered ${seen.status}, not 200`);
      failures.push(...pageFailures(seen));
      if (path === "/privacy") failures.push(...disclosureFailures(seen.text));
      const outside = [...new Set(seen.requests.filter((r) => r.host !== seen.ownHost).map((r) => r.host))];
      console.log(`${path}: ${seen.scripts.length} script(s); outside hosts: ${outside.join(", ") || "none"}`);
    }
  } finally {
    await browser.close();
  }
  if (failures.length > 0) {
    console.error(`\n${failures.length} difference(s):`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log("\nEvery page contacted only disclosed providers, and /unavailable loaded no script.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
