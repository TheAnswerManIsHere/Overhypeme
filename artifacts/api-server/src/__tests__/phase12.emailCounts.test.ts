/**
 * Launch Phase 12, increment 5 — the admin email counts (plan
 * docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md, *Counts*; Issue #1511): the
 * sign-up answer, current choices and delivery blocks are counted apart; a
 * turn-off counts by its source and never the sign-up answer; the last Fact of
 * the Day batch reports what was queued, left out and held back; admins only.
 * The database is shared with other test files, so every assertion is on the
 * change this file's own rows make.
 */
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY ?? "re_test_dummy";

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { db } from "@workspace/db";
import { asyncJobsTable, emailListChoiceHistoryTable, emailSuppressionsTable, factOfTheDaySendsTable, factsTable, usersTable } from "@workspace/db/schema";
import { eq, inArray, like, sql } from "drizzle-orm";
import { readEmailCounts, type EmailCounts } from "../lib/emailCounts.js";
import { backfillListChoices, setChoice, suppressAddress } from "../lib/emailChoices.js";
import emailChoicesRouter from "../routes/emailChoices.js";
import { choiceOnRecipients, queueFactOfTheDay } from "../jobs/factOfTheDay.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const P = `p12cnt_${randomUUID().slice(0, 8)}_`;
const DAY = "2040-01-02"; // later than any real send day, so it is the latest record

async function member(method: "ticked" | "default_checked" | "declined" | null, onboarded = true): Promise<{ id: string; email: string }> {
  const id = `${P}${randomUUID()}`;
  const email = `${id}@test.local`;
  await db.insert(usersTable).values({
    id, email, emailVerifiedAt: new Date(), dateOfBirth: "1990-01-01",
    onboardingCompletedAt: onboarded ? new Date() : null,
    marketingConsentAt: method ? new Date() : null,
    marketingConsentMethod: method,
    marketingConsentWordingVersion: method ? "v-test" : null,
  });
  if (onboarded) await backfillListChoices(db, id);
  return { id, email };
}

async function cleanup(): Promise<void> {
  await db.delete(emailSuppressionsTable).where(like(emailSuppressionsTable.addressNormalized, `${P}%`));
  await db.delete(asyncJobsTable).where(sql`${asyncJobsTable.queue} = 'email' AND ${asyncJobsTable.payload}->>'to' LIKE ${P + "%"}`);
  await db.delete(factOfTheDaySendsTable).where(eq(factOfTheDaySendsTable.sendDay, DAY));
  await db.delete(usersTable).where(like(usersTable.id, `${P}%`));
}

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("email counts", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("phase12.emailCounts", () => {
  before(cleanup);
  after(cleanup);

  describe("the admin email counts", () => {
    let before: EmailCounts;
    let afterCounts: EmailCounts;

    it("counts the sign-up answer, current choices and blocks apart", async () => {
      before = await readEmailCounts();
      const ticked = await member("ticked");
      const preTicked = await member("default_checked");
      const declined = await member("declined");
      await member(null);
      await member("ticked", false); // not onboarded: counted nowhere
      // A later change of choice never rewrites the sign-up answer.
      await db.transaction((tx) => setChoice(tx, ticked.id, "fact_of_the_day", false, "unsubscribe_link"));
      await db.transaction((tx) => setChoice(tx, preTicked.id, "product_news", false, "profile"));
      await db.transaction((tx) => suppressAddress(tx, declined.email, "complaint"));
      await db.transaction((tx) => suppressAddress(tx, `${P}stranger@test.local`, "invite_block"));
      afterCounts = await readEmailCounts();

      assert.equal(afterCounts.onboarded - before.onboarded, 4);
      // Per list since Issue #1535; a member from before it has their one answer filed under every list.
      for (const topic of ["fact_of_the_day", "product_news"] as const) {
        const was = before.signupAnswers[topic];
        const now = afterCounts.signupAnswers[topic];
        assert.deepEqual(
          { ticked: now.ticked - was.ticked, default_checked: now.default_checked - was.default_checked, declined: now.declined - was.declined, none: now.none - was.none },
          { ticked: 1, default_checked: 1, declined: 1, none: 1 },
          topic,
        );
      }
      // On at sign-up: ticked (2) and pre-ticked (2) = 2 each; then one of each topic turned off.
      assert.equal(afterCounts.choicesOn.fact_of_the_day - before.choicesOn.fact_of_the_day, 1);
      assert.equal(afterCounts.choicesOn.product_news - before.choicesOn.product_news, 1);
      assert.equal(afterCounts.suppressions.complaint - before.suppressions.complaint, 1);
      assert.equal(afterCounts.suppressions.invite_block - before.suppressions.invite_block, 1);
      assert.equal(afterCounts.suppressions.hard_bounce - before.suppressions.hard_bounce, 0);
    });

    it("counts turn-offs by source in the last 7 and 30 days, never the sign-up answer", async () => {
      const d7 = afterCounts.turnedOff.last7Days;
      const b7 = before.turnedOff.last7Days;
      assert.equal(d7.unsubscribe_link - b7.unsubscribe_link, 1);
      assert.equal(d7.profile - b7.profile, 1);
      assert.equal(afterCounts.turnedOff.last30Days.profile - before.turnedOff.last30Days.profile, 1);
      assert.ok(!("signup" in d7), "the sign-up answer is not a change");
      // A turn-off older than 7 days counts in the 30-day window only.
      const m = await member("ticked");
      await db.insert(emailListChoiceHistoryTable).values({ userId: m.id, topic: "product_news", subscribed: false, source: "complaint", createdAt: new Date(Date.now() - 10 * 86_400_000) });
      const now = await readEmailCounts();
      assert.equal(now.turnedOff.last7Days.complaint - afterCounts.turnedOff.last7Days.complaint, 0);
      assert.equal(now.turnedOff.last30Days.complaint - afterCounts.turnedOff.last30Days.complaint, 1);
    });

    it("reports the last batch from the rows the real producer writes; once any are cleared, held back is not available, never a false 0", async () => {
      class Rollback extends Error {}
      const a = await member("ticked");
      const b = await member("ticked");
      await assert.rejects(db.transaction(async (tx) => {
        const [fact] = await tx.insert(factsTable).values({ text: `${P} {NAME} out-stares the sun.`, isActive: true, score: 1 }).returning({ id: factsTable.id, text: factsTable.text });
        const recipients = (await choiceOnRecipients(tx)).filter((r) => r.id === a.id || r.id === b.id);
        assert.equal(recipients.length, 2);
        const result = await queueFactOfTheDay(tx, fact!, recipients, { insertUnderTestKey: true });
        assert.deepEqual(result, { sent: 2, skipped: 0 });
        await tx.insert(factOfTheDaySendsTable).values({ sendDay: DAY, factId: fact!.id, queued: result.sent, skipped: result.skipped });
        const ours = sql`${asyncJobsTable.queue} = 'email' AND ${asyncJobsTable.payload}->>'kind' = 'fact_of_the_day' AND ${asyncJobsTable.payload}->>'to' IN (${a.email}, ${b.email})`;

        // Both still queued: nothing held back yet, and a real zero is 0.
        assert.deepEqual((await readEmailCounts(tx)).lastFactOfTheDay, { sendDay: DAY, queued: 2, skippedAtQueueing: 0, heldBackAtDelivery: 0 });

        // One sent, one held back at the delivery gate.
        const rows = await tx.select({ id: asyncJobsTable.id }).from(asyncJobsTable).where(ours).orderBy(asyncJobsTable.id);
        await tx.update(asyncJobsTable).set({ status: "done", result: { providerId: "re_1" } }).where(eq(asyncJobsTable.id, rows[0]!.id));
        await tx.update(asyncJobsTable).set({ status: "done", result: { skipped: true, reason: "recipient_suppressed" } }).where(eq(asyncJobsTable.id, rows[1]!.id));
        assert.equal((await readEmailCounts(tx)).lastFactOfTheDay?.heldBackAtDelivery, 1);

        // Email Queue → Clear finished deletes every finished row, the held-back one
        // included: the figure is no longer known, so it is not reported as 0.
        await tx.delete(asyncJobsTable).where(inArray(asyncJobsTable.id, [rows[0]!.id, rows[1]!.id]));
        assert.equal((await readEmailCounts(tx)).lastFactOfTheDay?.heldBackAtDelivery, null);
        throw new Rollback();
      }), Rollback);
    });

    it("is admins only, and answers the same shape over HTTP", async () => {
      const adminId = `${P}admin`;
      await db.insert(usersTable).values({ id: adminId, membershipTier: "registered", isAdmin: true });
      const memberId = (await member("ticked")).id;
      const asMember = await request(buildTestApp({ kind: "authenticated", userId: memberId }, emailChoicesRouter)).get("/api/admin/email-counts");
      assert.equal(asMember.status, 403);
      const asAdmin = await request(buildTestApp({ kind: "authenticated", userId: adminId }, emailChoicesRouter)).get("/api/admin/email-counts");
      assert.equal(asAdmin.status, 200, JSON.stringify(asAdmin.body));
      assert.deepEqual(Object.keys(asAdmin.body).sort(), ["choicesOn", "lastFactOfTheDay", "onboarded", "signupAnswers", "suppressions", "turnedOff"]);
      assert.equal(asAdmin.headers["cache-control"], "no-store");
    });
  });
  });
});
