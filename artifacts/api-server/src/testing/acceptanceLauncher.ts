/**
 * Boots the real API server for an acceptance or replay run (Launch Phase 2,
 * increment 6, #631; plan D1, D3). Started only by `scripts/acceptance-run.ts`
 * with a constructed environment. Refuses, before the application is
 * imported, anything `./acceptanceGuard.ts` refuses and any database not
 * marked as a test database.
 */
import { testDatabaseRefusal } from "@workspace/db/test-database";

import { acceptanceLaunchRefusals } from "./acceptanceGuard";

const databaseRefusal = await testDatabaseRefusal(process.env);
const refusals = [...acceptanceLaunchRefusals(process.env), ...(databaseRefusal ? [databaseRefusal] : [])];
if (refusals.length > 0) {
  process.stderr.write(`[acceptance launcher] refusing to start:\n${refusals.map((r) => `  - ${r}`).join("\n")}\n`);
  process.exit(1);
}

// A negative control's settings. They lived in admin_config until launch
// Phase 13, increment 6 moved them into code; this launcher, which refuses any
// non-test database above, is now the only thing that can change them.
const testSettings = process.env.ACCEPTANCE_TEST_SETTINGS;
if (testSettings) {
  const settings = JSON.parse(testSettings) as { nsfwFailOpen?: boolean; maxAttempts?: Record<string, number>; spendControls?: { dir: string; minuteCheckMs: number }; purchaseControls?: { dir: string } };
  if (settings.nsfwFailOpen !== undefined) {
    const { __setNsfwFailOpenForTest } = await import("../lib/moderation/nsfwClassifier");
    __setNsfwFailOpenForTest(settings.nsfwFailOpen);
  }
  if (settings.maxAttempts) {
    const { __setMaxAttemptsForTest } = await import("../lib/asyncJobs");
    for (const [queue, n] of Object.entries(settings.maxAttempts)) __setMaxAttemptsForTest(queue, n);
  }
  if (settings.spendControls) {
    const { installSpendControls } = await import("./acceptance/spendControls");
    await installSpendControls(settings.spendControls.dir, settings.spendControls.minuteCheckMs);
  }
  if (settings.purchaseControls) {
    const { installPurchaseControls } = await import("./acceptance/purchaseControls");
    installPurchaseControls(settings.purchaseControls.dir, Number(process.env.PORT));
  }
}

// Only after the refusals: this reaches the database and the application.
await import("../index");
if (testSettings && (JSON.parse(testSettings) as { purchaseControls?: unknown }).purchaseControls) {
  const { fillCatalogue } = await import("./acceptance/purchaseControls");
  await fillCatalogue();
}
