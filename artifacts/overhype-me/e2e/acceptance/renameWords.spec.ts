/**
 * Acceptance tests for "One name everywhere", the words: what the screens,
 * messages, previews, help, emails, legal pages and admin console call an
 * Overhype and an AI Image (docs/plans/PLAN_OVERHYPE_RENAME.md, Issue #2297).
 * LOCKED once merged: each test maps to one plan item in
 * .agents/acceptance/overhype-rename.json. Where the items live is in
 * ./renameItems.spec.ts.
 *
 * Each test reads what a person reads, screen readers' words included, on
 * screens really reached, and says what must be there as well as what must
 * not. Words a person wrote are theirs and are left out of the reading.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Locator, Page } from "@playwright/test";
import { ogShellUrl } from "../../../../cloudflare/og-router/src/ogShellPath";
import { capturedEmails, type CapturedEmail } from "../helpers/mailSink";
import { TEST_ACCOUNT_PASSWORD, csrfToken } from "../helpers/testAccounts";
import { obligation, test } from "./fixture";
import { choice, handedOver, visit } from "./sharingKit";
import { FACT, OTHER_FACT, account, member, newBrowser, newPhoto, setUp, signInHere, sql } from "./purchaseKit";
import {
  Said, WRITTEN, addressOf, admin, build, copies, decide, dialog, drawn, expect, inLibrary, itemsOf, names, onAPhoto, ownFact, ownWord, part, picture, react, reportAsMe, save,
  setPublic, settled, tabs, upload, wordsOf, writeNews, type Item,
} from "./renameKit";

test.describe.configure({ mode: "parallel" });
test.beforeEach(() => { test.setTimeout(300_000); });

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const handleOf = (email: string): string => sql("SELECT handle FROM users WHERE email = :'email';", { email });
const h1 = (page: Page) => page.getByRole("heading", { level: 1 });
/** A dead end is headed by what happened, at whatever level. */
const anyHeading = (page: Page) => page.getByRole("heading");
const remove = (i: Item): string => sql(`UPDATE ${names()[i.kind].table} SET deleted_at = now(), purge_after = now() + interval '30 days' WHERE id = :id;`, { id: i.id });
/** Presses a locked control, reads the offer it opens and closes it. */
async function readOffer(page: Page, said: Said, control: Locator, where: string, says?: RegExp): Promise<void> {
  await control.first().click({ force: true });
  await expect(dialog(page), `${where} opens its offer`).toContainText(/go legendary/i);
  if (says) await expect(dialog(page).getByRole("listitem").first(), `${where} names what it unlocks`).toHaveText(says);
  await said.page(page, where);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
}

/** Opens Profile's account deletion, which says what it does before it asks. */
async function askToLeave(page: Page): Promise<void> {
  await page.goto("/profile");
  await page.getByRole("button", { name: /^delete my account…$/i }).click();
  await expect(page.getByText("What happens")).toBeVisible();
}
/** Goes through with it. */
async function leave(page: Page): Promise<void> {
  await page.getByRole("checkbox", { name: /can't be undone/i }).check();
  await page.locator("#delete-password").fill(TEST_ACCOUNT_PASSWORD);
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/users/me/deletion"));
  await page.getByRole("button", { name: /^delete my account$/i }).click();
  expect((await answered).ok(), "the deletion is taken").toBe(true);
  // It signs them out everywhere, which leaves the page.
  await page.waitForURL((u) => u.pathname !== "/profile");
  await settled(page);
}

// ── Increment 2 · what members read ──────────────────────────────────

test("no Library, public page, search, profile or activity screen calls anything a meme", async ({ browser }) => {
  const maker = await member(browser, "words", { hypium: 1 });
  const { page } = maker;
  const word = ownWord();
  const fact = ownFact(`{NAME} mislaid a ${word} on purpose.`);
  const image = await drawn(maker, FACT);
  const made = await onAPhoto(maker, fact);
  setPublic(image, true);
  const handle = handleOf(maker.email);
  const empty = await member(browser, "wordsempty");
  await obligation("PI-5", async () => {
    const said = new Said();
    // Every Library collection, with something in it and with nothing.
    for (const [who, person] of [["a maker", maker], ["a newcomer", empty]] as const) {
      await person.page.goto("/library");
      await expect(tabs(person.page)).toHaveCount(7);
      for (let i = 0; i < 7; i += 1) {
        await tabs(person.page).nth(i).click();
        await expect(tabs(person.page).nth(i)).toHaveAttribute("aria-current", "page");
        await settled(person.page);
        await said.page(person.page, `${who}'s Library, ${(await tabs(person.page).nth(i).innerText()).trim()}`);
      }
    }
    // Its tiles: the menu, Details, and the delete confirmation.
    const { tile } = await inLibrary(page, made.slug);
    await expect(tile.getByRole("img", { name: "Your Overhype" })).toBeVisible();
    for (const [item, shows] of [["details", /overhype details/i], ["delete", /delete this overhype\?/i], ["share", /share this overhype/i]] as const) {
      await tile.getByTestId("tile-menu").click();
      await said.page(page, "a tile's menu");
      await page.getByTestId(`tile-menu-${item}`).click();
      await expect(dialog(page).getByRole("heading", { name: shows })).toBeVisible();
      await said.page(page, `a tile's ${item}`);
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);
    }
    // Deleted, and what the deleted photo's confirmation says of what was made with it.
    remove(made);
    await said.screen(page, "/library?tab=deleted", page.getByTestId("deleted-item-open"));
    await expect(page.getByRole("img", { name: /^deleted overhype$/i })).toBeVisible();
    await page.getByRole("button", { name: /^restore$/i }).click();
    await expect(page.getByTestId("deleted-item-open")).toHaveCount(0);
    await said.page(page, "restoring one");
    await page.goto("/library?tab=photos");
    await page.getByTestId("tile-menu").first().click();
    await page.getByTestId("tile-menu-delete").click();
    await expect(dialog(page)).toContainText(/overhypes/i);
    await said.page(page, "deleting a photo");
    await page.keyboard.press("Escape");

    // The public page, as anyone sees it.
    const visitor = await newBrowser(browser);
    await said.screen(visitor.page, `/@${handle}`, visitor.page.getByTestId("creator-name"));
    const kinds = visitor.page.getByRole("tablist", { name: "What they made" }).getByRole("tab");
    await expect(kinds.filter({ hasText: /^overhypes/i })).toHaveCount(1);
    await expect(kinds.filter({ hasText: /^ai images/i })).toHaveCount(1);
    for (const tab of await kinds.all()) { await tab.click(); await settled(visitor.page); await said.page(visitor.page, "a tab of the public page"); }
    await said.screen(visitor.page, "/@nobodyhasthishandle", h1(visitor.page));

    // Search: before a word is typed, suggestions, results, one kind, and none.
    await said.screen(page, "/search", page.getByTestId("search-prompt"));
    await said.screen(page, `/search?q=${word}`, page.getByTestId("search-results"));
    await expect(page.getByRole("heading", { name: /^overhypes 1$/i })).toBeVisible();
    await said.screen(page, `/search?q=${ownWord()}`, page.getByTestId("search-no-matches"));
    await page.goto("/");
    const box = page.getByRole("combobox").or(page.getByRole("searchbox")).filter({ visible: true }).first();
    await box.fill(word);
    await expect(page.getByRole("option").first()).toBeVisible();
    await said.page(page, "search suggestions");

    // Profile and Activity.
    await said.screen(page, "/profile", page.getByRole("heading", { name: /^account$/i }));
    await said.screen(empty.page, "/profile", empty.page.getByRole("heading", { name: /^account$/i }));
    await said.screen(page, "/activity", page.getByRole("heading", { name: /activity feed/i }));
    await said.screen(empty.page, "/activity", empty.page.getByRole("heading", { name: /activity feed/i }));
    said.never(35);
  });
});

test("pricing, sign-up, set-up, photo confirmation, reporting, support and every dead end say Overhype", async ({ browser }) => {
  const maker = await member(browser, "forms", { hypium: 1 });
  const { page } = maker;
  const image = await drawn(maker);
  const made = await onAPhoto(maker);
  const [at, atImage] = [await addressOf(page, made), await addressOf(page, image)];
  setPublic(image, true);
  const visitor = (await newBrowser(browser)).page;
  const leaving = await member(browser, "leaving");
  // Someone who has verified their address and not yet set up.
  const joining = await newBrowser(browser, account("joining"));
  sql("UPDATE users SET onboarding_completed_at = NULL, registered_under_onboarding = true, pronouns = NULL, date_of_birth = NULL WHERE email = :'email';", { email: joining.email });
  // Someone who has not agreed to the current terms.
  const asked = await newBrowser(browser, account("terms"));
  sql("DELETE FROM legal_acceptances l USING users u WHERE u.id = l.user_id AND u.email = :'email';", { email: asked.email });
  await obligation("PI-5", async () => {
    const said = new Said();
    await said.screen(page, "/pricing", page.getByTestId("pricing-offers"));
    await said.screen(visitor, "/pricing", visitor.getByTestId("pricing-offers"));
    await said.screen(visitor, "/login", visitor.getByRole("tab", { name: /sign in/i }));
    await said.screen(visitor, "/signup", visitor.getByRole("tab", { name: /create account/i }));
    // Every locked control a free member meets, and the offer it opens.
    for (const address of [at, atImage]) {
      await page.goto(address);
      await expect(picture(page)).toBeVisible();
      const locked = (name: RegExp) => page.locator("main").getByRole("button", { name });
      await readOffer(page, said, locked(/^max it \(comes with legendary\)/i), `Max it at ${address}`);
      await readOffer(page, said, locked(/^private/i), `Private at ${address}`);
      if (address === atImage) await readOffer(page, said, locked(/^return .*\(comes with legendary\)/i), "the monthly return", /return an ai image/i);
    }
    await build(page, "photo", OTHER_FACT);
    await readOffer(page, said, page.getByTestId("watermark-upgrade"), "the watermark");
    // Sign-up asked for on the way to making something says what for.
    await visitor.goto(`/facts/${FACT}`);
    await visitor.locator("main").getByRole("button", { name: /^overhype me$/i }).or(visitor.locator("main").getByRole("link", { name: /^overhype me$/i })).first().click();
    await expect(visitor.getByRole("tab", { name: /create account/i })).toBeVisible();
    await said.page(visitor, "sign-up on the way to making one");
    await visitor.goto(at);
    await visitor.locator("main").getByRole("link", { name: /make your own/i }).click();
    await expect(visitor.getByRole("tab", { name: /create account/i })).toBeVisible();
    await said.page(visitor, "sign-up from someone's Overhype");
    await said.screen(visitor, "/invite", h1(visitor));

    // Set-up and its photo step; the terms.
    await joining.page.goto("/login");
    await signInHere(joining.page, joining.email);
    await said.screen(joining.page, "/onboard", joining.page.getByRole("heading", { name: /one quick set-up/i }));
    await setUp(joining.page);
    await said.page(joining.page, "set-up's photo step");
    await asked.page.goto("/login");
    await signInHere(asked.page, asked.email);
    await said.screen(asked.page, "/account/terms", h1(asked.page));

    // The photo confirmation, for a photo of oneself.
    await build(page, "photo", OTHER_FACT);
    await page.getByRole("button", { name: "Upload new" }).click();
    await page.locator('input[type="file"]').first().setInputFiles(newPhoto());
    await expect(page.getByTestId("photo-confirmation-text")).toContainText(/overhypes/i);
    await said.page(page, "the photo confirmation");
    await page.getByRole("button", { name: "Cancel" }).click();

    // Reporting, a counter-notice and support, answers to a wrong link included.
    await said.screen(page, "/report", h1(page));
    await page.getByRole("radio").first().check();
    await page.locator("main").getByRole("textbox").first().fill("https://example.com/nothing-here");
    await said.page(page, "a report of something not here");
    await said.screen(visitor, "/copyright/counter-notice#t=nothing", h1(visitor));
    await said.screen(visitor, "/support", h1(visitor));
    const topics = visitor.getByRole("combobox");
    if (await topics.count()) said.text("support's topics", (await topics.first().locator("option").allInnerTexts()).join("\n"));
    await said.screen(visitor, `/report?link=${encodeURIComponent(new URL(at, visitor.url()).href)}`, h1(visitor));
    await page.goto(at);
    await expect(picture(page)).toBeVisible();
    await visitor.goto(at);
    await visitor.getByRole("button", { name: "Report this Overhype" }).click();
    await expect(dialog(visitor)).toBeVisible();
    await said.page(visitor, "the report window");

    // An account on its way out.
    await askToLeave(leaving.page);
    await said.page(leaving.page, "deleting an account");
    await leave(leaving.page);
    await leaving.page.goto("/login");
    await signInHere(leaving.page, leaving.email);
    await said.screen(leaving.page, "/account/deletion", leaving.page.getByRole("button", { name: /keep my account/i }));
    await leaving.page.getByRole("button", { name: /keep my account/i }).click();
    await expect(leaving.page.getByText(/deletion is cancelled/i).filter({ visible: true }).first()).toBeVisible();
    await said.page(leaving.page, "keeping the account after all");
    await said.screen(visitor, "/account/suspended", h1(visitor));

    // Dead ends: private, missing, gone, malformed, and no page at all.
    setPublic(made, false);
    await said.screen(visitor, at, anyHeading(visitor));
    setPublic(made, true);
    remove(made);
    await said.screen(visitor, at, anyHeading(visitor));
    for (const nowhere of [at.replace(made.slug, "nothinghere"), at.replace(made.slug, "not%20a%20slug"), "/facts/999999999", "/no-such-page"]) await said.screen(visitor, nowhere, anyHeading(visitor));
    said.never(34);
  });
});

test("pricing and the offers say one Hy makes an AI Image and an Overhype on your own photo is free", async ({ browser }) => {
  const { page } = await member(browser, "costs");
  const visitor = (await newBrowser(browser)).page;
  const oneHy = /1 Hy (makes|draws|buys) (an|one) AI Image/i;
  const freeOwn = /overhypes? (on|with|from|of) your own photo[^\n]*\bfree\b|\bfree\b[^\n]*overhypes? (on|with|from|of) your own photo/i;
  await obligation("PI-6", async () => {
    for (const who of [page, visitor]) {
      await who.goto("/pricing");
      await expect(who.getByTestId("pricing-details")).toBeVisible();
      const words = await wordsOf(who, "main");
      expect(words).toMatch(oneHy);
      expect(words).toMatch(freeOwn);
      // Nothing it says Hypium or a free one buys is an Overhype.
      expect(words.split("\n").filter((l) => /(\d|one|first|free) (hy|hypium)?\s*(makes|free)?\s*(one |an )?overhype( free| per)/i.test(l))).toEqual([]);
    }
    // The offer met where the Hypium runs out states both too.
    await build(page, "ai", OTHER_FACT);
    await page.getByTestId("ai-picture-who-me").click();
    await upload(page);
    const offer = page.getByTestId("out-of-credits-offer");
    await expect(offer).toBeVisible();
    await expect(offer).toHaveText(oneHy);
    await expect(offer).toHaveText(freeOwn);
  });
});

/** Everything the server words for a member about one of their items, by doing what makes it say it. */
test("what the server writes for a member, a link preview and shared text say Overhype and AI Image", async ({ browser }) => {
  const submitter = await member(browser, "serverwords");
  const fact = ownFact(`{NAME} billed a ${ownWord()} for parking.`, submitter.email);
  const maker = await member(browser, "servermaker", { hypium: 1 });
  const reader = await member(browser, "serverreader");
  const { page } = maker;
  const image = await drawn(maker);
  const made = await onAPhoto(maker, fact);
  setPublic(image, true);
  const returner = await member(browser, "serverreturn", { hypium: 1, legendary: true });
  const returned = await drawn(returner);
  const at = { made: await addressOf(page, made), image: await addressOf(page, image) };
  await obligation("PI-7", async () => {
    const said = new Said();
    for (const address of Object.values(at)) { await reader.page.goto(address); await react(reader.page, "fire"); }
    const report = await reportAsMe(reader.page, at.made);
    await decide(await admin(browser), report, "dismiss");

    writeNews(maker.email);
    // Activity, each line naming the thing it is about.
    await page.goto("/activity");
    await expect(page.locator("main")).toContainText("1 person reacted to your Overhype.");
    await expect(page.locator("main")).toContainText("1 person reacted to your AI Image.");
    await expect(page.locator("main")).toContainText("Your Overhype is back on the site.");
    await expect(page.locator("main")).toContainText(/your ai image is ready/i);
    await said.page(page, "the maker's activity");
    await submitter.page.goto("/activity");
    await expect(submitter.page.locator("main")).toContainText("Someone made an Overhype from your fact.");
    await said.page(submitter.page, "the submitter's activity");

    // The Hypium statement: the drawing's own line, and the line for one returned.
    const statement = async (who: Page, line: RegExp, is: RegExp) => {
      await who.goto("/profile#membership");
      const lines = who.locator("#membership").getByText(line);
      await expect(lines.first(), `the statement has a line ${line}`).toBeVisible();
      for (const words of await lines.allInnerTexts()) expect(words, "a picture is an AI Image").toMatch(is);
      said.text("the Hypium statement", await who.locator("#membership").innerText());
    };
    await statement(page, /^you (generated|drew|made) an? /i, /AI Image/);
    await returner.page.goto(await addressOf(returner.page, returned));
    await part(returner.page, "redo-open").click();
    await part(returner.page, "redo-confirm-button").click();
    await statement(returner.page, /back for a returned/i, /AI Image/);

    // Refusals, in the server's own words.
    const headers = { "X-CSRF-Token": await csrfToken(reader.page) };
    const api = async (method: "delete" | "patch" | "post", what: string, data?: unknown): Promise<void> => {
      const from = at.made.startsWith("/m/") ? "/api/memes/" : "/api/overhypes/";
      const res = await reader.page.request[method](`${from}${what}`, { headers, data });
      expect(res.ok(), `${method} ${what} is refused`).toBe(false);
      said.text(`refusing to ${method} ${what === made.slug ? "someone else's" : what}`, await res.text());
    };
    await api("delete", made.slug);
    await api("patch", `${made.slug}/visibility`, { isPublic: false });
    await api("delete", "nothinghere");
    const visitor = await newBrowser(browser);
    const read = async (address: string) => { const r = await visitor.page.request.get(address); return `${r.status()} ${await r.text()}`; };
    const item = (slug: string) => `${at.made.startsWith("/m/") ? "/api/memes/" : "/api/overhypes/"}${slug}`;
    said.text("a missing one", await read(item("nothinghere")));
    // A day's worth saved.
    copies(made, 29);
    await build(page, "photo", OTHER_FACT);
    await upload(page);
    const refused = page.waitForResponse((r) => r.request().method() === "POST" && r.status() === 429);
    await save(page).click();
    said.text("the daily limit, from the server", await (await refused).text());
    await expect(page.getByText(/saved the most overhypes allowed today/i).filter({ visible: true }).first()).toBeVisible();
    await said.page(page, "the daily limit, on screen");

    // What Share hands to another app, on a phone, for each of them.
    const phone = await visit(browser, "iPhone", "files", { id: "", email: reader.email });
    const fetched: Array<Promise<string>> = [];
    phone.page.on("response", (r) => { if (r.url().includes("/api/share-copy/")) fetched.push(r.text()); });
    for (const kind of ["made", "image"] as const) {
      await phone.page.goto(at[kind]);
      await phone.page.locator("main").getByRole("button", { name: "Share", exact: true }).click();
      await expect.poll(() => fetched.length, "the words come from the server, for each way of sharing").toBe(3);
      await settled(phone.page);
      await choice.link(phone.page).click();
      await expect.poll(async () => (await handedOver(phone.page)).length).toBe(1);
      const [sent] = await handedOver(phone.page);
      expect(new URL(sent!.url!).pathname).toBe(at[kind]);
      const all = [sent!.title, sent!.text, ...await Promise.all(fetched.splice(0))].join("\n");
      expect(all).toContain("overhype.me");
      // The bare picture is never handed over as an Overhype; the site's own name is not one.
      if (kind === "image") expect(all.replace(/overhype\.me/gi, "")).not.toMatch(/overhype/i);
      said.text(`the words the ${kind} is shared with`, all);
    }
    // What a pasted link shows there.
    const preview = async (address: string): Promise<string> => {
      const shell = ogShellUrl(new URL(address, visitor.page.url() === "about:blank" ? page.url() : visitor.page.url()));
      const html = await (await visitor.page.request.get(shell!.pathname, { headers: { "user-agent": "Twitterbot/1.0" } })).text();
      return [...html.matchAll(/<title>([^<]*)|(?:property|name)="(?:og|twitter):(?:title|description|image:alt)"[^>]*content="([^"]*)"/g)].map((m) => m[1] ?? m[2]).join("\n");
    };
    said.text("a preview", await preview(at.made));
    said.text("an AI Image's preview", await preview(at.image));
    // Two whose words are the product's alone: one with no caption, and one removed.
    sql(`UPDATE ${names().finished.table} SET rendered_fact_text = '', created_by_id = NULL WHERE id = :id; UPDATE facts SET is_active = false WHERE id = :fact;`, { id: made.id, fact });
    const bare = await preview(at.made);
    expect(bare).toMatch(/An? Overhype on/i);
    said.text("a preview with no caption", bare);
    remove(made);
    const gone = await preview(at.made);
    expect(gone).toMatch(/this overhype/i);
    said.text("a removed one's preview", gone);
    said.text("a removed one", await read(item(made.slug)));
    said.never(17);
  });
});

test("a fact, a name, a tag and a comment that say meme are shown as they were written", async ({ browser }) => {
  const maker = await member(browser, "written", { name: WRITTEN.name });
  const { page, email } = maker;
  const fact = ownFact(`{NAME} ${WRITTEN.fact}.`, email);
  sql(`INSERT INTO hashtags (name, fact_count) VALUES (:'tag', 1) ON CONFLICT (name) DO NOTHING;
       INSERT INTO fact_hashtags (fact_id, hashtag_id) SELECT :fact, id FROM hashtags WHERE name = :'tag';
       INSERT INTO comments (fact_id, author_id, text, status, approval) SELECT :fact, id, :'words', 'approved', 'human' FROM users WHERE email = :'email';`,
  { tag: WRITTEN.tag, fact, words: WRITTEN.comment, email });
  await obligation("MNC-5", async () => {
    const made = await onAPhoto(maker, fact);
    const handle = handleOf(email);
    await page.goto(`/facts/${fact}`);
    for (const words of [WRITTEN.fact, WRITTEN.comment, WRITTEN.tag]) await expect(page.locator("main").getByText(new RegExp(words.replace(".", "\\."), "i")).filter({ visible: true }).first(), words).toBeVisible();
    await page.goto(await addressOf(page, made));
    await expect(picture(page)).toHaveAttribute("alt", new RegExp(`${WRITTEN.name} ${WRITTEN.fact}`));
    await expect(part(page, "byline")).toContainText(WRITTEN.name);
    await page.goto(`/@${handle}`);
    await expect(page.getByTestId("creator-name")).toContainText(WRITTEN.name);
    await page.goto(`/search?q=${encodeURIComponent(WRITTEN.fact)}`);
    await expect(page.locator("main").getByText(new RegExp(WRITTEN.fact, "i")).first()).toBeVisible();
    await page.goto(`/discover?tags=${WRITTEN.tag}`);
    await expect(page.locator("main").getByText(new RegExp(WRITTEN.fact, "i")).first()).toBeVisible();
    await page.goto("/library?q=meme");
    await expect(page.locator("main").getByRole("textbox")).toHaveValue("meme", { timeout: 45_000 });
    expect(itemsOf(email, "finished")).toHaveLength(1);
  });
});

// ── Increment 3 · help, email and the legal pages ────────────────────

test("member help says Overhype and AI Image on every page, in every heading and address, and its links lead somewhere", async ({ browser }) => {
  const { page } = await newBrowser(browser);
  await obligation("PI-8", async () => {
    const said = new Said();
    await said.screen(page, "/help", h1(page));
    const links = async () => page.locator("main a[href]").evaluateAll((as) => as.map((a) => new URL((a as HTMLAnchorElement).href)).filter((u) => u.pathname.startsWith("/help/")).map((u) => u.pathname));
    const seen = new Set<string>();
    const wanted = await links();
    expect(wanted.length, "help lists its pages").toBeGreaterThan(10);
    while (wanted.length) {
      const next = wanted.pop()!;
      if (seen.has(next)) continue;
      seen.add(next);
      await page.goto(next);
      await expect(h1(page)).toBeVisible();
      await expect(page.getByTestId("member-help-page"), `${next} is a page`).toBeVisible();
      await said.page(page, next);
      wanted.push(...await links());
      said.text(`the anchors of ${next}`, (await page.locator("main [id]").evaluateAll((els) => els.map((e) => e.id))).join("\n"));
    }
    expect([...seen].filter((a) => /meme/i.test(a)), "no page's address says meme").toEqual([]);
    // Each of the two has a page that says what it is, by its own name.
    const said2 = async (name: RegExp) => { await page.goto("/help"); await page.locator("main").getByRole("link", { name }).first().click(); await expect(h1(page)).toBeVisible(); return wordsOf(page, "main"); };
    expect(await said2(/ai images?/i)).toMatch(/new AI Images? (is|are|starts?)( out)? (private|only)/i);
    expect(await said2(/overhypes?(?!\.me)/i)).toMatch(/own photo/i);
    said.never(20);
  });
});

/** The newest email to them since then whose subject says this. */
async function mail(to: string, subject: RegExp, since: Date): Promise<CapturedEmail> {
  const newest = () => capturedEmails(to).filter((m) => new Date(m.capturedAt) >= since && subject.test(m.subject)).pop();
  await expect.poll(() => !!newest(), { message: `an email to ${to}: ${subject}`, timeout: 60_000, intervals: [1_000] }).toBe(true);
  return newest()!;
}
/** Both forms of an email: its plain text, and the words its HTML shows, as a browser reads them. */
async function words(page: Page, m: CapturedEmail): Promise<string> {
  const shown = await page.evaluate((html) => {
    const email = new DOMParser().parseFromString(html, "text/html");
    email.querySelectorAll("style, script, title").forEach((el) => el.remove());
    return [...email.querySelectorAll("*")].flatMap((el) => [el.getAttribute("alt") ?? "", ...[...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent ?? "")]).map((t) => t.trim()).filter(Boolean).join("\n");
  }, m.html);
  expect(shown.length, `the email "${m.subject}" has words in its HTML`).toBeGreaterThan(20);
  return [m.subject, m.text, shown].join("\n");
}

test("every email about an account, an invitation, a report, support or something shared says Overhype and AI Image", async ({ browser }) => {
  const maker = await member(browser, "mail", { hypium: 1 });
  const reader = await member(browser, "mailreader");
  const { page, email } = maker;
  const image = await drawn(maker);
  const made = await onAPhoto(maker);
  setPublic(image, true);
  const at = { made: await addressOf(page, made), image: await addressOf(page, image) };
  const david = await admin(browser);
  const post = async (address: string, data: unknown): Promise<void> => {
    const res = await david.request.post(address, { headers: { "X-CSRF-Token": await csrfToken(david) }, data });
    expect(res.ok(), `${address}: ${await res.text()}`).toBe(true);
  };
  await obligation("PI-9", async () => {
    const since = new Date(Date.now() - 1_000);
    const said = new Said();
    // Something shared, by email, from its own page.
    for (const [kind, noun] of [["made", /sent you an Overhype/], ["image", /sent you an AI Image/]] as const) {
      const friend = `friend-${kind}-${made.slug.toLowerCase()}@example.test`;
      await reader.page.goto(at[kind]);
      await reader.page.locator("main").getByRole("button", { name: "Share", exact: true }).click();
      await dialog(reader.page).getByLabel("Their email address").fill(friend);
      await dialog(reader.page).getByRole("button", { name: /^send (?!the link)/i }).click();
      const sent = await mail(friend, noun, since);
      said.text(`sharing ${kind}`, await words(david, sent));
      expect(sent.text).toContain(at[kind]);
      // Every link to it in the HTML part, the button's included.
      const links = [...sent.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!).filter((l) => l.includes(at[kind].split("/").pop()!)).map((l) => new URL(l).pathname);
      expect(links.length, "the HTML part links to it").toBeGreaterThan(0);
      expect([...new Set(links)]).toEqual([at[kind]]);
    }
    // A report: hidden, removed, put back.
    const upheld = await reportAsMe(reader.page, at.made);
    said.text("hidden while reviewed", await words(david, await mail(email, /^your overhype is hidden/i, since)));
    await decide(david, upheld, "uphold");
    said.text("stays hidden", await words(david, await mail(email, /^your overhype stays hidden/i, since)));
    const dismissed = await reportAsMe(reader.page, at.image);
    said.text("the AI Image is hidden", await words(david, await mail(email, /^your ai image is hidden/i, since)));
    await decide(david, dismissed, "dismiss");
    said.text("the AI Image is back", await words(david, await mail(email, /^a report about your ai image is closed/i, since)));
    // An invitation.
    const invited = `invited-${made.slug.toLowerCase()}@example.test`;
    await post("/api/admin/invites", { people: [{ email: invited, firstName: "Sam", lastName: "Friend" }] });
    const invitation = await mail(invited, /invited/i, since);
    expect(invitation.text).toMatch(/make and share at least one Overhype/i);
    said.text("an invitation", await words(david, invitation));
    // Support asks to look, and the page its link opens.
    const id = sql("SELECT id FROM users WHERE email = :'email';", { email });
    await post(`/api/admin/users/${id}/support-access`, {});
    const ask = await mail(email, /look|account|access/i, since);
    said.text("support asking to look", await words(david, ask));
    const allow = ask.text.match(/https?:\/\/\S+support-access\/allow\S*/)![0];
    await page.goto(new URL(allow).pathname + new URL(allow).hash);
    await expect(page.getByRole("heading", { name: /look at your account\?/i })).toBeVisible();
    await expect(page.locator("main")).toContainText(/your overhypes/i);
    await said.page(page, "the support-access page");
    // Suspended, and leaving.
    const readerId = sql("SELECT id FROM users WHERE email = :'email';", { email: reader.email });
    await askToLeave(reader.page);
    await leave(reader.page);
    said.text("an account on its way out", await words(david, await mail(reader.email, /delet/i, since)));
    await post(`/api/admin/users/${readerId}/deletion/cancel`, {});
    said.text("staying after all", await words(david, await mail(reader.email, /cancel|kept|back|stay/i, since)));
    said.never(11);
  });
});
const LEGAL = ["terms", "privacy", "guidelines", "copyright"] as const;
test("the four legal pages say Overhype and AI Image, the retention table included", async ({ browser }) => {
  const { page } = await newBrowser(browser);
  await obligation("PI-10", async () => {
    const said = new Said();
    for (const slug of LEGAL) {
      await said.screen(page, `/${slug}`, page.getByTestId("legal-version"));
      expect(await wordsOf(page, "main"), `${slug} names the finished thing`).toMatch(/\bOverhypes?\b(?!\.me)/);
    }
    await page.goto("/privacy");
    await expect(page.getByRole("row").nth(3)).toBeVisible();
    const rows = (await page.getByRole("table").getByRole("row").allInnerTexts()).join("\n");
    expect(rows, "the retention table names both").toMatch(/\bOverhypes?\b(?!\.me)/);
    expect(rows).toMatch(/\bAI Images?\b/);
    said.never(4);
  });
});

test("publishing the legal pages again asks nobody who had agreed to agree again", async ({ browser }) => {
  const earlier = await newBrowser(browser, account("agreed"));
  const lapsed = await newBrowser(browser, account("neveragreed"));
  // Agreed to the versions in force on 2026-12-25, whatever is published by now, and only to those.
  expect(sql(`WITH agreed AS (UPDATE legal_acceptances l SET version = CASE l.document WHEN 'terms' THEN '2026-12-16' ELSE '2026-12-22' END FROM users u
                WHERE u.id = l.user_id AND u.email = :'email' AND l.upload_object_path IS NULL RETURNING document) SELECT string_agg(document, ' ' ORDER BY document) FROM agreed;`, { email: earlier.email })).toBe("privacy terms");
  sql("DELETE FROM legal_acceptances l USING users u WHERE u.id = l.user_id AND u.email = :'email';", { email: lapsed.email });
  await obligation("MNC-8", async () => {
    // Their acceptance still counts, by the repository's own record of the versions that do.
    const lock = JSON.parse(fs.readFileSync(path.join(REPO, "docs/legal/versions.lock.json"), "utf8")) as Record<string, { accepted: string[] }>;
    expect(lock["terms"]!.accepted).toContain("2026-12-16");
    expect(lock["privacy"]!.accepted).toContain("2026-12-22");
    const { page } = earlier;
    await page.goto("/login");
    await signInHere(page, earlier.email);
    await onAPhoto(earlier);
    await page.goto("/");
    await expect(page.locator("main")).not.toBeEmpty();
    await settled(page);
    expect(page.url(), "and nothing asked").not.toMatch(/\/account\/terms/);
    expect(itemsOf(earlier.email, "finished")).toHaveLength(1);
    // Someone who never agreed is asked, so the check above is not empty.
    await lapsed.page.goto("/login");
    await signInHere(lapsed.page, lapsed.email);
    await expect(lapsed.page).toHaveURL(/\/account\/terms/);
  });
});

// ── Increment 4 · the admin console ──────────────────────────────────

test("the admin console, its help and its Features screen say Overhype and AI Image", async ({ browser }) => {
  test.setTimeout(420_000);
  const maker = await member(browser, "adminwords", { hypium: 1 });
  const reader = await member(browser, "adminreader");
  const image = await drawn(maker);
  const finished = await onAPhoto(maker);
  const [at, atImage] = [await addressOf(maker.page, finished), await addressOf(maker.page, image)];
  const report = await reportAsMe(reader.page, at);
  const id = sql("SELECT id FROM users WHERE email = :'email';", { email: maker.email });
  const page = await admin(browser);
  await obligation("PI-11", async () => {
    const said = new Said();
    // Every screen the console's own menu leads to.
    await page.goto("/admin");
    await expect(h1(page)).toBeVisible();
    const menu = [...new Set(await page.locator('a[href^="/admin"]').evaluateAll((as) => as.map((a) => new URL((a as HTMLAnchorElement).href).pathname)))].filter((a) => !a.startsWith("/admin/help"));
    expect(menu.length, "the menu's screens").toBeGreaterThan(14);
    for (const address of menu) await said.screen(page, address, h1(page));
    // A fact, a member with all their tabs, a report, a trace.
    await said.screen(page, `/admin/facts?focus=${FACT}`, dialog(page));
    await said.screen(page, `/admin/users?member=${id}`, dialog(page));
    for (const tab of await page.getByTestId(/^member-tab-/).all()) { await tab.click(); await settled(page); await said.page(page, `a member's ${await tab.innerText()} tab`); }
    await said.screen(page, `/admin/reports?report=${report}`, page.getByTestId("report-card"));
    await expect(page.getByTestId("report-card")).toContainText(/\bOverhype\b/);
    for (const press of ["uphold", "dismiss"]) { await page.getByTestId(`${press}-open`).click(); await said.page(page, `the ${press} confirmation`); await page.getByRole("button", { name: "Cancel" }).click(); }
    for (const link of [at, atImage]) await said.screen(page, `/admin/trace?q=${encodeURIComponent(new URL(link, page.url()).href)}`, h1(page));
    // The Features screen: each name and description, hover text included.
    const flags = (await (await page.request.get("/api/admin/feature-flags")).json()) as { features: Array<{ displayName: string; description: string | null }> };
    said.text("the features' names and descriptions", flags.features.map((f) => `${f.displayName}\n${f.description ?? ""}`).join("\n"));
    expect(flags.features.map((f) => f.displayName).join("\n")).toMatch(/Private Overhypes/i);
    // Admin help: its index, every chapter, and their addresses.
    await said.screen(page, "/admin/help", h1(page));
    const chapters = [...new Set(await page.locator('main a[href^="/admin/help/"], a[href^="/admin/help/"]').evaluateAll((as) => as.map((a) => new URL((a as HTMLAnchorElement).href).pathname)))];
    expect(chapters.length).toBeGreaterThan(10);
    expect(chapters.filter((c) => /meme/i.test(c)), "no chapter's address says meme").toEqual([]);
    for (const chapter of chapters) {
      await page.goto(chapter);
      await expect(h1(page).first()).toBeVisible();
      // What the Manual quotes from code is shown as code, and is not the reader's vocabulary.
      await page.locator("code").evaluateAll((els) => els.forEach((el) => el.remove()));
      await said.page(page, chapter);
    }
    said.never(40);
  });
});
