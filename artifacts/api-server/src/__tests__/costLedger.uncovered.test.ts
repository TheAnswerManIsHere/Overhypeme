/**
 * Uncovered AI spending (plan docs/plans/PLAN_AI_SPEND_ALERT.md, increment 1;
 * Issue #2071): who caused each cost, what no purchase paid for, the site's
 * warning, and read-only mode while AI is paused for everyone.
 */
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq, inArray, like, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  adminConfigTable, aiAccountCostsTable, aiCostRecordsTable, aiDeletedAccountReturnsTable, aiSpendAlertsTable, costLedgerChangesTable,
  creditLedgerTable, factsTable, imageGenerationRequestsTable, imagePromptAttemptsTable, usersTable, type AiCostFunding,
} from "@workspace/db/schema";
import { parseStoredCostContext, storableCostContext, withCostContext, type CostContext } from "../lib/costLedger/context.js";
import {
  __resetPauseCacheForTest, __setPauseReaderForTest, AI_PAUSE_CONFIG_KEY, AI_PAUSE_LEVEL_CONFIG_KEY, RETIRED_LEVEL_CONFIG_KEY,
  readPauseStatus, resumeAi, runSiteWarning, runSpendCheck, stopAi,
} from "../lib/costLedger/pause.js";
import { writeSubmission } from "../lib/costLedger/record.js";
import { keepReturnedSpendAtPurge, siteUncoveredOn } from "../lib/costLedger/uncovered.js";
import { repairRenderReceipts } from "../lib/costLedger/upkeep.js";
import { ACCOUNT_SPENDING_RETENTION_DAYS, runRetentionWindowJobs } from "../lib/dataLifecycle.js";
import { dashboardSummary } from "../lib/adminDashboard.js";
import { __setAlertCaptureForTest } from "../lib/operationalAlerts.js";
import { __resetReadOnlyForTests, isReadOnly, readOnlyEnforcement, setReadOnly } from "../lib/readOnlyMode.js";

const cents = (usd: number) => Math.round(usd * 100) / 100;
const DAY = "2097-03-10";
const NEXT = "2097-03-11";
const at = (day: string, time = "12:00:00") => new Date(`${day}T${time}Z`);

describe("uncovered AI spending (Issue #2071)", () => {
  let alerts: Array<{ source: string; extra: Record<string, unknown> }> = [];
  let people: string[] = [];
  let attempt = 900_000_000;

  beforeEach(() => {
    alerts = [];
    people = [];
    __setAlertCaptureForTest((_m, ctx) => {
      const c = ctx as { tags?: { alert_source?: string }; extra?: Record<string, unknown> };
      if (c.tags?.alert_source) alerts.push({ source: c.tags.alert_source, extra: c.extra ?? {} });
    });
  });

  afterEach(async () => {
    __setAlertCaptureForTest(null);
    __setPauseReaderForTest(null);
    await db.delete(aiCostRecordsTable).where(like(aiCostRecordsTable.endpoint, "tuncov-%"));
    await db.delete(imageGenerationRequestsTable).where(like(imageGenerationRequestsTable.endpointId, "tuncov-%"));
    await db.delete(aiSpendAlertsTable).where(sql`${aiSpendAlertsTable.day} >= '2097-01-01'`);
    await db.delete(aiDeletedAccountReturnsTable).where(sql`${aiDeletedAccountReturnsTable.day} >= '2097-01-01'`);
    await db.delete(adminConfigTable).where(inArray(adminConfigTable.key, [AI_PAUSE_CONFIG_KEY, AI_PAUSE_LEVEL_CONFIG_KEY, RETIRED_LEVEL_CONFIG_KEY, "read_only_mode"]));
    await db.delete(costLedgerChangesTable).where(like(costLedgerChangesTable.action, "ai_%"));
    if (people.length) {
      await db.execute(sql`ALTER TABLE credit_ledger DISABLE TRIGGER credit_ledger_append_only`).catch(() => undefined);
      await db.delete(usersTable).where(inArray(usersTable.id, people));
      await db.execute(sql`ALTER TABLE credit_ledger ENABLE TRIGGER credit_ledger_append_only`).catch(() => undefined);
    }
    __resetPauseCacheForTest();
    __resetReadOnlyForTests();
  });

  async function person(isAdmin = false): Promise<string> {
    const id = `t_uncov_${randomUUID()}`;
    await db.insert(usersTable).values({ id, email: `${id}@test.local`, isAdmin });
    people.push(id);
    return id;
  }

  const spend = (usd: number, ctx: Partial<CostContext> = {}, when = at(DAY)) =>
    writeSubmission({ provider: "fal", endpoint: `tuncov-${randomUUID()}`, outcome: "answered", usd, basis: "rate", at: when }, { kind: "member_picture", initiator: "member", funding: "unpaid", ...ctx });

  /** A picture's spend on a lot of `kind`; `back` returns it. */
  async function picture(userId: string, kind: "pack_grant" | "free_grant", back?: "picture_return" | "picture_removed_return"): Promise<{ attemptId: number; returnIt: () => Promise<void> }> {
    const attemptId = ++attempt;
    const [lot] = await db.insert(creditLedgerTable).values({ userId, kind, credits: 1, ref: `tuncov:${randomUUID()}` }).returning({ id: creditLedgerTable.id });
    await db.insert(creditLedgerTable).values({ userId, kind: "picture_spend", credits: -1, ref: `picture:${attemptId}`, lotId: lot!.id });
    const returnIt = async () => { await db.insert(creditLedgerTable).values({ userId, kind: back ?? "picture_return", credits: 1, ref: `picture:${attemptId}`, lotId: lot!.id }); };
    if (back) await returnIt();
    return { attemptId, returnIt };
  }

  const rowsOf = (userId: string) => db.select().from(aiAccountCostsTable).where(eq(aiAccountCostsTable.userId, userId));

  describe("who caused a cost", () => {
    it("is written beside the ledger row, which still names nobody", async () => {
      const id = await person();
      await spend(1.25, { accountId: id, attemptId: 42, funding: "paid" });
      const [row] = await rowsOf(id);
      assert.deepEqual({ day: row!.day, attemptId: row!.attemptId, usd: Number(row!.costUsd), funding: row!.funding }, { day: DAY, attemptId: 42, usd: 1.25, funding: "paid" });
      const [ledger] = await db.select().from(aiCostRecordsTable).where(like(aiCostRecordsTable.endpoint, "tuncov-%"));
      assert.equal(Object.values(ledger!).some((v) => typeof v === "string" && v.includes(id)), false);
    });

    it("is nobody's for a visitor, the system, or an account already gone; the ledger row stands", async () => {
      await spend(1);
      await spend(2, { accountId: `t_uncov_gone_${randomUUID()}` });
      assert.equal(await siteUncoveredOn(DAY), 3);
    });

    it("travels with a job as its enqueuer's, and an unreadable one is nobody's", () => {
      const stored = withCostContext({ accountId: "someone", initiator: "member" }, () => storableCostContext());
      assert.equal(parseStoredCostContext(JSON.parse(JSON.stringify(stored))).accountId, "someone");
      assert.equal(parseStoredCostContext({ accountId: 7 }).accountId, undefined);
    });
  });

  describe("what no purchase paid for", () => {
    it("is unpaid work and failed pictures on a purchased credit, never a delivered one, a removal or a redo", async () => {
      const id = await person();
      const paid = (attemptId: number, usd: number) => spend(usd, { accountId: id, attemptId, funding: "paid" as AiCostFunding });
      await paid((await picture(id, "pack_grant")).attemptId, 1); // delivered
      await paid((await picture(id, "pack_grant", "picture_removed_return")).attemptId, 2); // removed by a decision
      await paid((await picture(id, "pack_grant", "picture_return")).attemptId, 4); // failed
      const free = await picture(id, "free_grant", "picture_return");
      await spend(8, { accountId: id, attemptId: free.attemptId }); // free, failed: once, not twice
      await spend(16, { accountId: id }); // a check
      assert.equal(await siteUncoveredOn(DAY), 28);
    });

    it("counts a failed picture once whichever comes first, its cost or its return, on the day it was sent", async () => {
      const id = await person();
      const before = await picture(id, "pack_grant");
      await spend(3, { accountId: id, attemptId: before.attemptId, funding: "paid" }, at(DAY, "23:59:50"));
      assert.equal(await siteUncoveredOn(DAY), 0);
      await before.returnIt();
      assert.equal(await siteUncoveredOn(DAY), 3);
      const after = await picture(id, "pack_grant", "picture_return");
      await spend(5, { accountId: id, attemptId: after.attemptId, funding: "paid" }, at(DAY, "23:59:55"));
      assert.equal(await siteUncoveredOn(DAY), 8);
      assert.equal(await siteUncoveredOn(NEXT), 0);
    });

    it("an admin's failed picture counts for the site too", async () => {
      const id = await person(true);
      const p = await picture(id, "pack_grant", "picture_return");
      await spend(6, { accountId: id, attemptId: p.attemptId, funding: "paid" });
      assert.equal(await siteUncoveredOn(DAY), 6);
    });

    it("a repaired receipt takes the funding of the lot its picture drew", async () => {
      const id = await person();
      const now = new Date();
      const sent = new Date(now.getTime() - 2 * 60 * 60_000);
      await db.execute(sql`INSERT INTO server_starts (instance_id, records_costs, started_at) VALUES ('tuncov', true, now() - interval '3 days')`);
      const kept = await picture(id, "pack_grant");
      const failed = await picture(id, "pack_grant", "picture_return");
      for (const p of [kept, failed]) {
        await db.insert(imageGenerationRequestsTable).values({
          producer: "product_render", endpointId: `tuncov-${randomUUID()}`, request: {}, actorKind: "member", actorUserId: id, attemptId: p.attemptId,
          vendorRequestId: `tuncov-${randomUUID()}`, createdAt: sent,
        } as typeof imageGenerationRequestsTable.$inferInsert);
      }
      await repairRenderReceipts(now);
      const rows = await rowsOf(id);
      assert.deepEqual(rows.map((r) => [r.attemptId, r.funding]).sort(), [[kept.attemptId, "paid"], [failed.attemptId, "paid"]].sort());
      await repairRenderReceipts(now);
      assert.equal((await rowsOf(id)).length, 2, "a second repair adds nothing");
      await db.execute(sql`DELETE FROM server_starts WHERE instance_id = 'tuncov'`);
    });

    it("deleting an account keeps the site's figure and nothing about the account, a racing cost write included", async () => {
      const id = await person();
      const delivered = await picture(id, "pack_grant");
      const failed = await picture(id, "pack_grant", "picture_return");
      await spend(7, { accountId: id, attemptId: delivered.attemptId, funding: "paid" });
      await spend(8, { accountId: id, attemptId: failed.attemptId, funding: "paid" });
      await spend(20, { accountId: id });
      assert.equal(await siteUncoveredOn(DAY), 28);
      let race: Promise<unknown> = Promise.resolve();
      await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT 1 FROM users WHERE id = ${id} FOR UPDATE`);
        race = spend(9, { accountId: id }); // waits for the lock, then finds nobody
        await keepReturnedSpendAtPurge(tx, id);
        await tx.execute(sql`ALTER TABLE credit_ledger DISABLE TRIGGER credit_ledger_append_only`);
        await tx.delete(usersTable).where(eq(usersTable.id, id));
        await tx.execute(sql`ALTER TABLE credit_ledger ENABLE TRIGGER credit_ledger_append_only`);
      });
      await race;
      assert.equal((await rowsOf(id)).length, 0);
      assert.equal(await siteUncoveredOn(DAY), 37, "the failed picture's $8 is still counted, once, and the late $9");
    });

    it("a bought picture's cost arriving after its account is gone counts only if the picture was returned, live or by repair, once", async () => {
      const id = await person();
      const [fact] = await db.insert(factsTable).values({ text: "{NAME} waits for the bill.", isActive: false }).returning({ id: factsTable.id });
      await db.execute(sql`INSERT INTO server_starts (instance_id, records_costs, started_at) VALUES ('tuncov', true, now() - interval '3 days')`);
      const now = new Date();
      const sent = new Date(now.getTime() - 2 * 60 * 60_000);
      const today = sent.toISOString().slice(0, 10);
      try {
        /** A bought picture drawn, its cost not recorded: its real attempt, request, spend and, if it failed, return. */
        const drawn = async (returned: boolean) => {
          const [att] = await db.insert(imagePromptAttemptsTable).values({
            factId: fact!.id, userId: id, renderJobId: randomUUID(), generationMode: "i2i", subjectRenderMode: "human_identity_i2i", targetEngine: "nano_banana_2",
            sourceImageAnalysis: {} as never, identityPolicy: {} as never, renderControls: {} as never, factEnrichmentSnapshot: {} as never, archetypeStrategyVersion: "v2",
          } as typeof imagePromptAttemptsTable.$inferInsert).returning({ id: imagePromptAttemptsTable.id });
          const [lot] = await db.insert(creditLedgerTable).values({ userId: id, kind: "pack_grant", credits: 1, ref: `tuncov:${randomUUID()}` }).returning({ id: creditLedgerTable.id });
          await db.insert(creditLedgerTable).values({ userId: id, kind: "picture_spend", credits: -1, ref: `picture:${att!.id}`, lotId: lot!.id });
          if (returned) await db.insert(creditLedgerTable).values({ userId: id, kind: "picture_return", credits: 1, ref: `picture:${att!.id}`, lotId: lot!.id });
          const [req] = await db.insert(imageGenerationRequestsTable).values({
            producer: "product_render", endpointId: `tuncov-${randomUUID()}`, request: {}, actorKind: "member", actorUserId: id, attemptId: att!.id,
            vendorRequestId: `tuncov-${randomUUID()}`, createdAt: sent,
          } as typeof imageGenerationRequestsTable.$inferInsert).returning({ id: imageGenerationRequestsTable.id });
          return { attemptId: att!.id, generationRequestId: req!.id };
        };
        const live = (usd: number, p: { attemptId: number; generationRequestId: number }) => spend(usd, { accountId: id, funding: "paid", ...p }, sent);
        const [racingFailed, lateFailed, lateKept, repairedFailed, repairedKept] = [await drawn(true), await drawn(true), await drawn(false), await drawn(true), await drawn(false)];
        const start = await siteUncoveredOn(today);

        let race: Promise<unknown> = Promise.resolve();
        await db.transaction(async (tx) => {
          await tx.execute(sql`SELECT 1 FROM users WHERE id = ${id} FOR UPDATE`);
          race = live(3, racingFailed); // holds its request, waits for the account
          await new Promise((r) => setTimeout(r, 100));
          await keepReturnedSpendAtPurge(tx, id);
          await tx.execute(sql`ALTER TABLE credit_ledger DISABLE TRIGGER credit_ledger_append_only`);
          await tx.delete(usersTable).where(eq(usersTable.id, id));
          await tx.execute(sql`ALTER TABLE credit_ledger ENABLE TRIGGER credit_ledger_append_only`);
        });
        await race;
        await live(5, lateFailed);
        await live(100, lateKept);
        assert.equal(cents(await siteUncoveredOn(today) - start), 8, "the two returned ones, never the delivered one");

        const beforeRepair = await siteUncoveredOn(today);
        await Promise.all([repairRenderReceipts(now), repairRenderReceipts(now)]);
        const [failedRow] = await db.select({ usd: aiCostRecordsTable.recordedCostUsd, funding: aiCostRecordsTable.funding }).from(aiCostRecordsTable)
          .innerJoin(imageGenerationRequestsTable, eq(imageGenerationRequestsTable.endpointId, aiCostRecordsTable.endpoint)).where(eq(imageGenerationRequestsTable.id, repairedFailed.generationRequestId));
        const [keptRow] = await db.select({ funding: aiCostRecordsTable.funding }).from(aiCostRecordsTable)
          .innerJoin(imageGenerationRequestsTable, eq(imageGenerationRequestsTable.endpointId, aiCostRecordsTable.endpoint)).where(eq(imageGenerationRequestsTable.id, repairedKept.generationRequestId));
        assert.deepEqual([failedRow!.funding, keptRow!.funding], ["paid", "paid"], "a repair still knows both were bought");
        assert.equal(cents(await siteUncoveredOn(today) - beforeRepair), cents(Number(failedRow!.usd)), "the repaired returned one, once");
        assert.equal((await rowsOf(id)).length, 0);
        const notes = await db.select({ userId: imagePromptAttemptsTable.userId }).from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.factId, fact!.id));
        assert.ok(notes.every((n) => n.userId === null), "the attempts name nobody");
      } finally {
        await db.execute(sql`DELETE FROM server_starts WHERE instance_id = 'tuncov'`);
        await db.delete(aiDeletedAccountReturnsTable).where(eq(aiDeletedAccountReturnsTable.day, today));
        await db.delete(factsTable).where(eq(factsTable.id, fact!.id));
      }
    });
  });

  describe("the site's warning", () => {
    const warnings = () => alerts.filter((a) => a.source === "ai_spend_site_warning");

    it("rings once past $25, not at it, with AI running, however many servers look", async () => {
      await spend(25);
      await runSpendCheck(at(DAY));
      assert.equal(warnings().length, 0);
      await spend(0.01);
      await Promise.all([runSiteWarning(at(DAY)), runSiteWarning(at(DAY)), runSiteWarning(at(DAY))]);
      await runSpendCheck(at(DAY, "13:00:00"));
      assert.deepEqual(warnings().map((a) => a.extra), [{ day: DAY, uncoveredUsd: 25.01, warningUsd: 25 }]);
      assert.equal((await readPauseStatus(at(DAY))).state.paused, false);
    });

    it("rings and pauses on one jump past both figures, and still rings while AI is stopped", async () => {
      await spend(100.01);
      await runSpendCheck(at(DAY));
      assert.deepEqual(alerts.map((a) => a.source).sort(), ["ai_spend_site_warning", "ai_tripwire"]);
      await resumeAi(null, at(DAY));
      await stopAi(null, at(NEXT));
      await spend(30, {}, at(NEXT));
      await runSpendCheck(at(NEXT));
      assert.equal(warnings().length, 2);
    });

    it("a day that passes the figure after its last check rings for that day, once, and the new day starts from nothing", async () => {
      const id = await person();
      const p = await picture(id, "pack_grant");
      await spend(30, { accountId: id, attemptId: p.attemptId, funding: "paid" }, at(DAY, "23:59:00"));
      await runSpendCheck(at(DAY, "23:59:59"));
      assert.equal(warnings().length, 0);
      await p.returnIt();
      await runSpendCheck(at(NEXT, "00:01:00"));
      await runSpendCheck(at(NEXT, "00:02:00"));
      assert.deepEqual(warnings().map((a) => a.extra["day"]), [DAY]);
      assert.equal((await readPauseStatus(at(NEXT))).unpaidTodayUsd, 0);
    });

    it("pauses at $100 unless the Costs page says otherwise, whatever the retired level holds", async () => {
      await db.insert(adminConfigTable).values({ key: RETIRED_LEVEL_CONFIG_KEY, value: "25", dataType: "decimal", label: "retired", isPublic: false });
      await spend(99);
      await runSpendCheck(at(DAY));
      const s = await readPauseStatus(at(DAY));
      assert.deepEqual([s.levelUsd, s.warningUsd, s.state.paused], [100, 25, false]);
    });
  });

  describe("read-only mode while AI is paused for everyone (PI-10, MNC-9)", () => {
    it("follows the stop and the tripwire, and ends on the resume", async () => {
      await setReadOnly(false, null);
      assert.equal(await isReadOnly(), false);
      await stopAi(null);
      assert.equal(await isReadOnly(), true);
      assert.deepEqual(await readOnlyEnforcement().then((e) => [e.enforcing, e.aiPaused]), ["off", true], "the switch is shown as saved");
      const strip = (await dashboardSummary()).strip.readOnly;
      assert.equal(strip.status === "ok" && strip.data.enforcing, "on", "the dashboard says what visitors meet");
      await resumeAi(null);
      assert.equal(await isReadOnly(), false);
      await spend(101);
      await runSpendCheck(at(DAY));
      assert.equal(await isReadOnly(), true);
    });

    it("neither the switch nor the pause undoes the other, in either order", async () => {
      await setReadOnly(true, null);
      await stopAi(null);
      await resumeAi(null);
      assert.equal(await isReadOnly(), true, "the switch outlasts the pause");
      await stopAi(null);
      await setReadOnly(false, null);
      assert.equal(await isReadOnly(), true, "the pause outlasts the switch");
      await resumeAi(null);
      assert.equal(await isReadOnly(), false);
    });

    it("an AI state that cannot be read, or makes no sense, does not close the site", async () => {
      await setReadOnly(false, null);
      __resetPauseCacheForTest();
      __setPauseReaderForTest(async () => { throw new Error("db down"); });
      assert.equal(await isReadOnly(), false);
      __setPauseReaderForTest(null);
      __resetPauseCacheForTest();
      await db.insert(adminConfigTable).values({ key: AI_PAUSE_CONFIG_KEY, value: "{not json", dataType: "json", label: "AI pause", isPublic: false });
      assert.equal(await isReadOnly(), false);
    });
  });

  it("everything about an account's spending goes after 35 days", async () => {
    const id = await person();
    const now = at("2097-06-20");
    const day = (ago: number) => at("2097-06-20", "00:00:00").getTime() - ago * 86_400_000;
    for (const ago of [ACCOUNT_SPENDING_RETENTION_DAYS, ACCOUNT_SPENDING_RETENTION_DAYS + 1]) {
      const d = new Date(day(ago)).toISOString().slice(0, 10);
      await spend(1, { accountId: id }, new Date(day(ago)));
      await db.insert(aiSpendAlertsTable).values([{ day: d, kind: "site_warning", userId: null }, { day: d, kind: "account_warning", userId: id }]);
      await db.insert(aiDeletedAccountReturnsTable).values({ day: d, costUsd: "1" });
    }
    await runRetentionWindowJobs(now);
    assert.equal((await rowsOf(id)).length, 1);
    assert.equal((await db.select().from(aiSpendAlertsTable).where(sql`${aiSpendAlertsTable.day} BETWEEN '2097-05-01' AND '2097-06-20'`)).length, 2);
    assert.equal((await db.select().from(aiDeletedAccountReturnsTable).where(sql`${aiDeletedAccountReturnsTable.day} BETWEEN '2097-05-01' AND '2097-06-20'`)).length, 1);
  });
});
