/**
 * Queue Health against the real server: its worker is scheduling every lane,
 * and each queue it has registered is on the page. What the page says for each
 * state, its polling and its failures are src/pages/admin/queueHealth.page.test.tsx;
 * that every queue the code defines is registered at startup is the API's
 * jobHandlersRegistered.guard.test.ts. So nothing here names a queue: adding
 * one changes neither this test nor that one.
 */
import { expect, test } from "@playwright/test";

test("Queue Health shows this server's own lanes, all being scheduled, and a row for every queue it has", async ({ context, page }) => {
  const login = await context.request.post("/api/auth/dev-admin-login");
  expect(login.ok(), `dev-admin-login should be 200, got ${login.status()}`).toBe(true);
  const res = await context.request.get("/api/admin/queue-health");
  const server = (await res.json()) as { lanes: { lane: string }[]; queues: { queue: string }[] };
  expect(server.lanes.length, "the server names its lanes").toBeGreaterThan(0);
  expect(server.queues.length, "and its queues").toBeGreaterThan(0);

  await page.goto("/admin/queue-health");
  const section = (name: string) => page.locator("section").filter({ has: page.getByRole("heading", { name, exact: true }) });
  const lanes = section("Worker lanes");
  await expect(lanes.getByText("All lanes are being scheduled.")).toBeVisible();
  await expect(lanes.locator("div.bg-card")).toHaveText(
    server.lanes.map(({ lane }) => new RegExp(`^${lane}Scheduling\\d+ live instances? · last fire \\d+[smhd] ago · \\d+ in flight$`)),
  );
  const rows = section("Queues").locator("button[aria-expanded]");
  await expect(rows).toHaveText(
    server.queues.map(({ queue }) => new RegExp(`^${queue}\\d+ queued · (\\d+ picking back up · )?\\d+ working · \\d+ done · \\d+ failed .*24h: \\d+ done / \\d+ failed$`)),
  );

  // A row opens to what the server holds for it.
  const { queue } = server.queues[0]!;
  const jobs = page.waitForResponse((r) => r.url().includes(`/api/admin/queue-health/jobs?queue=${queue}`));
  await rows.first().click();
  const held = (await (await jobs).json()) as { rows: { id: number }[] };
  await expect(rows.first().locator("xpath=following-sibling::div")).toContainText(held.rows[0] ? `#${held.rows[0].id}` : "No items in this queue.");
});
