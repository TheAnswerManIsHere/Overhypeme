/**
 * Reading the Stripe sync status while the `stripe` schema's migrations are
 * still running (Issue #2166).
 *
 * On a server's first start against a new database, Admin → Billing asked for
 * the status after the account was verified and before the migrations finished.
 * The library's account write failed on a column that did not exist yet, the
 * page got an error, and the library kept the account it had failed to write:
 * every later mirror row then failed its foreign key to `stripe.accounts`
 * until a restart.
 *
 * These tests run the real library and the real route on the real schema. The
 * unfinished migration is stood in for by the one fact that mattered:
 * `stripe.accounts.id` still under its older name, `_id` (migrations 0048 to
 * 0050), until the held migration step is released.
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express, { type Express } from "express";
import request from "supertest";
import type Stripe from "stripe";
import { like, sql } from "drizzle-orm";
import { StripeSync, runMigrations } from "stripe-replit-sync";

import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import adminRouter from "../routes/admin.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { adaptStripeSync } from "../lib/stripeSyncAdaptations.js";
import { __resetVerificationStateForTests } from "../lib/stripeAccountGuard.js";
import { __endCachedSyncForTests, getStripeSync } from "../lib/stripeClient.js";
import { __setStripeDriverForTests } from "../lib/stripeDriver.js";
import {
  __resetStripeInitForTests,
  __setStripeInitDepsForTests,
  resumeStripeInitialization,
} from "../lib/stripeInit.js";
import { realStripeDriver } from "../lib/stripeRealDriver.js";
import { _resetSyncRunnerForTests } from "../lib/stripeSyncRunner.js";
import { clearStripeEnv, setStoredMode, stubAccountRetriever } from "./helpers/stripeGuardHarness.js";

const USER_PREFIX = "t2166-";

type Internals = {
  cachedAccount: { id: string } | null;
  stripe: unknown;
  postgresClient: { pool: { end: () => Promise<void> } };
};
const inside = (sync: unknown) => sync as Internals;

/** Stripe's own account read, answered locally. Counts the asks. */
function answerAccount(sync: unknown, accountId: string): { asks: number } {
  const seen = { asks: 0 };
  inside(sync).stripe = {
    accounts: {
      retrieve: async () => {
        seen.asks++;
        return { id: accountId, object: "account" };
      },
    },
  };
  return seen;
}

async function accountRowExists(accountId: string): Promise<boolean> {
  const { rows } = await db.execute(sql`SELECT 1 FROM stripe.accounts WHERE id = ${accountId}`);
  return rows.length === 1;
}

const product = (id: string) => ({ id, object: "product", name: "Issue 2166", active: true, created: 1795387757 }) as unknown as Stripe.Product;

describe("Issue #2166: the Stripe account is read while its tables are still being prepared", () => {
  let accountId: string;
  let columnIsOld = false;
  const built: unknown[] = [];

  async function useOldAccountColumn(): Promise<void> {
    await db.execute(sql`ALTER TABLE stripe.accounts RENAME COLUMN id TO _id`);
    columnIsOld = true;
  }
  async function finishAccountColumn(): Promise<void> {
    if (!columnIsOld) return;
    await db.execute(sql`ALTER TABLE stripe.accounts RENAME COLUMN _id TO id`);
    columnIsOld = false;
  }

  before(async () => {
    await runMigrations({ databaseUrl: process.env.DATABASE_URL! });
  });

  beforeEach(() => {
    accountId = `acct_2166_${randomUUID().slice(0, 8)}`;
  });

  afterEach(async () => {
    await finishAccountColumn();
    await db.execute(sql`DELETE FROM stripe.products WHERE _account_id = ${accountId}`);
    await db.execute(sql`DELETE FROM stripe._sync_status WHERE account_id = ${accountId}`);
    await db.execute(sql`DELETE FROM stripe.accounts WHERE id = ${accountId}`);
  });

  after(async () => {
    for (const sync of built) await inside(sync).postgresClient.pool.end();
  });

  describe("the library's account read", () => {
    function newSync(): StripeSync {
      const sync = new StripeSync({
        poolConfig: { connectionString: process.env.DATABASE_URL!, max: 2 },
        // Its hash is how the library recognises a known account, so one per test.
        stripeSecretKey: `sk_test_2166_${randomUUID()}`,
      });
      built.push(sync);
      return sync;
    }

    it("unadapted, a failed account write is remembered as done, and mirror rows fail (the bug)", async () => {
      const sync = newSync();
      answerAccount(sync, accountId);
      await useOldAccountColumn();
      await assert.rejects(sync.getAccountId(), /column "id" does not exist/);
      await finishAccountColumn();

      assert.equal(await sync.getAccountId(), accountId);
      assert.equal(await accountRowExists(accountId), false);
      await assert.rejects(
        sync.upsertProducts([product(`prod_${accountId}`)], accountId),
        (err: unknown) => (err as { code?: string }).code === "23503",
      );
    });

    it("adapted, the next read writes the account, and mirror rows are stored", async () => {
      const sync = newSync();
      adaptStripeSync(sync);
      answerAccount(sync, accountId);
      await useOldAccountColumn();
      await assert.rejects(sync.getAccountId(), /column "id" does not exist/);
      await finishAccountColumn();

      assert.equal(await sync.getAccountId(), accountId);
      assert.equal(await accountRowExists(accountId), true);
      await sync.upsertProducts([product(`prod_${accountId}`)], accountId);
    });

    it("adapted, a caller arriving during the write waits for it instead of getting an id with no row", async () => {
      const sync = newSync();
      adaptStripeSync(sync);
      const seen = answerAccount(sync, accountId);
      const target = sync as unknown as { upsertAccount: (...args: unknown[]) => Promise<void> };
      const write = target.upsertAccount.bind(sync);
      let release!: () => void;
      let started!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const writing = new Promise<void>((resolve) => { started = resolve; });
      target.upsertAccount = async (...args) => {
        started();
        await held;
        await write(...args);
      };

      const first = sync.getAccountId();
      await writing;
      let secondAnswered = false;
      const second = sync.getAccountId().then((id) => {
        secondAnswered = true;
        return id;
      });
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(secondAnswered, false, "no id is handed out before its row exists");
      release();
      assert.deepEqual(await Promise.all([first, second]), [accountId, accountId]);
      assert.equal(seen.asks, 1, "the two callers share one read");
    });

    it("refuses to adapt a library with no account read", () => {
      assert.throws(
        () => adaptStripeSync({ upsertCheckoutSessions() {}, syncPaymentMethods() {}, eventHandlers: {} }),
        /getAccountId not found/,
      );
    });
  });

  describe("GET /admin/stripe/sync/status", () => {
    const restores: Array<() => void> = [];
    let adminSid: string;

    function makeApp(): Express {
      const app = express();
      app.use(express.json());
      app.use(authMiddleware);
      app.use(adminRouter);
      return app;
    }

    async function resetStripe(): Promise<void> {
      __resetVerificationStateForTests();
      __resetStripeInitForTests();
      _resetSyncRunnerForTests();
      await __endCachedSyncForTests();
      await setStoredMode(false);
    }

    before(async () => {
      const id = `${USER_PREFIX}${randomUUID()}`;
      await db.insert(usersTable).values({ id, email: `${id}@test.local`, isAdmin: true });
      adminSid = await createSession(
        { user: { id } as unknown as SessionData["user"], access_token: "test-token", isAdmin: true },
        id,
      );
    });

    after(async () => {
      await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
    });

    beforeEach(async () => {
      restores.push(clearStripeEnv());
      process.env.STRIPE_SECRET_KEY_TEST = `sk_test_2166_${randomUUID()}`;
      process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_2166";
      process.env.STRIPE_ACCOUNT_ID_TEST = accountId;
      restores.push(stubAccountRetriever(() => accountId));
      restores.push(__setStripeDriverForTests({
        ...realStripeDriver,
        async buildSync(params) {
          const sync = await realStripeDriver.buildSync(params);
          answerAccount(sync, accountId);
          return sync;
        },
      }));
      await resetStripe();
    });

    afterEach(async () => {
      await resetStripe();
      while (restores.length > 0) restores.pop()!();
    });

    it("answers once the migrations finish, and the backfill then writes its rows", async () => {
      let release!: () => void;
      let started!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const migrating = new Promise<void>((resolve) => { started = resolve; });
      let backfilled!: (result: unknown) => void;
      const backfill = new Promise<unknown>((resolve) => { backfilled = resolve; });

      restores.push(__setStripeInitDepsForTests({
        runSyncMigrations: async () => {
          await useOldAccountColumn();
          started();
          await held;
          await finishAccountColumn();
        },
        getSync: async () => {
          const sync = await getStripeSync();
          return {
            liveMode: false,
            checkWebhookEndpoint: async () => ({ ok: true, endpointId: "we_2166" }) as never,
            // One real mirror write, as each backfill stage makes.
            syncBackfill: async () => {
              const work = (async () => {
                const id = await sync.getAccountId();
                await (sync as unknown as StripeSync).upsertProducts([product(`prod_${accountId}`)], id);
              })();
              backfilled(await work.then(() => "written", (err: unknown) => err));
            },
          };
        },
        getSiteBaseUrl: () => "https://example.test",
      }));

      const setup = resumeStripeInitialization();
      await migrating;
      const reading = request(makeApp())
        .get("/admin/stripe/sync/status")
        .set("authorization", `Bearer ${adminSid}`)
        .then((res) => res);
      // Long enough for the unfixed route to reach the account write and fail.
      await Promise.race([reading, new Promise((resolve) => setTimeout(resolve, 500))]);
      release();

      assert.equal(await setup, true);
      const res = await reading;
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.resources.length, 7);
      assert.equal(await backfill, "written");
    });
  });
});
