/**
 * Acceptance tests for "an upgrade never costs a member their place or their
 * work", increment 2: an unfinished Overhype or meme is as it was left, bought
 * or not (docs/plans/PLAN_UPGRADE_RETURN.md, Issue #1566, W17). LOCKED once
 * merged: each test maps to one plan item in .agents/acceptance/upgrade-return.json.
 */
import { type Page } from "@playwright/test";
import { expect, obligation, test } from "./fixture";
import {
  FACT, OTHER_FACT, SOON, account, buy, confirmPhoto, goBack, hypiumOf, member, memesOf, newPhoto, offerSomeoneElse, onScreen, overhypesOf,
  pressLocked, secondGag, signInHere, signOut, sql, takeOffer,
} from "./purchaseKit";

// Every test has members of its own, so they may run side by side.
test.describe.configure({ mode: "parallel" });
// Each person's browser goes with its test. Left open, its pages keep asking and drawing beside every test after it.
test.afterEach(async ({ browser }) => { await Promise.all(browser.contexts().map((c) => c.close())); });

test.beforeAll(() => {
  offerSomeoneElse();
  secondGag(FACT);
});

const overhypePage = `/facts/${FACT}/overhype`;
const memePage = `/facts/${FACT}/meme`;
/** A fact whose words change with the pronouns, so the builder asks for them: "{NAME} does not sleep. {Subj} {waits|wait}." */
const pronounsPage = "/facts/48/meme";
const id = (page: Page, testId: string) => page.getByTestId(testId);
const tick = (page: Page) => id(page, "ai-picture-consent-box");
const back = async (page: Page, at: string) => { await expect.poll(() => new URL(page.url()).pathname, SOON).toBe(at); };

async function uploadNew(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "Upload new" }).click();
  await page.locator('input[type="file"]').first().setInputFiles(newPhoto(name));
  await confirmPhoto(page);
}

/** Someone Else, from an empty form or a restored one: a friend, their new photo, the second gag, Square, and the tick. */
async function anOverhypeOfAFriend(page: Page, friend = "Sam"): Promise<void> {
  await id(page, "ai-picture-who-someone").click();
  await id(page, "ai-picture-someone-name").fill(friend);
  await id(page, "ai-picture-someone-pronouns").selectOption("she/her");
  await uploadNew(page, "friend.jpg");
  await expect(id(page, "ai-picture-friend-preview")).toBeVisible();
  await id(page, "ai-picture-gag").nth(1).click();
  await id(page, "ai-picture-gag-select").click();
  await id(page, "aspect-square").click();
  await tick(page).check(SOON);
}
async function expectThatOverhype(page: Page): Promise<void> {
  await expect(id(page, "ai-picture-who-someone")).toHaveAttribute("aria-checked", "true", SOON);
  await expect(id(page, "ai-picture-someone-name")).toHaveValue("Sam");
  await expect(id(page, "ai-picture-someone-pronouns")).toHaveValue("she/her");
  await expect(id(page, "ai-picture-friend-preview")).toBeVisible();
  await expect(id(page, "ai-picture-gag").nth(1)).toHaveAttribute("aria-current", "true");
  await expect(id(page, "aspect-square")).toHaveAttribute("aria-checked", "true");
}
/** The stored check answers that every photo shows this. */
async function photosShow(page: Page, subject: "person" | "pet"): Promise<void> {
  await page.route(/\/api\/users\/me\/uploads\/subject-check/, async (r) => {
    const asked = r.request();
    const of = asked.method() === "GET" ? new URL(asked.url()).searchParams.get("path") : (asked.postDataJSON() as { path: string }).path;
    await r.fulfill({ json: { path: of, subjectCheck: { state: "checked", subject } } });
  });
}
/** Leave the Overhype page by its locked watermark. */
async function leaveByWatermark(page: Page): Promise<void> {
  await id(page, "watermark-upgrade").click();
  await takeOffer(page);
}

// ── An Overhype ──────────────────────────────────────────────────────

test("an Overhype of a friend is as it was left when the member looks at Pricing and goes back", async ({ browser }) => {
  const { page } = await member(browser, "friend", { hypium: 1 });
  await page.goto(overhypePage);
  await anOverhypeOfAFriend(page);
  await leaveByWatermark(page);
  await obligation("PI-6", async () => {
    await goBack(page);
    await back(page, overhypePage);
    await expectThatOverhype(page);
  });
});

test("a Legendary member's own Overhype keeps the photo, look, layout, Private and no watermark through buying Hypium", async ({ browser }) => {
  const person = await member(browser, "own", { legendary: true });
  const { page } = person;
  await page.goto(overhypePage);
  await uploadNew(page, "first.jpg");
  await expect(id(page, "ai-picture-photo-check")).toHaveText("", SOON);
  await uploadedAgain(page);
  await id(page, "ai-picture-style").selectOption("anime");
  await id(page, "aspect-landscape").click();
  await id(page, "meme-visibility-private").click();
  await id(page, "watermark-checkbox-input").uncheck();
  const photo = await chosenPhoto(page);
  await id(page, "ai-picture-buy-credits").click();
  await obligation("PI-6", async () => {
    await buy(page, "pack");
    await back(page, overhypePage);
    await expect(id(page, "ai-picture-style")).toHaveValue("anime", SOON);
    await expect(id(page, "aspect-landscape")).toHaveAttribute("aria-checked", "true");
    await expect(id(page, "meme-visibility-private")).toHaveAttribute("aria-pressed", "true");
    await expect(id(page, "watermark-checkbox-input")).not.toBeChecked();
    expect(await chosenPhoto(page)).toBe(photo);
    // Everything is there, so it can be made at once, as chosen.
    await id(page, "ai-picture-confirm").click(SOON);
    await expect(id(page, "ai-picture-drawing-progress")).toBeVisible(SOON);
    expect(sql(`SELECT member_is_public || ' ' || member_watermark FROM image_prompt_attempts p JOIN users u ON u.id = p.user_id WHERE u.email = :'email' AND member_request_id IS NOT NULL;`, { email: person.email })).toBe("false false");
  });
});

/** A second photo, then back to My photos to pick the older one: a choice no default would make. */
async function uploadedAgain(page: Page): Promise<void> {
  await page.locator('input[type="file"]').first().setInputFiles(newPhoto("second.jpg"));
  await confirmPhoto(page);
  await page.getByRole("button", { name: "My photos" }).click();
  const tiles = page.locator('[data-testid="ai-picture-flow"] button:has(img[src*="/objects/uploads/"])');
  await expect(tiles).toHaveCount(2);
  await tiles.nth(1).click();
}
/** The photo the picker shows as chosen. */
async function chosenPhoto(page: Page): Promise<string> {
  const chosen = page.locator('[data-testid="ai-picture-flow"] button.border-primary > img[src*="/objects/uploads/"]');
  await expect(chosen).toHaveCount(1, SOON);
  return new URL((await chosen.getAttribute("src"))!, "http://x").pathname;
}

test("an Overhype of the member's pet keeps the pet's name and pronouns", async ({ browser }) => {
  const { page } = await member(browser, "pet", { hypium: 1 });
  await photosShow(page, "pet");
  await page.goto(overhypePage);
  await uploadNew(page, "pet.jpg");
  await id(page, "ai-picture-pet-name").fill("Rex", SOON);
  await page.getByLabel("Your pet's pronouns").selectOption("she/her");
  await leaveByWatermark(page);
  await obligation("PI-6", async () => {
    await buy(page, "monthly");
    await back(page, overhypePage);
    await expect(id(page, "ai-picture-pet-name")).toHaveValue("Rex", SOON);
    await expect(page.getByLabel("Your pet's pronouns")).toHaveValue("she/her");
  });
});

test("a request nobody answered is sent again as the same request, and only its own tab has it", async ({ browser }) => {
  const person = await member(browser, "unanswered", { hypium: 1 });
  const { page } = person;
  const two = await person.tab();
  await page.goto(overhypePage);
  await anOverhypeOfAFriend(page);
  // The first request never reaches the server.
  const sent: unknown[] = [];
  await page.route(/\/member-pictures$/, async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    sent.push(r.request().postDataJSON());
    return sent.length === 1 ? r.abort() : r.continue();
  });
  await id(page, "ai-picture-confirm").click(SOON);
  await expect(page.getByText(/you won't be charged twice/i)).toBeVisible();
  await two.goto(overhypePage);
  await id(two, "ai-picture-who-someone").click();
  await id(two, "ai-picture-someone-name").fill("Bo");
  await leaveByWatermark(page);
  await obligation("PI-6", async () => {
    await buy(page, "monthly");
    await back(page, overhypePage);
    await expectThatOverhype(page);
    await page.getByRole("button", { name: "Try again", exact: true }).click(SOON);
    await expect(id(page, "ai-picture-drawing-progress")).toBeVisible(SOON);
    expect(sent).toHaveLength(2);
    expect(sent[1], "the same request, its id included").toEqual(sent[0]);
    expect(overhypesOf(person.email), "one Overhype").toBe(1);
    expect(hypiumOf(person.email), "one spent of 1 and the month's 20").toBe(20);
    await two.reload();
    await expect(id(two, "ai-picture-someone-name")).toHaveValue("Bo", SOON);
    await expect(two.getByRole("button", { name: "Try again", exact: true })).toHaveCount(0);
  });
});

test("two tabs on one fact: each purchase brings back its own Overhype", async ({ browser }) => {
  const person = await member(browser, "tabs", { hypium: 1 });
  const one = person.page;
  const two = await person.tab();
  await one.goto(overhypePage);
  await two.goto(overhypePage);
  await id(one, "ai-picture-who-someone").click();
  await id(one, "ai-picture-someone-name").fill("Ana");
  await id(one, "aspect-square").click();
  await leaveByWatermark(one);
  await id(two, "ai-picture-who-someone").click();
  await id(two, "ai-picture-someone-name").fill("Bo");
  await id(two, "aspect-landscape").click();
  await obligation("PI-6", async () => {
    await buy(one, "monthly");
    await back(one, overhypePage);
    await expect(id(one, "ai-picture-someone-name")).toHaveValue("Ana", SOON);
    await expect(id(one, "aspect-square")).toHaveAttribute("aria-checked", "true");
    await two.reload();
    await expect(id(two, "ai-picture-someone-name")).toHaveValue("Bo", SOON);
  });
});

test("the permission tick is still ticked, and the Overhype can be made without ticking again", async ({ browser }) => {
  const person = await member(browser, "tick", { hypium: 1 });
  const { page } = person;
  await page.goto(overhypePage);
  await anOverhypeOfAFriend(page);
  await leaveByWatermark(page);
  await buy(page, "monthly");
  // An ordinary purchase, with no request waiting: the rest of it is as it was left too.
  await obligation("PI-6", async () => {
    await back(page, overhypePage);
    await expectThatOverhype(page);
  });
  await obligation("PI-7", async () => {
    await expect(tick(page)).toBeChecked(SOON);
    await id(page, "ai-picture-confirm").click(SOON);
    await expect(id(page, "ai-picture-drawing-progress")).toBeVisible(SOON);
    expect(overhypesOf(person.email)).toBe(1);
  });
});

test("a tick never carries to another person, another photo, or the next Overhype", async ({ browser }) => {
  const { page } = await member(browser, "notick", { hypium: 2 });
  await page.goto(overhypePage);
  await anOverhypeOfAFriend(page);
  await leaveByWatermark(page);
  await goBack(page);
  await obligation("MNC-4", async () => {
    await back(page, overhypePage);
    await expect(tick(page), "there is a tick to lose").toBeChecked(SOON);
    await id(page, "ai-picture-someone-name").fill("Somebody else");
    await expect(tick(page)).not.toBeChecked(SOON);
    await tick(page).check();
    await page.locator('input[type="file"]').first().setInputFiles(newPhoto("another.jpg"));
    await confirmPhoto(page);
    await expect(tick(page)).not.toBeChecked(SOON);
    await tick(page).check();
    await id(page, "ai-picture-confirm").click(SOON);
    await expect(id(page, "ai-picture-drawing-progress")).toBeVisible(SOON);
    await page.goto(`/facts/${OTHER_FACT}/overhype`);
    await id(page, "ai-picture-who-someone").click();
    await expect(tick(page)).toHaveCount(0);
  });
});

for (const change of ["the wording is a new version", "the photo is now known to show a pet"] as const) {
  test(`a tick is not carried back when ${change}`, async ({ browser }) => {
    const { page } = await member(browser, "newwords", { hypium: 1 });
    await page.goto(overhypePage);
    await anOverhypeOfAFriend(page);
    await leaveByWatermark(page);
    if (change === "the wording is a new version") {
      await page.route(/\/picture-options/, async (r) => {
        const answer = await r.fetch();
        const body = (await answer.json()) as { someoneElse: { tick: { version: string } } };
        body.someoneElse.tick.version = "a-later-version";
        await r.fulfill({ response: answer, json: body });
      });
    } else await photosShow(page, "pet");
    await page.goBack();
    await obligation("MNC-4", async () => {
      await back(page, overhypePage);
      // The rest came back, and the box with it, which shows once its wording and the photo's check are read.
      await expect(id(page, "ai-picture-someone-name")).toHaveValue("Sam", SOON);
      await expect(tick(page)).toBeVisible(SOON);
      await page.waitForTimeout(1_000);
      expect(await tick(page).isChecked()).toBe(false);
      // The box still works for what it now says.
      await tick(page).check();
      await expect(tick(page)).toBeChecked();
    });
  });
}

// ── A meme ───────────────────────────────────────────────────────────

async function aMeme(page: Page, at = memePage): Promise<void> {
  await page.goto(at);
  await uploadNew(page, "meme.jpg");
  await page.getByRole("button", { name: "My photos" }).click();
  await id(page, "aspect-square").click();
}

/** Someone Else, with this much of their name typed, left by the locked Private. */
async function aMemeOfSomeone(page: Page, typed: string): Promise<void> {
  await aMeme(page, pronounsPage);
  await id(page, "caption-who-someone").click();
  if (typed) await id(page, "caption-someone-name").fill(typed);
  await id(page, "caption-someone-pronouns").selectOption("she/her");
  await pressLocked(id(page, "meme-visibility-private"));
  await takeOffer(page);
}
async function expectThatMeme(page: Page, typed: string): Promise<void> {
  await buy(page, "monthly");
  await back(page, pronounsPage);
  await expect(id(page, "caption-who-someone")).toHaveAttribute("aria-checked", "true", SOON);
  await expect(id(page, "caption-someone-name")).toHaveValue(typed);
  await expect(id(page, "caption-someone-pronouns")).toHaveValue("she/her");
  await expect(id(page, "aspect-square")).toHaveAttribute("aria-checked", "true");
  await id(page, "caption-someone-name").fill("Sam");
  await expect(page.getByRole("button", { name: "Make my meme" })).toBeEnabled(SOON);
}
/** Runs every part to its end whatever becomes of the others, and fails if any failed, saying which. */
async function eachToItsEnd(parts: Record<string, () => Promise<void>>): Promise<void> {
  const failed: string[] = [];
  for (const [name, part] of Object.entries(parts)) {
    try { await part(); } catch (err) { failed.push(`${name}: ${err instanceof Error ? err.message : String(err)}`); }
  }
  if (failed.length) throw new Error(failed.join("\n\n"));
}
// A part-typed name is already kept, for an hour, before the item is built, which a pending item may not hold: it
// shares a test with the part that is not, as a member of its own; both always run.
test("a meme about someone not yet named, and one whose name is part typed, come back as they were, after going Legendary", async ({ browser }) => {
  test.setTimeout(120_000);
  const { page: unnamed } = await member(browser, "meme");
  await aMemeOfSomeone(unnamed, "");
  const { page: partTyped } = await member(browser, "meme");
  await aMemeOfSomeone(partTyped, "Sa");
  await obligation("PI-8", () => eachToItsEnd({
    "not yet named": () => expectThatMeme(unnamed, ""),
    "part typed": () => expectThatMeme(partTyped, "Sa"),
  }));
});

test("a Legendary member's meme without the watermark is as it was when they come back to it", async ({ browser }) => {
  const { page } = await member(browser, "memewm", { legendary: true });
  await aMeme(page);
  await id(page, "watermark-checkbox-input").uncheck();
  await id(page, "meme-visibility-private").click();
  await obligation("PI-8", async () => {
    await page.reload();
    await expect(id(page, "aspect-square")).toHaveAttribute("aria-checked", "true", SOON);
    await expect(id(page, "meme-visibility-private")).toHaveAttribute("aria-pressed", "true");
    await expect(id(page, "watermark-checkbox-input")).not.toBeChecked();
  });
});

// ── The same spot ────────────────────────────────────────────────────

// The meme builder keeps this control in a bar that is always on screen, so its part passes before the item is built,
// which a pending item may not hold: it shares a test with the Overhype page, as a member of its own; both always run.
test("on both making pages the control whose offer was opened is on screen on return", async ({ browser }) => {
  test.setTimeout(120_000);
  const { page } = await member(browser, "spot", { hypium: 1 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(overhypePage);
  await id(page, "aspect-square").click();
  await leaveByWatermark(page);
  const { page: builder } = await member(browser, "spotmeme");
  await builder.setViewportSize({ width: 390, height: 844 });
  await aMeme(builder);
  await id(builder, "watermark-upgrade").click();
  await takeOffer(builder);
  await obligation("PI-9", () => eachToItsEnd({
    "on the Overhype page": async () => {
      await buy(page, "pack");
      await back(page, overhypePage);
      await expect(id(page, "aspect-square")).toHaveAttribute("aria-checked", "true", SOON);
      await onScreen(id(page, "watermark-upgrade"));
      // The same for a purchase that removes the offer: the control itself is there.
      await leaveByWatermark(page);
      await buy(page, "monthly");
      await back(page, overhypePage);
      await onScreen(id(page, "watermark-checkbox"));
    },
    "on the meme builder": async () => {
      await buy(builder, "monthly");
      await back(builder, memePage);
      await onScreen(id(builder, "watermark-checkbox"));
    },
  }));
});

// ── Nothing made, nothing charged twice, nobody else's ───────────────

test("an Overhype whose answer was lost is made and charged once, after leaving, returning and trying again", async ({ browser }) => {
  const person = await member(browser, "lost", { hypium: 3 });
  const { page } = person;
  await page.goto(overhypePage);
  await anOverhypeOfAFriend(page);
  // The server takes the request; its answer never reaches the page.
  let lose = true;
  await page.route(/\/member-pictures$/, async (r) => {
    if (r.request().method() !== "POST" || !lose) return r.continue();
    lose = false;
    await r.fetch();
    return r.abort();
  });
  await id(page, "ai-picture-confirm").click(SOON);
  await expect(page.getByText(/you won't be charged twice/i)).toBeVisible();
  // Long enough for the picture to be finished before they are back.
  await expect.poll(() => sql("SELECT count(*) FROM image_prompt_attempts p JOIN users u ON u.id = p.user_id WHERE u.email = :'email' AND member_delivered_at IS NOT NULL;", { email: person.email }), { timeout: 40_000 }).toBe("1");
  await page.goto("/pricing");
  await expect(id(page, "pricing-page")).toBeVisible();
  await page.goBack();
  await obligation("MNC-3", async () => {
    await back(page, overhypePage);
    await expect(id(page, "ai-picture-someone-name")).toHaveValue("Sam", SOON);
    // It came back with its request: without it, this press would spend a second Hypium.
    const answered = page.waitForResponse((r) => /\/member-pictures$/.test(r.url()) && r.request().method() === "POST", SOON);
    await page.getByRole("button", { name: "Try again", exact: true }).click(SOON);
    expect((await answered).ok()).toBe(true);
    expect(overhypesOf(person.email), "one Overhype").toBe(1);
    expect(hypiumOf(person.email), "one Hypium").toBe(2);
  });
});

test("returning to an unfinished meme or Overhype makes nothing by itself", async ({ browser }) => {
  const person = await member(browser, "nothing", { hypium: 1 });
  const { page } = person;
  await aMeme(page);
  await pressLocked(id(page, "meme-visibility-private"));
  await takeOffer(page);
  await goBack(page);
  await obligation("MNC-3", async () => {
    await expect(page.getByRole("button", { name: "Make my meme" })).toBeEnabled(SOON);
    await page.goto(overhypePage);
    await expect(id(page, "ai-picture-confirm")).toBeEnabled(SOON);
    await id(page, "aspect-square").click(); // A choice, so there is something unfinished to return to.
    await page.reload();
    await expect(id(page, "aspect-square")).toHaveAttribute("aria-checked", "true", SOON);
    await expect(id(page, "ai-picture-confirm")).toBeEnabled(SOON);
    await page.waitForTimeout(1_000); // One made by itself would have been sent by now.
    expect([memesOf(person.email), overhypesOf(person.email), hypiumOf(person.email)]).toEqual([0, 0, 1]);
  });
});

test("another account in the same browser sees nothing of the first one's Overhype or meme, and signing out removes both", async ({ browser }) => {
  const person = await member(browser, "first", { hypium: 1 });
  const { page } = person;
  await aMeme(page);
  await id(page, "caption-who-someone").click();
  await id(page, "caption-someone-name").fill("Secret Friend");
  await page.goto(overhypePage);
  await id(page, "ai-picture-who-someone").click();
  await id(page, "ai-picture-someone-name").fill("Secret Friend");
  await id(page, "aspect-square").click();
  const other = account("second", { hypium: 1 });
  await obligation("MNC-5", async () => {
    // The session changes hands with nobody signing out.
    await page.context().clearCookies();
    await page.goto("/login");
    await signInHere(page, other);
    await seesNothing(page);
    await signOut(page);
    await page.goto("/login");
    await signInHere(page, person.email);
    await signOut(page);
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain("Secret Friend");
    await page.goto("/login");
    await signInHere(page, person.email);
    await seesNothing(page);
  });
});
async function seesNothing(page: Page): Promise<void> {
  await page.goto(overhypePage);
  await expect(id(page, "ai-picture-who-me")).toHaveAttribute("aria-checked", "true", SOON);
  await expect(id(page, "aspect-portrait")).toHaveAttribute("aria-checked", "true");
  await page.goto(memePage);
  await expect(id(page, "aspect-landscape")).toHaveAttribute("aria-checked", "true", SOON);
  await expect(page.getByText("Secret Friend")).toHaveCount(0);
}

test("a link that names a gag or Someone Else opens on what it names, over an unfinished Overhype", async ({ browser }) => {
  const { page } = await member(browser, "link", { hypium: 1 });
  const gags = sql("SELECT id FROM fact_gags WHERE fact_id = :fact AND removed_at IS NULL ORDER BY slot;", { fact: String(FACT) }).split("\n");
  await page.goto(overhypePage);
  await id(page, "ai-picture-gag").nth(1).click();
  await id(page, "ai-picture-gag-select").click();
  await id(page, "aspect-square").click();
  await obligation("MNC-6", async () => {
    await page.goto(`${overhypePage}?gag=${gags[0]}`);
    await expect(id(page, "ai-picture-gag").nth(0)).toHaveAttribute("aria-current", "true", SOON);
    await page.goto(`${overhypePage}?who=someone`);
    await expect(id(page, "ai-picture-who-someone")).toHaveAttribute("aria-checked", "true", SOON);
  });
});
