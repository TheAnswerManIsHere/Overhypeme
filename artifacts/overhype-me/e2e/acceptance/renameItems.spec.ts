/**
 * Acceptance tests for "One name everywhere", the items themselves: where an
 * AI Image and a finished Overhype live, what belongs to each, and what must
 * come through both renames untouched (docs/plans/PLAN_OVERHYPE_RENAME.md,
 * Issue #2297). LOCKED once merged: each test maps to one plan item in
 * .agents/acceptance/overhype-rename.json. What the screens say is in
 * ./renameWords.spec.ts.
 *
 * The tests of a protection follow each item through the product's own links,
 * so that they hold before, between and after the two renames (./renameKit.ts).
 * What a rename does to rows made before it is proved by the migration's own
 * tests, which a browser cannot stand in for.
 */
import type { Browser, Page } from "@playwright/test";
import { ogShellUrl } from "../../../../cloudflare/og-router/src/ogShellPath";
import { PHOTO_CONFIRMATION_HEADER } from "../helpers/photoConfirmation";
import { followSeededInvite } from "../helpers/seedInvite";
import { csrfToken } from "../helpers/testAccounts";
import { obligation, test } from "./fixture";
import {
  FACT, OTHER_FACT, account, address, createAccountHere, emailedAddress, member, newBrowser, newPhoto, offerSomeoneElse, secondGag, setUp, signInHere, sql, type Person,
} from "./purchaseKit";
import {
  DRAWN, SOON, addressOf, admin, build, bytesShown, carryOn, column, copies, decide, dialog, draw, drawingReads, drawn, drawnOf, expect, fromItsOwnAddress, inLibrary, itemsOf, names,
  onAPhoto, onAnAiImage, onlyKind, opensFor, ownFact, ownWord, part, pathOf, progress, react, readyToDraw, reportAsMe, reportSent, save, saveIt, setPublic, settled, shareLink, tabs, twins, upload, writeNews,
  type Item, type Kind,
} from "./renameKit";

// Every test has members, facts and items of its own, so they may run side by side.
test.describe.configure({ mode: "parallel" });
test.beforeAll(() => { offerSomeoneElse(); secondGag(FACT); });
test.beforeEach(() => { test.setTimeout(240_000); });

/** The preview an app draws for this link, found as the site's own router finds it for a preview reader. */
async function previewOf(page: Page, link: string): Promise<string> {
  const shell = ogShellUrl(new URL(link));
  expect(shell, `the router serves a preview for ${link}`).not.toBeNull();
  const res = await page.request.get(`${shell!.pathname}${shell!.search}`, { headers: { "user-agent": "Twitterbot/1.0" } });
  expect(res.status()).toBe(200);
  return res.text();
}
const current = (page: Page) => page.locator('main button[aria-current="page"]');
/** The items the open Library collection shows, of those named. */
const shown = async (page: Page, items: Record<string, Item>): Promise<string[]> => {
  await settled(page);
  const found: string[] = [];
  for (const [name, i] of Object.entries(items)) if (await page.locator(`main a[href$="/${i.slug}"]`).count()) found.push(name);
  return found.sort();
};
const activity = async (page: Page, slug: string): Promise<string[]> => {
  await page.goto("/activity");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await settled(page);
  return page.locator(`main a[href$="/${slug}"]`).evaluateAll((links) => links.map((a) => new URL((a as HTMLAnchorElement).href).pathname));
};
/** How many shares, and how much heat, are on record for the item as its own kind. */
const recorded = (i: Item): { shares: number; heat: number } => {
  const n = names()[i.kind];
  return {
    shares: Number(sql(`SELECT count(*) FROM share_intents WHERE item_kind = :'k' AND ${n.column} = :id;`, { k: n.kind, id: i.id })),
    heat: Number(sql("SELECT count(*) FROM heat_events WHERE item_kind = :'k' AND item_id = :id AND kind = 'share';", { k: n.kind, id: i.id })),
  };
};
/** The reactions its owner is shown on the item's page. */
const reactions = async (owner: Page, address: string): Promise<Record<string, string>> => {
  await owner.goto(address);
  await expect(part(owner, "image")).toBeVisible();
  const list = await owner.locator('main [data-testid^="reaction-count-"]').evaluateAll((els) => els.map((el) => [el.getAttribute("data-testid")!.replace("reaction-count-", ""), el.getAttribute("aria-label")!.match(/\d+/)?.[0] ?? ""]));
  return Object.fromEntries(list) as Record<string, string>;
};

/** Everything the product hands out for an item leads to `at`, and `was` opens nothing. */
async function livesAt(browser: Browser, owner: Person, i: Item, at: string, was: string): Promise<void> {
  const { page } = owner;
  expect(await addressOf(page, i), "its tile").toBe(at);
  setPublic(i, true);
  const stranger = await newBrowser(browser);
  expect(await opensFor(page, at), "its maker").toBe(true);
  const link = await shareLink(page);
  expect(new URL(link).pathname, "the link Share hands out").toBe(at);
  expect(await opensFor(stranger.page, link), "anyone with the link").toBe(true);
  expect(pathOf(stranger.page)).toBe(at);
  const preview = await previewOf(page, link);
  expect(preview, "its preview names its address").toContain(`${at}"`);
  expect(preview).not.toContain(was);
  setPublic(i, false);
  expect(await opensFor(stranger.page, at), "a private one opens for nobody else").toBe(false);
  setPublic(i, true);
  for (const { page: anyone } of [owner, stranger]) expect(await opensFor(anyone, was), `${was} is no longer its address`).toBe(false);
}

// ── Increment 1 · the AI Image ───────────────────────────────────────

test("an AI Image lives at /i/, and everything the product hands out for it leads there", async ({ browser }) => {
  const maker = await member(browser, "ai-address", { hypium: 1 });
  const image = await drawn(maker);
  await obligation("PI-1", async () => {
    await livesAt(browser, maker, image, `/i/${image.slug}`, `/o/${image.slug}`);
    writeNews(maker.email);
    expect(await activity(maker.page, image.slug), "the news that it is ready").toEqual([`/i/${image.slug}`]);
  });
});

test("the Library keeps bare pictures under My AI Images, search finds them as AI Images, and a link that promises them shows them", async ({ browser }) => {
  const maker = await member(browser, "ai-library", { hypium: 2 });
  const { page } = maker;
  const word = ownWord();
  const fact = ownFact(`{NAME} taught a ${word} to juggle.`);
  const image = await drawnOf(maker, fact);
  const finished = await onAPhoto(maker, fact);
  setPublic(image, true);
  await obligation("PI-2", async () => {
    await page.goto("/library?tab=ai-images");
    await expect(current(page)).toHaveText(/^\s*my ai images\s*$/i);
    expect(await shown(page, { image, finished })).toEqual(["image"]);
    const tile = page.locator('[data-testid^="owner-tile-"]').first();
    await expect(tile.getByRole("img", { name: "Your AI Image" })).toBeVisible();
    await tile.getByTestId("tile-menu").click();
    await page.getByTestId("tile-menu-details").click();
    await expect(dialog(page).getByRole("heading", { name: /^ai image details$/i })).toBeVisible();
    await page.keyboard.press("Escape");
    await tile.getByTestId("tile-menu").click();
    await page.getByTestId("tile-menu-delete").click();
    await expect(dialog(page).getByRole("heading", { name: /^delete this ai image\?$/i })).toBeVisible();
    await dialog(page).getByRole("button", { name: "Cancel" }).click();

    await page.goto(`/search?q=${word}&type=ai-images`);
    await onlyKind(page, /^ai images 1$/i);
    await expect(page.locator(`main a[href="/i/${image.slug}"]`)).toBeVisible();

    // Deleted, it is shown and found as what it is, and comes back.
    await page.goto("/library?tab=ai-images");
    await tile.getByTestId("tile-menu").click();
    await page.getByTestId("tile-menu-delete").click();
    await dialog(page).getByTestId("delete-confirm-delete").click();
    await expect.poll(() => shown(page, { image })).toEqual([]);
    await page.goto("/library?tab=deleted");
    await expect(page.getByRole("img", { name: /^deleted ai image$/i })).toBeVisible();
    await page.getByTestId("list-filter").getByRole("textbox").fill("AI Image");
    await expect(page.getByTestId("list-filter-count")).toHaveText(/\b1\b/);
    await page.getByRole("button", { name: /^restore$/i }).click();
    await expect(page.getByRole("img", { name: /^deleted ai image$/i })).toHaveCount(0);

    // The picture's own page promises the member their Library.
    await page.goto(`/i/${image.slug}`);
    await page.locator("main").getByRole("link", { name: "your Library" }).click();
    await expect(current(page)).toHaveText(/my ai images/i);
    expect(await shown(page, { image })).toEqual(["image"]);

    // So does the drawing screen, before the picture exists.
    await readyToDraw(page);
    await drawingReads(page, "drawing");
    await draw(page).click();
    await page.locator("main").getByRole("link", { name: "your Library" }).click(SOON);
    await expect(current(page)).toHaveText(/my ai images/i);
    await expect(page.getByTestId("my-ai-picture-drawing")).toHaveCount(1);
    await page.getByTestId("my-ai-picture-drawing").click();
    await expect(progress(page), "and it leads back to the drawing").toBeVisible();
  });
});

/** What an item must keep: who it opens for, its picture, its reactions, its shares, its reports and its news. */
async function keepsItsOwn(browser: Browser, owner: Person, i: Item): Promise<void> {
  const [stranger, david] = [await member(browser, "reader"), await admin(browser)];
  const at = await addressOf(owner.page, i);
  setPublic(i, true);
  for (const [who, page] of [["its maker", owner.page], ["a member", stranger.page], ["an admin", david]] as const) expect(await opensFor(page, at), `${who}, public`).toBe(true);
  await owner.page.goto(at);
  const same = await bytesShown(owner.page);
  await stranger.page.goto(at);
  expect(await bytesShown(stranger.page), "the same picture for everyone").toBe(same);
  await react(stranger.page, "fire");
  await react(stranger.page, "like");
  const before = recorded(i);
  await shareLink(stranger.page);
  await expect.poll(() => recorded(i), SOON).toEqual({ shares: before.shares + 1, heat: before.heat + 1 });
  expect(await reactions(owner.page, at)).toEqual({ fire: "1", like: "1" });
  expect(await activity(owner.page, i.slug), "news of its reactions leads to it").toContain(at);

  // A report hides it, is counted against it, leads the admin back to it, and leaves nothing behind once dismissed.
  const report = await reportAsMe(stranger.page, at);
  expect(await opensFor(stranger.page, at), "hidden while it is reviewed").toBe(false);
  await david.goto(`/admin/reports?report=${report}`);
  await expect(david.getByTestId("report-card")).toContainText("1 report on this item");
  await expect(david.getByTestId("report-card").getByRole("link", { name: "Where it was shown" })).toHaveAttribute("href", at);
  await decide(david, report, "dismiss");
  expect(await opensFor(stranger.page, at), "back once the report is dismissed").toBe(true);
  expect(await reactions(owner.page, at)).toEqual({ fire: "1", like: "1" });
  expect(await bytesShown(owner.page), "still the same picture").toBe(same);

  setPublic(i, false);
  expect([await opensFor(owner.page, at), await opensFor(david, at), await opensFor(stranger.page, at)], "private: its maker and an admin only").toEqual([true, true, false]);
}

test("an AI Image opens for the same people with the same picture, reactions, shares, reports and news", async ({ browser }) => {
  const maker = await member(browser, "ai-keeps", { hypium: 1 });
  const image = await drawn(maker);
  await obligation("MNC-1", () => keepsItsOwn(browser, maker, image));
});

/** Reports a picture as involving a minor, on the site's own form. Answers the report. */
async function reportMinor(page: Page, address: string): Promise<string> {
  await fromItsOwnAddress(page);
  await page.goto(`/report?category=minor&link=${encodeURIComponent(new URL(address, page.url()).href)}`);
  await page.getByRole("checkbox", { name: /good faith/i }).check();
  await page.getByTestId("report-submit").click();
  return reportSent(page);
}
async function handToChildSafety(david: Page, report: string): Promise<string> {
  await david.goto(`/admin/reports?report=${report}`);
  const card = david.getByTestId("report-card");
  await card.getByTestId("child-safety-open").click();
  await card.getByTestId("child-safety-confirm").click();
  await expect(card.getByText(/^Closed .*child_safety/)).toBeVisible({ timeout: 20_000 });
  return sql("SELECT quarantine_id FROM content_reports WHERE id = :r;", { r: report });
}

test("a report, a restriction and a child-safety case stay with their own item, though an AI Image and an Overhype share a number", async ({ browser }) => {
  test.setTimeout(420_000); // seven reports, seven decisions and the visits between them: 3.1 to 3.8 minutes on CI when it passes
  const maker = await member(browser, "reports", { hypium: 2, legendary: true });
  const [one, two] = [await member(browser, "reporter"), await member(browser, "reporter2")];
  const pair = await twins(maker);
  const at = { aiImage: await addressOf(maker.page, pair.aiImage), finished: await addressOf(maker.page, pair.finished) };
  const david = await admin(browser);
  const open = async () => ({ aiImage: await opensFor(one.page, at.aiImage), finished: await opensFor(one.page, at.finished) });
  await obligation("MNC-10", async () => {
    expect(pair.aiImage.id, "one number, two items").toBe(pair.finished.id);
    expect(await open()).toEqual({ aiImage: true, finished: true });
    for (const kind of ["aiImage", "finished"] as Kind[]) {
      const other = kind === "aiImage" ? "finished" : "aiImage";
      const first = await reportAsMe(one.page, at[kind]);
      expect(await open(), `a report on the ${kind} hides it alone`).toEqual({ [kind]: false, [other]: true });
      await decide(david, first, "dismiss");
      expect(await open(), "and dismissing it lifts that").toEqual({ aiImage: true, finished: true });
    }
    // A decision on one lifts only its own restriction: the other stays hidden by its own report.
    const [onImage, onFinished] = [await reportAsMe(two.page, at.aiImage), await reportAsMe(two.page, at.finished)];
    expect(await open()).toEqual({ aiImage: false, finished: false });
    await decide(david, onImage, "dismiss");
    expect(await open()).toEqual({ aiImage: true, finished: false });
    await decide(david, onFinished, "dismiss");

    // Child safety: two reports on one item are one case; the item that shares its number has a case of its own.
    const [a, b] = [await reportMinor(one.page, at.aiImage), await reportMinor(two.page, at.aiImage)];
    const case1 = await handToChildSafety(david, a);
    expect(await handToChildSafety(david, b), "a later report joins the item's own case").toBe(case1);
    expect(await open(), "and holds that item alone").toEqual({ aiImage: false, finished: true });
    const case2 = await handToChildSafety(david, await reportMinor(two.page, at.finished));
    expect(case2).not.toBe(case1);
    await david.goto(`/admin/reports?report=${a}`);
    await expect(david.getByTestId("report-card")).toContainText("child safety governs it");
    // What the reports placed can be lifted; what child safety holds cannot, and the item stays hidden.
    const held = david.getByTestId("report-card").getByRole("listitem").filter({ hasText: "child safety governs it" });
    await expect(held.first()).toBeVisible();
    await expect(held.getByRole("button")).toHaveCount(0);
    const lifts = david.getByTestId("report-card").getByRole("button", { name: "Lift this" });
    for (let left = await lifts.count(); left > 0; left -= 1) {
      await lifts.first().click();
      const confirm = david.getByTestId(/^lift-\d+-confirm$/);
      await confirm.click();
      await expect(confirm).toHaveCount(0); // while it runs it reads "Working…", so the count below drops before it is done
      await expect(lifts).toHaveCount(left - 1);
    }
    expect((await open()).aiImage).toBe(false);
  });
});

// ── Increment 2 · the finished Overhype ──────────────────────────────

test("a finished Overhype lives at /o/, and everything the product hands out for it leads there", async ({ browser }) => {
  const submitter = await member(browser, "submitter");
  const maker = await member(browser, "address");
  const word = ownWord();
  const fact = ownFact(`{NAME} out-stared a ${word}.`, submitter.email);
  await build(maker.page, "photo", fact);
  await upload(maker.page);
  await expect(save(maker.page)).toBeEnabled();
  await save(maker.page).click();
  await expect.poll(() => itemsOf(maker.email, "finished").length, SOON).toBe(1);
  const made = itemsOf(maker.email, "finished")[0]!;
  await obligation("PI-3", async () => {
    await expect.poll(() => pathOf(maker.page), "saving lands on it").toBe(`/o/${made.slug}`);
    expect(await activity(submitter.page, made.slug), "the news for whoever submitted the fact").toEqual([`/o/${made.slug}`]);
    await livesAt(browser, maker, made, `/o/${made.slug}`, `/m/${made.slug}`);
    await submitter.page.goto(`/facts/${fact}`);
    await expect(submitter.page.locator(`main a[href="/o/${made.slug}"]`).first(), "the fact's own gallery").toBeVisible();
    const handle = sql("SELECT handle FROM users WHERE email = :'email';", { email: maker.email });
    await maker.page.goto(`/@${handle}`);
    await expect(maker.page.locator(`main a[href="/o/${made.slug}"]`).first(), "the maker's public page").toBeVisible();
  });
});

test("the Library opens on My Overhypes, with every finished Overhype and nothing else, and search finds them as Overhypes", async ({ browser }) => {
  const maker = await member(browser, "library", { hypium: 2 });
  const { page } = maker;
  const word = ownWord();
  const fact = ownFact(`{NAME} knitted a ${word} from thunder.`);
  const used = await drawnOf(maker, fact);
  const onAi = await onAnAiImage(maker, used);
  const unused = await drawnOf(maker, fact);
  const onPhoto = await onAPhoto(maker, fact);
  setPublic(unused, true);
  const all = { onAi, onPhoto, used, unused };
  await obligation("PI-4", async () => {
    await page.goto("/library");
    await expect(current(page)).toHaveText(/^\s*my overhypes\s*$/i);
    expect((await tabs(page).allInnerTexts()).slice(0, 3).map((t) => t.trim().toLowerCase())).toEqual(["my overhypes", "my ai images", "my photos"]);
    expect(await shown(page, all)).toEqual(["onAi", "onPhoto"]);
    await page.goto("/library?tab=overhypes");
    await expect(current(page)).toHaveText(/my overhypes/i);
    expect(await shown(page, all)).toEqual(["onAi", "onPhoto"]);
    await page.goto("/library?tab=ai-images");
    expect(await shown(page, all)).toEqual(["unused", "used"]);
    await page.goto(`/o/${onPhoto.slug}`);
    await page.locator("main").getByRole("link", { name: "your Library" }).click();
    await expect(current(page)).toHaveText(/my overhypes/i);
    expect(await shown(page, all)).toEqual(["onAi", "onPhoto"]);

    await page.goto(`/search?q=${word}&type=overhypes`);
    await onlyKind(page, /^overhypes 2$/i);
    expect(await shown(page, all)).toEqual(["onAi", "onPhoto"]);
    await page.goto(`/search?q=${word}`);
    await expect(page.getByRole("heading", { name: /^overhypes 2$/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^ai images 1$/i }), "a used one is not in search").toBeVisible();
  });
});

test("a finished Overhype opens for the same people with the same picture, reactions, shares, reports and news, its larger file included", async ({ browser }) => {
  const maker = await member(browser, "keeps", { hypium: 1, legendary: true });
  const { page } = maker;
  const made = await onAPhoto(maker);
  await obligation("MNC-2", async () => {
    await keepsItsOwn(browser, maker, made);
    setPublic(made, true);
    await page.goto(await addressOf(page, made));
    const own = await bytesShown(page);
    await part(page, "max-it-open").click();
    await dialog(page).getByRole("button", { name: /max it/i }).click();
    await expect(part(page, "max-it-done")).toBeVisible({ timeout: 90_000 });
    // The page keeps its own picture; the full-screen view and the download are the larger file.
    await page.reload();
    expect(await bytesShown(page)).toBe(own);
    await part(page, "image-open").click();
    const large = dialog(page).getByRole("img").first();
    await expect.poll(() => large.evaluate((el) => (el as HTMLImageElement).naturalWidth), SOON).toBeGreaterThan(Number(await part(page, "image").evaluate((el) => (el as HTMLImageElement).naturalWidth)));
    await page.keyboard.press("Escape");
    const file = page.waitForEvent("download");
    await part(page, "download").click();
    expect((await file).suggestedFilename()).toContain(made.slug);
    // Its smaller copy, which lists and previews use.
    const { tile } = await inLibrary(page, made.slug);
    await expect.poll(() => tile.getByRole("img").first().evaluate((el) => (el as HTMLImageElement).naturalWidth), SOON).toBeGreaterThan(0);
  });
});

test("an Overhype and an AI Image that share a number keep their own reactions, shares, heat and news", async ({ browser }) => {
  const maker = await member(browser, "twins", { hypium: 1, legendary: true });
  const reader = await member(browser, "twinreader");
  const pair = await twins(maker);
  const at = { aiImage: await addressOf(maker.page, pair.aiImage), finished: await addressOf(maker.page, pair.finished) };
  await obligation("MNC-3", async () => {
    expect(pair.aiImage.id).toBe(pair.finished.id);
    await reader.page.goto(at.finished);
    await react(reader.page, "fire");
    await shareLink(reader.page);
    await expect.poll(() => recorded(pair.finished), SOON).toEqual({ shares: 1, heat: 1 });
    expect(recorded(pair.aiImage), "nothing lands on the other").toEqual({ shares: 0, heat: 0 });
    expect(await reactions(maker.page, at.finished)).toEqual({ fire: "1" });
    expect(await reactions(maker.page, at.aiImage)).toEqual({});

    await reader.page.goto(at.aiImage);
    await react(reader.page, "laugh");
    await shareLink(reader.page);
    await expect.poll(() => recorded(pair.aiImage), SOON).toEqual({ shares: 1, heat: 1 });
    expect(recorded(pair.finished)).toEqual({ shares: 1, heat: 1 });
    expect(await reactions(maker.page, at.finished)).toEqual({ fire: "1" });
    expect(await reactions(maker.page, at.aiImage)).toEqual({ laugh: "1" });
    for (const kind of ["aiImage", "finished"] as Kind[]) expect(await activity(maker.page, pair[kind].slug), `news of the ${kind}'s reactions`).toContain(at[kind]);
  });
});

test("each Library collection filters, counts, deletes, restores, publishes and labels its own items", async ({ browser }) => {
  const maker = await member(browser, "collections", { hypium: 2, legendary: true });
  const { page } = maker;
  // Tall enough that a tile's menu opens on screen.
  await page.setViewportSize({ width: 1440, height: 1300 });
  const [one, two] = [ownWord(), ownWord()];
  const [factOne, factTwo] = [ownFact(`{NAME} folded a ${one}.`), ownFact(`{NAME} ironed a ${two}.`)];
  const image = { one: await drawnOf(maker, factOne), two: await drawnOf(maker, factTwo) };
  const onAi = await onAnAiImage(maker, image.one);
  const onPhoto = await onAPhoto(maker, factTwo);
  await obligation("MNC-4", async () => {
    for (const [first, second, noun] of [[onAi, onPhoto, /overhype/i], [image.one, image.two, /ai image/i]] as const) {
      const { tab } = await inLibrary(page, first.slug);
      const both = { first, second };
      const filter = page.getByTestId("list-filter").getByRole("textbox");
      await filter.fill(one);
      await expect(page.getByTestId("list-filter-count")).toHaveText(/\b1\b/);
      expect(await shown(page, both), `${tab}: the filter narrows it`).toEqual(["first"]);
      await page.getByTestId("list-filter").getByRole("button", { name: "Clear filter" }).click();
      await expect.poll(() => shown(page, both)).toEqual(["first", "second"]);

      // Private and public, from the tile.
      const tile = page.locator('[data-testid^="owner-tile-"]').filter({ has: page.locator(`a[href$="/${second.slug}"]`) });
      const was = column(second, "is_public");
      await tile.getByTestId("tile-menu").click();
      await page.getByRole("menuitem", { name: /private|public/i }).click();
      await expect.poll(() => column(second, "is_public"), SOON).not.toBe(was);

      // Deleted, found among the deleted by the kind it is shown as, and put back where it was.
      await page.reload();
      await tile.getByTestId("tile-menu").click();
      await page.getByTestId("tile-menu-delete").click();
      await dialog(page).getByTestId("delete-confirm-delete").click();
      await expect.poll(() => shown(page, both), `${tab}: the other stays`).toEqual(["first"]);
      await page.goto("/library?tab=deleted");
      const deleted = page.getByTestId("deleted-item-open");
      await expect(deleted).toHaveCount(1);
      const label = (await page.getByRole("img", { name: /^deleted /i }).getAttribute("alt"))!.replace(/^deleted /i, "");
      await page.getByTestId("list-filter").getByRole("textbox").fill(label);
      await expect(page.getByTestId("list-filter-count")).toHaveText(/\b1\b/);
      await expect(deleted).toHaveCount(1);
      await page.getByTestId("list-filter").getByRole("textbox").fill("photo");
      await expect(page.getByTestId("list-filter-empty"), "another kind's name does not find it").toBeVisible();
      await page.getByTestId("list-filter").getByRole("button", { name: "Clear filter" }).click();
      await page.getByRole("button", { name: /^restore$/i }).click();
      await expect(deleted).toHaveCount(0);
      expect((await inLibrary(page, second.slug)).tab, `back in its own collection (${noun})`).toBe(tab);
    }
    // "Made with AI" tells the two Overhypes apart.
    await expect((await inLibrary(page, onAi.slug)).tile.getByText("Made with AI")).toBeVisible();
    await expect((await inLibrary(page, onPhoto.slug)).tile.getByText("Made with AI")).toHaveCount(0);
  });
});

test("a full Library collection pages, a hidden item shows its card, and a drawing or a failure waits with the AI Images", async ({ browser }) => {
  const maker = await member(browser, "full", { hypium: 1 });
  const reader = await member(browser, "fullreader");
  const { page } = maker;
  const image = await drawn(maker);
  const made = await onAPhoto(maker);
  setPublic(image, true);
  await obligation("MNC-4", async () => {
    for (const i of [made, image]) {
      const { address, tab } = await inLibrary(page, i.slug);
      const card = page.getByTestId("library-hidden-for-review");
      await expect(card).toHaveCount(0);
      const report = await reportAsMe(reader.page, address);
      await page.reload();
      await expect(card, `${tab}: hidden for review`).toHaveCount(1);
      expect(await shown(page, { i })).toEqual([]);
      await decide(await admin(browser), report, "dismiss");
      copies(i, 50);
      await inLibrary(page, itemsOf(maker.email, i.kind)[0]!.slug);
      const tiles = page.locator('[data-testid^="owner-tile-"]');
      await expect(tiles, `${tab}: its first page`).toHaveCount(48);
      await page.getByRole("button", { name: /^load more$/i }).click();
      await expect(tiles, `${tab}: and the rest`).toHaveCount(51);
      await expect(page.getByRole("button", { name: /^load more$/i })).toHaveCount(0);
    }
    for (const status of ["drawing", "failed"] as const) {
      await drawingReads(page, status);
      const waiting = page.getByTestId(status === "drawing" ? "my-ai-picture-drawing" : "my-ai-picture-failed");
      await inLibrary(page, itemsOf(maker.email, "finished")[0]!.slug);
      await expect(waiting, "never among the finished ones").toHaveCount(0);
      await inLibrary(page, itemsOf(maker.email, "aiImage")[0]!.slug);
      await expect(waiting).toHaveCount(1);
      if (status === "failed") await expect(waiting).toContainText("Your Hypium was returned.");
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }
  });
});

test("a photo confirmed under earlier words is not asked about again", async ({ browser }) => {
  const maker = await member(browser, "confirmed");
  const { page, email } = maker;
  await onAPhoto(maker);
  // Confirmed as a member did before the words last changed.
  expect(sql(`WITH earlier AS (UPDATE legal_acceptances l SET version = '2026-01-01' FROM users u WHERE u.id = l.user_id AND u.email = :'email' AND l.upload_object_path IS NOT NULL RETURNING 1) SELECT count(*) FROM earlier;`, { email })).toBe("1");
  await obligation("MNC-6", async () => {
    await build(page, "photo", OTHER_FACT);
    await page.getByRole("button", { name: "My photos" }).click();
    await expect(save(page)).toBeEnabled();
    await expect(page.getByTestId("photo-confirmation")).toHaveCount(0);
    await saveIt(maker);
    expect(itemsOf(email, "finished")).toHaveLength(2);
  });
});

test("an upload form opened before a change of words is told to reload and confirm, and uploads nothing", async ({ browser }) => {
  const { page, email } = await member(browser, "staleform");
  const stored = () => sql("SELECT count(*) FROM upload_image_metadata m JOIN users u ON u.id = m.user_id WHERE u.email = :'email';", { email });
  await obligation("MNC-6", async () => {
    const { version } = (await (await page.request.get("/api/photo-confirmation")).json()) as { version: string };
    // The words in force on 2026-12-25, or, while they still are, the ones a form opened before them would carry.
    const superseded = version === "2026-11-30" ? "2026-11-29" : "2026-11-30";
    // What such a form sends, and where: the address it was built with, whatever the site calls it now.
    const res = await page.request.post("/api/storage/upload-meme", {
      headers: { "Content-Type": "image/jpeg", "X-CSRF-Token": await csrfToken(page), [PHOTO_CONFIRMATION_HEADER]: superseded }, data: newPhoto().buffer,
    });
    expect(res.status()).toBe(409);
    expect(await res.json()).toMatchObject({ error: "photo_confirmation_outdated", message: expect.stringMatching(/reload and confirm/i) as unknown });
    // And what its member reads.
    await page.route(/\/api\/storage\/upload-/, (r) => r.continue({ url: new URL("/api/storage/upload-meme", r.request().url()).href, headers: { ...r.request().headers(), [PHOTO_CONFIRMATION_HEADER.toLowerCase()]: superseded } }));
    await build(page, "photo");
    await upload(page);
    await expect(page.getByText(/confirm (the|this) photo|reload and confirm/i).filter({ visible: true }).first()).toBeVisible();
    await expect(save(page), "with nothing to save").toBeDisabled();
    expect(stored()).toBe("0");
  });
});

test("every way into the builder still arrives with what it carried", async ({ browser }) => {
  const maker = await member(browser, "contexts", { hypium: 3 });
  const { page, email } = maker;
  const gags = sql("SELECT string_agg(id::text, ' ' ORDER BY slot) FROM fact_gags WHERE fact_id = :fact AND removed_at IS NULL;", { fact: String(FACT) }).split(" ");
  const gag = (p: Page) => p.getByTestId("ai-picture-gag").nth(1);
  const someone = page.getByTestId("ai-picture-who-someone");
  await obligation("MNC-7", async () => {
    await build(page, "ai", OTHER_FACT);
    const other = pathOf(page);
    await build(page, "ai");
    const builder = pathOf(page);
    // A named gag, and Someone Else.
    await page.goto(`${builder}?gag=${gags[1]}`);
    await expect(gag(page)).toHaveAttribute("aria-current", "true");
    await page.goto(`${other}?who=someone`);
    await expect(someone).toHaveAttribute("aria-checked", "true");
    // An unfinished draft of the drawing.
    await page.getByTestId("ai-picture-someone-name").fill("Sam");
    await page.getByTestId("aspect-square").click();
    await page.goto("/");
    await page.goto(other);
    await expect(page.getByTestId("ai-picture-someone-name")).toHaveValue("Sam");
    await expect(page.getByTestId("aspect-square")).toHaveAttribute("aria-checked", "true");
    // An unfinished caption, on the member's own photo.
    await build(page, "photo");
    await upload(page);
    await page.getByTestId("aspect-portrait").click();
    await expect(save(page)).toBeEnabled();
    const captioning = pathOf(page);
    await page.goto("/");
    await page.goto(captioning);
    await expect(save(page), "the photo is still chosen").toBeEnabled();
    await expect(page.getByTestId("aspect-portrait")).toHaveAttribute("aria-checked", "true");
    // Back from Pricing, having bought: the same draft.
    await part(page, "visibility-private").click({ force: true });
    await page.getByTestId("unified-upgrade-cta").click();
    await expect(page.getByTestId("pricing-page")).toBeVisible();
    await page.getByTestId("pricing-join").click();
    await page.getByTestId("stripe-stub-pay").click();
    await expect.poll(() => pathOf(page), { message: "back in the builder", timeout: 30_000 }).toBe(captioning);
    await expect(save(page)).toBeEnabled();
    await expect(page.getByTestId("aspect-portrait")).toHaveAttribute("aria-checked", "true");
    await saveIt(maker);
    // A drawing followed from the Library.
    await readyToDraw(page);
    await drawingReads(page, "drawing");
    await draw(page).click();
    await page.locator("main").getByRole("link", { name: "your Library" }).click(SOON);
    await page.getByTestId("my-ai-picture-drawing").click();
    await expect(progress(page)).toBeVisible();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await expect(carryOn(page).or(save(page)).first(), "and it goes on to the caption").toBeVisible(DRAWN);
    // An AI Image's own button carries that picture.
    await expect.poll(() => itemsOf(email, "aiImage").length, DRAWN).toBe(1);
    const image = itemsOf(email, "aiImage")[0]!;
    const made = await onAnAiImage(maker, image);
    expect(column(made, "image_source->>'aiImageId'")).toBe(image.id);
    // Signing in on the way.
    const newcomer = await newBrowser(browser, account("signsin", { hypium: 1 }));
    await newcomer.page.goto(`${builder}?gag=${gags[1]}`);
    await newcomer.page.waitForURL(/\/(signup|login)/);
    await signInHere(newcomer.page, newcomer.email);
    await expect(gag(newcomer.page)).toHaveAttribute("aria-current", "true");
    expect(pathOf(newcomer.page)).toBe(builder);
    // Creating an account on the way: by the emailed link and set-up, still to the gag they chose.
    const joining = (await newBrowser(browser)).page;
    const [joiner, since] = [address("joins"), new Date()];
    await followSeededInvite(joining);
    await joining.goto(`${builder}?gag=${gags[1]}`);
    await joining.waitForURL(/\/(signup|login)/);
    await createAccountHere(joining, joiner);
    await joining.goto(await emailedAddress(joiner, "/verify-email", since));
    await setUp(joining);
    await joining.getByRole("button", { name: /skip/i }).click();
    await expect(gag(joining)).toHaveAttribute("aria-current", "true");
    expect(pathOf(joining)).toBe(builder);
  });
});

test("a free member still may not make an Overhype private or pass the daily limit, and a Legendary member still may", async ({ browser }) => {
  const people = { free: await member(browser, "tierfree"), legendary: await member(browser, "tierlegend", { legendary: true }) };
  await obligation("MNC-9", async () => {
    for (const [tier, person] of Object.entries(people)) {
      const { page, email } = person;
      const made = await onAPhoto(person);
      const { tile } = await inLibrary(page, made.slug);
      await tile.getByTestId("tile-menu").click();
      await page.getByRole("menuitem", { name: /private/i }).click();
      if (tier === "free") {
        await expect(dialog(page)).toContainText(/go legendary/i);
        await page.keyboard.press("Escape");
        // Asked for directly, the server refuses too: the control's own request, sent without its lock.
        const kind = (await addressOf(page, made)).split("/")[1];
        const api = kind === "m" ? "memes" : "overhypes";
        const res = await page.request.patch(`/api/${api}/${made.slug}/visibility`, { headers: { "X-CSRF-Token": await csrfToken(page) }, data: { isPublic: false } });
        expect(res.status()).toBe(403);
        expect(column(made, "is_public")).toBe("t");
      } else {
        await expect.poll(() => column(made, "is_public"), SOON).toBe("f");
      }
      // The day's limit: 30 for free, 200 for Legendary, who passes 30 on the way.
      const limit = tier === "free" ? 30 : 200;
      copies(made, 29 - (tier === "free" ? 1 : 0));
      await onAPhoto(person, OTHER_FACT);
      if (tier === "legendary") copies(made, limit - 31);
      const full = itemsOf(email, "finished").length;
      expect(full, `${tier}: saved up to the limit`).toBe(limit);
      await build(page, "photo", ownFact("{NAME} counted past the limit."));
      await upload(page);
      const answered = page.waitForResponse((r) => r.request().method() === "POST" && /\/api\/(memes|overhypes)$/.test(new URL(r.url()).pathname));
      await save(page).click();
      expect((await answered).status(), `${tier}: the one past ${limit} is refused`).toBe(429);
      expect(itemsOf(email, "finished")).toHaveLength(full);
    }
  });
});
