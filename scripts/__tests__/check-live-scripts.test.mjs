import test from "node:test";
import assert from "node:assert/strict";
import { DISCLOSED, SCRIPT_FREE, disclosureFailures, hostMatches, pageFailures, providerOf } from "../check-live-scripts.mjs";

const own = "overhype.me";
const seen = (over = {}) => ({ path: "/", ownHost: own, scripts: [], requests: [], cspViolations: [], ...over });

test("host patterns: exact names match only themselves; *. matches any subdomain, not the bare domain's look-alikes", () => {
  assert.ok(hostMatches("www.googletagmanager.com", "www.googletagmanager.com"));
  assert.ok(!hostMatches("evil.googletagmanager.com", "www.googletagmanager.com"));
  assert.ok(hostMatches("o4511236137877504.ingest.us.sentry.io", "*.ingest.us.sentry.io"));
  assert.ok(!hostMatches("ingest.us.sentry.io.evil.com", "*.ingest.us.sentry.io"));
  assert.ok(!hostMatches("notsentry.io", "*.sentry.io"));
});

test("the providers measured on the live site on 2026-12-07 are all disclosed", () => {
  for (const host of ["o4511236137877504.ingest.us.sentry.io", "www.googletagmanager.com", "www.google-analytics.com", "us.i.posthog.com", "challenges.cloudflare.com"]) {
    assert.notEqual(providerOf(host), null, host);
  }
});

test("a page that contacts only disclosed providers and loads our own scripts passes", () => {
  const ok = seen({
    scripts: ["inline", "inline", "https://overhype.me/assets/index-D5hLP2dL.js", "https://www.googletagmanager.com/gtag/js?id=G-X"],
    requests: [
      { type: "document", host: own },
      { type: "script", host: "www.googletagmanager.com" },
      { type: "fetch", host: "www.google-analytics.com" },
      { type: "fetch", host: "o4511236137877504.ingest.us.sentry.io" },
    ],
  });
  assert.deepEqual(pageFailures(ok), []);
});

test("Replit's analytics tracker on a page fails, named by host (Issue #1124's evidence)", () => {
  const f = pageFailures(seen({
    scripts: ["https://i.replit.com/script.js"],
    requests: [{ type: "script", host: "i.replit.com" }, { type: "fetch", host: "i.replit.com" }],
  }));
  assert.equal(f.length, 1);
  assert.match(f[0], /contacted i\.replit\.com, which belongs to no provider/);
});

test("an undisclosed host fails whatever the request kind: an image or a frame sends the visitor's address too", () => {
  assert.equal(pageFailures(seen({ requests: [{ type: "image", host: "pixel.example.com" }] })).length, 1);
  assert.equal(pageFailures(seen({ requests: [{ type: "sub_frame", host: "frames.example.com" }] })).length, 1);
});

test("a script tag from an undisclosed host fails even when no request was seen for it", () => {
  assert.equal(pageFailures(seen({ scripts: ["https://cdn.example.com/x.js"] })).length, 1);
});

test("/unavailable passes with no script and nothing outside", () => {
  assert.deepEqual(pageFailures(seen({ path: SCRIPT_FREE, requests: [{ type: "document", host: own }] })), []);
});

test("/unavailable fails on any script: Cloudflare's own decoder from our own origin included (Issue #1124's evidence)", () => {
  const f = pageFailures(seen({
    path: SCRIPT_FREE,
    scripts: ["https://overhype.me/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js"],
    requests: [{ type: "document", host: own }, { type: "script", host: own }],
  }));
  assert.equal(f.length, 2);
  assert.match(f[0], /has 1 script/);
  assert.match(f[1], /requested a script file/);
});

test("/unavailable fails on an inline script, and on contacting even a disclosed provider", () => {
  assert.match(pageFailures(seen({ path: SCRIPT_FREE, scripts: ["inline"] }))[0], /has 1 script/);
  assert.match(pageFailures(seen({ path: SCRIPT_FREE, requests: [{ type: "fetch", host: "www.google-analytics.com" }] }))[0], /must contact no outside host/);
});

test("a script the page's policy blocked fails: something put it there", () => {
  const f = pageFailures(seen({ cspViolations: ["Loading the script 'https://i.replit.com/script.js' violates the following Content Security Policy directive"] }));
  assert.equal(f.length, 1);
  assert.match(f[0], /policy blocked something/);
});

test("every allowed provider is named on the Privacy page: as it reads today, all are", () => {
  const privacy = `${"Policy text. ".repeat(50)} Cloudflare | Network, security, bot checks. Sentry | Finds errors. Google Analytics | Counts visits. PostHog | Shows how visitors move. Stripe | Payments, and fraud prevention on the checkout page.`;
  assert.deepEqual(disclosureFailures(privacy), []);
});

test("a provider dropped from the Privacy page fails, so the allowance cannot outlive the disclosure", () => {
  const privacy = `${"Policy text. ".repeat(50)} Cloudflare. Sentry. Google Analytics. Stripe.`;
  const f = disclosureFailures(privacy);
  assert.deepEqual(f, ["this check allows PostHog, but the live Privacy page no longer names it"]);
});

test("a Privacy page that did not render fails rather than passing vacuously", () => {
  assert.equal(disclosureFailures("").length, 1);
  assert.equal(disclosureFailures("Loading…").length, 1);
});

test("DISCLOSED names each provider once", () => {
  const names = DISCLOSED.map((d) => d.provider);
  assert.equal(new Set(names).size, names.length);
});
