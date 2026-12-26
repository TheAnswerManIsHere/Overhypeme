/**
 * @purpose The accessibility guard's inventory (Issue #1596, plan PLAN_ACCESSIBILITY.md, increment 1): one scan entry per surface the router or public/ serves — a representative address, the account and data it needs, how to tell its intended surface rendered rather than a loading shell or an access gate, and the open states (menus, dialogs, validation errors) scanned beside it. `coverage.ts` checks it against App.tsx, so a route with no entry here fails the guard.
 * @subsystem public-site
 */
import { expect, type Page } from "@playwright/test";
import { factDetail, json, overhypeDetail, overhypeItem, stubPublicFacts, NO_REACTIONS, PIXEL } from "../helpers/apiStubs";
import { LEGAL_SLUGS } from "../../src/generated/legal/index";
import { stubInviteHeld } from "../helpers/seedInvite";
import { stubCheckoutPurchase, stubStripeJs } from "../helpers/checkoutStubs";
import { stubPricingReads } from "../helpers/pricingStubs";

/** Who the scan is signed in as. `visitor` is signed out. */
export type Account = "visitor" | "free" | "paid" | "admin";

export interface OpenState {
  /** The state's name in the baseline, e.g. `account-menu`. */
  name: string;
  /** Opens the state from the entry's rendered surface, and asserts it is open. */
  open: (page: Page) => Promise<void>;
  /** Scan only this window: it ends on another entry's page, which is scanned there. */
  within?: string;
}

export interface ScanEntry {
  /** Unique; the baseline's `entry` field. */
  id: string;
  /** The App.tsx declaration or public/ page this entry covers, as `coverage.ts` keys it. */
  declaration: string;
  /** Customer surfaces are held to WCAG 2.2 A/AA; admin surfaces to the keyboard rules only (Q2: 1). */
  audience: "customer" | "admin";
  url: string;
  account: Account;
  /**
   * A first visit: no name given and the analytics notice not yet dismissed,
   * so the identity sheet and the notice are part of what is scanned. Every
   * other entry starts with both settled.
   */
  firstVisit?: boolean;
  /** Stubs and storage, before the page is opened. */
  prepare?: (page: Page) => Promise<void>;
  /** Asserts the intended surface rendered. */
  ready: (page: Page) => Promise<void>;
  /** Open states scanned after the default one, each from a fresh load. */
  states?: OpenState[];
}

// ── Shared data ─────────────────────────────────────────────────────────────

const FACT = factDetail({ id: 501, text: "{NAME} counted to infinity. Twice.", hashtags: ["math"], canDrawAiImage: true });
const OTHER = factDetail({ id: 502, text: "{NAME} can slam a revolving door.", hashtags: ["doors"] });
const OVERHYPE_SLUG = "a11y-overhype";
const AI_IMAGE_SLUG = "a11yover1";

async function publicFacts(page: Page): Promise<void> {
  await stubPublicFacts(page, {
    facts: [FACT, OTHER],
    overhypes: { 501: [overhypeItem({ id: 9001, factId: 501, permalinkSlug: OVERHYPE_SLUG })] },
    overhypeDetails: [overhypeDetail({ id: 9001, factId: 501, permalinkSlug: OVERHYPE_SLUG, factText: "David Franklin counted to infinity. Twice." })],
    images: [`/api/overhypes/${OVERHYPE_SLUG}/image`],
  });
}

/**
 * Global search's one read, answered with a match of every type, so the scan
 * covers the grouped results page and the nav box's suggestions as members see them.
 */
async function searchResults(page: Page): Promise<void> {
  await publicFacts(page);
  const group = <T,>(items: T[]) => ({ items, total: items.length, next: null });
  await page.route(/\/api\/search\?/, (r) => json(r, {
    q: "infinity",
    groups: {
      facts: group([FACT, OTHER]),
      creators: group([{ handle: "a11ymaker", displayName: "Ada Maker", avatarUrl: null }]),
      tags: group([{ name: "math", factCount: 1 }]),
      overhypes: group([{ id: 9001, permalinkSlug: OVERHYPE_SLUG, imageUrl: `/api/overhypes/${OVERHYPE_SLUG}/image`, factId: 501, aspectRatio: "square", createdAt: "2026-12-01T00:00:00Z", reactionCounts: NO_REACTIONS, reactionTotal: 0 }]),
      "ai-images": group([]),
    },
  }));
}

/** Everything the AI Image builder and an AI Image's own page read, answered without any AI. */
async function aiImageStubs(page: Page): Promise<void> {
  await page.route(/\/api\/users\/me\/uploads(\?.*)?$/, (r) => json(r, { uploads: [], nextCursor: null }));
  await page.route(/\/api\/ai-images\/[^/]+\/image/, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
  await page.route(/\/api\/users\/me\/ai-images/, (r) => json(r, { images: [], nextCursor: null }));
  await page.route(/\/api\/look-styles$/, (r) => json(r, []));
  await page.route(/\/api\/facts\/501\/picture-options$/, (r) => json(r, {
    gags: [{ gagId: 9, slot: 1, description: "{NAME} counts the last number out loud.", examples: { male: null, female: null, pet: null } }],
    choice: false, credits: 3, nextIsFree: false,
    someoneElse: { available: true, reason: null, message: null, tick: { version: "2026-12-03", person: "I know them personally, I have their permission, and they're 18 or older.", pet: "I have permission from their owner to use this photo." } },
  }));
  await page.route(/\/api\/member-pictures$/, (r) => json(r, { pictures: [], credits: 3 }));
  await page.route(new RegExp(`/api/ai-images/${AI_IMAGE_SLUG}$`), (r) => json(r, {
    slug: AI_IMAGE_SLUG, factId: 501, factText: "David Franklin counted to infinity. Twice.", imageUrl: `/api/ai-images/${AI_IMAGE_SLUG}/image`,
    aspectRatio: "landscape", isPublic: true, ownerName: "Pat", createdAt: "2026-11-27T00:00:00Z", isOwner: false, id: 77, ...NO_REACTIONS,
  }));
  await page.route(/\/api\/share-copy\//, (r) => json(r, {}, 404));
}

async function creatorStubs(page: Page): Promise<void> {
  await page.route(/\/api\/creators\/chuck$/, (r) => json(r, {
    creator: {
      handle: "chuck", displayName: "Chuck Norris", avatarUrl: null, pronouns: "he/him", memberSince: "2026-10-01T00:00:00Z",
      counts: { overhypes: 1, "ai-images": 0, facts: 0 }, reactionsReceived: 3, isYou: false,
    },
  }));
  await page.route(/\/api\/creators\/chuck\/overhypes(\?.*)?$/, (r) => json(r, {
    kind: "overhypes", next: null,
    items: [{ id: 9001, permalinkSlug: OVERHYPE_SLUG, imageUrl: `/api/overhypes/${OVERHYPE_SLUG}/image`, factId: 501, aspectRatio: "landscape", createdAt: "2026-11-01T00:00:00Z", ...NO_REACTIONS }],
  }));
  await page.route((url) => url.pathname === `/api/overhypes/${OVERHYPE_SLUG}/image`, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
}

/** The signed-in account as the server describes it, with `patch` applied — for a state the seeded accounts are not in. */
async function patchUser(page: Page, patch: Record<string, unknown>): Promise<void> {
  await page.route(/\/api\/auth\/user$/, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { user?: Record<string, unknown> | null };
    if (body.user) Object.assign(body.user, patch);
    await route.fulfill({ response: res, json: body });
  });
}

// ── Ready checks and open states ────────────────────────────────────────────

const h1 = (name: RegExp) => async (page: Page) => {
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
};
const heading = (name: RegExp) => async (page: Page) => {
  await expect(page.getByRole("heading", { name }).first()).toBeVisible();
};
const testId = (id: string) => async (page: Page) => {
  await expect(page.getByTestId(id).filter({ visible: true }).first()).toBeVisible();
};
const adminReady = (name: RegExp) => async (page: Page) => {
  await expect(page.getByRole("heading", { name }).first()).toBeVisible();
  await expect(page.getByText(/access denied/i)).toHaveCount(0);
};

/** Submitting a form with a required field empty: the browser refuses it and moves to that field (its own message is not in the page). */
const emptySubmit = (button: RegExp): OpenState => ({
  name: "validation-error",
  open: async (page) => {
    await page.getByRole("button", { name: button }).and(page.locator('[type="submit"]')).first().click();
    await expect(page.locator("input:invalid:focus")).toHaveCount(1);
  },
});

/** The member help panel, which every page offers. */
const helpPanel: OpenState = {
  name: "help-panel",
  open: async (page) => {
    await page.getByTestId("member-help-control").click();
    await expect(page.getByTestId("member-help-panel")).toBeVisible();
  },
};

// ── The entries ─────────────────────────────────────────────────────────────

const customer: ScanEntry[] = [
  {
    // A first visit meets the welcome screen (Issue #1731), not the identity sheet.
    id: "home-first-visit", declaration: "/", audience: "customer", url: "/", account: "visitor", firstVisit: true,
    prepare: publicFacts, ready: testId("welcome-screen"),
  },
  {
    id: "home-member", declaration: "/", audience: "customer", url: "/", account: "free", prepare: publicFacts,
    ready: heading(/counted to infinity/i), states: [helpPanel],
  },
  {
    id: "search", declaration: "/search", audience: "customer", url: "/search?q=infinity", account: "visitor", prepare: searchResults, ready: testId("search-results"),
  },
  { id: "fact", declaration: "/facts/:id/:sub?", audience: "customer", url: "/facts/501", account: "visitor", prepare: publicFacts, ready: h1(/counted to infinity/i) },
  {
    // A builder is for members: signed out, it opens Create account (Issue #1731, version 3).
    id: "overhype-builder", declaration: "/facts/:id/:sub?", audience: "customer", url: "/facts/501/overhype", account: "free", prepare: publicFacts,
    ready: async (page) => {
      await expect(page.getByText("Build your Overhype", { exact: false })).toBeVisible();
      await expect(page.getByRole("button", { name: "Make my Overhype" })).toBeVisible();
    },
  },
  {
    id: "ai-image-builder", declaration: "/facts/:id/:sub?", audience: "customer", url: "/facts/501/ai-image", account: "paid",
    prepare: async (page) => { await publicFacts(page); await aiImageStubs(page); },
    ready: heading(/^overhype me$/i),
  },
  { id: "submit", declaration: "/submit", audience: "customer", url: "/submit", account: "free", ready: h1(/submit a fact/i) },
  { id: "profile", declaration: "/profile", audience: "customer", url: "/profile", account: "free", ready: heading(/^account$/i) },
  {
    id: "onboard", declaration: "/onboard", audience: "customer", url: "/onboard", account: "free",
    prepare: async (page) => {
      await page.route(/\/api\/auth\/onboarding$/, (r) => json(r, {
        completed: false, emailVerified: true, marketingDefault: false, lists: [{ topic: "fact_of_the_day", checked: false }, { topic: "product_news", checked: false }], listWordingVersion: "2026-10-01",
        accountPronouns: null, displayName: null, providerFirstName: null, draft: null, dateOfBirth: null,
      }));
      await page.route(/\/api\/users\/me\/onboarding\/draft$/, (r) => json(r, { ok: true }));
    },
    ready: h1(/one quick set-up/i),
  },
  {
    id: "check-email", declaration: "/check-email", audience: "customer", url: "/check-email", account: "free",
    prepare: async (page) => {
      await patchUser(page, { eligibility: "unverified" });
      // The page asks every three seconds whether the address was verified elsewhere. The real account's is, and
      // that answer swaps the page for "You're verified" under a slow walk. A read that fails changes nothing.
      await page.route(/\/api\/auth\/email-status$/, (r) => r.fulfill({ status: 503 }));
      await page.route(/\/api\/auth\/resend-verification$/, (r) => json(r, { success: true }));
    },
    ready: h1(/check your email/i),
  },
  {
    id: "account-deletion", declaration: "/account/deletion", audience: "customer", url: "/account/deletion", account: "free",
    prepare: async (page) => {
      await page.route(/\/api\/users\/me\/deletion$/, (r) => json(r, { pending: true, cancellable: true, purgeAfter: "2026-12-31T00:00:00Z", requestedAt: "2026-12-01T00:00:00Z" }));
    },
    ready: h1(/scheduled for deletion/i),
  },
  { id: "account-suspended", declaration: "/account/suspended", audience: "customer", url: "/account/suspended", account: "visitor", ready: h1(/suspended/i) },
  { id: "account-adults-only", declaration: "/account/adults-only", audience: "customer", url: "/account/adults-only", account: "visitor", ready: h1(/for adults/i) },
  { id: "account-terms", declaration: "/account/terms", audience: "customer", url: "/account/terms", account: "visitor", ready: h1(/our terms/i) },
  // The Facts page's tabs (Issue #1616). The id is the Top Facts page's, which G.O.A.T replaced, so its baselined findings carry over.
  { id: "top-facts", declaration: "pattern:/^\\/(?:hot|goat|fresh|discover)\\/?$/", audience: "customer", url: "/goat", account: "visitor", prepare: publicFacts, ready: heading(/counted to infinity/i) },
  { id: "library", declaration: "/library", audience: "customer", url: "/library", account: "free", ready: heading(/your library/i) },
  { id: "activity", declaration: "/activity", audience: "customer", url: "/activity", account: "free", ready: heading(/activity feed/i) },
  {
    id: "overhype", declaration: "/o/:slug", audience: "customer", url: `/o/${OVERHYPE_SLUG}`, account: "visitor", prepare: publicFacts,
    ready: async (page) => { await expect(page.locator(`img[src*="/api/overhypes/${OVERHYPE_SLUG}/image"]`).first()).toBeVisible(); },
  },
  {
    id: "ai-image", declaration: "/i/:slug", audience: "customer", url: `/i/${AI_IMAGE_SLUG}`, account: "visitor",
    prepare: async (page) => { await publicFacts(page); await aiImageStubs(page); },
    ready: async (page) => { await expect(page.locator(`img[src*="/api/ai-images/${AI_IMAGE_SLUG}/image"]`).first()).toBeVisible(); },
  },
  {
    id: "creator", declaration: "pattern:/^\\/@(?<handle>[A-Za-z0-9_.]{1,20})\\/?$/", audience: "customer", url: "/@chuck", account: "visitor",
    prepare: creatorStubs, ready: testId("creator-name"),
  },
  { id: "pricing", declaration: "/pricing", audience: "customer", url: "/pricing", account: "visitor", ready: h1(/keep overhyping/i) },
  {
    // The checkout page with its form open (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2). Stripe's own form is drawn in
    // Stripe's iframe and audited by Stripe; the scan covers our page around it, with a stand-in in its place.
    id: "checkout", declaration: "/checkout", audience: "customer", url: "/checkout?price=price_y&attempt=11111111-2222-4333-8444-555555555555", account: "free",
    prepare: async (page) => { await stubPricingReads(page, 0); await stubStripeJs(page); await stubCheckoutPurchase(page); },
    ready: testId("stripe-stub-form"),
    states: [{
      // The celebration over the page a purchase ends on (docs/plans/PLAN_PURCHASE_CELEBRATION.md), for one this browser started.
      name: "celebration", within: '[data-testid="purchase-celebration"]',
      open: async (page) => {
        await page.getByTestId("checkout-back").click();
        await page.getByTestId("pricing-join").click();
        await page.getByTestId("stripe-stub-pay").click();
        await expect(page.getByRole("dialog", { name: "Purchase complete" })).toBeVisible();
        // A finger on the picture holds it open for as long as the checks take.
        await page.mouse.move(640, 520);
        await page.mouse.down();
      },
    }],
  },
  {
    id: "login", declaration: "/login", audience: "customer", url: "/login", account: "visitor", ready: h1(/sign in/i),
    states: [{
      name: "validation-error",
      open: async (page) => {
        await page.getByPlaceholder("your@email.com").fill("nobody@example.test");
        await page.getByPlaceholder("Enter your password").fill("not-the-password");
        await page.getByRole("button", { name: /sign in/i }).and(page.locator('[type="submit"]')).click();
        await expect(page.getByRole("alert").or(page.getByText(/invalid|incorrect|didn't match/i)).first()).toBeVisible();
      },
    }],
  },
  {
    // A visitor with no followed invite sees the invite panel (#1816); the
    // validation-error state is the invited form, the invite answered first.
    id: "signup", declaration: "/signup", audience: "customer", url: "/signup", account: "visitor",
    ready: async (page) => { await h1(/create account/i)(page); await expect(page.getByTestId("invite-only-panel")).toBeVisible(); },
    states: [{
      name: "validation-error",
      open: async (page) => {
        await stubInviteHeld(page);
        await page.reload();
        await expect(page.getByPlaceholder("your@email.com")).toBeVisible();
        await emptySubmit(/create account/i).open(page);
      },
    }],
  },
  {
    id: "sign-in-connect", declaration: "/sign-in/connect", audience: "customer", url: "/sign-in/connect", account: "visitor",
    prepare: async (page) => {
      await page.route(/\/api\/auth\/pending-identity$/, (r) => json(r, { provider: "google", email: "pat@example.test", expiresAt: "2099-01-01T00:00:00Z", signedIn: null }));
    },
    ready: async (page) => { await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); await expect(page.getByText(/expired/i)).toHaveCount(0); },
  },
  { id: "forgot-password", declaration: "/forgot-password", audience: "customer", url: "/forgot-password", account: "visitor", ready: h1(/forgot password/i) },
  { id: "support", declaration: "/support", audience: "customer", url: "/support", account: "visitor", ready: h1(/contact support/i), states: [helpPanel] },
  { id: "report", declaration: "/report", audience: "customer", url: "/report", account: "visitor", ready: h1(/report something/i) },
  {
    // The form a removal email's link opens; without a link's token the page only says it names no removal.
    id: "counter-notice", declaration: "/copyright/counter-notice", audience: "customer", url: "/copyright/counter-notice#t=a11y-scan-token", account: "visitor",
    prepare: async (page) => {
      await page.route("**/api/copyright/counter-notice/lookup", (r) => json(r, { reference: "CN-A11Y", kind: "overhype", removedOn: "2026-12-01", what: "An Overhype", work: "A photo", open: true }));
    },
    ready: testId("counter-submit"),
  },
  {
    id: "support-access-allow", declaration: "public/support-access.html", audience: "customer", url: "/support-access/allow#t=a11y-scan-token", account: "visitor",
    prepare: async (page) => { await page.route(/\/api\/support-access\/allow$/, (r) => json(r, { state: "pending", adminName: "Sam", requestExpiresAt: "2099-01-01T00:00:00Z" })); },
    ready: async (page) => { await expect(page.locator("#allow")).toBeVisible(); },
  },
  {
    id: "support-access-stop", declaration: "public/support-access.html", audience: "customer", url: "/support-access/stop#t=a11y-scan-token", account: "visitor",
    prepare: async (page) => { await page.route(/\/api\/support-access\/stop$/, (r) => json(r, { state: "active", accessExpiresAt: "2099-01-01T00:00:00Z" })); },
    ready: async (page) => { await expect(page.locator("#stop-now")).toBeVisible(); },
  },
  {
    id: "reset-password", declaration: "/reset-password", audience: "customer", url: "/reset-password?token=a11y-scan-token", account: "visitor",
    ready: h1(/reset password/i),
  },
  {
    id: "verify-email", declaration: "/verify-email", audience: "customer", url: "/verify-email?token=a11y-scan-token", account: "visitor",
    prepare: async (page) => { await page.route(/\/api\/auth\/verify-email\?/, (r) => json(r, { success: true, status: "already_verified", message: "Email already verified." })); },
    ready: async (page) => { await expect(page.getByText("Your email is already verified.")).toBeVisible(); },
  },
  {
    id: "invite", declaration: "/invite", audience: "customer", url: "/invite#t=a11y-scan-token", account: "visitor",
    prepare: async (page) => { await page.route(/\/api\/invite\/open$/, (r) => json(r, { state: "valid" })); },
    ready: async (page) => { await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); await expect(page.getByText(/couldn't find this invite/i)).toHaveCount(0); },
  },
  { id: "help-page", declaration: "/help/:page", audience: "customer", url: "/help/getting-started", account: "visitor", ready: async (page) => { await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible(); await expect(page.getByText(/404/)).toHaveCount(0); } },
  { id: "help", declaration: "/help", audience: "customer", url: "/help", account: "visitor", ready: h1(/^help$/i) },
  ...LEGAL_SLUGS.map((slug): ScanEntry => ({
    id: `legal-${slug}`, declaration: `/${slug}`, audience: "customer", url: `/${slug}`, account: "visitor",
    ready: async (page) => { await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible(); await expect(page.getByText(/404/)).toHaveCount(0); },
  })),
  { id: "not-found", declaration: "fallback", audience: "customer", url: "/this-page-does-not-exist", account: "visitor", ready: heading(/page not found/i) },
  {
    id: "unsubscribe", declaration: "public/unsubscribe.html", audience: "customer", url: "/unsubscribe#t=" + "T".repeat(32) + "&topic=fact_of_the_day", account: "visitor",
    prepare: async (page) => {
      await page.route(/\/api\/email\/unsubscribe$/, (r) => r.fulfill({ status: 200, json: { choices: { fact_of_the_day: false, product_news: true }, address: "member@example.test" } }));
    },
    ready: async (page) => { await expect(page.locator("#done-title")).toBeVisible(); },
  },
  {
    id: "stop-invites", declaration: "public/stop-invites.html", audience: "customer", url: "/stop-invites#t=" + "T".repeat(32), account: "visitor",
    prepare: async (page) => {
      await page.route(/\/api\/email\/unsubscribe\/invites$/, (r) => r.fulfill({ status: 200, json: { address: "member@example.test", blocked: true } }));
    },
    ready: async (page) => { await expect(page.locator("#done-title")).toBeVisible(); },
  },
  { id: "unavailable", declaration: "public/unavailable.html", audience: "customer", url: "/unavailable.html", account: "visitor", ready: h1(/isn't available/i) },
];

const ADMIN: Array<[string, string, string, RegExp]> = [
  ["admin-facts", "/admin/facts", "/admin/facts", /facts management/i],
  ["admin-users", "/admin/users", "/admin/users", /^users$/i],
  ["admin-invites", "/admin/invites", "/admin/invites", /^invites$/i],
  ["admin-billing", "/admin/billing", "/admin/billing", /^billing$/i],
  ["admin-refunds-disputes", "/admin/refunds-disputes", "/admin/refunds-disputes", /refunds & disputes/i],
  ["admin-moderation", "/admin/moderation", "/admin/moderation", /^moderation$/i],
  ["admin-reports", "/admin/reports", "/admin/reports", /^reports$/i],
  ["admin-safety", "/admin/safety", "/admin/safety", /^safety$/i],
  ["admin-eval-judge", "/admin/eval/judge/:setId", "/admin/eval/judge/1", /blind judging/i],
  ["admin-eval-results", "/admin/eval/results", "/admin/eval/results", /comparison results/i],
  ["admin-eval", "/admin/eval", "/admin/eval", /^eval$/i],
  ["admin-trace", "/admin/trace", "/admin/trace", /trace an image/i],
  ["admin-ai", "/admin/ai", "/admin/ai", /ai settings/i],
  ["admin-features", "/admin/features", "/admin/features", /^features$/i],
  ["admin-email-queue", "/admin/email-queue", "/admin/email-queue", /email queue/i],
  ["admin-queue-health", "/admin/queue-health", "/admin/queue-health", /queue health/i],
  ["admin-operations", "/admin/operations", "/admin/operations", /^operations$/i],
  ["admin-costs", "/admin/costs", "/admin/costs", /^costs$/i],
  ["admin-help-chapter", "/admin/help/:chapter", "/admin/help/11-admin-console", /admin console/i],
  ["admin-help", "/admin/help", "/admin/help", /the overhype\.me manual/i],
  ["admin-dashboard", "/admin", "/admin", /^dashboard$/i],
];

const admin: ScanEntry[] = ADMIN.map(([id, declaration, url, name]) => ({
  id, declaration, audience: "admin", url, account: "admin", ready: adminReady(name),
}));

export const INVENTORY: ScanEntry[] = [...customer, ...admin];

/**
 * Router declarations that only send the visitor on to a page another entry
 * opens, by that entry's id. Checking the page again under its old address
 * proves nothing more, so each needs only to arrive (`a11yGuard.spec.ts`).
 */
export const REDIRECTS: Array<{ declaration: string; from: string; to: string }> = [
  { declaration: "pattern:/^\\/(?:top-facts|hall-of-fame)\\/?$/", from: "/hall-of-fame", to: "top-facts" },
  { declaration: "/admin/comments", from: "/admin/comments", to: "admin-moderation" },
  { declaration: "/admin/reviews", from: "/admin/reviews", to: "admin-moderation" },
  { declaration: "/admin/config", from: "/admin/config", to: "admin-billing" },
  // The Reels page's old address (#2235): with no fact named it leads to Facts.
  { declaration: "/admin/reels", from: "/admin/reels", to: "admin-facts" },
];
