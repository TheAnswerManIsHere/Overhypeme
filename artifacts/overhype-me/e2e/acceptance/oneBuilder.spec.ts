/**
 * Acceptance tests for "one builder": every making path ends in a finished
 * Overhype, and the orange button always points at sharing it
 * (docs/plans/PLAN_ONE_BUILDER.md, Issue #2295). LOCKED once merged: each test
 * maps to one plan item in .agents/acceptance/one-builder.json.
 *
 * Every picture here is really drawn, charged for and kept, on the purchase
 * acceptance server (./oneBuilderKit.ts). What only a refused drawing shows is
 * in ./oneBuilderRefused.spec.ts, whose server refuses for everyone at once.
 */
import type { Browser } from "@playwright/test";
import { expect, obligation, test } from "./fixture";
import { FACT, OTHER_FACT, giveHypium, hypiumOf, member, newBrowser, offerSomeoneElse, secondGag, sql, type Person } from "./purchaseKit";
import {
  COMPUTER, EXAMPLE, PHONE, SOON, arrivesSignedOut, carryOn, draw, drawPage, drawn, finishedOf, id, imagesOf, inLibrary, leads, madePublic, nothingToDraw, onScreen,
  opensFor, ownFact, pathOf, photoPage, preview, readyToDraw, save, saveIt, saysNoOverhype, shareWindow, source, staysOnScreen, turnInto, upload, withExamples,
} from "./oneBuilderKit";

// Every test has members of its own, so they may run side by side.
test.describe.configure({ mode: "parallel" });

test.beforeAll(() => {
  offerSomeoneElse();
  secondGag(FACT);
});
test.beforeEach(() => { test.setTimeout(240_000); });

const onAPhone = async (browser: Browser, label: string, opts: Parameters<typeof member>[2] = {}): Promise<Person> => {
  const person = await member(browser, label, opts);
  await person.page.setViewportSize(PHONE);
  return person;
};
const publish = (slug: string) => sql("UPDATE user_ai_images SET is_public = true WHERE permalink_slug = :'slug';", { slug });

// ── Increment 1 · a drawn picture goes straight to its caption ───────

test("Continue opens the caption step on the picture just drawn, ready to save and still adjustable", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "caption", { hypium: 1 });
  const image = await drawn(page, email, { friend: "Sam", shape: "square" });
  await obligation("PI-1", async () => {
    await carryOn(page).click();
    await expect(save(page)).toBeEnabled(SOON);
    await expect(preview(page)).toBeVisible();
    await expect(id(page, "overhype-visibility-public")).toHaveAttribute("aria-pressed", "true");
    await expect(id(page, "watermark-checkbox-input")).toBeChecked();
    const split = page.getByRole("slider", { name: /split/i });
    const before = await split.getAttribute("aria-valuenow");
    await split.press("ArrowLeft");
    await expect(split).not.toHaveAttribute("aria-valuenow", before!);
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: image.id, shape: "square", text: "Time waits for no one. Unless that person is Sam.", isPublic: true, watermark: "true" }]);
  });
});

test("the caption step opens on the drawn picture in a browser that keeps nothing", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "nostore", { hypium: 1 });
  const image = await drawn(page, email);
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); }; });
  await obligation("PI-1", async () => {
    await carryOn(page).click();
    await expect(save(page)).toBeEnabled(SOON);
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: image.id }]);
  });
});

test("a public Overhype lands on its page with the share window open once, and only if it really is public", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "lands");
  await page.goto(photoPage());
  await upload(page);
  await obligation("PI-2", async () => {
    // Its page's own read waits, so that what opens the window is that answer.
    let letGo = (): void => undefined;
    const held = new Promise<void>((go) => { letGo = go; });
    await page.route(/\/api\/overhypes\/[^/?]+$/, async (r) => { if (r.request().method() === "GET") await held; await r.fallback(); });
    const at = await saveIt(page);
    await page.waitForTimeout(1_500);
    await expect(shareWindow(page), "nothing opens before the page has read the item").toHaveCount(0);
    letGo();
    await expect(shareWindow(page)).toBeVisible(SOON);
    await page.unroute(/\/api\/overhypes\/[^/?]+$/);
    await shareWindow(page).getByRole("button", { name: "Close" }).click();
    await expect(shareWindow(page)).toHaveCount(0);
    for (const again of ["reload", "a later visit"]) {
      if (again === "reload") await page.reload(); else { await page.goto("/"); await page.goto(at); }
      await expect(id(page, "overhype-share")).toBeVisible(SOON);
      await page.waitForTimeout(1_500);
      await expect(shareWindow(page), `${again} opens nothing`).toHaveCount(0);
    }

    // Made private elsewhere before its page has read it: no window.
    await page.goto(photoPage(OTHER_FACT));
    await upload(page, "second.jpg");
    await page.route(/\/api\/overhypes\/[^/?]+$/, async (r) => {
      if (r.request().method() === "GET") sql("UPDATE overhypes SET is_public = false WHERE id = :id;", { id: finishedOf(email)[0]!.id });
      await r.fallback();
    });
    await saveIt(page);
    await expect(madePublic(page, "overhype")).toBeVisible(SOON);
    await page.waitForTimeout(1_500);
    await expect(shareWindow(page)).toHaveCount(0);
  });
});

test("public or private is asked once, in the caption step", async ({ browser }) => {
  const { page } = await onAPhone(browser, "once", { hypium: 1 });
  await readyToDraw(page);
  await obligation("PI-3", async () => {
    await expect(id(page, "overhype-visibility")).toHaveCount(0);
    await draw(page).click();
    await expect(carryOn(page)).toBeVisible({ timeout: 90_000 });
    await carryOn(page).click();
    await expect(save(page)).toBeEnabled(SOON);
    await expect(id(page, "overhype-visibility")).toHaveCount(1);
  });
});

test("a picture left after it was drawn waits in the Library, and finishing it later costs nothing more", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "later", { hypium: 2 });
  const image = await drawn(page, email);
  expect(hypiumOf(email)).toBe(1);
  await obligation("PI-4", async () => {
    await (await inLibrary(page, `/i/${image.slug}`)).locator(`a[href="/i/${image.slug}"]`).first().click();
    await turnInto(page).click();
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: image.id }]);
    expect(hypiumOf(email)).toBe(1);
    expect(imagesOf(email)).toHaveLength(1);
  });
});

test("a new AI Image is its maker's alone until they publish it, from its page or the Library", async ({ browser }) => {
  const maker = await onAPhone(browser, "alone", { hypium: 2 });
  const stranger = await member(browser, "stranger");
  const visitor = await newBrowser(browser);
  const first = await drawn(maker.page, maker.email);
  const second = await drawn(maker.page, maker.email, { fact: OTHER_FACT });
  const everyoneElse = async (address: string) => [await opensFor(stranger.page, address), await opensFor(visitor.page, address)];
  await obligation("PI-11", async () => {
    const [one, two] = [`/i/${first.slug}`, `/i/${second.slug}`];
    expect(imagesOf(maker.email).map((i) => i.isPublic)).toEqual([false, false]);
    expect(await everyoneElse(one)).toEqual([false, false]);
    expect(await opensFor(maker.page, one)).toBe(true);
    // A public Overhype made from it publishes the Overhype, not the picture.
    await turnInto(maker.page).click();
    const finished = await saveIt(maker.page);
    expect(await everyoneElse(finished)).toEqual([true, true]);
    expect(await everyoneElse(one)).toEqual([false, false]);
    // From its page.
    await maker.page.goto(one);
    await madePublic(maker.page, "ai-image").click();
    await expect.poll(() => imagesOf(maker.email).find((i) => i.slug === first.slug)!.isPublic, SOON).toBe(true);
    expect(await everyoneElse(one)).toEqual([true, true]);
    // From the Library.
    const tile = await inLibrary(maker.page, two);
    await tile.getByTestId("tile-menu").click();
    await maker.page.getByRole("menuitem", { name: /public/i }).click();
    await expect.poll(() => imagesOf(maker.email).find((i) => i.slug === second.slug)!.isPublic, SOON).toBe(true);
    expect(await everyoneElse(two)).toEqual([true, true]);
  });
});

test("the builder says Overhype and AI Image and never meme, and its help says who sees a new AI Image", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "words", { hypium: 1 });
  const openEverything = async (where: string) => {
    for (const tip of await id(page, "help-tip").all()) {
      await tip.click();
      await expect(id(page, "help-tip-content").getByRole("button").first()).toBeVisible();
      await saysNoOverhype(page, `${where}, a help tip`);
      await page.keyboard.press("Escape");
      await expect(id(page, "help-tip-content")).toHaveCount(0);
    }
    for (const locked of ["watermark-upgrade", "overhype-visibility-private"]) {
      if (!(await id(page, locked).count())) continue;
      // A locked Private says it is disabled, and still answers a press with its offer.
      await id(page, locked).click({ force: true });
      await expect(page.getByRole("dialog")).toBeVisible();
      await saysNoOverhype(page, `${where}, the ${locked} offer`);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  };
  await drawn(page, email);
  await obligation("PI-12", async () => {
    await saysNoOverhype(page, "the finished drawing");
    await carryOn(page).click();
    await expect(save(page)).toBeEnabled(SOON);
    await expect(page.getByRole("button", { name: /^make my overhype$/i })).toBeVisible();
    await page.getByRole("button", { name: /advanced options/i }).click();
    await saysNoOverhype(page, "the caption step");
    await openEverything("the caption step");
    await page.goto(drawPage(OTHER_FACT));
    await expect(draw(page)).toBeVisible();
    await saysNoOverhype(page, "the drawing step");
    await expect(page.locator("main")).toContainText("AI Image");
    await openEverything("the drawing step");
    await page.goto(photoPage(OTHER_FACT));
    await expect(save(page)).toBeVisible();
    await saysNoOverhype(page, "the caption step on their own photo");
    await page.goto("/help/ai-images");
    await expect(page.locator("main")).toContainText(/new AI Images? (is|are|starts?)( out)? (private|only)/i, SOON);
  });
});

test("a new member's first drawing is free, the next takes one Hy, and an Overhype on their own photo takes none", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "cost");
  // A free Hy, as every new account is given.
  sql("INSERT INTO credit_ledger (user_id, kind, credits, ref) SELECT id, 'free_grant', 1, 'acceptance:' || gen_random_uuid() FROM users WHERE email = :'email';", { email });
  await obligation("MNC-1", async () => {
    await readyToDraw(page);
    await expect(draw(page)).toContainText(/free/i);
    await drawn(page, email);
    expect(hypiumOf(email)).toBe(0);
    giveHypium(email, 1);
    await readyToDraw(page);
    await expect(draw(page)).toContainText("1 Hy");
    expect(hypiumOf(email)).toBe(1);
    await drawn(page, email);
    expect(hypiumOf(email)).toBe(0);
    await page.goto(photoPage(OTHER_FACT));
    await upload(page, "free.jpg");
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: "" }]);
    expect(hypiumOf(email)).toBe(0);
  });
});

test("a friend is drawn only once their permission is ticked, and their Overhype stays out of search engines", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "friend", { hypium: 1 });
  await obligation("MNC-2", async () => {
    await readyToDraw(page, { friend: "Sam" });
    await id(page, "ai-picture-consent-box").uncheck();
    await expect(draw(page)).toBeDisabled();
    const image = await drawn(page, email, { friend: "Sam" });
    await page.goto(`/i/${image.slug}`);
    await expect(id(page, "ai-image-image")).toBeVisible(SOON);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await turnInto(page).click();
    const at = await saveIt(page);
    await expect(id(page, "overhype-image")).toBeVisible(SOON);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    const answer = await page.request.get(`/api/overhypes/${at.split("/").pop()}`);
    expect(answer.headers()["x-robots-tag"]).toMatch(/noindex/);
  });
});

test("the watermark comes off for a Legendary member alone", async ({ browser }) => {
  const free = await onAPhone(browser, "marked");
  const legendary = await onAPhone(browser, "unmarked", { legendary: true });
  await obligation("MNC-3", async () => {
    for (const { page } of [free, legendary]) { await page.goto(photoPage()); await upload(page); }
    await id(free.page, "watermark-upgrade").click();
    await expect(free.page.getByRole("dialog")).toContainText(/legendary/i);
    await free.page.keyboard.press("Escape");
    await expect(id(free.page, "watermark-checkbox-input")).toBeChecked();
    await saveIt(free.page);
    expect(finishedOf(free.email)).toMatchObject([{ watermark: "true" }]);
    await id(legendary.page, "watermark-checkbox-input").uncheck();
    await saveIt(legendary.page);
    expect(finishedOf(legendary.email)).toMatchObject([{ watermark: "false" }]);
  });
});

test("the finished drawing holds with Continue counting down, and moves on by itself when that ends", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "reveal", { hypium: 1 });
  await obligation("MNC-5", async () => {
    await drawn(page, email);
    await expect(id(page, "ai-picture-drawing-progress")).toBeVisible();
    const count = async () => Number((await carryOn(page).innerText().catch(() => "")).match(/\d+/)?.[0] ?? NaN);
    const from = await count();
    expect(from).toBeGreaterThan(0);
    await expect.poll(count, SOON).toBeLessThan(from);
    await expect(id(page, "ai-picture-drawing-progress")).toHaveCount(0, { timeout: 60_000 });
    await expect(id(page, "ai-image-image").or(save(page)).first()).toBeVisible(SOON);
  });
});

test("links to an AI Image and to an Overhype open for the same people as ever, one already used included", async ({ browser }) => {
  const maker = await onAPhone(browser, "links", { hypium: 1, legendary: true });
  const stranger = await member(browser, "linkstranger");
  const visitor = await newBrowser(browser);
  await obligation("MNC-6", async () => {
    const image = await drawn(maker.page, maker.email);
    publish(image.slug);
    await maker.page.goto(`/i/${image.slug}`);
    await turnInto(maker.page).click();
    const finished = await saveIt(maker.page);
    const opened = async (address: string) => [await opensFor(maker.page, address), await opensFor(stranger.page, address), await opensFor(visitor.page, address)];
    for (const address of [`/i/${image.slug}`, finished]) expect(await opened(address), `${address}, public`).toEqual([true, true, true]);
    sql("UPDATE user_ai_images SET is_public = false WHERE permalink_slug = :'slug'; UPDATE overhypes SET is_public = false WHERE id = :id;", { slug: image.slug, id: finishedOf(maker.email)[0]!.id });
    for (const address of [`/i/${image.slug}`, finished]) expect(await opened(address), `${address}, private`).toEqual([true, false, false]);
  });
});

test("an AI Image's page keeps the Legendary return, Download and Delete", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "keeps", { hypium: 2, legendary: true });
  await obligation("MNC-7", async () => {
    const [kept, returned] = [await drawn(page, email), await drawn(page, email, { fact: OTHER_FACT })];
    await page.goto(`/i/${kept.slug}`);
    const file = page.waitForEvent("download");
    await id(page, "ai-image-download").click();
    expect((await file).suggestedFilename()).toContain(kept.slug);
    await id(page, "ai-image-delete").click();
    await page.getByRole("dialog").or(page.getByRole("alertdialog")).getByRole("button", { name: /delete/i }).click();
    await expect.poll(() => imagesOf(email).map((i) => i.slug), SOON).toEqual([returned.slug]);
    const before = hypiumOf(email);
    await page.goto(`/i/${returned.slug}`);
    await id(page, "ai-image-redo-open").click();
    await id(page, "ai-image-redo-confirm-button").click();
    await expect.poll(() => hypiumOf(email), SOON).toBe(before + 1);
  });
});

test("the builder's button stays in view through every step, saying why while it cannot be pressed", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "pinned", { hypium: 1 });
  await obligation("MNC-11", async () => {
    await page.goto(drawPage());
    await expect(draw(page)).toBeDisabled();
    await expect(id(page, "ai-picture-blocker")).not.toBeEmpty();
    await staysOnScreen(page, draw(page), "the drawing step");
    await onScreen(id(page, "ai-picture-blocker"), "why it cannot be drawn yet");
    await page.goto(photoPage());
    await expect(save(page)).toBeDisabled();
    await staysOnScreen(page, save(page), "the caption step");
    await onScreen(id(page, "making-foot").getByText(/choose a photo/i), "why it cannot be saved yet");
    const image = await drawn(page, email);
    await page.goto(`/i/${image.slug}`);
    await turnInto(page).click();
    await expect(save(page)).toBeEnabled(SOON);
    // The words alone are nearly one screen here, so the smallest phone is where the button has to be held.
    await page.setViewportSize({ width: 320, height: 568 });
    await staysOnScreen(page, save(page), "the caption step on an AI Image");
  });
});

test("a private Overhype lands on its page offering to make it public, with no share window", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "private", { legendary: true });
  await obligation("MNC-12", async () => {
    await page.goto(photoPage());
    await upload(page);
    await id(page, "overhype-visibility-private").click();
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ isPublic: false }]);
    await expect(madePublic(page, "overhype")).toBeVisible(SOON);
    await expect(madePublic(page, "overhype")).toHaveText(/make it public to share/i);
    await page.waitForTimeout(1_500);
    await expect(shareWindow(page)).toHaveCount(0);
  });
});

// ── Increment 2 · one way in ─────────────────────────────────────────

test("the builder first asks for an AI Image or the member's own photo, and both reach the same caption step", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "source", { hypium: 1 });
  await withExamples(page);
  await page.goto(drawPage());
  await expect(draw(page)).toBeVisible();
  await obligation("PI-5", async () => {
    await expect(source(page, "ai")).toBeChecked(SOON);
    await expect(source(page, "ai")).toHaveAccessibleName(/1 Hy/);
    await expect(source(page, "photo")).toHaveAccessibleName(/free/i);
    await expect(page.locator(`img[src*="${EXAMPLE}"]`).first(), "the gag's example shows without scrolling").toBeInViewport({ ratio: 0.5 });
    await source(page, "photo").click();
    await upload(page);
    await expect(save(page)).toBeEnabled(SOON);
    await expect(preview(page)).toBeVisible();
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: "" }]);
    expect(hypiumOf(email)).toBe(1);
    const image = await drawn(page, email);
    await carryOn(page).click();
    await expect(preview(page)).toBeVisible(SOON);
    await saveIt(page);
    expect(finishedOf(email)[0]).toMatchObject({ aiImageId: image.id });
  });
});

test("a fact offers one button, Overhype me, on its card and on its page", async ({ browser }) => {
  const { page } = await onAPhone(browser, "onebutton");
  await page.goto("/");
  await expect(id(page, "fact-card-overhype").first()).toBeVisible(SOON);
  await obligation("PI-6", async () => {
    const offers = page.locator("main").getByRole("button", { name: /make a meme|make an overhype/i });
    await expect(offers).toHaveCount(0);
    await id(page, "fact-card-overhype").first().click();
    await expect(page).toHaveURL(/\/facts\/\d+\/ai-image/, SOON);
    await page.goto(`/facts/${FACT}`);
    await expect(id(page, "fact-overhype-me")).toHaveText(/^\s*overhype me\s*$/i, SOON);
    await expect(offers).toHaveCount(0);
    await id(page, "fact-overhype-me").click();
    await expect(source(page, "ai")).toBeChecked(SOON);
  });
});

test("the old meme builder's address opens the one builder on the member's own photo", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "oldaddress");
  await page.goto(photoPage());
  await expect(page.getByRole("button", { name: "Upload new" })).toBeVisible(SOON);
  await obligation("PI-7", async () => {
    await expect(source(page, "photo")).toBeChecked(SOON);
    await expect(source(page, "ai")).toBeVisible();
    await upload(page);
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: "" }]);
  });
});

test("a fact card and the whole fact page never say meme", async ({ browser }) => {
  const { page } = await onAPhone(browser, "factwords");
  const fact = ownFact();
  await page.goto("/");
  await expect(id(page, "fact-card-overhype").first()).toBeVisible(SOON);
  await obligation("PI-13", async () => {
    await saysNoOverhype(page, "the list of facts");
    const mine = page.getByRole("button", { name: /^mine/i });
    const wholePage = async (when: string) => {
      await page.goto(`/facts/${fact}`);
      await expect(id(page, "fact-overhype-me")).toBeVisible(SOON);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect(mine).toBeVisible(SOON);
      await saysNoOverhype(page, `the fact page ${when}`);
      await mine.click();
      await page.waitForTimeout(500);
      await saysNoOverhype(page, `the fact page ${when}, on Mine`);
    };
    await wholePage("with nothing made yet");
    await page.goto(photoPage(fact));
    await upload(page);
    await saveIt(page);
    await wholePage("with one made");
    await expect(id(page, "fact-private-overhype-hint")).toBeVisible();
    await expect(id(page, "fact-overhype-grid")).toBeVisible();
  });
});

test("nothing to draw, no Hy or a refusal of AI drawing still leaves the member's own photo; an unverified account is held as today", async ({ browser }) => {
  const broke = await onAPhone(browser, "nohy");
  const refused = await onAPhone(browser, "refused", { hypium: 1 });
  const unverified = await onAPhone(browser, "unverified");
  const undrawable = ownFact();
  await nothingToDraw(broke.page, undrawable);
  await obligation("MNC-8", async () => {
    expect(hypiumOf(broke.email)).toBe(0);
    await refused.page.route(/\/picture-options/, (r) => r.fulfill({ status: 403, json: { error: "AI pictures are not available to this account.", code: "NOT_ELIGIBLE" } }));
    for (const [person, fact] of [[broke, FACT], [broke, undrawable], [refused, FACT]] as const) {
      const before = finishedOf(person.email).length;
      await person.page.goto(photoPage(fact));
      await upload(person.page);
      await saveIt(person.page);
      expect(finishedOf(person.email)).toHaveLength(before + 1);
    }
    // Ready to save while verified, so what refuses is the gate and not an empty builder.
    await unverified.page.goto(photoPage());
    await upload(unverified.page);
    await expect(save(unverified.page)).toBeEnabled(SOON);
    sql("UPDATE users SET email_verified_at = NULL WHERE email = :'email';", { email: unverified.email });
    const heldAt = async (address: RegExp, act: () => Promise<unknown>) => {
      const answer = unverified.page.waitForResponse((a) => a.request().method() === "POST" && address.test(new URL(a.url()).pathname), SOON);
      await act();
      const res = await answer;
      expect(res.status(), `${address}`).toBe(403);
      expect(await res.json()).toMatchObject({ code: "EMAIL_VERIFICATION_REQUIRED" });
    };
    await heldAt(/^\/api\/overhypes$/, () => save(unverified.page).click());
    await heldAt(/^\/api\/storage\/upload-/, () => upload(unverified.page, "second.jpg"));
    expect(finishedOf(unverified.email)).toHaveLength(0);
    await unverified.page.goto(photoPage());
    await expect(unverified.page).toHaveURL(/\/check-email/, SOON);
  });
});

test("every way into the builder still arrives with what it carried", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "contexts", { hypium: 1 });
  await obligation("MNC-9", async () => {
    // A named gag.
    const gags = sql("SELECT string_agg(id::text, ' ' ORDER BY slot) FROM fact_gags WHERE fact_id = :fact AND removed_at IS NULL;", { fact: String(FACT) }).split(" ");
    await page.goto(`${drawPage()}?gag=${gags[1]}`);
    await expect(id(page, "ai-picture-gag").nth(1)).toHaveAttribute("aria-current", "true", SOON);
    // Someone Else.
    await page.goto(`${drawPage(OTHER_FACT)}?who=someone`);
    await expect(id(page, "ai-picture-who-someone")).toHaveAttribute("aria-checked", "true", SOON);
    // An unfinished draft.
    await id(page, "ai-picture-someone-name").fill("Sam");
    await id(page, "aspect-square").click();
    await page.goto("/");
    await page.goto(drawPage(OTHER_FACT));
    await expect(id(page, "ai-picture-someone-name")).toHaveValue("Sam", SOON);
    await expect(id(page, "aspect-square")).toHaveAttribute("aria-checked", "true");
    // A drawing followed from its address, as a Library tile does.
    await readyToDraw(page);
    await draw(page).click();
    await expect(id(page, "ai-picture-drawing-progress")).toBeVisible(SOON);
    const attempt = sql("SELECT max(p.id) FROM image_prompt_attempts p JOIN users u ON u.id = p.user_id WHERE u.email = :'email';", { email });
    await page.goto("/");
    await page.goto(`${drawPage()}?attempt=${attempt}`);
    await expect(id(page, "ai-picture-drawing-progress").or(id(page, "ai-image-image")).or(save(page)).first()).toBeVisible(SOON);
    await expect(draw(page)).toHaveCount(0);
    // The fact page's Mine shortcut.
    await page.goto(`/facts/${OTHER_FACT}`);
    await page.getByRole("button", { name: /^mine/i }).click();
    await page.locator("main").getByRole("button", { name: /of this$/i }).click();
    await expect(page).toHaveURL(new RegExp(`/facts/${OTHER_FACT}/(overhype|ai-image)`), SOON);
    // Signing in on the way: back to the builder, as addressed.
    const newcomer = await arrivesSignedOut(browser, "signsin", `${drawPage()}?gag=${gags[1]}`, { hypium: 1 });
    await expect(id(newcomer.page, "ai-picture-gag").nth(1)).toHaveAttribute("aria-current", "true", SOON);
    expect(pathOf(newcomer.page)).toBe(drawPage());
  });
});

// ── Increment 3 · the button that is always there ────────────────────

test("the orange button stays in view on the fact, Overhype and AI Image pages, on a phone and a wide screen", async ({ browser }) => {
  const { page, email } = await member(browser, "always", { hypium: 1 });
  const image = await drawn(page, email);
  await page.goto(`/i/${image.slug}`);
  await turnInto(page).click();
  const finished = await saveIt(page);
  await obligation("PI-8", async () => {
    for (const [size, screen] of [[PHONE, "phone"], [COMPUTER, "wide screen"]] as const) {
      await page.setViewportSize(size);
      await page.goto(`/facts/${FACT}`);
      await staysOnScreen(page, id(page, "fact-overhype-me"), `the fact page on a ${screen}`);
      await page.goto(finished);
      await staysOnScreen(page, id(page, "overhype-share"), `the Overhype page on a ${screen}`);
      await page.goto(`/i/${image.slug}`);
      await staysOnScreen(page, turnInto(page), `the AI Image page on a ${screen}`);
    }
  });
});

test("an AI Image's page leads its maker to an Overhype first, with sharing the quiet step under it", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "leads", { hypium: 1 });
  const image = await drawn(page, email);
  await obligation("PI-9", async () => {
    const main = page.getByRole("button", { name: /^turn this into an overhype$/i });
    for (const isPublic of [false, true]) {
      sql("UPDATE user_ai_images SET is_public = :'to'::boolean WHERE permalink_slug = :'slug';", { slug: image.slug, to: String(isPublic) });
      await page.goto(`/i/${image.slug}`);
      await expect(main).toBeVisible(SOON);
      const quiet = isPublic ? id(page, "ai-image-share") : madePublic(page, "ai-image");
      await expect(isPublic ? madePublic(page, "ai-image") : id(page, "ai-image-share")).toHaveCount(0);
      await leads(main, quiet);
    }
    await main.click();
    await expect(save(page)).toBeEnabled(SOON);
    // Its fact off the site: the picture is its maker's alone, with nothing to make or share from it.
    const fact = ownFact();
    sql("UPDATE user_ai_images SET fact_id = :fact WHERE permalink_slug = :'slug'; UPDATE facts SET is_active = false WHERE id = :fact;", { fact, slug: image.slug });
    await page.goto(`/i/${image.slug}`);
    await expect(id(page, "ai-image-retained")).toBeVisible(SOON);
    await expect(main.or(id(page, "ai-image-share")).or(madePublic(page, "ai-image"))).toHaveCount(0);
    await expect(id(page, "ai-image-download")).toBeVisible();
  });
});

test("an AI Image an Overhype was made from leaves the maker's public page, its counts and search for good, and stays in their Library; one not used stays public", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "used", { hypium: 2, legendary: true });
  const visitor = await newBrowser(browser);
  // Two of one fact, so that using one is seen to hide that one alone. Their reactions tell them apart in the count.
  const image = await drawn(page, email);
  const other = await drawn(page, email);
  for (const [slug, reactions] of [[image.slug, "3"], [other.slug, "5"]] as const) {
    publish(slug);
    sql("UPDATE user_ai_images SET reaction_total = :n WHERE permalink_slug = :'slug';", { slug, n: reactions });
  }
  const handle = sql("SELECT handle FROM users WHERE email = :'email';", { email });
  /** What anyone finds of the bare pictures: on the creator's page, in its counts, in search. */
  const found = async () => {
    const { creator } = (await (await visitor.page.request.get(`/api/creators/${handle}`)).json()) as { creator: { counts: { "ai-images": number }; reactionsReceived: number } };
    const list = await (await visitor.page.request.get(`/api/creators/${handle}/ai-images`)).text();
    const search = await (await visitor.page.request.get("/api/search?q=time%20waits&type=ai-images")).text();
    const among = (text: string) => [image, other].filter((i) => text.includes(i.slug)).map((i) => i.slug);
    return { count: creator.counts["ai-images"], reactions: creator.reactionsReceived, listed: among(list), searched: among(search) };
  };
  const both = [image.slug, other.slug];
  expect(await found()).toEqual({ count: 2, reactions: 8, listed: both, searched: both });
  await page.goto(`/i/${image.slug}`);
  await turnInto(page).click();
  const finished = await saveIt(page);
  await obligation("PI-10", async () => {
    const otherOnly = { count: 1, reactions: 5, listed: [other.slug], searched: [other.slug] };
    const madePrivate = () => id(page, "overhype-visibility-private").click();
    expect(await found(), "once an Overhype was made from one").toEqual(otherOnly);
    await visitor.page.goto(`/@${handle}`);
    await expect(visitor.page.locator(`a[href="${finished}"]`).first()).toBeVisible(SOON);
    // The bare pictures have a tab of their own.
    await id(visitor.page, "creator-tab-ai-images").click();
    await expect(visitor.page.locator(`a[href="/i/${other.slug}"]`).first()).toBeVisible(SOON);
    await expect(visitor.page.locator(`a[href="/i/${image.slug}"]`)).toHaveCount(0);
    await inLibrary(page, `/i/${image.slug}`);
    await page.goto(finished);
    await madePrivate();
    await expect.poll(() => finishedOf(email)[0]!.isPublic, SOON).toBe(false);
    expect(await found(), "with that Overhype private").toEqual(otherOnly);
    const row = finishedOf(email)[0]!.id;
    await page.reload();
    await id(page, "overhype-delete").click();
    await page.getByRole("dialog").or(page.getByRole("alertdialog")).getByRole("button", { name: /delete/i }).click();
    await expect.poll(() => finishedOf(email).length, SOON).toBe(0);
    expect(await found(), "with that Overhype deleted").toEqual(otherOnly);
    // A deleted Overhype's row is erased once it can no longer be restored, and its recipe goes with it.
    expect(sql("WITH erased AS (DELETE FROM overhypes WHERE id = :id RETURNING id) SELECT count(*) FROM erased;", { id: row })).toBe("1");
    expect(await found(), "with that Overhype erased").toEqual(otherOnly);
    await inLibrary(page, `/i/${image.slug}`);
    // Used for the first time by an Overhype that is private from the start.
    await page.goto(`/i/${other.slug}`);
    await turnInto(page).click();
    await expect(save(page)).toBeEnabled(SOON);
    await madePrivate();
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ isPublic: false, aiImageId: other.id }]);
    expect(await found(), "once a private Overhype was made from the other").toEqual({ count: 0, reactions: 0, listed: [], searched: [] });
    await inLibrary(page, `/i/${other.slug}`);
  });
});

test("the Overhype and AI Image pages, their share windows and their help never say meme", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "itemwords", { hypium: 1 });
  const image = await drawn(page, email);
  publish(image.slug);
  await page.goto(`/i/${image.slug}`);
  await turnInto(page).click();
  const finished = await saveIt(page);
  // Its share window opens once by itself; a reload before that would open it over the page read below.
  await expect(shareWindow(page)).toBeVisible(SOON);
  await obligation("PI-14", async () => {
    for (const [address, noun, kind] of [[finished, "Overhype", "overhype"], [`/i/${image.slug}`, "AI Image", "ai-image"]] as const) {
      await page.goto(address);
      await expect(id(page, `${kind}-image`)).toBeVisible(SOON);
      await expect(id(page, `${kind}-owner`)).toBeVisible();
      await saysNoOverhype(page, `the ${noun} page`);
      for (const tip of await id(page, "help-tip").all()) {
        await tip.click();
        await expect(id(page, "help-tip-content").getByRole("button").first()).toBeVisible();
        await saysNoOverhype(page, `the ${noun} page's help`);
        await page.keyboard.press("Escape");
        await expect(id(page, "help-tip-content")).toHaveCount(0);
      }
      await id(page, `${kind}-share`).click();
      await expect(shareWindow(page).getByRole("heading", { name: new RegExp(`^share this ${noun}$`, "i") })).toBeVisible(SOON);
      await saysNoOverhype(page, `the ${noun}'s share window`);
    }
  });
});

test("a visitor and a signed-out reader are offered Make your own, then Share, and can report; a private item offers its maker alone", async ({ browser }) => {
  const maker = await onAPhone(browser, "offers", { hypium: 1 });
  const image = await drawn(maker.page, maker.email);
  publish(image.slug);
  await maker.page.goto(`/i/${image.slug}`);
  await turnInto(maker.page).click();
  const finished = await saveIt(maker.page);
  const stranger = await onAPhone(browser, "reader");
  const visitor = await newBrowser(browser);
  await obligation("MNC-10", async () => {
    for (const [address, kind] of [[finished, "overhype"], [`/i/${image.slug}`, "ai-image"]] as const) {
      for (const { page } of [stranger, visitor]) {
        await page.goto(address);
        const make = page.locator("main").getByRole("link", { name: /make your own/i });
        await expect(make).toBeVisible(SOON);
        await leads(make, id(page, `${kind}-share`));
        await expect(page.locator("main").getByRole("button", { name: /report/i }).first()).toBeVisible();
        await expect(turnInto(page).or(id(page, `${kind}-owner`))).toHaveCount(0);
        await expect(id(page, `${kind}-sign-up`)).toHaveCount(page === visitor.page ? 1 : 0);
        await make.click();
        await expect(page).toHaveURL(page === visitor.page ? /\/signup/ : /\/facts\/\d+\/(ai-image|overhype)/, SOON);
      }
    }
    sql("UPDATE user_ai_images SET is_public = false WHERE permalink_slug = :'slug';", { slug: image.slug });
    expect(await opensFor(stranger.page, `/i/${image.slug}`)).toBe(false);
    await maker.page.goto(`/i/${image.slug}`);
    await expect(madePublic(maker.page, "ai-image")).toBeVisible(SOON);
  });
});
