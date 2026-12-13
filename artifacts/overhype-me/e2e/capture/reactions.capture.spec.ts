/**
 * Captures for Phase 17, increment 3 (reactions; plan
 * docs/plans/PLAN_PHASE17_UX_POLISH.md, "Polish pass"): every reaction surface
 * at phone and desktop width, signed in as the free test account, where its
 * own memes sit beside other people's items. Claude reads each shot at run
 * time; this spec proves the shots can be produced, plus what a machine can
 * state outright: on the member's own meme the row is counts only with nothing
 * to press, and someone else's fact keeps the full row. (The free account's
 * comment waits for review, which shows no row at all; the counts-only
 * comment is proved by ReactionRow.test.tsx and the route tests.)
 *
 * The other account (the paid test account) reacts to the member's meme first,
 * so the counts-only row has counts to show.
 */
import { test, expect, type Page } from "@playwright/test";
import { factIdByText, openBuilderWithPhoto, saveMeme, saveShot, ensureFreeSession, FREE_SESSION } from "./captureKit";
import { PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD } from "../helpers/testAccounts";

const DOC = "PHASE17_INC3_REACTIONS";
const FACT = "Firearms carry {NAME} for protection.";
const WIDTHS = [
  { name: "phone", viewport: { width: 390, height: 844 } },
  { name: "desktop", viewport: { width: 1280, height: 900 } },
] as const;

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }, info) => {
  await ensureFreeSession(browser, String(info.project.use.baseURL));
});
test.use({ storageState: FREE_SESSION });

let factId = 0;
let slug = "";

async function csrfOf(page: Page): Promise<string> {
  await page.request.get("/api/config");
  return (await page.context().cookies()).find((c) => c.name === "csrf_token")?.value ?? "";
}

test("the member's own meme (and a comment, held for review), with another member's reaction on the meme", async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  factId = await factIdByText(page.request, FACT);
  await openBuilderWithPhoto(page, factId);
  ({ slug } = await saveMeme(page));

  const comment = await page.request.post(`/api/facts/${factId}/comments`, {
    data: { text: "Reaction capture: my own comment.", captchaToken: "e2e-token" },
    headers: { "X-CSRF-Token": await csrfOf(page) },
  });
  expect(comment.ok(), `posting the member's own comment: ${comment.status()}`).toBe(true);

  // Another member reacts to the meme, so its owner has counts to see.
  const other = await browser.newContext({ baseURL: String(info.project.use.baseURL) });
  const otherPage = await other.newPage();
  const csrf = await csrfOf(otherPage);
  const login = await other.request.post("/api/auth/local-login", {
    data: { email: PAID_ACCOUNT.email, password: TEST_ACCOUNT_PASSWORD }, headers: { "X-CSRF-Token": csrf },
  });
  expect(login.ok(), `local-login as the paid test account: ${login.status()}`).toBe(true);
  const memeId = ((await (await other.request.get(`/api/memes/${slug}`)).json()) as { id: number }).id;
  for (const reaction of ["fire", "laugh"]) {
    const r = await other.request.put(`/api/reactions/meme/${memeId}`, { data: { reaction, on: true }, headers: { "X-CSRF-Token": await csrfOf(otherPage) } });
    expect(r.ok(), `the other member reacts ${reaction}: ${r.status()}`).toBe(true);
  }
  await other.close();
});

for (const { name, viewport } of WIDTHS) {
  test.describe(`at ${name} width`, () => {
    test.use({ viewport });

    test(`the member's own meme page: counts only (${name})`, async ({ page }) => {
      await page.goto(`/m/${slug}`, { waitUntil: "networkidle" });
      const counts = page.getByRole("list", { name: "Reactions from others" });
      await expect(counts).toBeVisible();
      await expect(counts.getByLabel("Fire, 1")).toBeVisible();
      await expect(page.getByRole("group", { name: "Reactions" })).toHaveCount(0);
      saveShot(`reactions-own-meme-${name}`, await page.screenshot({ fullPage: true }), {
        doc: DOC, step: "capture", shows: `the member's own meme page at ${name} width: the counts others gave (🔥 1, 😂 1), nothing to press, no 👎`,
      });
    });

    test(`a fact page: the fact's full row, the member's own memes counts only (${name})`, async ({ page }) => {
      await page.goto(`/facts/${factId}`, { waitUntil: "networkidle" });
      await expect(page.getByRole("group", { name: "Reactions" }).first()).toBeVisible();
      await page.getByRole("button", { name: /^mine/i }).click();
      await expect(page.getByTestId("reaction-counts").first()).toBeVisible();
      saveShot(`reactions-fact-${name}`, await page.screenshot({ fullPage: true }), {
        doc: DOC, step: "capture", shows: `someone else's fact at ${name} width: the fact's full reaction row; under Mine, the member's own memes with counts only`,
      });
    });
  });
}
