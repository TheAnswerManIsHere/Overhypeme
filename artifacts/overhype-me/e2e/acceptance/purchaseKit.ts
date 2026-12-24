/**
 * What the upgrade-return acceptance tests share (docs/plans/PLAN_UPGRADE_RETURN.md,
 * Issue #1566, W17). LOCKED with them: .agents/acceptance/upgrade-return.json lists it.
 *
 * The stack is the acceptance launcher's serve mode with `--purchase-controls`
 * (the `acceptance-purchase` job): the real server, with a fake Stripe account
 * that takes payments. Only the card form is a stand-in. Pressing Pay pays the
 * session this browser opened, so the member's account really changes; the
 * events Stripe would send reach the real webhook at once, or when a test says.
 * Every test has members of its own, prepared as set-up leaves one.
 */
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { expect } from "./fixture";
import { stubStripeJs } from "../helpers/checkoutStubs";
import { clickFinishSetUp } from "../helpers/finishSetUp";
import { dismissedNoticesState } from "../helpers/dismissedNotices";
import { confirmPhoto } from "../helpers/photoConfirmation";
import { capturedEmails } from "../helpers/mailSink";
import { TEST_ACCOUNT_PASSWORD } from "../helpers/testAccounts";
import { passingTurnstile } from "../helpers/turnstile";

export const PHOTO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../api-server/scripts/fixtures/ai-baseline/photo.jpg");
/** Shorter than a test's own limit, so something unbuilt fails inside its obligation step. */
export const SOON = { timeout: 15_000 };
/** Live facts with something to draw, from the committed fixture. */
export const FACT = 44;
export const OTHER_FACT = 39;

export const BASE = process.env["E2E_BASE_URL"] ?? "http://localhost:5181";
const CONTROL = process.env["E2E_PURCHASE_CONTROL_URL"] ?? "http://127.0.0.1:9091";

function controlDir(): string {
  const dir = process.env["E2E_PURCHASE_CONTROL_DIR"];
  if (!dir) throw new Error("E2E_PURCHASE_CONTROL_DIR is not set: these specs need the acceptance server started with --purchase-controls (the acceptance shard in build.yml).");
  return dir;
}

/** One statement on the stack's own database, refused unless it is marked as a test one. */
export function sql(statement: string, vars: Record<string, string> = {}): string {
  const url = fs.readFileSync(path.join(controlDir(), "database-url"), "utf8").trim();
  return execFileSync("psql", [url, "-qAt", "-v", "ON_ERROR_STOP=1", ...Object.entries(vars).flatMap(([k, v]) => ["-v", `${k}=${v}`])], {
    encoding: "utf8",
    input: `SELECT 1 / (current_setting('overhype.test_database', true) = 'yes')::int \\g /dev/null\n${statement}`,
  }).trim();
}

// ── Stripe ───────────────────────────────────────────────────────────

async function control(method: "GET" | "POST", route: string, sessionId: string): Promise<Record<string, unknown>> {
  const res = method === "GET"
    ? await fetch(`${CONTROL}${route}?id=${encodeURIComponent(sessionId)}`)
    : await fetch(`${CONTROL}${route}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId }) });
  const body = (await res.json()) as Record<string, unknown>;
  expect(res.ok, `${route} for ${sessionId}: ${JSON.stringify(body)}`).toBe(true);
  return body;
}

/** Stripe tells the server about a payment whose news was held. */
export const deliver = (sessionId: string) => control("POST", "/deliver", sessionId);
/** An unpaid checkout times out. */
export const expire = (sessionId: string) => control("POST", "/expire", sessionId);
/** The buyer chose this many packs in Stripe's form. */
export const choosePacks = async (sessionId: string, quantity: number): Promise<void> => {
  const res = await fetch(`${CONTROL}/quantity`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId, quantity }) });
  expect(res.ok, `quantity ${quantity} for ${sessionId}`).toBe(true);
};
/** The buyer submitted a payment their bank has not settled. */
export const leaveUnsettled = (sessionId: string) => control("POST", "/processing", sessionId);
/** The membership this checkout bought ends now, and the server hears of it. */
export const endMembership = (sessionId: string) => control("POST", "/cancel", sessionId);
/** Every amount Stripe has charged the buyer of this checkout, in cents. */
export const chargesOf = async (sessionId: string): Promise<number[]> => ((await control("GET", "/charges", sessionId)) as { amounts: number[] }).amounts;
/** The buyer pays, without this browser's checkout page hearing of it (a bank's own page took over). */
export const payAtTheBank = async (sessionId: string): Promise<void> => {
  await control("POST", "/pay", sessionId);
  await deliver(sessionId);
};
/** The address the server gave Stripe to send the buyer back to. */
export async function returnUrlOf(sessionId: string): Promise<URL> {
  const { params } = (await control("GET", "/session", sessionId)) as { params: { return_url?: string } | null };
  expect(params?.return_url, "the session was opened with a return address").toBeTruthy();
  return new URL(params!.return_url!);
}

/** One person's browser. */
export class Person {
  /** The checkout session each of their pages last opened. */
  session = "";
  /** Each page's latest checkout, being answered. */
  private readonly opening = new Map<Page, Promise<void>>();
  /** Every session opened in this browser, in order. */
  readonly sessions: string[] = [];
  /** False: a payment's news waits for `deliver`. */
  tellServerAtOnce = true;
  /** Every address this browser asked a server for, its pages' own included. */
  readonly asked: string[] = [];

  constructor(readonly context: BrowserContext, readonly page: Page, readonly email: string) {}

  async wire(): Promise<void> {
    await stubStripeJs(this.context);
    this.context.on("request", (r) => this.asked.push(r.url()));
    this.context.on("request", (r) => {
      if (r.method() !== "POST" || !/\/api\/stripe\/(credit-pack\/)?checkout$/.test(new URL(r.url()).pathname)) return;
      this.opening.set(r.frame().page(), r.response().then((answer) => answer?.json()).then((b?: { sessionId?: string; state?: string }) => {
        if (b?.state !== "open" || !b.sessionId) return;
        this.session = b.sessionId;
        if (!this.sessions.includes(b.sessionId)) this.sessions.push(b.sessionId);
      }).catch(() => undefined));
    });
    await this.context.exposeBinding("__checkoutStubPaid", async ({ page }) => {
      await control("POST", "/pay", await this.checkout(page));
      if (this.tellServerAtOnce) await deliver(this.session);
    });
  }

  /** The session of the checkout open on that page: its card form can be on screen before the answer has been read here. */
  async checkout(page = this.page): Promise<string> {
    await this.opening.get(page);
    return this.session;
  }

  /** Another tab of the same browser. */
  async tab(): Promise<Page> {
    const page = await this.context.newPage();
    page.setDefaultTimeout(SOON.timeout);
    await closeCelebrations(page);
    await passingTurnstile(page);
    return page;
  }
}

/** The celebration a purchase may end in, over the page the buyer returned to (docs/plans/PLAN_PURCHASE_CELEBRATION.md). */
export const celebration = (page: Page): Locator => page.getByRole("dialog", { name: "Purchase complete" });
/**
 * As a person would, close a celebration that is in the way of what they do next. With none up, this does nothing.
 * It is the still one, as on a device without WebGL: with no graphics hardware, a full one takes the processor from every page
 * beside it. The celebration's own tests see it in full: their page carries their kit (`purchaseCelebrationKit.ts`).
 */
export async function closeCelebrations(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, type: string, ...rest: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return /webgl/.test(type) && !("__celebrationKit" in window) ? null : real.call(this, type, ...rest);
    } as typeof HTMLCanvasElement.prototype.getContext;
    // Every dialog has a number, its page's own, from the moment it is in the page, and a press inside one says whether it closed that one. A
    // working Close takes it away during the press. One that ends by itself fades for longer than this waits (a turn of the
    // page, however slow the machine), so its ending is never taken for the press's doing.
    const known = new WeakMap<Element, string>();
    let count = 0;
    new MutationObserver(() => {
      for (const d of document.querySelectorAll('dialog, [role~="dialog" i]')) if (!known.has(d)) { known.set(d, `${performance.timeOrigin}-${++count}`); d.setAttribute("data-dialog-number", known.get(d)!); }
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["role"] });
    window.addEventListener("click", (e) => {
      // A press, not a click a script makes, as another dialog may to close itself.
      const up = e.isTrusted && e.target instanceof Element ? e.target.closest("[data-dialog-number]") : null;
      if (up) Object.assign(window, { __pressed: new Promise((tell) => { setTimeout(() => tell({ number: known.get(up), closed: !up.isConnected })); }) });
    }, true);
  });
  // This is done in two ways only: a press closed a celebration, or none is up three seconds after one was reached for, as when
  // it ends by itself just then. The one that is up then must be closed by a press, and no other can stand in for it.
  const close = async (dialog: Locator): Promise<void> => {
    const press = () => dialog.getByRole("button", { name: "Close" }).click(SOON).then(() => null, (why: unknown) => ({ why }));
    // What the last press did, and the dialogs up, as of one moment: read one after the other, a celebration could go in between.
    // With each, all that Playwright knows a dialog by: a window beneath can hide one from screen readers, and so from
    // Playwright, that is still on the screen.
    const lookOnce = () => page.evaluate(async () => {
      const up = [...document.querySelectorAll("[data-dialog-number]")].filter((d) => d.checkVisibility({ visibilityProperty: true })).map((d) => {
        const by = (d.getAttribute("aria-labelledby") ?? "").split(/\s+/).flatMap((id) => { const e = document.getElementById(id); return e ? [e.outerHTML, e.textContent] : []; });
        // All that its name can be made of, in any order: with neither word in it, it is another kind of dialog, and may come and go.
        const name = [d.getAttribute("aria-label"), d.getAttribute("title"), ...by].join(" ").replace(/[\u00ad\u200b]/g, "");
        return { number: d.getAttribute("data-dialog-number"), might: /purchase/i.test(name) && /complete/i.test(name), known: [d.getAttribute("role"), name, !!d.closest('[aria-hidden="true" i]')].join("|") };
      });
      return { up, pressed: await (window as unknown as { __pressed?: Promise<{ number: string; closed: boolean }> }).__pressed };
    });
    // A page that is left as it is asked says so, and the one after it is asked: what was up on the first is not up on that.
    const look = () => lookOnce().catch((why: unknown) => { if (/context was destroyed/.test(String(why))) return lookOnce(); throw why; });
    const nothing = () => new Error("The purchase celebration's Close was pressed and did not close it");
    // Playwright finds the celebration and reads its number in one go, so nothing can take its place in between.
    const numberUp = async (): Promise<string | null | undefined> => {
      for (;;) {
        try { return await dialog.getAttribute("data-dialog-number", { timeout: 1_000 }); } catch { /* none in that time, unless it is seen here */ }
        if (!(await dialog.isVisible())) return undefined;
      }
    };
    // Asked for and not waited for: the page answers in order, and on a slow machine each answer waited for costs a frame.
    const forgotten = page.evaluate(() => { delete (window as unknown as { __pressed?: unknown }).__pressed; });
    forgotten.catch(() => { /* the page has closed, which the next step says */ });
    // One press at a time, with as long as any other to get ready (Issue #2259), and not started again while it may yet land.
    let landed: "no" | "done" | "refused" = "no", pressing = press();
    const again = () => { landed = "no"; pressing = press(); };
    let up: string | null | undefined;
    for (;;) {
      await Promise.race([pressing.then((why) => { landed = why ? "refused" : "done"; }), page.waitForTimeout(3_000)]);
      const before = await look();
      if (before.pressed && !before.pressed.closed) throw nothing();
      // Only this press, which is on a celebration's Close, shows that one closed: what else was pressed may have been another dialog's.
      if (before.pressed && (landed as string) === "done") return;
      up = await numberUp();
      if (up === null) throw new Error("A purchase celebration is up that has no number");
      // Whichever it is, every celebration that was up still is, just as it was, or was closed: or one beneath could stand in for it.
      const now = await look();
      if (before.up.some((was) => was.might && !now.up.some((d) => d.number === was.number && d.known === was.known) && !(now.pressed?.closed && now.pressed.number === was.number))) throw new Error("A purchase celebration was up and went by itself, or was hidden from Playwright, and its Close was never seen to work");
      if (up === undefined) return;
      if (before.up.some((d) => d.number === up)) break;
      // It has come since, and has a turn of its own.
      if ((landed as string) !== "no") again();
    }
    for (;; again()) {
      const refused = await pressing, it = (await look()).pressed;
      if (it?.closed && it.number === up) return;
      if (it && !it.closed) throw nothing();
      if (refused) throw refused.why;
      if (!it) throw nothing();
      // It closed one that was up before this one, which has yet to be closed.
    }
  };
  // Playwright can call this for a press left over from one that ended by itself, and so still be in it when the test is over.
  // Nothing was in the way of a test that has ended, or on a page that is closed.
  await page.addLocatorHandler(celebration(page), (dialog) => close(dialog).catch((why: unknown) => { if (!/Test ended|has been closed/.test(String(why))) throw why; }));
}
/** For a test about the celebration itself: leave it up. */
export const keepCelebrations = (page: Page): Promise<void> => page.removeLocatorHandler(celebration(page));

/** A browser nobody has used. */
export async function newBrowser(browser: Browser, email = ""): Promise<Person> {
  // A visitor who has given their name, so no page opens on the question; an account's own name replaces it at sign-in.
  const seen = dismissedNoticesState(BASE);
  const localStorage = [
    ...seen.origins.flatMap((o) => o.localStorage as Array<{ name: string; value: string }>),
    { name: "fact_db_name", value: "Casey Tester" }, { name: "fact_db_pronouns", value: "they/them" }, { name: "fact_db_name_explicit", value: "1" }];
  const context = await browser.newContext({ baseURL: BASE, storageState: { cookies: [], origins: [{ origin: new URL(BASE).origin, localStorage }] } });
  const page = await context.newPage();
  page.setDefaultTimeout(SOON.timeout);
  await closeCelebrations(page);
  await passingTurnstile(page);
  const person = new Person(context, page, email);
  await person.wire();
  return person;
}

// ── People ───────────────────────────────────────────────────────────

let made = 0;
export const address = (label: string): string => `return-${label}-${Date.now()}-${process.pid}-${made += 1}@example.test`;

export interface MemberOptions {
  legendary?: boolean;
  /** Hypium to start with. */
  hypium?: number;
  /** Not one of the testers who may buy while Stripe is in test mode. */
  mayNotBuy?: boolean;
  name?: string;
}

/** An account as set-up leaves it, copied from a seeded one. Its free Overhype is used, so members-only looks are locked. */
export function account(label: string, opts: MemberOptions = {}): string {
  const email = address(label);
  const hash = (s: string) => createHash("sha256").update(s).digest("hex");
  sql(`
    WITH seeded AS (SELECT * FROM users WHERE email = 'e2e-free@example.test'),
    account AS (
      INSERT INTO users (email, handle, password_hash, display_name, first_name, last_name, pronouns, email_verified_at, onboarding_completed_at, date_of_birth, is_active, may_test_purchase)
      SELECT :'email', :'handle', password_hash, :'name', 'Casey', 'Tester', 'they/them', now(), now(), '1990-01-01', true, :'buys'::boolean FROM seeded RETURNING id),
    accepted AS (
      INSERT INTO legal_acceptances (user_id, document, version) SELECT account.id, l.document, l.version FROM account, legal_acceptances l, seeded
       WHERE l.user_id = seeded.id AND l.upload_object_path IS NULL RETURNING 1),
    invited AS (
      INSERT INTO seed_invites (token_hash, status, sent_at, joined_at, joined_user_id, expires_at, block_token)
      SELECT :'invite', 'joined', now(), now(), id, now() + interval '30 days', :'block' FROM account RETURNING 1)
    SELECT id FROM account;`,
  { email, handle: `c${randomUUID().replace(/-/g, "").slice(0, 15)}`, name: opts.name ?? "Casey Tester", buys: String(!opts.mayNotBuy), invite: hash(randomUUID()), block: randomUUID().replace(/-/g, "") });
  // The free Overhype every account is given, already used.
  sql(`INSERT INTO credit_ledger (user_id, kind, credits, ref, lot_id, note, actor_label)
       SELECT l.user_id, 'admin_debit', -1, 'acceptance:' || gen_random_uuid(), l.id, 'acceptance', 'acceptance'
         FROM credit_ledger l JOIN users u ON u.id = l.user_id WHERE u.email = :'email' AND l.kind = 'free_grant';`, { email });
  if (opts.legendary) {
    sql(`INSERT INTO membership_entitlements (user_id, source_type, lifecycle_status, granted_by_admin_label, grant_reason, source_state_as_of)
           SELECT id, 'admin_grant', 'active', 'acceptance', 'acceptance', 1 FROM users WHERE email = :'email';
         UPDATE users SET membership_tier = 'legendary', legendary_since = now() - interval '1 day' WHERE email = :'email';`, { email });
  }
  if (opts.hypium) giveHypium(email, opts.hypium);
  return email;
}

export function giveHypium(email: string, credits: number): void {
  sql("INSERT INTO credit_ledger (user_id, kind, credits, ref) SELECT id, 'pack_grant', :credits, 'acceptance:' || gen_random_uuid() FROM users WHERE email = :'email';", { email, credits: String(credits) });
}

/** What the server's own books say this member has. */
export const hypiumOf = (email: string): number =>
  Number(sql("SELECT COALESCE(SUM(credits), 0) FROM credit_ledger c JOIN users u ON u.id = c.user_id WHERE u.email = :'email';", { email }));
/** How many Overhypes the server has started for this member. */
export const overhypesOf = (email: string): number =>
  Number(sql("SELECT count(*) FROM image_prompt_attempts p JOIN users u ON u.id = p.user_id WHERE u.email = :'email' AND p.member_request_id IS NOT NULL;", { email }));
export const memesOf = (email: string): number =>
  Number(sql("SELECT count(*) FROM memes m JOIN users u ON u.id = m.created_by_id WHERE u.email = :'email';", { email }));

/** Signs in on whichever side of the sign-in page is open, as a person does, and waits to have left it. */
export async function signInHere(page: Page, email: string, password = TEST_ACCOUNT_PASSWORD): Promise<void> {
  const signIn = page.getByRole("tab", { name: /sign in/i });
  await expect(signIn).toBeVisible();
  await signIn.click();
  await page.getByPlaceholder("your@email.com").fill(email);
  await page.getByPlaceholder("Enter your password").fill(password);
  await page.locator('[type="submit"]').click();
  await page.waitForURL((u) => !["/login", "/signup"].includes(u.pathname));
}

/** Creates an account on the sign-in page's other side, in a browser that has followed an invite, up to "Check your email". */
export async function createAccountHere(page: Page, email: string): Promise<void> {
  await page.getByRole("tab", { name: /create account/i }).click();
  await page.getByPlaceholder("First").fill("Casey");
  await page.getByPlaceholder("Last").fill("Tester");
  await page.getByPlaceholder(/How facts will address you/).fill("Casey Tester");
  await page.getByPlaceholder("your@email.com").fill(email);
  await page.locator('input[type="password"]').first().fill(TEST_ACCOUNT_PASSWORD);
  await page.locator('[type="submit"]').click();
  await expect(page.getByRole("heading", { name: /check your email/i })).toBeVisible(SOON);
}

/** The account may buy while Stripe is in test mode. */
export const mayBuy = (email: string): string => sql("UPDATE users SET may_test_purchase = true WHERE email = :'email';", { email });

/** Fills set-up in and finishes it, which leads to the photo step. */
export async function setUp(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: /one quick set-up/i })).toBeVisible(SOON);
  const name = page.getByRole("textbox", { name: "Your name" });
  if (!(await name.inputValue())) await name.fill("Casey Tester");
  await page.getByRole("button", { name: "they/them" }).click();
  await page.getByLabel("Month", { exact: true }).fill("6");
  await page.getByLabel("Day", { exact: true }).fill("15");
  await page.getByLabel("Year", { exact: true }).fill("1990");
  await page.getByTestId("onboard-legal-agree").check();
  await clickFinishSetUp(page);
  await expect(page.getByRole("heading", { name: /add a real photo of you/i })).toBeVisible(SOON);
}

/** The newest address to `linkPath` emailed to them since then, exactly as emailed: everything after the token too. */
export async function emailedAddress(to: string, linkPath: string, since: Date): Promise<string> {
  const newest = () => capturedEmails(to).filter((m) => new Date(m.capturedAt) >= since)
    .map((m) => m.text.split(/\s+/).find((word) => { try { return new URL(word).pathname === linkPath; } catch { return false; } }))
    .filter((a): a is string => !!a).pop();
  await expect.poll(newest, { message: `an email to ${to} with a ${linkPath} address`, timeout: 45_000, intervals: [1_000] }).toBeTruthy();
  return newest()!;
}

/** A signed-in member in a browser of their own. */
export async function member(browser: Browser, label: string, opts: MemberOptions = {}): Promise<Person> {
  const person = await newBrowser(browser, account(label, opts));
  await person.page.goto("/login");
  await signInHere(person.page, person.email);
  return person;
}

// ── Buying ───────────────────────────────────────────────────────────

export type Purchase = "monthly" | "annual" | "pack";

/** On Pricing, press the button that buys it. */
export async function choose(page: Page, what: Purchase): Promise<void> {
  await expect(page.getByTestId("pricing-page")).toBeVisible();
  if (what === "annual") await page.getByTestId("pricing-interval-year").click();
  await page.getByTestId(what === "pack" ? "credit-pack-buy" : "pricing-join").click();
}

/** On checkout, wait for the card form. */
export async function cardForm(page: Page): Promise<void> {
  await expect(page.getByTestId("stripe-stub-form")).toBeVisible(SOON);
}

/** On checkout, pay by card. */
export async function pay(page: Page): Promise<void> {
  await cardForm(page);
  await page.getByTestId("stripe-stub-pay").click();
}

/** From Pricing to paid. */
export async function buy(page: Page, what: Purchase): Promise<void> {
  await choose(page, what);
  await pay(page);
}

/** What the page says once the purchase is through. */
export const BOUGHT: Record<Purchase, RegExp> = {
  monthly: /you're legendary/i,
  annual: /you're legendary/i,
  pack: /10 Hy added/i,
};
/** The page tells the member `words`, in a notice they can see: one only a screen reader is given (a pixel wide) is not enough. */
export async function tells(page: Page, words: RegExp): Promise<void> {
  const notices = page.getByRole("status").or(page.getByRole("region", { name: /notifications/i }).getByRole("listitem")).filter({ hasText: words });
  await expect.poll(async () => {
    const widths = await notices.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
    return widths.some((w) => w > 40);
  }, { message: `the page says ${words}`, ...SOON }).toBe(true);
}

/** Back at `address`, exactly, and told what was bought. */
export async function backAt(page: Page, address: string, what?: Purchase): Promise<void> {
  await expect.poll(() => { const u = new URL(page.url()); return u.pathname + u.search; }, { message: "back on the page they left", ...SOON }).toBe(address);
  if (what) await tells(page, BOUGHT[what]);
}

/** Press a locked control: it reads as unavailable, and a tap on it opens its offer. */
export async function pressLocked(target: Locator): Promise<void> {
  await expect(target).toHaveAttribute("aria-disabled", "true");
  await target.scrollIntoViewIfNeeded();
  await target.click({ force: true });
}

/** Press Go Legendary in the offer that is open. */
export async function takeOffer(page: Page): Promise<void> {
  await page.getByTestId("unified-upgrade-cta").click();
  await expect(page.getByTestId("pricing-page")).toBeVisible();
}

/** Leave by the browser's Back, having bought nothing. */
export async function goBack(page: Page): Promise<void> {
  await page.goBack();
  await expect(page.getByTestId("pricing-page")).toHaveCount(0);
}

/** The link on Pricing that leads back without buying. */
export const backLink = (page: Page): Locator => page.getByRole("link", { name: /back to what you were doing/i }).or(page.getByRole("button", { name: /back to what you were doing/i }));

/** Whether any part of a control is on screen, inside whatever scrolls it. */
export async function onScreen(target: Locator): Promise<void> {
  await expect(target).toBeInViewport({ ratio: 0.5, ...SOON });
}

// ── Making ───────────────────────────────────────────────────────────

/** Someone Else is an administrator's switch, off on a new database. */
export function offerSomeoneElse(): void {
  sql(`INSERT INTO admin_config (key, value, data_type, label) VALUES ('someone_else_enabled', 'on', 'string', 'Someone Else')
       ON CONFLICT (key) DO UPDATE SET value = 'on';`);
}

/** Gives the fact a second gag, so there is one to choose. Workers prepare it at the same time, so losing that race is fine. */
export function secondGag(fact: number): void {
  sql(`INSERT INTO fact_gags (fact_id, slot, approved_content, approved_carried_over, approved_at, approved_before_example_sets)
       SELECT fact_id, 2, approved_content, true, now(), true FROM fact_gags g WHERE fact_id = :fact AND slot = 1 AND removed_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM fact_gags x WHERE x.fact_id = g.fact_id AND x.slot = 2 AND x.removed_at IS NULL)
       ON CONFLICT DO NOTHING;`, { fact: String(fact) });
}

/** Bytes no other upload has, so every photo is a new photo. */
let photos = 0;
export const newPhoto = (name = "photo.jpg") => ({
  name, mimeType: "image/jpeg", buffer: Buffer.concat([fs.readFileSync(PHOTO), Buffer.from(`return-${Date.now()}-${process.pid}-${photos += 1}`)]),
});

/** The member has used today's free photo uploads, and Legendary's larger number has room. */
export function useUpUploads(email: string): void {
  // Counted per account, whatever address it uploads from: the counter's address part always reads "unknown".
  sql(`INSERT INTO rate_limit_counters (key_hash, key_raw, count, expires_at)
       SELECT encode(sha256(convert_to(k, 'UTF8')), 'hex'), k, 30, now() + interval '1 day'
         FROM (SELECT 'rl|upload-photo-daily|ip:unknown|uid:' || id || '|to:none' AS k FROM users WHERE email = :'email') x
       ON CONFLICT (key_hash) DO UPDATE SET count = 30, expires_at = now() + interval '1 day';`, { email });
}

/** Follow the footer's Pricing link, on any page that has the site's footer. */
export async function footer(page: Page): Promise<void> {
  await page.getByTestId("footer-pricing").click();
  await expect(page.getByTestId("pricing-page")).toBeVisible();
}
/** Press the Hypium balance in the header. */
export async function headerBalance(page: Page): Promise<void> {
  await page.getByTestId("nav-credits-chip").filter({ visible: true }).click();
  await expect(page.getByTestId("pricing-page")).toBeVisible();
}
/** Sign out through Profile, as a member does, and land on the page that follows. */
export async function signOut(page: Page): Promise<void> {
  await page.goto("/profile");
  const left = page.waitForEvent("load");
  await page.getByRole("button", { name: /sign out|log out/i }).first().click();
  await left;
  await page.waitForLoadState("networkidle");
}

export { confirmPhoto };
