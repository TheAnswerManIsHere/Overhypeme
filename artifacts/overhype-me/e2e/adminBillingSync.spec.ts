/**
 * Admin Billing against the real server: each sync started on the page runs
 * through the real sync library into the mirror, and the page shows what came
 * of it, before and after a reload. In CI Stripe is the fake driver
 * (`STRIPE_BACKEND=fake-double`, #566), which needs no credential; locally it
 * can be either driver.
 *
 * What the page says for every other state — a failed sync, one still running,
 * never synced, live mode, a refused switch, the set-up list — is
 * src/pages/admin/billing.page.test.tsx; the sync and the mode switch
 * themselves are the API's stripeSyncRunner, stripeFakeDriver and
 * stripeModeToggle tests.
 */
import { expect, test } from "@playwright/test";

test("both Stripe syncs on Billing run, list the products they brought, and still say so after a reload", async ({ context, page }) => {
  const login = await context.request.post("/api/auth/dev-admin-login");
  expect(login.ok(), `dev-admin-login should be 200, got ${login.status()}`).toBe(true);
  const read = async <T>(path: string) => (await (await context.request.get(path)).json()) as T;
  const summary = await read<{ stripeDriver?: string; activeSubscribers: number; registeredMembers: number }>("/api/admin/stripe/summary");
  // CI runs this on the fake driver only, so there the catalogue below must be checked rather than skipped.
  if (process.env["CI"]) expect(summary.stripeDriver, "CI runs the Billing test on the fake Stripe driver").toBe("fake");

  await page.goto("/admin/billing");
  for (const [label, count] of [["Active Subscribers", summary.activeSubscribers], ["Registered", summary.registeredMembers]] as const) {
    // The seeded paid account is an active subscriber and the free one a registered member.
    expect(count, `the server's ${label} count`).toBeGreaterThan(0);
    await expect(page.getByText(label, { exact: true }).locator("xpath=../../p")).toHaveText(String(count));
  }
  await expect(page.getByTestId("stripe-verification")).toHaveAttribute("data-state", "verified");
  await page.getByRole("button", { name: /Plans from Stripe/ }).click();

  // The server's own clock says each click started a run of its own.
  const startedAt = async () => Date.parse((await read<{ startedAt: string | null }>("/api/admin/stripe/sync/status")).startedAt ?? "1970-01-01");
  const brought = summary.stripeDriver === "fake" ? "2 products, 3 prices" : "\\d+ products, \\d+ prices";
  for (const name of ["Sync Stripe data", "Full sync"]) {
    const before = await startedAt();
    await page.getByRole("button", { name }).click();
    await expect.poll(startedAt, { message: `${name} started a run` }).toBeGreaterThan(before);
    await expect(page.getByText(new RegExp(`^Sync complete — ${brought}, \\d+ plans, .* synced in \\d+\\.\\ds$`))).toBeVisible();
    await expect(page.locator('[data-testid^="sync-row-"][data-status="complete"]')).toHaveCount(7);
    await expect(page.getByRole("button", { name })).toBeEnabled();
  }

  await page.reload();
  await expect(page.getByTestId("sync-summary")).toHaveText(/^Last sync completed successfully\. Last synced (just now|\d+s ago)\.$/);
  if (summary.stripeDriver === "fake") {
    const products: [string, string[]][] = [["Fake Legendary membership", ["$4.99/month", "$39.99/year"]], ["Fake Hypium pack", ["$2.99 one-time"]]];
    await expect(page.getByTestId("plans-count")).toHaveText("2 products found");
    for (const [description, prices] of products) {
      const card = page.getByText(description).first().locator("xpath=..");
      for (const price of prices) await expect(card.getByText(price, { exact: true })).toBeVisible();
    }
  }
});
