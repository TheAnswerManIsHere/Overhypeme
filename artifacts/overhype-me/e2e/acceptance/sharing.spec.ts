/**
 * Acceptance tests for "Sharing that is plain on every device"
 * (docs/plans/PLAN_SHARING.md, W21, Issue #1566). LOCKED once merged: each test
 * maps to one plan item in .agents/acceptance/sharing.json.
 *
 * They run against the production-mode stack (the `acceptance-auth` job), whose
 * server asks a signed-out sender for the CAPTCHA and whose email is captured.
 * What the browser's share sheet does with what it is given is not theirs to
 * show: whether Instagram takes the picture is David's trial, on his phone.
 */
import fs from "node:fs";
import type { Browser, Page } from "@playwright/test";
import { ogShellUrl } from "../../../../cloudflare/og-router/src/ogShellPath";
import { obligation, test } from "./fixture";
import { capturedEmails, waitForEmailLink } from "../helpers/mailSink";
import {
  KINDS, NETWORKS, bytesOf, choice, copiedLink, expect, fact, forSam, handedOver, inOrder, item, makePrivateElsewhere, nextAnswer,
  networkOpens, openFactShare, openShare, recorded, shareWindow, sql, visit, type DeviceName, type Item,
} from "./sharingKit";
import { makeAccount } from "./walkRemovalsKit";

// Accounts, facts and items of each test's own, so the tests may run side by side.
test.describe.configure({ mode: "parallel" });

const HANDHELD: DeviceName[] = ["iPhone", "iPad", "Android"];

async function noNetworks(page: Page): Promise<void> {
  for (const n of NETWORKS) await expect(choice.network(page, n), `no ${n} button`).toHaveCount(0);
}

/** The link to `path` within a longer text, an email or a network's address, whole and as it stands there. */
function linkIn(text: string, path: string): string {
  const found = text.match(new RegExp(`https?://(?:(?!https?://)[^\\s"'<>])*${path}[^\\s"'<>]*`))?.[0];
  if (!found) throw new Error(`no link to ${path} in: ${text.slice(0, 300)}`);
  return found;
}

/** The item's link as it is handed out: its own address, marked as shared. */
function expectItemLink(link: string | null, i: Item): void {
  const url = new URL(link ?? "missing:");
  expect(url.pathname).toBe(i.link);
  expect(url.searchParams.get("s"), "marked as shared").toBe("1");
}

// ── PI-1, PI-2, PI-3: an Overhype or an AI Image on a phone or tablet ──────

test("on a phone or tablet, Share on a meme or an Overhype offers the link and the picture, then Copy link and email, and no networks", async ({ browser }) => {
  test.setTimeout(150_000);
  const items = KINDS.map((k) => item(k));
  await obligation("PI-1", async () => {
    for (const device of HANDHELD) {
      const { page, context } = await visit(browser, device, "files");
      for (const i of items) {
        await openShare(page, i);
        await expect(choice.link(page), `${device}, ${i.kind}`).toBeVisible();
        await expect(choice.picture(page)).toBeVisible();
        await expect(choice.copy(page)).toBeVisible();
        await expect(choice.email(page)).toBeVisible();
        await noNetworks(page);
        await expect(choice.more(page)).toHaveCount(0);
        await inOrder([choice.link(page), choice.picture(page), choice.copy(page), choice.email(page)]);
      }
      await context.close();
    }
  });
});

test("Share the picture hands over the picture its page shows and nothing else; Send the link hands over the item's link", async ({ browser }) => {
  test.setTimeout(150_000);
  const items = KINDS.map((k) => item(k));
  const { page } = await visit(browser, "iPhone", "files");
  await obligation("PI-2", async () => {
    for (const i of items) {
      await openShare(page, i);
      await expect(choice.picture(page)).toBeEnabled();
      await choice.picture(page).click();
      await expect.poll(async () => (await handedOver(page)).length, `${i.kind}: the sheet opened`).toBe(1);
      const [picture] = await handedOver(page);
      expect(picture!.files, "one file").toHaveLength(1);
      const [file] = picture!.files;
      expect(file!.bytes === bytesOf(i, "own"), "the picture its page shows: not another item's, the larger, a smaller or the unmarked one").toBe(true);
      expect(file!.type).toBe("image/jpeg");
      expect(file!.name, "a name that says what it is").toMatch(/\.jpe?g$/);
      expect([picture!.url, picture!.text, picture!.title].filter(Boolean), "no link and no words").toEqual([]);

      await openShare(page, i);
      await choice.link(page).click();
      await expect.poll(async () => (await handedOver(page)).length).toBe(1);
      const [link] = await handedOver(page);
      expectItemLink(link!.url, i);
      expect(link!.files).toEqual([]);
    }

    // A member's, on record only once the phone has taken it.
    const member = await visit(browser, "iPhone", "files", makeAccount(sql, "free"));
    for (const i of items) {
      await openShare(member.page, i);
      await expect(choice.picture(member.page)).toBeEnabled();
      for (const [n, answer] of (["dismissed", "refused"] as const).entries()) {
        await nextAnswer(member.page, answer);
        await choice.picture(member.page).click();
        await expect.poll(async () => (await handedOver(member.page)).length).toBe(n + 1);
      }
      await member.page.waitForTimeout(1_000);
      expect(recorded(i), `${i.kind}: dismissed, then refused`).toBe("");
      await nextAnswer(member.page, "sent");
      await choice.picture(member.page).click();
      await expect.poll(() => recorded(i), `${i.kind}: handed off`).toBe("web_share");
    }
  });
});

test("while the picture is fetched its button says so and the rest works; a failure can be tried again, and Download stands in where files are refused", async ({ browser }) => {
  test.setTimeout(150_000);
  const items = KINDS.map((k) => item(k));
  await obligation("PI-3", async () => {
    const { page, pictures, context } = await visit(browser, "iPhone", "files");
    for (const i of items) {
      pictures.fetches = "held";
      await openShare(page, i);
      await expect(shareWindow(page).getByText("Getting the picture…"), i.kind).toBeVisible();
      await expect(choice.copy(page)).toBeEnabled();
      expectItemLink(await copiedLink(page), i);
      await choice.picture(page).click({ force: true });
      await page.waitForTimeout(300);
      expect(await handedOver(page), "nothing goes before it is ready, its button tapped or not").toEqual([]);

      pictures.fetches = "failed";
      pictures.release();
      await expect(shareWindow(page).getByText("The picture didn't load. Try again.")).toBeVisible();
      await expect(choice.link(page)).toBeEnabled();
      pictures.fetches = "served";
      await choice.picture(page).click();
      await expect(shareWindow(page).getByText("The picture didn't load. Try again.")).toHaveCount(0);
      await expect(shareWindow(page).getByText("Getting the picture…")).toHaveCount(0);

      // The phone takes the file and then will not send it.
      await nextAnswer(page, "refused");
      await choice.picture(page).click();
      await expect(page.getByText("The picture couldn't be shared.").first()).toBeVisible();
      await nextAnswer(page, "sent");
      await choice.link(page).click();
      await expect.poll(async () => (await handedOver(page)).map((h) => (h.files.length ? "picture" : "link"))).toEqual(["picture", "link"]);
    }
    await context.close();

    const links = await visit(browser, "Android", "links");
    for (const i of items) {
      await openShare(links.page, i);
      await expect(choice.link(links.page)).toBeVisible();
      await expect(choice.download(links.page), "Download in its place").toBeVisible();
      await expect(choice.picture(links.page)).toHaveCount(0);
    }
  });
});

// ── PI-4, MNC-1: private items ───────────────────────────────────────

/** The owner's tile of the item, wherever it is listed. */
const tileOf = (page: Page, i: Item) => page.getByTestId(`owner-tile-${i.kind.replace("_", "-")}`).filter({ has: page.locator(`a[href$="${i.link}"]`) });
const LIBRARY = { overhype: "/library?tab=overhypes", ai_image: "/library?tab=ai-images" } as const;

test("a private meme or Overhype offers no Share on any tile, and a screen from before it was made private never hands its picture over", async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = makeAccount(sql, "legendary");
  const factId = fact();
  const { page, pictures } = await visit(browser, "iPhone", "files", owner);
  await obligation("PI-4", async () => {
    for (const kind of KINDS) {
      const shown = item(kind, { owner, factId });
      const hidden = item(kind, { owner, factId, isPublic: false });
      const places = kind === "overhype" ? [LIBRARY.overhype, `/facts/${factId}`] : [LIBRARY.ai_image];
      for (const place of places) {
        await page.goto(place);
        const mine = page.getByRole("tab", { name: /^mine/i }).or(page.getByRole("button", { name: /^mine/i }));
        if (place.startsWith("/facts/")) await mine.first().click();
        await expect(tileOf(page, shown).getByTestId("tile-share"), `${kind}, public, on ${place}`).toBeVisible();
        await expect(tileOf(page, hidden)).toBeVisible();
        await expect(tileOf(page, hidden).getByTestId("tile-share"), `${kind}, private, on ${place}`).toHaveCount(0);
        await tileOf(page, hidden).getByTestId("tile-menu").click();
        await expect(page.getByRole("menuitem", { name: /download/i })).toBeVisible();
        await expect(page.getByRole("menuitem", { name: /^share/i })).toHaveCount(0);
        await page.keyboard.press("Escape");
      }

      // Made private on its own page, then straight back to a Library read moments ago.
      await page.goto(LIBRARY[kind]);
      await tileOf(page, shown).locator(`a[href$="${shown.link}"]`).first().click();
      await page.getByRole("button", { name: /private/i }).first().click();
      await expect(page.getByRole("button", { name: "Make it public to share" })).toBeVisible();
      await page.goBack();
      await expect(tileOf(page, shown)).toBeVisible();
      await expect(tileOf(page, shown).getByTestId("tile-share"), `${kind}: gone from the Library it came back to`).toHaveCount(0);

      // Made private somewhere else while this Library is open: Share looks again before it hands anything over.
      for (const first of ["the picture", "the answer"] as const) {
        const stale = item(kind, { owner, factId });
        await page.goto(LIBRARY[kind]);
        await expect(tileOf(page, stale).getByTestId("tile-share")).toBeVisible();
        makePrivateElsewhere(stale);
        let answer = () => undefined as void;
        const held = new Promise<void>((go) => { answer = () => go(); });
        const read = new RegExp(`/api/${kind === "overhype" ? "overhypes" : "ai-images"}/${stale.slug}$`);
        await page.route(read, async (r) => { if (first === "the picture") await held; await r.continue().catch(() => undefined); });
        pictures.fetches = first === "the picture" ? "served" : "held";
        // The picture, if Share fetches it before it knows; one that waits for the answer never asks.
        const arrived = page.waitForResponse((r) => r.url().includes(`/${stale.slug}/image`) && r.request().resourceType() !== "image", { timeout: 3_000 })
          .then((r) => r.finished()).catch(() => undefined);
        await tileOf(page, stale).getByTestId("tile-share").click();
        if (first === "the picture") {
          await expect(shareWindow(page)).toBeVisible();
          await arrived;
          await page.waitForTimeout(300);
          for (const c of [choice.picture(page), choice.link(page)]) {
            await expect(c, "still there, with the answer outstanding").toBeVisible();
            await c.click({ force: true });
            await page.waitForTimeout(300);
            expect((await handedOver(page)).length, "nothing leaves before the answer").toBe(0);
          }
          answer();
        }
        await expect(shareWindow(page), `${kind}, ${first} first: the window closes`).toHaveCount(0);
        await expect(page.getByText(/private/i).first()).toBeVisible();
        pictures.fetches = "served";
        pictures.release();
        await page.waitForTimeout(500);
        await expect(shareWindow(page), "a late picture does not bring it back").toHaveCount(0);
        expect(await handedOver(page)).toEqual([]);
        await page.unroute(read);
      }
    }
  });
});

test("a private item's page still offers Make it public to share, and its owner can still download it and change who sees it", async ({ browser }) => {
  test.setTimeout(90_000);
  const owner = makeAccount(sql, "legendary");
  const { page } = await visit(browser, "iPhone", "files", owner);
  await obligation("MNC-1", async () => {
    for (const kind of KINDS) {
      const i = item(kind, { owner, isPublic: false });
      await page.goto(LIBRARY[kind]);
      await tileOf(page, i).getByTestId("tile-menu").click();
      await expect(page.getByRole("menuitem", { name: /make public/i })).toBeVisible();
      const saved = page.waitForEvent("download");
      await page.getByRole("menuitem", { name: /download/i }).click();
      await saved;

      await page.goto(i.link);
      await expect(page.getByRole("button", { name: "Share", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Download", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Make it public to share" }).click();
      await expect(page.getByRole("button", { name: "Share", exact: true })).toBeVisible();
    }
  });
});

// ── MNC-2 to MNC-5: what sharing already does ────────────────────────

/** The preview an app draws for the link, found as the site's own router finds it for a preview reader. */
async function previewOf(page: Page, link: string): Promise<{ title: string; image: string }> {
  const shell = ogShellUrl(new URL(link));
  if (!shell) throw new Error(`no preview for ${link}`);
  const res = await page.request.get(`${shell.pathname}${shell.search}`, { headers: { "user-agent": "Twitterbot/1.0" } });
  expect(res.status()).toBe(200);
  const html = await res.text();
  const meta = (p: string) => html.match(new RegExp(`<meta[^>]+(?:property|name)="${p}"[^>]+content="([^"]*)"`))?.[1] ?? "";
  return { title: meta("og:title"), image: meta("og:image") };
}

/** Opens a shared link twice in a browser new to the site; returns the page and how many openings it reported. */
async function openFresh(browser: Browser, link: string): Promise<{ page: Page; opened: () => number }> {
  const context = await browser.newContext({ baseURL: process.env["E2E_BASE_URL"] });
  const page = await context.newPage();
  let opened = 0;
  page.on("request", (r) => { if (r.method() === "POST" && new URL(r.url()).pathname === "/api/share/opened") opened += 1; });
  await page.goto(link);
  await expect.poll(() => new URL(page.url()).searchParams.get("s"), "the marker leaves the address bar").toBeNull();
  await page.goto(link);
  await expect.poll(() => new URL(page.url()).searchParams.get("s")).toBeNull();
  return { page, opened: () => opened };
}

test("every link handed out opens its item, shows its rich preview, and has its opening counted once", async ({ browser }) => {
  test.setTimeout(120_000);
  const { page } = await visit(browser, "computer", "none");
  await obligation("MNC-2", async () => {
    for (const i of KINDS.map((k) => item(k))) {
      await openShare(page, i);
      const link = await copiedLink(page);
      expectItemLink(link, i);
      const preview = await previewOf(page, link);
      expect(preview.title, i.kind).toContain("parallel parked the moon");
      expect(preview.image, "its own picture").toContain(i.slug);
      const fresh = await openFresh(browser, link);
      expect(new URL(fresh.page.url()).pathname).toBe(i.link);
      await expect(fresh.page.getByRole("button", { name: "Share", exact: true })).toBeVisible();
      expect(fresh.opened(), "counted once a session").toBe(1);
      await fresh.page.context().close();
      for (const n of NETWORKS) expectItemLink(linkIn(decodeURIComponent(await networkOpens(page, n)), i.link), i);
    }
    const factId = fact();
    await openFactShare(page, factId);
    const link = await copiedLink(page);
    expect(new URL(link).pathname).toBe(`/facts/${factId}`);
    expect((await previewOf(page, link)).title, "a fact's preview is in the friend's name").toContain("Sam parallel parked the moon. She waits");
    const fresh = await openFresh(browser, link);
    expect(fresh.opened()).toBe(1);
  });
});

test("someone signed out can share a public item, and only a share that was handed off is recorded", async ({ browser }) => {
  test.setTimeout(120_000);
  // The phone's sheet for a link: "Share" before this plan, "Send the link" after it.
  const byPhone = (page: Page) => shareWindow(page).getByRole("button", { name: /^(share|send the link)$/i });
  await obligation("MNC-3", async () => {
    for (const kind of KINDS) {
      const i = item(kind);
      const visitor = await visit(browser, "iPhone", "files");
      await openShare(visitor.page, i);
      await byPhone(visitor.page).click();
      await expect.poll(async () => (await handedOver(visitor.page)).length, "signed out").toBe(1);
      expectItemLink((await handedOver(visitor.page))[0]!.url, i);
      await visitor.context.close();

      const { page, context } = await visit(browser, "iPhone", "files", makeAccount(sql, "free"));
      await openShare(page, i);
      await nextAnswer(page, "dismissed");
      await byPhone(page).click();
      await expect.poll(async () => (await handedOver(page)).length).toBe(1);
      // An iPhone may never say how it went: the next tap still works.
      await nextAnswer(page, "silent");
      await byPhone(page).click();
      await expect.poll(async () => (await handedOver(page)).length).toBe(2);
      await page.waitForTimeout(1_000);
      expect(recorded(i), "dismissed, or never answered").toBe("");
      await nextAnswer(page, "sent");
      await byPhone(page).click();
      await expect.poll(() => recorded(i), "handed off").toBe("web_share");
      await context.close();
    }
  });
});

test("a fact's link opens the fact in the friend's name, and Fact of the Day's send to a friend still opens Share", async ({ browser }) => {
  test.setTimeout(90_000);
  const factId = fact();
  const { page } = await visit(browser, "computer", "none");
  await obligation("MNC-4", async () => {
    await page.goto(`/facts/${factId}?share=1`);
    await forSam(page);
    await expect(shareWindow(page)).toContainText(/Sam parallel parked the moon\. She waits/i);
    const friend = await openFresh(browser, await copiedLink(page));
    await expect(friend.page.getByRole("main").getByText(/Sam parallel parked the moon\. She waits/i).first()).toBeVisible();
  });
});

test("email still goes by our invite, asks someone signed out for the CAPTCHA, and waits while the site is read-only", async ({ browser }) => {
  test.setTimeout(120_000);
  const i = item("overhype");
  await obligation("MNC-5", async () => {
    const member = await visit(browser, "iPhone", "files", makeAccount(sql, "free"));
    await openShare(member.page, i);
    const to = `sharing-friend+${i.slug}@example.test`;
    const since = new Date();
    await choice.email(member.page).fill(to);
    const send = shareWindow(member.page).getByRole("button", { name: "Send Overhype" });
    await send.click();
    await waitForEmailLink({ to, linkPath: i.link, since, tokenless: true });
    expectItemLink(linkIn(capturedEmails(to).at(-1)!.text, i.link), i);
    await member.context.close();

    const visitor = await visit(browser, "iPhone", "files");
    await openShare(visitor.page, i);
    await choice.email(visitor.page).fill(to);
    await expect(shareWindow(visitor.page).getByTestId("turnstile-widget")).toHaveCount(1);
    await visitor.context.close();

    const paused = await visit(browser, "iPhone", "files", makeAccount(sql, "free"));
    await paused.page.route(/\/api\/config(\?.*)?$/, async (r) => {
      const answer = await r.fetch();
      await r.fulfill({ response: answer, json: { ...((await answer.json()) as object), readOnlyMode: true } });
    });
    await openShare(paused.page, i);
    await choice.email(paused.page).fill(to);
    await expect(shareWindow(paused.page).getByTestId("share-modal-email").getByTestId("read-only-paused"), "paused, with its explanation").toBeVisible();
  });
});

// ── PI-5 to PI-8: facts, computers, and browsers with no sheet ───────

test("on a phone or tablet, sharing a fact asks who it is for, then offers the link, Copy link and email, and no networks", async ({ browser }) => {
  test.setTimeout(120_000);
  const factId = fact();
  await obligation("PI-5", async () => {
    for (const device of HANDHELD) {
      const { page, context } = await visit(browser, device, "files");
      await openFactShare(page, factId);
      await expect(choice.link(page), device).toBeVisible();
      await expect(choice.email(page)).toBeVisible();
      await noNetworks(page);
      for (const absent of [choice.picture(page), choice.download(page), choice.more(page)]) await expect(absent).toHaveCount(0);
      await inOrder([choice.link(page), choice.copy(page), choice.email(page)]);
      await choice.link(page).click();
      await expect.poll(async () => (await handedOver(page)).length).toBe(1);
      const url = new URL((await handedOver(page))[0]!.url!);
      expect(url.pathname).toBe(`/facts/${factId}`);
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ displayName: "Sam", pronouns: "she/her", s: "1" });
      await context.close();
    }
  });
});

test("on a computer the list is Copy link, the networks, email, Download for a picture, and More options last where there is a sheet", async ({ browser }) => {
  test.setTimeout(120_000);
  const items = KINDS.map((k) => item(k));
  const factId = fact();
  await obligation("PI-6", async () => {
    for (const sheet of ["files", "none"] as const) {
      const { page, context } = await visit(browser, "computer", sheet);
      for (const what of [...items, null]) {
        if (what) await openShare(page, what);
        else await openFactShare(page, factId);
        const where = `${what?.kind ?? "fact"}, ${sheet === "none" ? "no sheet" : "a sheet"}`;
        const list = [choice.copy(page), ...NETWORKS.map((n) => choice.network(page, n)), choice.email(page)];
        if (what) list.push(choice.download(page));
        if (sheet === "files") list.push(choice.more(page));
        for (const c of list) await expect(c, where).toBeVisible();
        const [copy, ...rest] = list;
        for (const n of rest.slice(0, NETWORKS.length)) await inOrder([copy!, n]);
        for (const n of NETWORKS) await inOrder([choice.network(page, n), choice.email(page)]);
        await inOrder(rest.slice(NETWORKS.length));
        if (!what) await expect(choice.download(page), where).toHaveCount(0);
        if (sheet === "none") await expect(choice.more(page), where).toHaveCount(0);
        for (const absent of [choice.link(page), choice.picture(page)]) await expect(absent, where).toHaveCount(0);
        if (what && sheet === "files") {
          await choice.more(page).click();
          await expect.poll(async () => (await handedOver(page)).length).toBe(1);
          expectItemLink((await handedOver(page))[0]!.url, what);
        }
      }
      await context.close();
    }
  });
});

test("a phone or tablet with no share sheet gets the computer's list, without Facebook on an iPhone", async ({ browser }) => {
  test.setTimeout(120_000);
  const i = item("overhype");
  const factId = fact();
  await obligation("PI-7", async () => {
    for (const device of HANDHELD) {
      const { page, context } = await visit(browser, device, "none");
      for (const what of [i, null]) {
        if (what) await openShare(page, what);
        else await openFactShare(page, factId);
        await expect(choice.copy(page), device).toBeVisible();
        for (const n of NETWORKS) await expect(choice.network(page, n), `${device}: ${n}`).toHaveCount(n === "Facebook" && device === "iPhone" ? 0 : 1);
        await expect(choice.email(page)).toBeVisible();
        await expect(choice.download(page)).toHaveCount(what ? 1 : 0);
        for (const absent of [choice.link(page), choice.picture(page), choice.more(page)]) await expect(absent, device).toHaveCount(0);
      }
      await context.close();
    }
  });
});

test("anyone who may share a public meme or Overhype can download it from Share, signed out included", async ({ browser }) => {
  test.setTimeout(150_000);
  const items = KINDS.map((k) => item(k));
  await obligation("PI-8", async () => {
    for (const who of ["signed out", "another member", "its maker"] as const) {
      for (const i of items) {
        const { page, context } = await visit(browser, "computer", "none", who === "signed out" ? undefined : who === "its maker" ? i.owner : makeAccount(sql, "free"));
        await openShare(page, i);
        // Waited for together, so a missing button fails this step and nothing outside it.
        const [saved] = await Promise.all([page.waitForEvent("download", { timeout: 10_000 }), choice.download(page).click({ timeout: 10_000 })]);
        expect(saved.suggestedFilename(), `${who}, ${i.kind}: named for what it is`).toMatch(/\.jpe?g$/);
        const bytes = fs.readFileSync(await saved.path()).toString("hex");
        expect([bytesOf(i, "full"), bytesOf(i, "own")].includes(bytes), "this item's picture, never the unmarked one or a small copy").toBe(true);
        await page.waitForTimeout(500);
        expect(recorded(i), "a download is not a share").toBe("");
        await context.close();
      }
    }
  });
});
