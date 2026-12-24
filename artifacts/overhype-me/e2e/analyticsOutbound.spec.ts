/**
 * Launch Phase 16, increment 3 (plan PLAN_PHASE16_ANALYTICS_OPERATIONS.md,
 * Acceptance, Analytics): what actually leaves the browser for GA4 and
 * PostHog, read from the wire, on a fresh browser that has not dismissed the
 * notice.
 *
 * Runs on the production-mode stack (`e2e:auth`, port 5174), whose web server
 * is built with a test GA4 ID and a test PostHog key (build.yml). Requests to
 * PostHog and to GA4's collection address are answered here and never reach
 * either vendor. Google's real script loads, so its hits are read from the
 * wire; the command queue the module feeds (`window.dataLayer`) is read too,
 * so the page-view count does not depend on Google's script loading.
 *
 * One visit (Issue #1971; docs/tests/BROWSER_TEST_PROOF.md). It holds what
 * only the vendors' own code can show: what they add by themselves is cleaned
 * before it leaves, a page or event is filed under the page it happened on,
 * and a stored identity is not used for a lapsed session's next visit. That
 * each funnel event is counted where it happens is in the unit tests beside
 * each place.
 */
import { gunzipSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { expect, test, type Page, type Request } from "@playwright/test";
import { currentUser } from "./helpers/testAccounts";
import { followSeededInvite } from "./helpers/seedInvite";

// A fresh browser, and an ordinary browser's identity: PostHog drops events
// from a browser that looks automated, as headless Chromium does (see the
// init script below for the rest of that disguise).
test.use({
  storageState: { cookies: [], origins: [] },
  userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
});

const NAME = "Zebulonia";
const SEARCH_WORD = "Quixotic";

type PhEvent = { event: string; properties?: Record<string, unknown>; [k: string]: unknown };

function decodePosthog(req: Request): PhEvent[] {
  const buf = req.postDataBuffer();
  if (!buf) return [];
  let text: string;
  // PostHog gzips a batch when the browser can; the body then starts with gzip's magic bytes.
  if (buf[0] === 0x1f && buf[1] === 0x8b) text = gunzipSync(buf).toString("utf8");
  else text = buf.toString("utf8");
  if (text.startsWith("data=")) text = Buffer.from(decodeURIComponent(text.slice(5)), "base64").toString("utf8");
  const parsed = JSON.parse(text) as PhEvent | PhEvent[] | { batch: PhEvent[] };
  if (Array.isArray(parsed)) return parsed;
  if ("batch" in parsed && Array.isArray(parsed.batch)) return parsed.batch;
  return [parsed as PhEvent];
}

async function spa(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => window.history.pushState({}, "", p), path);
  await page.waitForURL((u) => u.pathname === path.split("?")[0]);
}

/** What left for the two vendors, as the page sent it; `googleScript()` says whether Google's own script loaded. */
interface AnalyticsCapture {
  phEvents: PhEvent[];
  phRaw: string[];
  gaCommands: unknown[][];
  gaHits: string[];
  /** Google's hits as sent, one per event (a request may batch several, one per body line). */
  gaWire: URLSearchParams[];
  googleScript: () => "loaded" | "failed" | "pending";
}

/** Answer both vendors' collection addresses here, record what was sent, and disguise the browser as an ordinary one. */
async function captureAnalytics(page: Page): Promise<AnalyticsCapture> {
  const phEvents: PhEvent[] = [];
  const phRaw: string[] = [];
  const gaCommands: unknown[][] = [];
  const gaHits: string[] = [];
  const gaWire: URLSearchParams[] = [];

  await page.route(/https:\/\/[a-z0-9.-]*google-analytics\.com\/.*collect.*/, async (route) => {
    const req = route.request();
    gaHits.push(decodeURIComponent(`${req.url()}\n${req.postData() ?? ""}`));
    const shared = new URL(req.url()).searchParams;
    const lines = (req.postData() ?? "").split("\n").filter(Boolean);
    for (const line of lines.length ? lines : [""]) {
      const hit = new URLSearchParams(shared);
      for (const [k, v] of new URLSearchParams(line)) hit.set(k, v);
      gaWire.push(hit);
    }
    await route.fulfill({ status: 204, body: "" });
  });
  await page.route("https://us.i.posthog.com/**", async (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      phRaw.push(req.url());
      phEvents.push(...decodePosthog(req));
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: "{\"status\":1}" });
  });
  // Whether Google's own script loaded. It comes from Google, not this stack,
  // so a CI runner that cannot reach Google skips the checks that read
  // Google's hits off the wire, with a message, rather than failing every PR.
  let gtagScript: "loaded" | "failed" | "pending" = "pending";
  page.on("response", (r) => { if (r.url().includes("googletagmanager.com/gtag/js")) gtagScript = r.ok() ? "loaded" : "failed"; });
  page.on("requestfailed", (r) => { if (r.url().includes("googletagmanager.com/gtag/js")) gtagScript = "failed"; });
  await page.exposeBinding("__recordGa", (_src, json: string) => { gaCommands.push(JSON.parse(json) as unknown[]); });
  // PostHog also reads the automation flag and the browser's brand list
  // ("HeadlessChrome") to spot bots; this browser presents as an ordinary one.
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });
    Object.defineProperty(Navigator.prototype, "userAgentData", { get: () => undefined });
  });
  await page.addInitScript(() => {
    const queue: unknown[] = [];
    const push = queue.push.bind(queue);
    (queue as { push: (...a: unknown[]) => number }).push = (...items: unknown[]) => {
      for (const item of items) {
        try {
          (window as unknown as { __recordGa: (s: string) => void }).__recordGa(JSON.stringify(Array.from(item as ArrayLike<unknown>)));
        } catch { /* a non-serialisable command is not ours */ }
      }
      return push(...items);
    };
    (window as unknown as { dataLayer: unknown[] }).dataLayer = queue;
  });
  return { phEvents, phRaw, gaCommands, gaHits, gaWire, googleScript: () => gtagScript };
}

test("what leaves for the analytics vendors: route patterns and events, never a name, a search or an email", async ({ page }) => {
  const { phEvents, phRaw, gaCommands, gaHits, gaWire, googleScript } = await captureAnalytics(page);
  const views = () => phEvents.filter((e) => e.event === "$pageview").map((e) => e.properties?.["$pathname"]);
  const sent = (name: string) => phEvents.filter((e) => e.event === name);

  // A friend's personalised link, with campaign tags: two clean ones that GA4
  // must receive, and one holding the name, which neither vendor may.
  await page.goto(`/facts/1?displayName=${NAME}&pronouns=she%2Fher&utm_source=newsletter&utm_campaign=launch-week&utm_term=${NAME}%20Tester`);
  await expect.poll(() => sent("personalise").map((e) => e.properties?.["$pathname"]), "the link counts once, on the page it landed on").toEqual(["/facts/:id"]);
  // Google holds an event for up to five seconds to batch it, and sends what is
  // left as the page unloads, where this capture cannot see it: wait for the
  // landing's own event before leaving.
  await expect.poll(googleScript, { timeout: 20_000 }).not.toBe("pending");
  const googleOnWire = googleScript() === "loaded";
  if (!googleOnWire) {
    const message = "Google's script (googletagmanager.com) could not load on this runner, so the checks that read Google's own hits off the wire were skipped. The command queue the app feeds Google was still checked.";
    test.info().annotations.push({ type: "skipped: Google's hits on the wire", description: message });
    console.warn(`[analyticsOutbound] ${message}`);
  }
  const hit = (name: string) => gaWire.find((h) => h.get("en") === name);
  if (googleOnWire) {
    await expect.poll(() => hit("personalise")?.get("dt"), "GA4 files it under the same page").toBe("/facts/:id");
    expect(hit("page_view")?.get("dl"), "the first hit carries the pattern and the clean campaign tags only")
      .toMatch(/\/facts\/:id\?utm_source=newsletter&utm_campaign=launch-week$/);
  }

  // One view per page shown, moving inside the app and back included.
  await page.goto(`/search?q=${SEARCH_WORD}`);
  await spa(page, "/pricing");
  await page.goBack();
  await page.waitForURL((u) => u.pathname === "/search");
  await expect.poll(views).toEqual(["/facts/:id", "/search", "/pricing", "/search"]);
  expect(gaCommands.filter((c) => c[0] === "event" && c[1] === "page_view").map((c) => (c[2] as { page_title?: string }).page_title))
    .toEqual(["/facts/:id", "/search", "/pricing", "/search"]);

  // A sign-up on a page reached inside the app is filed under that page.
  await followSeededInvite(page);
  const email = `analytics-${randomUUID()}@test.local`;
  await page.goto("/login");
  await page.getByRole("tab", { name: "Create account" }).click();
  await page.getByPlaceholder("your@email.com").fill(email);
  await page.getByPlaceholder(/How facts will address you/).fill(NAME);
  await page.getByPlaceholder("First").fill(NAME);
  await page.getByPlaceholder("Last").fill("Tester");
  await page.getByPlaceholder("Min 8 characters").fill(`Pw-${randomUUID()}`);
  await page.getByRole("button", { name: /create account/i }).click();
  await expect(page.getByRole("heading", { name: "CHECK YOUR EMAIL" })).toBeVisible();
  const userId = (await currentUser(page))?.["id"] as string | undefined;
  expect(userId).toBeTruthy();
  await expect.poll(() => sent("sign_up").map((e) => [e.properties?.["method"], e.properties?.["$pathname"]])).toEqual([["password", "/signup"]]);
  if (googleOnWire) await expect.poll(() => hit("sign_up")?.get("dt")).toBe("/signup");
  else expect(gaCommands).toContainEqual(["event", "sign_up", { method: "password" }]);

  // The member is known by internal id, to both.
  const distinctId = (e: PhEvent) => e.properties?.["distinct_id"] ?? e["distinct_id"];
  await expect.poll(() => sent("$identify").map(distinctId)).toEqual([userId]);
  expect(gaCommands).toContainEqual(["set", { user_id: userId }]);

  // A session that lapses without a sign-out (PostHog keeps its stored
  // identity): the next visit is not sent under the member's id.
  await expect.poll(() => views().at(-1)).toBe("/check-email");
  const beforeLapse = phEvents.length;
  await page.context().clearCookies();
  await page.goto("/goat");
  await expect.poll(() => phEvents.slice(beforeLapse).filter((e) => e.event === "$pageview").map((e) => [e.properties?.["$pathname"], distinctId(e) === userId])).toEqual([["/goat", false]]);

  // Nothing personal on the wire, to either vendor.
  const wire = JSON.stringify({ phEvents, phRaw, gaCommands, gaHits });
  for (const secret of [NAME, SEARCH_WORD, email, "Tester"]) {
    expect(wire.includes(secret), `"${secret}" was sent to an analytics vendor`).toBe(false);
  }
  expect(phEvents.map((e) => e.event).filter((e) => /^\$(snapshot|autocapture)/.test(String(e))), "no recording, no automatic clicks").toEqual([]);
});
