/**
 * Acceptance tests for "an upgrade never costs a member their place or their
 * work", increment 3: every other form, the Mine tab, and a photo the daily
 * limit refused (docs/plans/PLAN_UPGRADE_RETURN.md, Issue #1566, W17). LOCKED
 * once merged: each test maps to one plan item in .agents/acceptance/upgrade-return.json.
 */
import { createHash, randomUUID } from "node:crypto";
import { type Locator, type Page } from "@playwright/test";
import { expect, obligation, test } from "./fixture";
import { followSeededInvite } from "../helpers/seedInvite";
import {
  FACT, SOON, account, address, buy, choose, confirmPhoto, createAccountHere, emailedAddress, footer, goBack, headerBalance, mayBuy, member, newBrowser, newPhoto,
  offerSomeoneElse, overhypesOf, pay, setUp, signInHere, signOut, sql, takeOffer, useUpUploads,
} from "./purchaseKit";

// Every test has members of its own, so they may run side by side.
test.describe.configure({ mode: "parallel" });
// Each person's browser goes with its test. Left open, its pages keep asking and drawing beside every test after it.
test.afterEach(async ({ browser }) => { await Promise.all(browser.contexts().map((c) => c.close())); });

const id = (page: Page, testId: string) => page.getByTestId(testId);
const back = async (page: Page, at: string) => { await expect.poll(() => new URL(page.url()).pathname, SOON).toBe(at); };
/** Everything this browser keeps about anybody, whichever store it is in. */
const kept = (page: Page): Promise<string> => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));

/** How many things this browser's on-device databases hold. */
const filesKept = (page: Page): Promise<number> => page.evaluate(async () => {
  const ask = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  let n = 0;
  for (const { name } of await indexedDB.databases()) {
    const db = await ask(indexedDB.open(name!));
    for (const store of Array.from(db.objectStoreNames)) n += await ask(db.transaction(store).objectStore(store).count());
    db.close();
  }
  return n;
});

// ── As typed ─────────────────────────────────────────────────────────

interface Form {
  name: string;
  at: string;
  type: (page: Page) => Promise<void>;
  expectTyped: (page: Page) => Promise<void>;
}
const COMMENT = "Smack some knowledge on us...";
const forms: Form[] = [
  {
    name: "Profile's name, pronouns, handle and email", at: "/profile",
    type: async (p) => {
      await p.locator("#profile-display-name").fill("Casey the Great");
      await p.locator("#profile-first-name").fill("Cassandra");
      await p.getByRole("button", { name: "she/her", exact: true }).click();
      await p.locator("#profile-handle-field").fill("casey_the_great");
      await p.locator("#profile-new-email").fill("casey.new@example.test");
    },
    expectTyped: async (p) => {
      await expect(p.locator("#profile-display-name")).toHaveValue("Casey the Great", SOON);
      await expect(p.locator("#profile-first-name")).toHaveValue("Cassandra");
      await expect(p.getByRole("button", { name: "she/her", exact: true })).toHaveClass(/(^| )border-primary( |$)/);
      await expect(p.locator("#profile-handle-field")).toHaveValue("casey_the_great");
      await expect(p.locator("#profile-new-email")).toHaveValue("casey.new@example.test");
    },
  },
  {
    name: "a support message", at: "/support",
    type: async (p) => { await p.locator("#support-category").selectOption("bug"); await p.locator("#support-message").fill("The forklift will not get up."); },
    expectTyped: async (p) => {
      await expect(p.locator("#support-message")).toHaveValue("The forklift will not get up.", SOON);
      await expect(p.locator("#support-category")).toHaveValue("bug");
    },
  },
  {
    name: "a report", at: "/report",
    type: async (p) => {
      await p.getByPlaceholder("https://overhype.me/m/…").fill("https://overhype.me/facts/44");
      await p.locator('input[name="category"][value="about_me"]').check();
      await p.getByLabel(/If you're reporting for someone else/).fill("My sister");
      await p.getByLabel(/Anything we should know/).fill("She never agreed to this.");
    },
    expectTyped: async (p) => {
      await expect(p.getByLabel(/Anything we should know/)).toHaveValue("She never agreed to this.", SOON);
      await expect(p.getByPlaceholder("https://overhype.me/m/…")).toHaveValue("https://overhype.me/facts/44");
      await expect(p.locator('input[name="category"][value="about_me"]')).toBeChecked();
      await expect(p.getByLabel(/If you're reporting for someone else/)).toHaveValue("My sister");
    },
  },
];
async function typeInto(page: Page, form: Form): Promise<void> {
  await page.goto(form.at);
  await page.waitForLoadState("networkidle");
  await form.type(page);
}
/** Left straight after the last key, and as typed on return: once not bought, once bought. */
async function comesBackAsTyped(page: Page, form: Form): Promise<void> {
  await headerBalance(page);
  await goBack(page);
  await back(page, form.at);
  await form.expectTyped(page);
  await footer(page);
  await buy(page, "pack");
  await back(page, form.at);
  await form.expectTyped(page);
}
for (const form of forms) {
  test(`${form.name} is as typed, bought or not, leaving straight after the last key`, async ({ browser }) => {
    const { page } = await member(browser, "form", { legendary: false });
    await typeInto(page, form);
    await obligation("PI-10", () => comesBackAsTyped(page, form));
  });
}
// These two are kept for a day already, so on their own they can come back before the item is built, which a pending
// item may not hold. Each shares a test with a part of PI-10 that cannot, as a member of its own; both always run.
/** Runs every part to its end whatever becomes of the others, and fails if any failed, saying which. */
async function eachToItsEnd(parts: Record<string, () => Promise<void>>): Promise<void> {
  const failed: string[] = [];
  for (const [name, part] of Object.entries(parts)) {
    try { await part(); } catch (err) { failed.push(`${name}: ${err instanceof Error ? err.message : String(err)}`); }
  }
  if (failed.length) throw new Error(failed.join("\n\n"));
}
const LAST = " Truly.";
/** The last keystrokes, straight before leaving: whatever saved the words before them has not had time to save these. */
async function lastKeys(box: Locator): Promise<void> {
  await box.press("Control+End");
  await box.pressSequentially(LAST);
}
const aFact: Form = {
  name: "a fact being written", at: "/submit",
  type: async (p) => { await p.locator("textarea").first().fill("Casey once parallel parked a train, twice."); },
  expectTyped: async (p) => { await expect(p.locator("textarea").first()).toHaveValue(`Casey once parallel parked a train, twice.${LAST}`, SOON); },
};
const aComment: Form = {
  name: "a comment on a fact's page", at: `/facts/${FACT}`,
  type: async (p) => { await p.getByPlaceholder(COMMENT).fill("I was there. The train said thank you."); },
  expectTyped: async (p) => { await expect(p.getByPlaceholder(COMMENT)).toHaveValue(`I was there. The train said thank you.${LAST}`, SOON); },
};

/** An accepted copyright notice against a fact, and the emailed link's token. */
function copyrightNotice(): string {
  const token = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
  sql(`WITH report AS (
         INSERT INTO content_reports (target_kind, target_key, category, intake, status, closed_at, resolution, form)
         VALUES ('fact', :'key', 'copyright', 'legal', 'closed', now(), 'upheld', '{"work":"The Forklift Song"}') RETURNING id)
       INSERT INTO copyright_notices (report_id, received_at, channel, counter_token_hash) SELECT id, now(), 'form', :'hash' FROM report;`,
  { key: `acceptance-${randomUUID()}`, hash: createHash("sha256").update(token).digest("hex") });
  return token;
}
const counterPage = "/copyright/counter-notice";

test("a counter-notice is as typed after buying, and another notice's link does not inherit it", async ({ browser }) => {
  const { page } = await member(browser, "counter");
  await page.goto(`${counterPage}#t=${copyrightNotice()}`);
  await page.getByLabel("Your full name", { exact: true }).fill("Casey Tester");
  await page.getByLabel("Your postal address").fill("1 Forklift Way");
  await page.getByRole("checkbox").first().check();
  await obligation("PI-10", async () => {
    await footer(page);
    await buy(page, "pack");
    await back(page, counterPage);
    await expect(page.getByLabel("Your postal address")).toHaveValue("1 Forklift Way", SOON);
    await expect(page.getByRole("checkbox").first()).toBeChecked();
    await page.goto("/");
    await page.goto(`${counterPage}#t=${copyrightNotice()}`);
    await expect(page.getByLabel("Your postal address")).toHaveValue("", SOON);
  });
});

test("a comment comes back as typed, leaving straight after the last key, on a fact's page and on its card far down the Facts page", async ({ browser }) => {
  test.setTimeout(120_000);
  const { page: factPage } = await member(browser, "form", { legendary: false });
  await typeInto(factPage, aComment);
  const { page } = await member(browser, "card");
  await page.goto("/discover");
  await page.getByRole("button", { name: /load more/i }).click();
  const card = id(page, "hero-fact-card").nth(24);
  await expect(card).toBeAttached();
  const fact = (await card.getAttribute("data-fact-id"))!;
  await card.locator("[aria-expanded]").first().click();
  await card.getByPlaceholder("Add a comment…").fill("From the far end of the list.");
  await obligation("PI-10", () => eachToItsEnd({
    "on the fact's page": async () => {
      await lastKeys(factPage.getByPlaceholder(COMMENT));
      await comesBackAsTyped(factPage, aComment);
    },
    "on its card": async () => {
      await lastKeys(card.getByPlaceholder("Add a comment…"));
      await headerBalance(page);
      await page.reload(); // nothing the page held in memory survives
      // The list they come back to is shuffled anew, so its first page holds their fact by luck. Both are tried: not there, then last on it.
      const theirs = ((await (await page.request.get("/api/facts?sort=discover&seed=1&limit=100")).json()) as { facts: Array<{ id: number }> }).facts.find((f) => String(f.id) === fact)!;
      expect(theirs, "their fact is one of the list's").toBeTruthy();
      let there = false;
      await page.route(/\/api\/facts\?/, async (r) => {
        const answer = await r.fetch();
        const body = (await answer.json()) as { facts: Array<{ id: number }> };
        const others = body.facts.filter((f) => String(f.id) !== fact);
        await r.fulfill({ response: answer, json: { ...body, facts: there ? [...others, theirs] : others } });
      });
      const first = id(page, "hero-fact-card").first();
      const again = page.locator(`[data-testid="hero-fact-card"][data-fact-id="${fact}"]`);
      const asLeft = async () => {
        await back(page, "/discover");
        await expect(again.getByPlaceholder("Add a comment…")).toHaveValue(`From the far end of the list.${LAST}`, SOON);
        // Looked at once the list has settled: for a moment as it opens, everything on it can be on screen.
        await page.waitForTimeout(1_000);
        await expect(again.getByPlaceholder("Add a comment…")).toBeInViewport(SOON);
      };
      await buy(page, "pack");
      await asLeft();
      await expect(first, "not in the list, so it is shown first").toHaveAttribute("data-fact-id", fact);
      there = true;
      await headerBalance(page);
      await page.reload();
      await buy(page, "pack"); // Bought again: going Back, the browser finds the place by itself.
      await asLeft();
      await expect(first, "in the list, so it is where the list has it").not.toHaveAttribute("data-fact-id", fact);
    },
  }));
});

test("a fact being written comes back as typed, leaving straight after the last key, and one taken back from the preview on its new words, not the old preview", async ({ browser }) => {
  test.setTimeout(120_000);
  const { page: writing } = await member(browser, "form", { legendary: false });
  await typeInto(writing, aFact);
  const { page } = await member(browser, "preview");
  await page.route("**/api/ai/tokenize-fact", (r) => r.fulfill({ json: { template: "{NAME} once parked a train." } }));
  await page.goto("/submit");
  await page.locator("textarea").first().fill("Casey once parked a train.");
  await page.locator('button[type="submit"], button').filter({ hasText: /preview|next|continue|convert/i }).first().click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.locator("textarea").first().fill("Casey once parked two trains.");
  await obligation("PI-10", () => eachToItsEnd({
    "being written": async () => {
      await lastKeys(writing.locator("textarea").first());
      await comesBackAsTyped(writing, aFact);
    },
    "taken back from the preview": async () => {
      await lastKeys(page.locator("textarea").first());
      await footer(page);
      await goBack(page);
      await back(page, "/submit");
      await expect(page.locator("textarea").first()).toHaveValue(`Casey once parked two trains.${LAST}`, SOON);
      await expect(id(page, "submit-fact")).toHaveCount(0);
    },
  }));
});

test("when the browser will not keep their work, the member is asked before leaving", async ({ browser }) => {
  const { page } = await member(browser, "nostore");
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  });
  await page.goto("/support");
  await page.locator("#support-message").fill("Nothing will hold this.");
  await page.getByTestId("footer-pricing").click();
  await obligation("PI-10", async () => {
    await expect(page.getByText(/won't let us save your work/i)).toBeVisible(SOON);
    await page.getByRole("button", { name: /stay here/i }).click();
    await expect(page.locator("#support-message")).toHaveValue("Nothing will hold this.");
    await page.getByTestId("footer-pricing").click();
    await page.getByRole("button", { name: /leave anyway/i }).click();
    await expect(id(page, "pricing-page")).toBeVisible();
  });
});

test("a report begun signed out, whose sign-up and payment finish in another tab, is waiting in the first", async ({ browser }) => {
  test.setTimeout(180_000);
  const person = await newBrowser(browser);
  const { page } = person;
  const email = address("signup");
  const since = new Date();
  await followSeededInvite(page);
  await page.goto("/report");
  await page.getByPlaceholder("https://overhype.me/m/…").fill("https://overhype.me/facts/44");
  await page.locator('input[name="category"][value="about_me"]').check();
  await page.getByLabel(/Anything we should know/).fill("Written before I had an account.");
  await footer(page);
  await choose(page, "pack");
  await createAccountHere(page, email);
  const link = await emailedAddress(email, "/verify-email", since);
  mayBuy(email);
  await obligation("PI-10", async () => {
    await expect(page.getByText(/keep this tab open/i)).toBeVisible(SOON);
    const other = await person.tab();
    await other.goto(link);
    await setUp(other);
    await other.getByRole("button", { name: /skip/i }).click();
    await pay(other);
    await back(other, "/report");
    await expect(other.getByText(/what you were writing is in the tab you started in/i)).toBeVisible(SOON);
    // Private writing stays in the tab it was written in (Q1: 1): the second tab says so, and does not have it.
    await expect(other.getByLabel(/Anything we should know/)).toHaveValue("");
    expect(await other.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain("Written before");
    await expect(page.getByText(/keep this tab open/i)).toBeVisible(SOON);
    await page.getByRole("button", { name: /continue here/i }).click();
    if (new URL(page.url()).pathname !== "/report") await page.goto("/report");
    await expect(page.getByLabel(/Anything we should know/)).toHaveValue("Written before I had an account.", SOON);
  });
});

// ── A photo the daily limit refused ──────────────────────────────────

test("a friend's photo the daily limit refused uploads after the upgrade without being chosen again", async ({ browser }) => {
  offerSomeoneElse();
  const person = await member(browser, "refused", { hypium: 1 });
  const { page } = person;
  useUpUploads(person.email);
  await page.goto(`/facts/${FACT}/overhype`);
  await id(page, "ai-picture-who-someone").click();
  await id(page, "ai-picture-someone-name").fill("Sam");
  await page.getByRole("button", { name: "Upload new" }).click();
  await page.locator('input[type="file"]').first().setInputFiles(newPhoto());
  await confirmPhoto(page);
  await id(page, "limit-offer-cta").click();
  await takeOffer(page);
  await obligation("PI-11", async () => {
    await buy(page, "monthly");
    await back(page, `/facts/${FACT}/overhype`);
    await expect(id(page, "ai-picture-someone-name")).toHaveValue("Sam", SOON);
    await page.getByRole("button", { name: /try (it )?again|upload it now/i }).click(SOON);
    await confirmPhoto(page);
    await expect(id(page, "ai-picture-friend-preview")).toBeVisible(SOON);
    expect(overhypesOf(person.email)).toBe(0);
  });
});

test("photos refused in the meme builder and the Library are waiting after the upgrade", async ({ browser }) => {
  const person = await member(browser, "refused2");
  const { page } = person;
  useUpUploads(person.email);
  await page.goto(`/facts/${FACT}/meme`);
  await page.getByRole("button", { name: "Upload new" }).click();
  await page.locator('input[type="file"]').first().setInputFiles(newPhoto());
  await confirmPhoto(page);
  await id(page, "limit-offer-cta").click();
  await takeOffer(page);
  await obligation("PI-11", async () => {
    // Not bought: still there, and still refused.
    await goBack(page);
    await page.getByRole("button", { name: /try (it )?again|upload it now/i }).click(SOON);
    await confirmPhoto(page);
    await expect(id(page, "limit-offer-cta")).toBeVisible(SOON);
    await page.goto("/library?tab=photos");
    await id(page, "library-add-photo-input").setInputFiles(newPhoto());
    await confirmPhoto(page);
    await id(page, "limit-offer-cta").click();
    await takeOffer(page);
    await buy(page, "monthly");
    await back(page, "/library");
    await page.getByRole("button", { name: /try (it )?again|upload it now/i }).click(SOON);
    await confirmPhoto(page);
    await expect(id(page, "library-add-photo-error")).toHaveCount(0, SOON);
    await expect(page.locator('main img[alt="Your photo"]')).toHaveCount(1, SOON);
  });
});

/** The framed photo as it is drawn, reduced to a 24 by 24 grid of brightness. Empty until something is drawn. */
const drawn = (page: Page): Promise<number[]> => id(page, "photo-crop-preview").evaluate((el) => {
  const small = document.createElement("canvas");
  small.width = small.height = 24;
  const ctx = small.getContext("2d")!;
  ctx.drawImage(el as HTMLCanvasElement, 0, 0, 24, 24);
  const px = ctx.getImageData(0, 0, 24, 24).data;
  const grid = Array.from({ length: 24 * 24 }, (_, i) => (px[4 * i]! + px[4 * i + 1]! + px[4 * i + 2]!) / 3);
  return px.some((v, i) => i % 4 === 3 && v > 0) ? grid : [];
});
/** How far apart two drawings are, per cell, on a scale of 255. */
const apart = (a: number[], b: number[]): number => (a.length && a.length === b.length ? a.reduce((sum, v, i) => sum + Math.abs(v - b[i]!), 0) / a.length : 255);
/** The same framing: closer than any one press of the zoom or an arrow moves it. */
const SAME = 1;

test("a profile photo the daily limit refused is waiting with its framing", async ({ browser }) => {
  const person = await member(browser, "refused3");
  const { page } = person;
  useUpUploads(person.email);
  await page.goto("/profile");
  await page.locator('input[type="file"]').first().setInputFiles(newPhoto());
  await expect(id(page, "photo-crop-editor")).toBeVisible();
  await expect.poll(async () => (await drawn(page)).length).toBeGreaterThan(0);
  const untouched = await drawn(page);
  for (let i = 0; i < 4; i += 1) await page.getByRole("button", { name: "Zoom in" }).click();
  await page.waitForTimeout(300);
  const zoomed = await drawn(page);
  await id(page, "photo-crop-stage").focus();
  for (let i = 0; i < 6; i += 1) await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(300);
  const framed = await drawn(page);
  expect(apart(zoomed, untouched), "zooming changed the framing").toBeGreaterThan(3 * SAME);
  expect(apart(framed, zoomed), "and so did moving it").toBeGreaterThan(3 * SAME);
  await id(page, "photo-crop-confirm").click();
  await confirmPhoto(page);
  await id(page, "limit-offer-cta").click();
  await takeOffer(page);
  await obligation("PI-11", async () => {
    await buy(page, "monthly");
    await back(page, "/profile");
    await expect(id(page, "photo-crop-editor")).toBeVisible(SOON);
    // The editor shows before the photo has been read and drawn.
    await expect.poll(async () => apart(await drawn(page), framed), { message: "framed as they left it", ...SOON }).toBeLessThan(SAME);
    await id(page, "photo-crop-confirm").click();
    await confirmPhoto(page);
    await expect(id(page, "photo-crop-editor")).toHaveCount(0, SOON);
    await expect(id(page, "profile-picture").first()).toBeVisible();
  });
});

test("a set-up photo the daily limit refused reopens on that step, and finishing goes where they were headed", async ({ browser }) => {
  const person = await newBrowser(browser, account("setup"));
  const { page, email } = person;
  sql("UPDATE users SET onboarding_completed_at = NULL, date_of_birth = NULL, registered_under_onboarding = true WHERE email = :'email';", { email });
  useUpUploads(email);
  await page.goto("/login?from=%2Fsearch%3Fq%3Dforklift");
  await signInHere(page, email);
  await setUp(page);
  await page.locator('input[type="file"]').last().setInputFiles(newPhoto());
  await id(page, "photo-crop-confirm").click();
  await confirmPhoto(page);
  await id(page, "limit-offer-cta").click();
  await takeOffer(page);
  await obligation("PI-11", async () => {
    await buy(page, "monthly");
    await expect(id(page, "photo-crop-editor")).toBeVisible(SOON);
    await id(page, "photo-crop-confirm").click();
    await confirmPhoto(page);
    await expect.poll(() => { const u = new URL(page.url()); return u.pathname + u.search; }, SOON).toBe("/search?q=forklift");
  });
});

// ── The same tab of the gallery ──────────────────────────────────────

test("returning to a fact opens the gallery on Mine, where the offer was", async ({ browser }) => {
  const person = await member(browser, "mine");
  const { page } = person;
  const slug = randomUUID().slice(0, 8) + "mine";
  sql(`INSERT INTO memes SELECT (jsonb_populate_record(m, jsonb_build_object('id', (SELECT max(id) + 1000 + floor(random() * 100000)::int FROM memes), 'fact_id', :fact, 'permalink_slug', :'slug',
         'is_public', false, 'created_by_id', (SELECT id FROM users WHERE email = :'email')))).* FROM memes m WHERE deleted_at IS NULL LIMIT 1;`, { email: person.email, fact: String(FACT), slug });
  await page.goto(`/facts/${FACT}`);
  await page.getByRole("button", { name: /^mine/i }).click();
  await id(page, "fact-private-meme-upgrade").click();
  await takeOffer(page);
  // The meme is private and so is the hint: only Mine ever shows them.
  const mine = page.locator('[data-testid="fact-private-meme-hint"]');
  await obligation("PI-12", async () => {
    await goBack(page);
    await back(page, `/facts/${FACT}`);
    await expect(mine).toBeVisible(SOON);
    await id(page, "fact-private-meme-upgrade").click();
    await takeOffer(page);
    await buy(page, "monthly");
    await back(page, `/facts/${FACT}`);
    await expect(page.locator(`a[href="/m/${slug}"]`).first()).toBeVisible(SOON);
  });
});

// ── Never kept, never somebody else's ────────────────────────────────

test("no password and no emailed link's token is kept in a draft or put in an address, and Profile still asks before a typed password is lost", async ({ browser }) => {
  const person = await member(browser, "secrets");
  const { page } = person;
  const token = copyrightNotice();
  await page.goto("/profile");
  await page.getByRole("button", { name: /change password/i }).click();
  await page.getByLabel("Current Password").fill("typed-secret-one");
  await page.getByLabel("New Password", { exact: true }).fill("typed-secret-two");
  await obligation("MNC-7", async () => {
    await page.getByTestId("footer-pricing").click();
    await expect(page.getByRole("button", { name: "Leave without saving" })).toBeVisible();
    await page.getByRole("button", { name: "Keep editing" }).click();
    await expect(page.getByLabel("Current Password")).toHaveValue("typed-secret-one");
    expect(await kept(page)).not.toContain("typed-secret");
    await page.getByTestId("footer-pricing").click();
    await page.getByRole("button", { name: "Leave without saving" }).click();
    await expect(id(page, "pricing-page")).toBeVisible();
    expect(await kept(page)).not.toContain("typed-secret");

    await page.goto(`${counterPage}#t=${token}`);
    await page.getByLabel("Your postal address").fill("1 Forklift Way");
    await footer(page);
    expect(page.url()).not.toContain(token);
    await choose(page, "pack");
    await expect(id(page, "stripe-stub-form")).toBeVisible();
    expect(page.url()).not.toContain(token);
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage })), "nothing that outlives the tab holds it").not.toContain(token);
    expect(person.asked.filter((u) => u.includes(token)), "no server was sent it in an address").toEqual([]);
  });
});

test("another account, or a later sign-in that has nothing to do with it, sees none of it, and signing out removes it", async ({ browser }) => {
  const person = await member(browser, "owner");
  const { page } = person;
  const other = account("stranger");
  await page.goto("/submit");
  await page.locator("textarea").first().fill("Casey keeps a secret fact.");
  await page.waitForTimeout(1_000);
  await page.goto("/support");
  await page.locator("#support-message").fill("Casey keeps a secret message.");
  await page.waitForTimeout(1_000);
  useUpUploads(person.email);
  await page.goto("/library?tab=photos");
  await id(page, "library-add-photo-input").setInputFiles(newPhoto());
  await confirmPhoto(page);
  await id(page, "limit-offer-cta").click();
  await takeOffer(page);
  await obligation("MNC-8", async () => {
    expect(await filesKept(page), "the photo is kept, so there is something to protect").toBeGreaterThan(0);
    await page.context().clearCookies();
    // Signed out now, and somebody else signs in.
    await page.goto("/login");
    await signInHere(page, other);
    await page.goto("/submit");
    await expect(page.locator("textarea").first()).toHaveValue("", SOON);
    await page.goto("/support");
    await expect(page.locator("#support-message")).toHaveValue("", SOON);
    await page.goto("/library?tab=photos");
    await expect(id(page, "library-add-photo-input")).toBeAttached(SOON);
    await expect(page.getByRole("button", { name: /try (it )?again|upload it now/i })).toHaveCount(0);
    // Written by nobody, then an unrelated sign-in.
    await signOut(page);
    await page.goto("/support");
    await page.locator("#support-message").fill("Nobody's secret message.");
    await page.goto("/login");
    await signInHere(page, person.email);
    await page.goto("/support");
    await expect(page.locator("#support-message")).toHaveValue("", SOON);
    await page.locator("#support-message").fill("Casey's last secret.");
    await page.waitForTimeout(1_000);
    await signOut(page);
    expect(await kept(page)).not.toMatch(/secret/);
    expect(await filesKept(page), "no photo is left on the device").toBe(0);
  });
});
