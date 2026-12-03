/**
 * The construction boundary's mode-coherence, and the mode toggle that sits on
 * top of it.
 *
 * The boundary had to be made coherent in the same increment as the guard, not
 * after it. `getStripeSync()` read the mode, then `getStripeSecretKey()` read it
 * again, then `getStripeWebhookSecret()` read it a third time — so verification
 * bolted onto that would have been a FOURTH independent read, verifying mode A
 * and handing back a client built for mode B, stamped verified. A guard that
 * certifies the wrong account is worse than no guard, which is what these tests
 * are here to keep true.
 */

import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { adminConfigTable, membershipEntitlementsTable, membershipHistoryTable, usersTable } from "@workspace/db/schema";
import { eq, like, sql } from "drizzle-orm";
import { getEffectiveMembership } from "../lib/membershipState.js";

import { authMiddleware } from "../middlewares/authMiddleware.js";
import adminRouter from "../routes/admin.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { runScopedSync, isSyncRunning, _resetSyncRunnerForTests, type SyncRunnerDriver } from "../lib/stripeSyncRunner.js";
import { bustConfigCache, getConfigStringRaw } from "../lib/adminConfig.js";
import {
  __resetVerificationStateForTests,
  __strictModeReadsForTests,
  getVerificationStatus,
  isAccountVerified,
  readStripeLiveModeStrict,
  verifyStripeAccount,
  VERIFY_THROTTLE_MS,
} from "../lib/stripeAccountGuard.js";
import { asPublishedDeployment, clearStripeEnv, stubAccountRetriever } from "./helpers/stripeGuardHarness.js";
import {
  __discardedBuildsForTests,
  __stripeSyncBuildsForTests,
  __expireModeRecheckForTests,
  __endCachedSyncForTests,
  __setRawClientFactoryForTests,
  getStripeSync,
  getUncachableStripeClient,
  getVerifiedStripeClient,
  getVerifiedStripeMode,
  invalidateStripeSync,
  isLiveMode,
  liveModeOfPublishedStripeSync,
} from "../lib/stripeClient.js";
import {
  __isStripeVerificationRetryArmedForTests,
  __resetStripeInitForTests,
  __setStripeInitDepsForTests,
  ensureVerificationArmedFor,
  hasStripeInitializationCompleted,
  resumeStripeInitialization,
  runStripeBootVerification,
  runStripeVerificationRetryOnce,
  startStripeAfterBoot,
} from "../lib/stripeInit.js";

const USER_PREFIX = "tstripetoggle-";

const restores: Array<() => void> = [];
let restoreEnv: (() => void) | null = null;

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(adminRouter);
  return app;
}

async function setStoredMode(live: boolean): Promise<void> {
  const value = live ? "true" : "false";
  const existing = await db
    .select({ key: adminConfigTable.key })
    .from(adminConfigTable)
    .where(eq(adminConfigTable.key, "stripe_live_mode"))
    .limit(1);
  if (existing.length === 0) {
    await db.insert(adminConfigTable).values({
      key: "stripe_live_mode", value, dataType: "boolean", label: "Stripe live mode",
    });
  } else {
    await db.update(adminConfigTable).set({ value }).where(eq(adminConfigTable.key, "stripe_live_mode"));
  }
  bustConfigCache();
}

async function storedMode(): Promise<string | undefined> {
  const [row] = await db
    .select({ value: adminConfigTable.value })
    .from(adminConfigTable)
    .where(eq(adminConfigTable.key, "stripe_live_mode"))
    .limit(1);
  return row?.value;
}

/** Test mode matches its declared account; live mode's key belongs to someone else. */
function configureTestValidLiveMismatched(): { retrievals: string[] } {
  process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
  process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
  process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
  process.env.STRIPE_SECRET_KEY_LIVE = "sk_live_wrong";
  process.env.STRIPE_PUBLISHABLE_KEY_LIVE = "pk_live_x";
  process.env.STRIPE_ACCOUNT_ID_LIVE = "acct_live_expected";
  const retrievals: string[] = [];
  restores.push(
    stubAccountRetriever((secretKey) => {
      retrievals.push(secretKey);
      return secretKey === "sk_test_correct" ? "acct_test_expected" : "acct_someone_elses";
    }),
  );
  return { retrievals };
}

// Every hook below is scoped INSIDE this describe deliberately.
// `node --test` runs this suite with `--test-isolation=none`, so a hook
// declared at a file's top level attaches to the ROOT suite — which spans
// every test file in the process. A root-level `beforeEach` here that deletes
// STRIPE_* env vars would therefore run before other files' tests too, and
// break them somewhere far from this file.
describe("the Stripe mode toggle and its construction boundary", () => {
let adminSid: string;

before(async () => {
  await db.delete(membershipHistoryTable).where(like(membershipHistoryTable.userId, `${USER_PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  const adminId = `${USER_PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id: adminId, email: `${adminId}@test.local`, isAdmin: true });
  const sessionData: SessionData = {
    user: { id: adminId } as unknown as SessionData["user"],
    access_token: "test-token",
    isAdmin: true,
  };
  adminSid = await createSession(sessionData, adminId);
});

after(async () => {
  await __endCachedSyncForTests();
  _resetSyncRunnerForTests();
  await db.delete(membershipHistoryTable).where(like(membershipHistoryTable.userId, `${USER_PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  await setStoredMode(false);
});

beforeEach(async () => {
  restoreEnv = clearStripeEnv();
  // Live mode on the real driver is the published app's alone (launch Phase 10, increment 2).
  restores.push(asPublishedDeployment());
  __resetVerificationStateForTests();
  __resetStripeInitForTests();
  _resetSyncRunnerForTests();
  await __endCachedSyncForTests();
  await setStoredMode(false);
});

afterEach(async () => {
  while (restores.length > 0) restores.pop()!();
  restoreEnv?.();
  restoreEnv = null;
  __resetVerificationStateForTests();
  __resetStripeInitForTests();
  _resetSyncRunnerForTests();
  await __endCachedSyncForTests();
  await setStoredMode(false);
});

/** Hold the sync lock so the route's post-write runFullSync short-circuits. */
function holdSyncLock(): void {
  const stalled: SyncRunnerDriver = {
    async getAccountId() { return "acct_lockheld_test"; },
    syncProducts() { return new Promise<{ synced: number }>(() => { /* never settles */ }); },
    async syncPrices() { return { synced: 0 }; },
    async syncPlans() { return { synced: 0 }; },
    async syncCustomers() { return { synced: 0 }; },
    async syncSubscriptions() { return { synced: 0 }; },
    async syncInvoices() { return { synced: 0 }; },
    async syncCharges() { return { synced: 0 }; },
    async syncPaymentMethods() { return { synced: 0 }; },
  };
  runScopedSync(stalled);
  assert.equal(isSyncRunning(), true, "test setup: the sync lock should be held");
}

describe("the mode toggle verifies BEFORE it writes", () => {
  it("test 5 — a refused target leaves the stored mode unchanged and returns a non-success naming the mismatch", async () => {
    configureTestValidLiveMismatched();
    assert.equal(await storedMode(), "false");

    const res = await request(makeApp())
      .patch("/admin/config/stripe_live_mode")
      .set("authorization", `Bearer ${adminSid}`)
      .send({ value: "true" });

    // All three halves. Asserting only the refusal would pass against the
    // behavior this replaced: the route committed the row, then invalidated and
    // rebuilt the sync inside a try/catch that only logged, and answered
    // res.json(updated) regardless — so payments switched to a mode whose every
    // client rejects, and the operator saw a successful toggle.
    assert.ok(res.status >= 400, `expected a non-success, got ${res.status}`);
    assert.match(String(res.body.error), /acct_someone_elses/);
    assert.match(String(res.body.error), /STRIPE_SECRET_KEY_LIVE/);
    assert.equal(await storedMode(), "false", "the stored mode must not have changed");
  });

  it("test 5d — the row NEVER transiently holds an unverified target", async () => {
    // The plan's concurrent-writer form of this test cannot discriminate on a
    // two-valued key: a rollback only loses a write when the other writer's
    // value differs from the rolled-back request's remembered prior, and with
    // {true,false} that value is the refused request's own target.
    //
    // What DOES discriminate — and is the actual reason the write-first shape
    // was struck — is that between the write and the rollback the stored mode
    // names an unverified target, so every payment request reading it in that
    // window is refused. Verify-before-write has no such window, and this
    // asserts its absence directly by sampling the row throughout the request.
    configureTestValidLiveMismatched();

    let sampling = true;
    const samples: Array<string | undefined> = [];
    const sampler = (async () => {
      while (sampling) {
        samples.push(await storedMode());
      }
    })();

    const res = await request(makeApp())
      .patch("/admin/config/stripe_live_mode")
      .set("authorization", `Bearer ${adminSid}`)
      .send({ value: "true" });
    sampling = false;
    await sampler;

    assert.ok(res.status >= 400);
    assert.ok(samples.length > 0, "the sampler must have observed the row at least once");
    assert.ok(
      samples.every((s) => s === "false"),
      `the row held an unverified target at some instant: ${JSON.stringify([...new Set(samples)])}`,
    );
  });

  it("test 5c — a valid toggle still works end to end", async () => {
    // The only test here that fails if the guard simply broke the toggle. Round
    // 3 found the suite covered refusal only, so an implementation rejecting
    // every toggle — or verifying, refusing to persist, and skipping the sync —
    // would have passed.
    const { retrievals } = configureTestValidLiveMismatched();
    await setStoredMode(true);
    invalidateStripeSync();
    holdSyncLock();

    const res = await request(makeApp())
      .patch("/admin/config/stripe_live_mode")
      .set("authorization", `Bearer ${adminSid}`)
      .send({ value: "false" });

    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(await storedMode(), "false", "the new mode must be stored");
    assert.ok(retrievals.includes("sk_test_correct"), "the TARGET mode's credential is what gets verified");
    assert.equal(isAccountVerified(false, "sk_test_correct"), true);
    // bustConfigCache() ran, so the lenient read agrees with the row again.
    assert.equal(await getConfigStringRaw("stripe_live_mode", "true"), "false");
  });

  it("#454 — a switch recomputes memberships: an other-mode source stops granting, grants and new-mode sources keep it", async () => {
    configureTestValidLiveMismatched();
    await setStoredMode(true);
    invalidateStripeSync();
    holdSyncLock();

    const token = async () =>
      Number((await db.execute<{ t: string }>(sql`SELECT nextval('membership_source_state_seq') AS t`)).rows[0]!.t);
    const legendary = async (tag: string) => {
      const id = `${USER_PREFIX}${tag}-${randomUUID()}`;
      await db.insert(usersTable).values({ id, email: `${id}@test.local`, membershipTier: "legendary" });
      return id;
    };
    const lifetime = async (userId: string, livemode: boolean) =>
      db.insert(membershipEntitlementsTable).values({
        userId, sourceType: "stripe_lifetime_payment", providerRef: `pi_${userId}`,
        isMembershipProduct: true, lifecycleStatus: "active", amount: 9900, currency: "usd",
        livemode, sourceStateAsOf: await token(),
      });

    // Bought while the site was live; the site now switches to test.
    const liveBuyer = await legendary("live");
    await lifetime(liveBuyer, true);
    // Holds a live source AND an admin grant: the grant must keep them Legendary.
    const granted = await legendary("granted");
    await lifetime(granted, true);
    await db.insert(membershipEntitlementsTable).values({
      userId: granted, sourceType: "admin_grant", lifecycleStatus: "active",
      grantedByAdminLabel: "test admin", grantReason: "kept through a mode switch",
      sourceStateAsOf: await token(),
    });
    // Holds a source of the mode being switched to.
    const testBuyer = await legendary("test");
    await lifetime(testBuyer, false);

    const res = await request(makeApp())
      .patch("/admin/config/stripe_live_mode")
      .set("authorization", `Bearer ${adminSid}`)
      .send({ value: "false" });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    assert.equal((await getEffectiveMembership(liveBuyer))?.tier, "registered", "an other-mode purchase grants nothing after the switch");
    assert.equal((await getEffectiveMembership(granted))?.tier, "legendary", "an admin grant still qualifies");
    assert.equal((await getEffectiveMembership(testBuyer))?.tier, "legendary", "a source of the new mode still qualifies");
  });

  it("a target mode with no credentials is refused rather than switched into", async () => {
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
    // No live credentials at all.
    restores.push(stubAccountRetriever(() => "acct_test_expected"));

    const res = await request(makeApp())
      .patch("/admin/config/stripe_live_mode")
      .set("authorization", `Bearer ${adminSid}`)
      .send({ value: "true" });

    assert.equal(res.status, 400);
    assert.match(String(res.body.error), /STRIPE_SECRET_KEY_LIVE/);
    assert.equal(await storedMode(), "false");
  });

  it("test 17 — a refused inactive-mode probe changes nothing, and recovery stays isolated", async () => {
    // The correction that matters most in the plan. An unqualified recovery hook
    // would let a retry following a refused INACTIVE-mode probe run webhook
    // registration and backfill against the account the guard had just rejected
    // — the design specifying, in its recovery path, the wrong-account mutation
    // it exists to prevent.
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
    process.env.STRIPE_SECRET_KEY_LIVE = "sk_live_unreachable";
    process.env.STRIPE_PUBLISHABLE_KEY_LIVE = "pk_live_x";
    process.env.STRIPE_ACCOUNT_ID_LIVE = "acct_live_expected";

    let liveAttempts = 0;
    restores.push(
      stubAccountRetriever((secretKey) => {
        if (secretKey === "sk_test_correct") return "acct_test_expected";
        liveAttempts++;
        if (liveAttempts === 1) throw new Error("Stripe unreachable");
        return "acct_live_expected"; // a later probe WOULD verify
      }),
    );

    const sequence: string[] = [];
    restores.push(
      __setStripeInitDepsForTests({
        runSyncMigrations: async () => { sequence.push("migrations"); },
        getSync: async () => ({
          liveMode: await readStripeLiveModeStrict(),
          checkWebhookEndpoint: async () => { sequence.push("webhook"); return ({ ok: true as const, endpointId: "we_test" }); },
          syncBackfill: async () => { sequence.push("backfill"); },
        }),
        getSiteBaseUrl: () => "https://example.test",
      }),
    );

    // The probe returns indefinite, so the mode write never commits.
    const res = await request(makeApp())
      .patch("/admin/config/stripe_live_mode")
      .set("authorization", `Bearer ${adminSid}`)
      .send({ value: "true" });
    assert.equal(res.status, 503, JSON.stringify(res.body));
    assert.equal(await storedMode(), "false", "an indefinite probe must not commit the mode write");

    // Now a retry runs. It attempts the STORED mode only — never the refused
    // inactive target — so nothing initializes against the live account.
    await runStripeVerificationRetryOnce();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(sequence, ["migrations", "webhook", "backfill"], "the STORED mode's initialization runs");
    assert.equal(liveAttempts, 1, "the inactive mode is never re-probed by the retry loop");

    // The active mode's payments were never affected by the failed probe.
    assert.equal(isAccountVerified(false, "sk_test_correct"), true);
    assert.equal(getVerificationStatus(false, "i").state, "verified");
  });
});

describe("the construction boundary is mode-coherent", () => {
  it("test 14 — the guard's strict read bypasses the admin-config cache", async () => {
    // loadAll() has no in-flight tracking, so a read crossing bustConfigCache()
    // can repopulate the cache with PRE-WRITE rows for another ~60s. A
    // construction reading the mode through that cache captures the old mode
    // INSIDE the current generation, so the generation check passes and the
    // guard verifies one mode while the sync runs another.
    await setStoredMode(false);
    // Warm the cache with the pre-write value.
    assert.equal(await getConfigStringRaw("stripe_live_mode", "true"), "false");
    assert.equal(await isLiveMode(), false);

    // Change the row WITHOUT busting — this stands in for the stale
    // republication, which is what a delayed loadAll() produces.
    await db.update(adminConfigTable).set({ value: "true" }).where(eq(adminConfigTable.key, "stripe_live_mode"));

    assert.equal(await isLiveMode(), false, "the cached read is stale, as documented");
    assert.equal(await readStripeLiveModeStrict(), true, "the guard's read must see the row, not the cache");
  });

  it("a published sync is reused without a direct-row read per call", async () => {
    // getStripeSync() runs on every webhook, BEFORE signature validation, on the
    // one route the rate limiter exempts because it has a signature gate. A
    // strict (uncached, direct-row) mode read on that path would hand an
    // unauthenticated flood one database round-trip each — the same
    // amplification the verification throttle exists to prevent, one layer down.
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
    restores.push(stubAccountRetriever(() => "acct_test_expected"));

    const first = await getStripeSync();
    const readsAfterBuild = __strictModeReadsForTests();
    assert.ok(readsAfterBuild >= 1, "the BUILD must read the mode strictly");

    for (let i = 0; i < 20; i++) {
      assert.equal(await getStripeSync(), first, "the published instance is reused");
    }
    assert.equal(
      __strictModeReadsForTests(),
      readsAfterBuild,
      "reusing a published sync must not issue a direct-row read per call",
    );
  });

  it("an active mode this process has never verified gets verification STARTED, not just reported", async () => {
    // Round 5's P2, and it only exists because of autoscale. When ANOTHER
    // instance commits a mode toggle, this process has no state for the newly
    // active mode — and a boot that succeeded normally has already stopped its
    // retry timer, or never armed one. Nothing was scheduled to verify the new
    // mode, so the Billing poll read a pure getter, saw "Verification has not
    // run yet", and polled that forever while the UI claimed verification was
    // in progress. The status was transitional with nothing in transit.
    process.env.STRIPE_SECRET_KEY_LIVE = "sk_live_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_LIVE = "pk_live_x";
    process.env.STRIPE_ACCOUNT_ID_LIVE = "acct_live_expected";
    restores.push(stubAccountRetriever(() => "acct_live_expected"));

    // Injected so the pass is hermetic: what is under test is that
    // verification RUNS, not the sync library's migrations.
    restores.push(
      __setStripeInitDepsForTests({
        runSyncMigrations: async () => {},
        getSync: async () => ({
          liveMode: await readStripeLiveModeStrict(),
          checkWebhookEndpoint: async () => ({ ok: true as const, endpointId: "we_test" }),
          syncBackfill: async () => {},
        }),
        getSiteBaseUrl: () => "https://example.test",
      }),
    );

    await setStoredMode(true);
    bustConfigCache();

    assert.equal(
      getVerificationStatus(true, "inst-1").state,
      "pending",
      "the premise: nothing in this process has attempted the newly active mode",
    );
    assert.equal(isAccountVerified(true, "sk_live_correct"), false);

    ensureVerificationArmedFor(true);
    // The pass is started, not awaited by the caller — the summary endpoint
    // must never block on Stripe. So wait for the OUTCOME, bounded, exiting the
    // moment it lands rather than sleeping a fixed span.
    for (let i = 0; i < 200 && !isAccountVerified(true, "sk_live_correct"); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    assert.equal(
      isAccountVerified(true, "sk_live_correct"),
      true,
      "detecting an unseen active mode must START verification",
    );
    assert.equal(getVerificationStatus(true, "inst-1").state, "verified");
  });

  it("a strict recheck shared with the catalog readers cannot make a stale sync look fresh", async () => {
    // Round 5's P1. Round 4 made `lastStrictModeReadAt` a SHARED value so the
    // catalog and the client boundary would stop disagreeing — and the sync's
    // fast path was still testing that shared timestamp for freshness while
    // comparing the sync itself against the LENIENT cached mode. So a public
    // `/stripe/plans` request could learn the new mode, refresh the timestamp,
    // and thereby certify a sync built for the old one as current for another
    // full interval. The fix that removed one divergence had created another.
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
    process.env.STRIPE_SECRET_KEY_LIVE = "sk_live_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_LIVE = "pk_live_x";
    process.env.STRIPE_ACCOUNT_ID_LIVE = "acct_live_expected";
    restores.push(
      stubAccountRetriever((secretKey) =>
        secretKey === "sk_live_correct" ? "acct_live_expected" : "acct_test_expected",
      ),
    );

    await setStoredMode(false);
    const testSync = await getStripeSync();

    // A toggle committed by ANOTHER instance: the row moves, this process's
    // config cache does not, and nothing here is invalidated.
    await db.update(adminConfigTable).set({ value: "true" }).where(eq(adminConfigTable.key, "stripe_live_mode"));
    assert.equal(await isLiveMode(), false, "the lenient read is stale, which is the premise");

    // Let the interval lapse, then have a CATALOG reader refresh the shared
    // strict mode — exactly what a public /stripe/plans request does.
    __expireModeRecheckForTests();
    assert.equal(await getVerifiedStripeMode(), true, "the catalog reader learns the new mode");

    // The published sync is now stale and the shared timestamp is fresh. The
    // old fast path returned `testSync` here.
    const after = await getStripeSync();
    assert.notEqual(after, testSync, "a sync built for the superseded mode must not be reused");

    // The superseded instance is replaced, not disposed — production defers
    // that deliberately — so this test owns ending the pool it orphaned. Four
    // shards share one Postgres, and a test that leaks connections fails
    // something else, somewhere hard to trace back to it.
    await (testSync as unknown as { postgresClient?: { pool?: { end?: () => Promise<void> } } })
      .postgresClient?.pool?.end?.();
    await __endCachedSyncForTests();
  });

  it("a flood arriving the moment the recheck expires costs ONE row read, not one each", async () => {
    // Round 5's other P1, and the reason it is a P1 rather than a tidiness
    // note: getStripeSync() runs before signature validation on the
    // rate-limiter-exempt webhook route, so "concurrent callers" there means
    // "as many as an attacker sends". Every one of them observed the recheck as
    // due before any had refreshed the timestamp, so the interval bounded one
    // caller and nothing bounded a burst.
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
    restores.push(stubAccountRetriever(() => "acct_test_expected"));

    await setStoredMode(false);
    await getStripeSync();

    __expireModeRecheckForTests();
    const before = __strictModeReadsForTests();
    await Promise.all(Array.from({ length: 25 }, () => getVerifiedStripeMode()));
    assert.equal(
      __strictModeReadsForTests() - before,
      1,
      "25 concurrent rechecks must collapse to a single row read",
    );
    await __endCachedSyncForTests();
  });

  it("a failing strict read is not re-queried on every request until it recovers", async () => {
    // The failure half, and the sharper one. captureModeForConstruction()
    // stamps the read time only on SUCCESS — deliberately, so a failure cannot
    // postpone learning the real mode. The consequence nobody had priced: a
    // database refusing reads never refreshes the timestamp at all, so every
    // request keeps querying it for as long as it stays down. The attempt
    // stamp is separate from the read stamp precisely so a failure can be
    // throttled without ever being mistaken for an answer.
    const { __setStrictModeReaderForTests } = await import("../lib/stripeAccountGuard.js");
    let attempts = 0;
    restores.push(
      __setStrictModeReaderForTests(async () => {
        attempts += 1;
        throw new Error("the row is unreadable");
      }),
    );

    __expireModeRecheckForTests();
    for (let i = 0; i < 10; i++) {
      await assert.rejects(getVerifiedStripeMode(), /unreadable/);
    }
    assert.equal(attempts, 1, "a recent failure is replayed, not re-queried once per request");
  });

  it("getUncachableStripeClient() re-derives when a toggle lands mid-verification", async () => {
    // Round 1's P1. The generation check covered getStripeSync() only — so a
    // checkout or admin request that captured test mode and then waited in
    // verifyStripeAccount (a network round-trip, up to the Stripe timeout)
    // would still be handed a TEST-account client after a concurrent admin
    // toggle had committed LIVE, and would mutate the now-inactive account.
    //
    // This is the same defect the plan named for the sync path, in the other
    // constructor — the exact asymmetry round 3 of the plan review caught once
    // already for verification itself.
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
    process.env.STRIPE_SECRET_KEY_LIVE = "sk_live_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_LIVE = "pk_live_x";
    process.env.STRIPE_ACCOUNT_ID_LIVE = "acct_live_expected";

    const retrievals: string[] = [];
    let builtFrom: string | null = null;
    restores.push(
      __setRawClientFactoryForTests((secretKey) => {
        builtFrom = secretKey;
        return {} as never;
      }),
    );
    let released: (() => void) | null = null;
    const firstRetrievalStarted = new Promise<void>((resolve) => {
      restores.push(
        stubAccountRetriever(async (secretKey) => {
          retrievals.push(secretKey);
          if (released === null) {
            resolve();
            await new Promise<void>((r) => { released = r; });
          }
          return secretKey === "sk_live_correct" ? "acct_live_expected" : "acct_test_expected";
        }),
      );
    });

    const pending = getUncachableStripeClient();
    await firstRetrievalStarted;

    // The toggle commits and invalidates, exactly as the admin route does.
    await setStoredMode(true);
    invalidateStripeSync();
    (released as unknown as () => void)();

    const client = await pending;

    assert.deepEqual(
      retrievals,
      ["sk_test_correct", "sk_live_correct"],
      "the constructor must re-derive against the current mode rather than return the superseded one",
    );
    // And the client it actually hands back is built from the NEW mode's
    // credential. Asserting the retrieval sequence alone would pass against a
    // constructor that re-verifies for the new mode and then returns the stale
    // client anyway — stripe@20 keeps the secret in a private field, which is
    // why the factory is indirected rather than read back off the object.
    assert.equal(builtFrom, "sk_live_correct", `client was built from the wrong credential: ${String(builtFrom)}`);
    assert.ok(client, "a client is still returned");
  });

  it("the test-event gate and the client it uses cannot disagree about the mode", async () => {
    // Round 3's P1, and a divergence THIS increment created: the route refused
    // to run in live mode by reading the lenient config-cached mode, while its
    // client was built from the guard's strict row read. On an instance that had
    // not handled a toggle those disagree for the cache's TTL — so the route
    // could pass its "test mode only" gate and then create a real customer on
    // the LIVE account. Before this increment both reads went through the same
    // cached path and always agreed.
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
    process.env.STRIPE_SECRET_KEY_LIVE = "sk_live_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_LIVE = "pk_live_x";
    process.env.STRIPE_ACCOUNT_ID_LIVE = "acct_live_expected";
    restores.push(
      stubAccountRetriever((secretKey) =>
        secretKey === "sk_live_correct" ? "acct_live_expected" : "acct_test_expected",
      ),
    );

    // Warm the lenient cache on TEST, then move the row to LIVE *without*
    // busting it — precisely the remote-toggle case.
    await setStoredMode(false);
    assert.equal(await isLiveMode(), false);
    await db.update(adminConfigTable).set({ value: "true" }).where(eq(adminConfigTable.key, "stripe_live_mode"));
    assert.equal(await isLiveMode(), false, "the lenient read is stale, which is the setup for this defect");

    // The gate must see the mode the CLIENT was verified for, not the stale one.
    const { liveMode } = await getVerifiedStripeClient();
    assert.equal(
      liveMode,
      true,
      "the verified mode must be the row's, so a gate reading it cannot authorize test while the client is live",
    );

    // And the convenience wrapper is the same construction, not a second one.
    assert.notEqual(await getUncachableStripeClient(), undefined);
  });

  it("a mode committed by another instance DURING verification is not handed out", async () => {
    // Round 4's P1. The generation counter is process-local, so a toggle
    // committed by another autoscale instance never moves it — and verification
    // is a network round-trip, which is a wide window for one to land in. The
    // constructor would have returned a client for the superseded account, and
    // checkout or an admin mutation would then have operated on it.
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
    process.env.STRIPE_SECRET_KEY_LIVE = "sk_live_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_LIVE = "pk_live_x";
    process.env.STRIPE_ACCOUNT_ID_LIVE = "acct_live_expected";
    await setStoredMode(false);

    let builtFrom: string | null = null;
    restores.push(
      __setRawClientFactoryForTests((secretKey) => { builtFrom = secretKey; return {} as never; }),
    );

    // While the FIRST verification is in flight, another instance commits the
    // toggle: the row changes and this process is told nothing — no
    // bustConfigCache, and critically no invalidateStripeSync, so the
    // generation counter does not move.
    let toggled = false;
    restores.push(
      stubAccountRetriever(async (secretKey) => {
        if (!toggled) {
          toggled = true;
          await db.update(adminConfigTable).set({ value: "true" })
            .where(eq(adminConfigTable.key, "stripe_live_mode"));
          __expireModeRecheckForTests();
        }
        return secretKey === "sk_live_correct" ? "acct_live_expected" : "acct_test_expected";
      }),
    );

    const { liveMode } = await getVerifiedStripeClient();

    assert.equal(liveMode, true, "the client must be for the mode the row holds AFTER verification");
    assert.equal(builtFrom, "sk_live_correct", "and built from that mode's credential");
  });

  it("a remote-instance toggle is noticed within the recheck interval, not the cache TTL", async () => {
    // Round 2's P1. A toggle busts the config cache and invalidates the sync
    // only on the instance that handled it. Every other instance of this
    // autoscale deployment kept BOTH for the config cache's full 60s TTL, so an
    // admin sync or a webhook routed there ran against the previous account and
    // mixed its data into the shared database — while the Billing surface
    // already reported the new mode.
    //
    // This simulates the remote case exactly: the row changes, and this process
    // is told nothing (no bustConfigCache, no invalidateStripeSync).
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
    process.env.STRIPE_SECRET_KEY_LIVE = "sk_live_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_LIVE = "pk_live_x";
    process.env.STRIPE_ACCOUNT_ID_LIVE = "acct_live_expected";
    restores.push(
      stubAccountRetriever((secretKey) =>
        secretKey === "sk_live_correct" ? "acct_live_expected" : "acct_test_expected",
      ),
    );

    const first = await getStripeSync();
    const readsAfterBuild = __strictModeReadsForTests();

    // The row moves to live behind this process's back.
    await db.update(adminConfigTable).set({ value: "true" }).where(eq(adminConfigTable.key, "stripe_live_mode"));
    // NOT busting the cache is the point: isLiveMode() still answers "test".
    assert.equal(await isLiveMode(), false, "the lenient read is stale, which is the remote-toggle case");

    // Inside the interval the published sync is still reused, and no row is read
    // — that is the amplification bound, and it is deliberate.
    assert.equal(await getStripeSync(), first);
    assert.equal(__strictModeReadsForTests(), readsAfterBuild);

    // Once the interval elapses the row is consulted, and the stale sync is
    // replaced rather than handed out again. The interval is expired directly
    // rather than slept out: a five-second sleep in a suite that runs in under
    // thirty is waste, and it makes the assertion depend on wall-clock timing
    // rather than on the behaviour under test.
    __expireModeRecheckForTests();
    const second = await getStripeSync();
    assert.notEqual(second, first, "a sync for the superseded mode must not be reused past the interval");
    assert.ok(__strictModeReadsForTests() > readsAfterBuild, "the row must actually have been read");

    // `first` was replaced, not disposed — production defers disposal of
    // previously cached instances — so THIS TEST must end its pool. Leaving it
    // open leaks two connections per run into a suite that runs four shards
    // against one server, and a test that leaks connections is a test that will
    // eventually fail something else.
    await (first as unknown as { postgresClient?: { pool?: { end?: () => Promise<void> } } })
      .postgresClient?.pool?.end?.();
  });

  it("test 5b / test 9 — a build whose generation is stale is discarded and its pool is ENDED", async () => {
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";

    let released: (() => void) | null = null;
    const firstRetrievalStarted = new Promise<void>((resolve) => {
      restores.push(
        stubAccountRetriever(async () => {
          if (released === null) {
            resolve();
            await new Promise<void>((r) => { released = r; });
          }
          return "acct_test_expected";
        }),
      );
    });

    const pending = getStripeSync();
    await firstRetrievalStarted;

    // A toggle lands mid-construction. Publishing the in-flight build now would
    // reinstate the mode the invalidation just removed.
    invalidateStripeSync();
    (released as unknown as () => void)();

    const sync = await pending;
    assert.ok(sync, "construction still succeeds — it retries against the current generation");

    const discarded = __discardedBuildsForTests();
    assert.equal(discarded.count, 1, "the superseded build must have been discarded");
    // "Discarded" without this assertion means "leaked once per delayed toggle":
    // PostgresClient's constructor runs new pg.Pool(...) synchronously, so a
    // pool exists before any generation check can reject the build, and the
    // library exposes no teardown of its own beyond this public field.
    assert.equal(discarded.lastPoolEnded, true, "the rejected build's pool must be ended, not dropped");
  });
});

// A mode change must run the REQUIRED initialization — schema migrations and
// managed-webhook registration — for the newly active mode. #577's harvest
// recorded the gap as one case (boot unconfigured, then toggle); diagnosis found
// the class: completion was ONE process-wide flag, so any switch of the active
// mode after the first completed (or skipped) initialization left the new mode's
// account with no webhook. Payments read "verified" while Stripe's events for
// that account never arrived until a restart.
describe("a mode change initializes the newly active mode", () => {
  /** Valid credentials in BOTH modes, each matching its declared account. */
  function configureBothValid(): void {
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
    process.env.STRIPE_SECRET_KEY_LIVE = "sk_live_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_LIVE = "pk_live_x";
    process.env.STRIPE_ACCOUNT_ID_LIVE = "acct_live_expected";
    restores.push(
      stubAccountRetriever((secretKey) =>
        secretKey === "sk_test_correct" ? "acct_test_expected" : "acct_live_expected",
      ),
    );
  }

  /**
   * Records each required step. Like production, the sync reports the mode
   * stored when it was built, and every webhook registration is recorded
   * against THAT mode — the account it reached, not the mode an attempt
   * believed it was for.
   */
  function recordInit(hooks: {
    onMigrations?: () => Promise<void>;
    onWebhook?: (mode: "live" | "test") => Promise<void>;
  } = {}): { webhooks: () => number; webhookModes: string[]; migrations: () => number } {
    const webhookModes: string[] = [];
    let migrations = 0;
    restores.push(
      __setStripeInitDepsForTests({
        runSyncMigrations: async () => {
          migrations++;
          await hooks.onMigrations?.();
        },
        getSync: async () => {
          const liveMode = await readStripeLiveModeStrict();
          const mode = liveMode ? "live" : "test";
          return {
            liveMode,
            checkWebhookEndpoint: async () => {
              await hooks.onWebhook?.(mode);
              webhookModes.push(mode);
              return ({ ok: true as const, endpointId: "we_test" });
            },
            syncBackfill: async () => {},
          };
        },
        getSiteBaseUrl: () => "https://example.test",
      }),
    );
    return { webhooks: () => webhookModes.length, webhookModes, migrations: () => migrations };
  }

  async function waitFor(condition: () => boolean): Promise<void> {
    for (let i = 0; i < 300 && !condition(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  it("a valid toggle on this instance registers the webhook for the new mode", async () => {
    configureBothValid();
    const init = recordInit();

    // Booted and fully initialized in test mode.
    assert.equal(await resumeStripeInitialization(), true);
    assert.equal(init.webhooks(), 1, "the premise: test mode's webhook is registered");

    holdSyncLock();
    const res = await request(makeApp())
      .patch("/admin/config/stripe_live_mode")
      .set("authorization", `Bearer ${adminSid}`)
      .send({ value: "true" });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    await waitFor(() => init.webhooks() >= 2);
    assert.equal(init.webhooks(), 2, "live mode's account must get its own webhook after the toggle");
    assert.equal(init.migrations(), 2);
    assert.equal(hasStripeInitializationCompleted(true), true);
  });

  it("a server that booted unconfigured is initialized by a toggle into a configured mode", async () => {
    // The case #577 recorded: test mode has no credentials, so boot is
    // `unconfigured` and arms nothing.
    process.env.STRIPE_SECRET_KEY_LIVE = "sk_live_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_LIVE = "pk_live_x";
    process.env.STRIPE_ACCOUNT_ID_LIVE = "acct_live_expected";
    restores.push(stubAccountRetriever(() => "acct_live_expected"));
    const init = recordInit();

    startStripeAfterBoot({ kind: "unconfigured" });
    assert.equal(init.webhooks(), 0);

    holdSyncLock();
    const res = await request(makeApp())
      .patch("/admin/config/stripe_live_mode")
      .set("authorization", `Bearer ${adminSid}`)
      .send({ value: "true" });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    await waitFor(() => init.webhooks() >= 1);
    assert.equal(init.webhooks(), 1, "the toggled-to mode must be initialized, not just verified");
    assert.equal(hasStripeInitializationCompleted(true), true);
  });

  it("a toggle committed by ANOTHER instance initializes the new mode here too", async () => {
    configureBothValid();
    const init = recordInit();

    assert.equal(await resumeStripeInitialization(), true);
    assert.equal(init.webhooks(), 1);

    // Another instance writes the row; this one learns of it through the
    // Billing poll's ensureVerificationArmedFor.
    await setStoredMode(true);
    __expireModeRecheckForTests();
    ensureVerificationArmedFor(true);

    await waitFor(() => init.webhooks() >= 2);
    assert.equal(init.webhooks(), 2, "verification of the remote-toggled mode must lead to its initialization");
    assert.equal(hasStripeInitializationCompleted(true), true);
  });

  it("a mode verified but never set up is finished when another instance switches back to it", async () => {
    // #653 round 1, 4244704217. Verification and completed setup are different
    // facts; the detector used to stop at "verification was attempted".
    configureBothValid();
    let failTestWebhook = true;
    const init = recordInit({
      onWebhook: async (mode) => {
        if (mode === "test" && failTestWebhook) {
          failTestWebhook = false;
          throw new Error("transient Stripe error registering the webhook");
        }
      },
    });

    // Booted verified in test mode; its setup fails once, so the loop arms.
    assert.equal((await runStripeBootVerification()).kind, "verified");
    startStripeAfterBoot({ kind: "verified", liveMode: false });
    await waitFor(() => init.migrations() >= 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(hasStripeInitializationCompleted(false), false, "the premise: test mode's setup failed");

    // A local toggle to live completes live, and the next pass sees the stored
    // mode complete and stops the shared timer.
    holdSyncLock();
    const res = await request(makeApp())
      .patch("/admin/config/stripe_live_mode")
      .set("authorization", `Bearer ${adminSid}`)
      .send({ value: "true" });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    await waitFor(() => hasStripeInitializationCompleted(true));
    await runStripeVerificationRetryOnce();

    // Another instance switches back to test.
    await setStoredMode(false);
    __expireModeRecheckForTests();
    ensureVerificationArmedFor(false);

    await waitFor(() => hasStripeInitializationCompleted(false));
    assert.equal(hasStripeInitializationCompleted(false), true, "test mode's owed setup must be finished");
    assert.deepEqual(init.webhookModes, ["live", "test"]);
  });

  it("a mode a refused toggle probe left pending is set up when another instance switches to it", async () => {
    // The sibling Fable found: a 503-refused local toggle records `pending` for
    // the target without the row ever naming it.
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
    process.env.STRIPE_SECRET_KEY_LIVE = "sk_live_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_LIVE = "pk_live_x";
    process.env.STRIPE_ACCOUNT_ID_LIVE = "acct_live_expected";
    let liveReachable = false;
    restores.push(
      stubAccountRetriever((secretKey) => {
        if (secretKey === "sk_test_correct") return "acct_test_expected";
        if (!liveReachable) throw new Error("Stripe unreachable");
        return "acct_live_expected";
      }),
    );
    const init = recordInit();

    assert.equal(await resumeStripeInitialization(), true);
    const refused = await request(makeApp())
      .patch("/admin/config/stripe_live_mode")
      .set("authorization", `Bearer ${adminSid}`)
      .send({ value: "true" });
    assert.equal(refused.status, 503, JSON.stringify(refused.body));

    liveReachable = true;
    await setStoredMode(true);
    __expireModeRecheckForTests();
    ensureVerificationArmedFor(true);

    await waitFor(() => hasStripeInitializationCompleted(true));
    assert.equal(hasStripeInitializationCompleted(true), true, "the probed-then-activated mode must be set up");
    assert.deepEqual(init.webhookModes, ["test", "live"]);
  });

  it("setup is credited to the account the sync reached, not to a row that flipped back", async () => {
    // #653 round 1, 4244704213: test → live → test inside one attempt.
    configureBothValid();
    let flip = true;
    const init = recordInit({
      onMigrations: async () => {
        if (flip) await setStoredMode(true);
      },
      onWebhook: async () => {
        if (flip) {
          flip = false;
          await setStoredMode(false);
        }
      },
    });
    __expireModeRecheckForTests();

    assert.equal(await resumeStripeInitialization(), false, "an attempt for test that reached live must not complete");
    assert.equal(hasStripeInitializationCompleted(false), false);
    assert.deepEqual(init.webhookModes, [], "nothing is registered on the account the attempt was not for");

    // The row now names test again; the next pass sets test up properly.
    await setStoredMode(false);
    __expireModeRecheckForTests();
    flip = false;
    assert.equal(await resumeStripeInitialization(), true);
    assert.equal(hasStripeInitializationCompleted(false), true);
    assert.deepEqual(init.webhookModes, ["test"]);
  });

  it("a pass finishing the OLD mode does not stop the retry a mid-pass switch still needs", async () => {
    // #653 round 2, 4244771525 — the member a single instance can reach. The
    // timer is shared, an arm while it exists is a no-op, and the stop used to
    // follow the pass's own mode.
    configureBothValid();
    let failTestOnce = true;
    let failLiveOnce = true;
    let holdTest: (() => void) | null = null;
    let testHeld = false;
    let liveAttempted = false;
    const init = recordInit({
      onWebhook: async (mode) => {
        if (mode === "test") {
          if (failTestOnce) {
            failTestOnce = false;
            throw new Error("transient Stripe error registering the test webhook");
          }
          testHeld = true;
          await new Promise<void>((release) => { holdTest = release; });
          return;
        }
        liveAttempted = true;
        if (failLiveOnce) {
          failLiveOnce = false;
          throw new Error("transient Stripe error registering the live webhook");
        }
      },
    });

    // Booted in test mode; its setup fails once, so the retry loop arms.
    assert.equal((await runStripeBootVerification()).kind, "verified");
    startStripeAfterBoot({ kind: "verified", liveMode: false });
    await waitFor(() => __isStripeVerificationRetryArmedForTests() && !failTestOnce);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(__isStripeVerificationRetryArmedForTests(), true, "the premise: the loop is armed for test");

    // A retry pass for test is now inside its webhook registration...
    const pass = runStripeVerificationRetryOnce();
    await waitFor(() => testHeld);
    assert.equal(testHeld, true);

    // ...when the admin switches to live here, and live's own setup fails once.
    holdSyncLock();
    const res = await request(makeApp())
      .patch("/admin/config/stripe_live_mode")
      .set("authorization", `Bearer ${adminSid}`)
      .send({ value: "true" });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    await waitFor(() => liveAttempted);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(hasStripeInitializationCompleted(true), false, "the premise: live's setup failed");

    // Test's registration finishes; the pass completes test.
    (holdTest as unknown as () => void)();
    await pass;
    assert.equal(hasStripeInitializationCompleted(false), true);
    assert.equal(
      __isStripeVerificationRetryArmedForTests(),
      true,
      "the retry must stay armed: the mode now stored (live) still has setup owed",
    );

    // The next scheduled pass finishes live, and only then does the loop stop.
    await runStripeVerificationRetryOnce();
    assert.equal(hasStripeInitializationCompleted(true), true);
    assert.equal(__isStripeVerificationRetryArmedForTests(), false, "the loop stops once the stored mode is complete");
    assert.deepEqual(init.webhookModes, ["test", "live"]);
  });

  it("a refused old mode does not stop the retry seeing a remote switch its cache has not caught up with", async () => {
    // #577 harvest, deferred gap 2: the retry pass skipped on the LENIENT cached
    // mode before its strict read. Test mode refused here, another instance
    // switches to live, and this process's config cache still says test, so
    // every pass returned early until the cache expired.
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_wrong";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
    process.env.STRIPE_SECRET_KEY_LIVE = "sk_live_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_LIVE = "pk_live_x";
    process.env.STRIPE_ACCOUNT_ID_LIVE = "acct_live_expected";
    restores.push(
      stubAccountRetriever((secretKey) =>
        secretKey === "sk_live_correct" ? "acct_live_expected" : "acct_someone_elses",
      ),
    );
    recordInit();

    // Test mode is stored and its account is confirmed wrong: refused here.
    await runStripeVerificationRetryOnce();
    assert.equal(getVerificationStatus(false, "i").state, "refused", "the premise: test mode is refused");

    // Prime this process's lenient config cache with "test"...
    assert.equal(await getConfigStringRaw("stripe_live_mode", "false"), "false");
    // ...then another instance commits live. Written straight to the row with
    // no bustConfigCache(), because a remote toggle busts only ITS process.
    await db.update(adminConfigTable).set({ value: "true" }).where(eq(adminConfigTable.key, "stripe_live_mode"));
    assert.equal(await getConfigStringRaw("stripe_live_mode", "false"), "false", "the premise: this cache is stale");

    await runStripeVerificationRetryOnce();
    assert.equal(
      isAccountVerified(true, "sk_live_correct"),
      true,
      "the retry must verify the mode now stored, not skip on a stale cached read",
    );
  });

  it("concurrent callers on a cold cache share ONE construction", async () => {
    // The getStripeSync() deferred-work entry: no single-flight around
    // construction, so two concurrent misses each built a StripeSync (and its
    // pool) and the later publish silently replaced the earlier. The toggle
    // PATCH made this routine: setup's getSync() and the route's own full sync
    // both construct in the same moment.
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
    restores.push(stubAccountRetriever(() => "acct_test_expected"));
    invalidateStripeSync();
    const buildsBefore = __stripeSyncBuildsForTests();

    const [a, b, c] = await Promise.all([getStripeSync(), getStripeSync(), getStripeSync()]);

    assert.equal(__stripeSyncBuildsForTests() - buildsBefore, 1, "exactly one StripeSync is built");
    assert.equal(a, b);
    assert.equal(b, c);
    assert.equal(liveModeOfPublishedStripeSync(a), false, "the shared build is the published one");
  });

  it("a caller whose mode read straddles a toggle starts no build of its own", async () => {
    // Codex, #657 round 1: a caller that read its generation before a toggle
    // and resumed after it used to install a flight for the stale generation —
    // evicting the current one, so the next current caller built a duplicate.
    // The stale caller's build was doomed (discarded by the generation check);
    // it now starts none, and joins the current construction instead.
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
    restores.push(stubAccountRetriever(() => "acct_test_expected"));
    invalidateStripeSync();

    const { __setStrictModeReaderForTests } = await import("../lib/stripeAccountGuard.js");
    let reads = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    restores.push(
      __setStrictModeReaderForTests(async () => {
        reads += 1;
        if (reads === 1) await gate;
        return false;
      }),
    );
    const buildsBefore = __stripeSyncBuildsForTests();
    const discardedBefore = __discardedBuildsForTests().count;

    const stale = getStripeSync();
    await waitFor(() => reads >= 1);
    invalidateStripeSync(); // the toggle lands while the mode read is parked
    release();

    const sync = await stale;
    assert.equal(__stripeSyncBuildsForTests() - buildsBefore, 1, "the stale caller builds nothing of its own");
    assert.equal(__discardedBuildsForTests().count, discardedBefore, "so there is no doomed build to discard");
    assert.equal(liveModeOfPublishedStripeSync(sync), false, "what it returns is the published build");
    assert.equal(await getStripeSync(), sync, "a later caller shares that same build");
  });

  it("a remote flip away and back during one build does not start a second build for the same mode", async () => {
    // Codex, #657 round 2. A toggle committed by ANOTHER instance changes the
    // stored mode without bumping this process's generation. With one slot, a
    // test → live → test flip while the first test build was still verifying
    // let the live caller evict the test flight, and the next test caller start
    // a second test build alongside it — both passed the final mode check and
    // both published, handing callers different instances.
    process.env.STRIPE_SECRET_KEY_TEST = "sk_test_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_x";
    process.env.STRIPE_ACCOUNT_ID_TEST = "acct_test_expected";
    process.env.STRIPE_SECRET_KEY_LIVE = "sk_live_correct";
    process.env.STRIPE_PUBLISHABLE_KEY_LIVE = "pk_live_x";
    process.env.STRIPE_ACCOUNT_ID_LIVE = "acct_live_expected";

    let releaseTest: () => void = () => {};
    const testGate = new Promise<void>((resolve) => {
      releaseTest = resolve;
    });
    let testRetrievals = 0;
    restores.push(
      stubAccountRetriever(async (secretKey) => {
        if (secretKey === "sk_live_correct") return "acct_live_expected";
        testRetrievals += 1;
        await testGate; // the first test-mode build sits in verification
        return "acct_test_expected";
      }),
    );
    const { __setStrictModeReaderForTests } = await import("../lib/stripeAccountGuard.js");
    let stored = false;
    restores.push(__setStrictModeReaderForTests(async () => stored));
    invalidateStripeSync();
    const buildsBefore = __stripeSyncBuildsForTests();

    const first = getStripeSync(); // test mode, held in verification
    await waitFor(() => testRetrievals >= 1);

    // A slow verification: the flips land past the 5 s retry throttle, inside
    // Stripe's 10 s timeout. Inside the throttle, every caller is refused on the
    // pending test attempt before reaching construction at all.
    const realNow = Date.now;
    Date.now = () => realNow() + VERIFY_THROTTLE_MS + 1_000;
    restores.push(() => {
      Date.now = realNow;
    });

    stored = true; // another instance switches to live — no local generation bump
    __expireModeRecheckForTests();
    const live = await getStripeSync();
    assert.equal(liveModeOfPublishedStripeSync(live), true);

    stored = false; // ...and back to test while the first build is still out
    __expireModeRecheckForTests();
    const second = getStripeSync();
    releaseTest();

    const [a, c] = await Promise.all([first, second]);
    // Counts and identity, never the objects themselves: a StripeSync is a
    // proxy the test reporter cannot serialise into a failure diff.
    assert.equal(__stripeSyncBuildsForTests() - buildsBefore, 2, "one live build and ONE test build");
    assert.ok(a === c, "both test-mode callers receive the one test-mode build");
    assert.equal(liveModeOfPublishedStripeSync(a), false);
  });

  it("a verified mode whose setup keeps failing reads as failing on the Billing summary, not just verified", async () => {
    // The observability half of #577's P1. Checkout opens on verification, but
    // Stripe's events reach this instance only once setup has registered the
    // webhook — and a setup that kept failing showed only in the log while the
    // summary said `verified`.
    configureBothValid();
    let webhookFails = true;
    recordInit({
      onWebhook: async () => {
        if (webhookFails) throw new Error("upstream said: sk_test_correct rejected");
      },
    });
    await verifyStripeAccount({ liveMode: false, secretKey: "sk_test_correct" });
    assert.equal(await resumeStripeInitialization(), false, "the premise: setup fails at the webhook step");

    const summary = () =>
      request(makeApp()).get("/admin/stripe/summary").set("authorization", `Bearer ${adminSid}`);

    const failing = await summary();
    assert.equal(failing.status, 200, JSON.stringify(failing.body));
    assert.equal(failing.body.verification.state, "verified");
    assert.equal(failing.body.verification.setup?.state, "failing", "a failing setup must show, not hide behind `verified`");
    assert.match(failing.body.verification.setup.reason, /could not read the webhook endpoint/);
    assert.ok(failing.body.verification.setup.lastFailureAt);
    assert.doesNotMatch(
      JSON.stringify(failing.body.verification),
      /sk_test_correct|upstream said/,
      "the raw error stays in the log: it can carry Stripe's text, or a key",
    );

    // Recovery reads as complete. The summary's own kick may hold an attempt
    // that started while the webhook still failed, so retry until one lands.
    webhookFails = false;
    for (let i = 0; i < 50 && !(await resumeStripeInitialization()); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const recovered = await summary();
    assert.equal(recovered.body.verification.setup?.state, "complete");
    assert.equal(recovered.body.verification.setup.reason, null);
  });

  it("the Billing summary counts a lapsed legendary user as a registered member, not an active subscriber, and a live one as an active subscriber", async () => {
    configureBothValid();
    recordInit();
    await verifyStripeAccount({ liveMode: false, secretKey: "sk_test_correct" });

    const summary = async () => {
      const res = await request(makeApp()).get("/admin/stripe/summary").set("authorization", `Bearer ${adminSid}`);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body as { activeSubscribers: number; registeredMembers: number };
    };
    const baseline = await summary();

    // Stored tier still says legendary for both — the expiry sweep never ran.
    const lapsedId = `${USER_PREFIX}lapsed-${randomUUID()}`;
    const liveId = `${USER_PREFIX}live-${randomUUID()}`;
    await db.insert(usersTable).values({
      id: lapsedId, email: `${lapsedId}@test.local`, membershipTier: "legendary",
      membershipValidUntil: new Date(Date.now() - 60 * 60 * 1000),
    });
    const afterLapsed = await summary();
    assert.equal(afterLapsed.registeredMembers, baseline.registeredMembers + 1, "the lapsed legendary user is a registered member");
    assert.equal(afterLapsed.activeSubscribers, baseline.activeSubscribers, "and is not an active subscriber");

    await db.insert(usersTable).values({
      id: liveId, email: `${liveId}@test.local`, membershipTier: "legendary",
      membershipValidUntil: new Date(Date.now() + 60 * 60 * 1000),
    });
    const afterLive = await summary();
    assert.equal(afterLive.activeSubscribers, baseline.activeSubscribers + 1, "a live legendary user is an active subscriber");
    assert.equal(afterLive.registeredMembers, baseline.registeredMembers + 1, "and does not change the registered count");
  });
});
});
