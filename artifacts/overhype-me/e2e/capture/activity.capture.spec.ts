/**
 * Captures for Phase 17, increment 6a (the Activity feed; plan docs/plans/PLAN_PHASE17_UX_POLISH.md,
 * *Increment 6*), at phone and desktop width, signed in as the free test account, from real events, not
 * stubs: the member makes a public meme, another member (the paid test account) adds two reactions to it,
 * and the member reports a fact. Their feed then holds the server's own wording for each: one reactions entry
 * counting one person (two emotions from one person count once) that opens the meme, and a report receipt.
 * Claude reads each shot at run time; this spec proves the shots can be produced and states what a machine
 * can, including that the entries never name who reacted.
 */
import { test, expect, type Page } from "@playwright/test";
import { factIdByText, openBuilderWithPhoto, saveMeme, saveShot, ensureFreeSession, signInAs, FREE_SESSION } from "./captureKit";
import { PAID_ACCOUNT, csrfToken } from "../helpers/testAccounts";

const DOC = "PHASE17_INC6A_ACTIVITY";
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

let slug = "";

async function csrfOf(page: Page): Promise<string> {
  await page.request.get("/api/config");
  return csrfToken(page);
}

test("the member's meme draws another member's reactions, and the member reports a fact", async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  const factId = await factIdByText(page.request, FACT);
  await openBuilderWithPhoto(page, factId);
  ({ slug } = await saveMeme(page));

  const other = await browser.newContext({ baseURL: String(info.project.use.baseURL) });
  const otherPage = await other.newPage();
  await signInAs(other, PAID_ACCOUNT);
  const memeId = ((await (await other.request.get(`/api/memes/${slug}`)).json()) as { id: number }).id;
  for (const reaction of ["fire", "laugh"]) {
    const r = await other.request.put(`/api/reactions/meme/${memeId}`, { data: { reaction, on: true }, headers: { "X-CSRF-Token": await csrfOf(otherPage) } });
    expect(r.ok(), `the other member reacts ${reaction}: ${r.status()}`).toBe(true);
  }
  await other.close();

  const report = await page.request.post("/api/reports", {
    data: { kind: "fact", key: String(factId), category: "spam", details: "Activity capture: a test report." },
    headers: { "X-CSRF-Token": await csrfOf(page) },
  });
  expect(report.ok(), `the member reports the fact: ${report.status()}`).toBe(true);
});

for (const { name, viewport } of WIDTHS) {
  test.describe(`at ${name} width`, () => {
    test.use({ viewport });

    test(`the member's Activity feed (${name})`, async ({ page }) => {
      await page.goto("/activity", { waitUntil: "networkidle" });
      const entries = page.getByTestId("activity-entry");
      const reactions = entries.filter({ hasText: "1 person reacted to your meme." });
      await expect(reactions).toHaveCount(1);
      await expect(reactions.getByRole("link", { name: /See your meme/ })).toHaveAttribute("href", `/m/${slug}`);
      await expect(entries.filter({ hasText: "We got your report about a fact." }).first()).toBeVisible();
      await expect(page.getByText(PAID_ACCOUNT.email)).toHaveCount(0);
      saveShot(`activity-feed-${name}`, await page.screenshot({ fullPage: true }), {
        doc: DOC, step: "T2", shows: `the free member's Activity feed at ${name} width: "Reactions — 1 person reacted to your meme." with See your meme, and "Report received — We got your report about a fact. We'll look at it and tell you here what we decided." with View it, both unread`,
      });
    });
  });
}
