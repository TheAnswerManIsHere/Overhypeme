/**
 * Reading the Stripe mirror while its tables are still being prepared (Issue
 * #2263).
 *
 * On a server's first start against a new database, a visitor's request for the
 * prices deadlocked with the migrations: they had `stripe.prices` and wanted
 * `stripe.products`, the read had `products` and wanted `prices`. Postgres
 * cancelled the migration, and prices stayed missing. The migration here takes
 * the tables in that order, as the library's does (alphabetically), on the real
 * schema.
 */
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { runMigrations } from "stripe-replit-sync";

import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { stripeStorage } from "../lib/stripeStorage.js";
import { __resetStripeInitForTests, __setStripeInitDepsForTests, resumeStripeInitialization } from "../lib/stripeInit.js";
import { clearStripeEnv, setStoredMode } from "./helpers/stripeGuardHarness.js";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("Issue #2263: the mirror is read while its migrations run", () => {
  const account = `acct_2263_${randomUUID().slice(0, 8)}`;
  const userId = `t2263-${randomUUID()}`;
  const restores: Array<() => void> = [];

  before(async () => {
    await runMigrations({ databaseUrl: process.env.DATABASE_URL! });
    const row = (o: object) => JSON.stringify(o);
    await db.execute(sql`INSERT INTO stripe.accounts (_raw_data) VALUES (${row({ id: account, object: "account" })}::jsonb)`);
    await db.execute(sql`INSERT INTO stripe.products (_raw_data, _account_id) VALUES (${row({ id: `prod_${account}`, object: "product", name: "Issue 2263", active: true, livemode: false })}::jsonb, ${account})`);
    await db.insert(usersTable).values({ id: userId, email: `${userId}@test.local`, stripeCustomerId: `cus_${account}` });
  });
  after(async () => {
    await db.delete(usersTable).where(eq(usersTable.id, userId));
    await db.execute(sql`DELETE FROM stripe.products WHERE _account_id = ${account}`);
    await db.execute(sql`DELETE FROM stripe.accounts WHERE id = ${account}`);
  });

  beforeEach(async () => {
    restores.push(clearStripeEnv());
    process.env.STRIPE_ACCOUNT_ID_TEST = account;
    __resetStripeInitForTests();
    await setStoredMode(false);
  });
  afterEach(() => {
    __resetStripeInitForTests();
    while (restores.length > 0) restores.pop()!();
  });

  /** Runs `read` against migrations that already hold `first` and then take `second`. */
  async function readDuring<T>(first: string, second: string, read: () => Promise<T>): Promise<T> {
    let started!: () => void;
    const migrating = new Promise<void>((resolve) => { started = resolve; });
    restores.push(__setStripeInitDepsForTests({
      runSyncMigrations: () => db.transaction(async (tx) => {
        await tx.execute(sql.raw(`LOCK TABLE stripe.${first} IN ACCESS EXCLUSIVE MODE`));
        started();
        // Long enough for a read that does not wait to take the second table.
        await wait(500);
        await tx.execute(sql.raw(`LOCK TABLE stripe.${second} IN ACCESS EXCLUSIVE MODE`));
      }),
      getSync: async () => ({ liveMode: false, checkWebhookEndpoint: async () => ({ ok: true, endpointId: "we_2263" }) as never, syncBackfill: async () => {} }),
      getSiteBaseUrl: () => "https://example.test",
    }));
    const setup = resumeStripeInitialization();
    await migrating;
    const [ready, answer] = await Promise.all([setup, read()]);
    assert.equal(ready, true, "the migrations are not undone");
    return answer;
  }

  it("the price list is answered once they finish", async () => {
    const products = await readDuring("prices", "products", () => stripeStorage.listProductsWithPrices(false));
    assert.deepEqual(products.map((p) => p.id), [`prod_${account}`]);
  });

  it("so is a member's subscription", async () => {
    assert.equal(await readDuring("customers", "subscriptions", () => stripeStorage.getSubscriptionForUser(userId)), null);
  });
});
