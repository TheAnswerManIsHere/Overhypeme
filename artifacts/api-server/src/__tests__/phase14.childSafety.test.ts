/**
 * @purpose Proves launch Phase 14 increment 7's child-safety invariants (plan PLAN_PHASE14_COMPLIANCE.md, Testing Plan): a preserved case with no report row is recovered exactly once however often recovery runs, and its reporting details survive the account's deletion; unfiled cases are re-alerted and filed ones are not; recording a filing always sets a retention date and an audit row, refuses a mismatched number with nothing changed, and a correction is a second audited entry; the evidence purge never selects an unfiled case, a case inside its period or a held case, and a hold placed after selection stops a deletion; the Safety routes are admin-only and no response carries an evidence path; the daily run records itself; the evidence transfer refuses a non-HTTPS address and a deleted case and audits without storing the address.
 * @subsystem legal-safety
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";

import request from "supertest";
import { db } from "@workspace/db";
import {
  maintenanceRunsTable,
  ncmecReportsTable,
  ncmecSafetyAuditLogTable,
  quarantinedMemesTable,
  usersTable,
} from "@workspace/db/schema";
import { and, desc, eq, like, sql } from "drizzle-orm";

import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import {
  purgeChildSafetyEvidence,
  recordFiling,
  recoverChildSafetyCases,
  recoverMissingCaseRows,
  safetySummary,
  setHold,
  SafetyCaseError,
} from "../lib/moderation/safetyCases.js";
import { transferEvidence, EvidenceTransferError } from "../lib/moderation/evidenceTransfer.js";
import { runDailyMaintenance, MAINTENANCE_JOB_NAMES } from "../lib/maintenance.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";
import { waitForLockWaiters } from "./helpers/lockWaiters.js";

const PREFIX = "t-p14safety-";
const ACTOR = { userId: `${PREFIX}actor`, label: "safety-test-admin@test.local" };

async function account(isAdmin = false): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Test Uploader", emailVerifiedAt: new Date(),
    onboardingCompletedAt: new Date(), dateOfBirth: "1980-01-01", isAdmin,
  });
  await acceptCurrentLegal(id);
  return id;
}

async function bearer(userId: string, isAdmin = false): Promise<string> {
  const data: SessionData = { user: { id: userId } as unknown as SessionData["user"], access_token: "t", isAdmin };
  return createSession(data, userId);
}

/** A preserved case owing a report, as quarantine.ts now writes it, with no report row. */
async function preservedCase(userId: string | null, owed: boolean | null = true): Promise<{ quarantineId: number; path: string }> {
  const path = `/objects/restricted/quarantine/test/${randomUUID()}.jpg`;
  const [q] = await db.insert(quarantinedMemesTable).values({
    userId, evidenceObjectPath: path, source: "arachnid", reportIntent: owed,
    reporterSnapshot: userId ? { email: `${userId}@test.local`, displayName: "Test Uploader", espIdentifier: userId } : null,
    requestMetadata: { ip: "203.0.113.9", userAgent: "TestBrowser/1.0", route: "/api/test" },
  }).returning({ id: quarantinedMemesTable.id });
  return { quarantineId: q!.id, path };
}

async function reportFor(quarantineId: number) {
  return db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.quarantineId, quarantineId));
}

/** A case row directly in a given state. */
async function caseRow(state: { filedDaysAgo?: number; retentionPassed?: boolean; held?: boolean } = {}): Promise<{ id: number; path: string }> {
  const { quarantineId, path } = await preservedCase(null);
  const filedAt = state.filedDaysAgo != null ? new Date(Date.now() - state.filedDaysAgo * 86_400_000) : null;
  const [r] = await db.insert(ncmecReportsTable).values({
    matchSource: "arachnid", evidenceUri: path, quarantineId, submissionStatus: filedAt ? "filed_manually" : "pending",
    manuallyFiledAt: filedAt, manualReportId: filedAt ? "12345" : null,
    evidenceRetentionUntil: filedAt ? (state.retentionPassed ? new Date(Date.now() - 86_400_000) : new Date(Date.now() + 300 * 86_400_000)) : null,
    holdPlacedAt: state.held ? new Date() : null, holdReason: state.held ? "preservation request" : null,
    lastAlertedAt: new Date(),
  }).returning({ id: ncmecReportsTable.id });
  return { id: r!.id, path };
}

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("child-safety cases", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("phase14.childSafety", () => {
  before(async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
  });
  after(async () => {
    // Case rows stay: the audit ledger is append-only and restricts their deletion.
    // Retire them instead, so no suite sharing this database finds a case due
    // for purging, filing or alerting that this one planted.
    await db.execute(sql`UPDATE ncmec_reports SET evidence_deleted_at = now(), submission_status = 'not_reportable'
    WHERE evidence_uri LIKE '/objects/restricted/quarantine/test/%'`);
    await db.execute(sql`UPDATE quarantined_memes SET report_intent = false WHERE evidence_object_path LIKE '/objects/restricted/quarantine/test/%'`);
    await db.execute(sql`UPDATE quarantined_memes SET user_id = NULL WHERE user_id LIKE ${`${PREFIX}%`}`);
    await db.execute(sql`UPDATE ncmec_reports SET user_id = NULL WHERE user_id LIKE ${`${PREFIX}%`}`);
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  });

  describe("recovery from the preserved case", () => {
    it("creates a missing report row exactly once, however often recovery runs", async () => {
      const uploader = await account();
      const { quarantineId, path } = await preservedCase(uploader);
      // A recovery that never commits, held until two more are waiting on its row, so those two truly overlap.
      let both!: Promise<unknown>;
      await assert.rejects(db.transaction(async (tx) => {
        assert.equal(await recoverMissingCaseRows(tx, quarantineId), 1);
        both = Promise.all([recoverChildSafetyCases(), recoverChildSafetyCases()]);
        await waitForLockWaiters(2);
        throw new Error("rolled back");
      }), /rolled back/);
      await both;
      await recoverChildSafetyCases();
      const rows = await reportFor(quarantineId);
      assert.equal(rows.length, 1);
      assert.equal(rows[0]!.evidenceUri, path);
      assert.equal(rows[0]!.submissionStatus, "pending");
      assert.equal(rows[0]!.evidenceRetentionUntil, null, "no retention date until filed");
      const [q] = await db.select({ createdAt: quarantinedMemesTable.createdAt }).from(quarantinedMemesTable).where(eq(quarantinedMemesTable.id, quarantineId));
      assert.equal(rows[0]!.createdAt.getTime(), q!.createdAt.getTime(), "the case's time is the upload's, not the recovery's");
    });

    it("a case recovered days later keeps the upload's time, its age and its place in the 90-day count", async () => {
      const { quarantineId } = await preservedCase(null);
      const found = new Date(Date.now() - 95 * 86_400_000);
      await db.update(quarantinedMemesTable).set({ createdAt: found }).where(eq(quarantinedMemesTable.id, quarantineId));
      const before = (await safetySummary()).casesLast90Days;
      await recoverChildSafetyCases();
      const [r] = await reportFor(quarantineId);
      assert.equal(r!.createdAt.getTime(), found.getTime());
      assert.equal((await safetySummary()).casesLast90Days, before, "a 95-day-old case is outside the 90-day count");
    });

    it("keeps the reporting details when the account is deleted before recovery", async () => {
      const uploader = await account();
      const { quarantineId } = await preservedCase(uploader);
      await db.delete(usersTable).where(eq(usersTable.id, uploader));
      await recoverChildSafetyCases();
      const [r] = await reportFor(quarantineId);
      assert.ok(r);
      assert.equal(r.userId, null);
      assert.deepEqual(r.reporterSnapshot, { email: `${uploader}@test.local`, displayName: "Test Uploader", espIdentifier: uploader });
      assert.equal((r.requestMetadata as { ip: string }).ip, "203.0.113.9");
    });

    it("does not create a report for a case that owes none", async () => {
      const { quarantineId } = await preservedCase(null, false);
      await recoverChildSafetyCases();
      assert.equal((await reportFor(quarantineId)).length, 0);
    });

    it("alerts again about an unfiled case not alerted in a day, and never about a filed one", async () => {
      const stale = await caseRow();
      await db.update(ncmecReportsTable).set({ lastAlertedAt: new Date(Date.now() - 2 * 86_400_000) }).where(eq(ncmecReportsTable.id, stale.id));
      const filed = await caseRow({ filedDaysAgo: 1 });
      await db.update(ncmecReportsTable).set({ lastAlertedAt: null }).where(eq(ncmecReportsTable.id, filed.id));
      const before = Date.now();
      await recoverChildSafetyCases();
      const [s] = await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, stale.id));
      const [f] = await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, filed.id));
      assert.ok(s!.lastAlertedAt && s!.lastAlertedAt.getTime() >= before - 1000, "the unfiled case is alerted again");
      assert.equal(f!.lastAlertedAt, null, "a filed case is not alerted");
    });
  });

  describe("recording a filing", () => {
    it("sets the retention date to the filing plus one year and 30 days, with an audit row", async () => {
      const c = await caseRow();
      const filedOn = new Date().toISOString().slice(0, 10);
      await recordFiling(c.id, { ncmecReportId: "998877", ncmecReportIdConfirm: "998877", filedOn }, ACTOR);
      const [r] = await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, c.id));
      assert.equal(r!.manualReportId, "998877");
      assert.equal(r!.submissionStatus, "filed_manually");
      assert.equal(r!.manuallyFiledAt!.toISOString(), `${filedOn}T12:00:00.000Z`);
      const expected = await db.execute(sql`SELECT (${`${filedOn}T12:00:00Z`}::timestamptz + interval '1 year 30 days') AS at`);
      assert.equal(r!.evidenceRetentionUntil!.getTime(), new Date((expected.rows[0] as { at: string }).at).getTime());
      const audits = await db.select().from(ncmecSafetyAuditLogTable).where(eq(ncmecSafetyAuditLogTable.reportId, c.id));
      assert.equal(audits.length, 1);
      assert.equal(audits[0]!.action, "mark_manually_filed");
      assert.equal(audits[0]!.actorLabel, ACTOR.label);
    });

    it("refuses a filing date before the case was found", async () => {
      const c = await caseRow();
      const before = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
      await assert.rejects(recordFiling(c.id, { ncmecReportId: "777", ncmecReportIdConfirm: "777", filedOn: before }, ACTOR), /before the case existed/);
    });

    it("refuses two numbers that differ, and changes nothing", async () => {
      const c = await caseRow();
      await assert.rejects(recordFiling(c.id, { ncmecReportId: "111", ncmecReportIdConfirm: "112" }, ACTOR), SafetyCaseError);
      const [r] = await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, c.id));
      assert.equal(r!.manuallyFiledAt, null);
      assert.equal(r!.evidenceRetentionUntil, null);
      assert.equal((await db.select().from(ncmecSafetyAuditLogTable).where(eq(ncmecSafetyAuditLogTable.reportId, c.id))).length, 0);
    });

    it("a correction needs a reason and is a second audited entry", async () => {
      const c = await caseRow();
      await recordFiling(c.id, { ncmecReportId: "555", ncmecReportIdConfirm: "555" }, ACTOR);
      await assert.rejects(recordFiling(c.id, { ncmecReportId: "556", ncmecReportIdConfirm: "556" }, ACTOR), /why/);
      await recordFiling(c.id, { ncmecReportId: "556", ncmecReportIdConfirm: "556", reason: "typo" }, ACTOR);
      const audits = await db.select().from(ncmecSafetyAuditLogTable).where(eq(ncmecSafetyAuditLogTable.reportId, c.id)).orderBy(ncmecSafetyAuditLogTable.id);
      assert.deepEqual(audits.map((a) => a.action), ["mark_manually_filed", "correct_manual_filing"]);
      assert.equal((audits[1]!.beforeState as { manualReportId: string }).manualReportId, "555");
    });

    it("the database refuses a filing with no retention date", async () => {
      const c = await caseRow();
      await assert.rejects(
        db.update(ncmecReportsTable).set({ manuallyFiledAt: new Date() }).where(eq(ncmecReportsTable.id, c.id)),
        (err: Error & { cause?: { message?: string } }) => /filed_has_retention/.test(`${err.message} ${err.cause?.message ?? ""}`),
      );
    });
  });

  describe("the evidence purge", () => {
    it("never selects an unfiled case, one inside its period, or a held one; deletes a due one and records it", async () => {
      const unfiled = await caseRow();
      const inside = await caseRow({ filedDaysAgo: 10 });
      const held = await caseRow({ filedDaysAgo: 400, retentionPassed: true, held: true });
      const due = await caseRow({ filedDaysAgo: 400, retentionPassed: true });
      const deleted: string[] = [];
      await purgeChildSafetyEvidence(async (uri) => { deleted.push(uri); });
      assert.ok(deleted.includes(due.path));
      for (const c of [unfiled, inside, held]) assert.ok(!deleted.includes(c.path), `case ${c.id} must not be deleted`);
      const [d] = await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, due.id));
      assert.ok(d!.evidenceDeletedAt);
      const [a] = await db.select().from(ncmecSafetyAuditLogTable).where(and(eq(ncmecSafetyAuditLogTable.reportId, due.id), eq(ncmecSafetyAuditLogTable.action, "evidence_deleted")));
      assert.ok(a, "the deletion is audited");
      // A second run deletes nothing more.
      const again: string[] = [];
      await purgeChildSafetyEvidence(async (uri) => { again.push(uri); });
      assert.ok(!again.includes(due.path));
    });

    it("a hold placed after selection stops the deletion", async () => {
      const first = await caseRow({ filedDaysAgo: 400, retentionPassed: true });
      const second = await caseRow({ filedDaysAgo: 400, retentionPassed: true });
      const deleted: string[] = [];
      // While the first case is being deleted (both already selected), a hold lands on the second.
      const result = await purgeChildSafetyEvidence(async (uri) => {
        deleted.push(uri);
        if (uri === first.path) await setHold(second.id, true, "law enforcement asked", ACTOR);
      });
      assert.ok(deleted.includes(first.path));
      assert.ok(!deleted.includes(second.path));
      assert.ok(result.skipped >= 1);
      const [s] = await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, second.id));
      assert.equal(s!.evidenceDeletedAt, null);
    });

    it("a failed deletion is recorded on the case and leaves it to try again", async () => {
      const c = await caseRow({ filedDaysAgo: 400, retentionPassed: true });
      const r = await purgeChildSafetyEvidence(async (uri) => { if (uri === c.path) throw new Error("storage down"); });
      assert.ok(r.failed >= 1);
      const [row] = await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, c.id));
      assert.equal(row!.evidenceDeletedAt, null);
      assert.match(row!.evidenceDeletionError ?? "", /storage down/);
    });
  });

  describe("holds", () => {
    it("place and release are audited, need a reason, and refuse the wrong state", async () => {
      const c = await caseRow({ filedDaysAgo: 5 });
      await assert.rejects(setHold(c.id, true, "  ", ACTOR), SafetyCaseError);
      await assert.rejects(setHold(c.id, false, "nothing to release", ACTOR), /no hold/);
      await setHold(c.id, true, "preservation request", ACTOR);
      await assert.rejects(setHold(c.id, true, "again", ACTOR), /already on hold/);
      await setHold(c.id, false, "request ended", ACTOR);
      const audits = await db.select().from(ncmecSafetyAuditLogTable).where(eq(ncmecSafetyAuditLogTable.reportId, c.id)).orderBy(ncmecSafetyAuditLogTable.id);
      assert.deepEqual(audits.map((a) => a.action), ["place_hold", "release_hold"]);
    });
  });

  describe("the Safety routes", () => {
    it("refuse a member who is not an admin", async () => {
      const member = await account();
      await joinBySeedInvite(member); // Invited, so the refusal below is the admin check's and not the invite gate's.
      const sid = await bearer(member);
      const res = await request(createApp()).get("/api/admin/safety").set("authorization", `Bearer ${sid}`);
      assert.equal(res.status, 403);
      const post = await request(createApp()).post("/api/admin/safety/cases/1/hold").set("authorization", `Bearer ${sid}`).send({ reason: "x" });
      assert.equal(post.status, 403);
    });

    it("list cases with the details for NCMEC and never an evidence path", async () => {
      const uploader = await account();
      const { quarantineId, path } = await preservedCase(uploader);
      await recoverChildSafetyCases();
      const [r] = await reportFor(quarantineId);
      const admin = await account(true);
      const sid = await bearer(admin, true);
      const res = await request(createApp()).get("/api/admin/safety").set("authorization", `Bearer ${sid}`);
      assert.equal(res.status, 200);
      const body = JSON.stringify(res.body);
      assert.ok(!body.includes(path), "the evidence path is never returned");
      assert.ok(!body.includes("restricted/"), "no storage path of any case is returned");
      const c = (res.body.cases as Array<{ id: number; filingStatus: string; report: { uploaderEmail: string; ipAddress: string } }>).find((x) => x.id === r!.id);
      assert.equal(c!.filingStatus, "needs_filing");
      assert.equal(c!.report.uploaderEmail, `${uploader}@test.local`);
      assert.equal(c!.report.ipAddress, "203.0.113.9");
      assert.equal(typeof res.body.summary.casesLast90Days, "number");
      assert.equal(res.body.summary.automationTrigger, 5);
    });

    it("record a filing as the admin, and a mismatched number is refused with nothing saved", async () => {
      const c = await caseRow();
      const admin = await account(true);
      const sid = await bearer(admin, true);
      const bad = await request(createApp()).post(`/api/admin/safety/cases/${c.id}/filing`).set("authorization", `Bearer ${sid}`).send({ ncmecReportId: "4444", ncmecReportIdConfirm: "4445" });
      assert.equal(bad.status, 400);
      const ok = await request(createApp()).post(`/api/admin/safety/cases/${c.id}/filing`).set("authorization", `Bearer ${sid}`).send({ ncmecReportId: "4444", ncmecReportIdConfirm: "4444" });
      assert.equal(ok.status, 200);
      const [a] = await db.select().from(ncmecSafetyAuditLogTable).where(eq(ncmecSafetyAuditLogTable.reportId, c.id));
      assert.equal(a!.actorUserId, admin);
      assert.equal(a!.actorLabel, `${admin}@test.local`);
    });
  });

  describe("the daily run", () => {
    it("records itself, and the Safety summary tells a failed last run from the last one that succeeded", async () => {
      // Later than any run another suite recorded.
      const [good] = await db.insert(maintenanceRunsTable).values({
        startedAt: new Date(), finishedAt: new Date(), ok: true, jobs: [],
      }).returning();
      const failed = await runDailyMaintenance(Object.fromEntries(MAINTENANCE_JOB_NAMES.map((n) => [n, async () => { throw new Error("x"); }])));
      assert.equal(failed.ok, false);
      const [rec] = await db.select().from(maintenanceRunsTable).orderBy(desc(maintenanceRunsTable.id)).limit(1);
      assert.deepEqual([rec!.finishedAt.toISOString(), rec!.ok], [failed.finishedAt, false]);

      const summary = await safetySummary();
      assert.equal(summary.lastRunOk, false);
      assert.equal(summary.lastRunAt, failed.finishedAt);
      assert.equal(summary.lastSuccessfulRunAt, good!.finishedAt.toISOString(), "the run that worked, not the one that failed after it");
    });
  });

  describe("the evidence transfer", () => {
    const opener = async () => ({ stream: Readable.from([Buffer.from("evidence-bytes")]), contentType: "image/jpeg" });

    it("refuses a non-HTTPS address and a missing reason, sending nothing", async () => {
      const c = await caseRow({ filedDaysAgo: 1 });
      let called = false;
      const f = (async () => { called = true; return new Response(null, { status: 200 }); }) as unknown as typeof fetch;
      await assert.rejects(transferEvidence({ caseId: c.id, uploadUrl: "http://example.test/up", recipient: "NCMEC", reason: "request 1", actor: ACTOR }, opener, f), EvidenceTransferError);
      await assert.rejects(transferEvidence({ caseId: c.id, uploadUrl: "https://example.test/up", recipient: "NCMEC", reason: " ", actor: ACTOR }, opener, f), EvidenceTransferError);
      assert.equal(called, false);
    });

    it("refuses a case whose evidence was deleted", async () => {
      const c = await caseRow({ filedDaysAgo: 400, retentionPassed: true });
      await db.update(ncmecReportsTable).set({ evidenceDeletedAt: new Date() }).where(eq(ncmecReportsTable.id, c.id));
      await assert.rejects(transferEvidence({ caseId: c.id, uploadUrl: "https://example.test/up", recipient: "NCMEC", reason: "r", actor: ACTOR }, opener), /deleted/);
    });

    const transferRows = (caseId: number) =>
      db.select().from(ncmecSafetyAuditLogTable).where(eq(ncmecSafetyAuditLogTable.reportId, caseId)).orderBy(ncmecSafetyAuditLogTable.id);

    it("records the attempt before sending, and an uncertain outcome when the connection fails after the bytes left", async () => {
      const c = await caseRow({ filedDaysAgo: 1 });
      const f = (async (_url: URL, init: RequestInit) => {
        await new Response(init.body as ReadableStream).text();
        throw Object.assign(new Error("socket hang up at https://upload.example.test/put?token=secret"), { code: "ECONNRESET" });
      }) as unknown as typeof fetch;
      await assert.rejects(transferEvidence({ caseId: c.id, uploadUrl: "https://upload.example.test/put?token=secret", recipient: "NCMEC", reason: "r", actor: ACTOR }, opener, f), /uncertain/);
      const rows = await transferRows(c.id);
      assert.deepEqual(rows.map((r) => r.action), ["evidence_transfer_started", "evidence_transferred"]);
      assert.ok(rows[0]!.attemptId && rows[0]!.attemptId === rows[1]!.attemptId, "the two rows are paired");
      const after = rows[1]!.afterState as { outcome: string; bytes: number; failure: string };
      assert.equal(after.outcome, "uncertain");
      assert.equal(after.bytes, 14);
      assert.equal(after.failure, "ECONNRESET");
      assert.ok(!JSON.stringify(rows).includes("token=secret"), "the address never reaches the ledger");
    });

    it("a storage failure mid-read aborts the upload and is recorded, without an uncaught error", async () => {
      const c = await caseRow({ filedDaysAgo: 1 });
      const failing = async () => ({
        stream: new Readable({ read() { this.push(Buffer.from("partial")); this.destroy(new Error("storage read failed")); } }),
        contentType: "image/jpeg",
      });
      const f = (async (_url: URL, init: RequestInit) => {
        await new Response(init.body as ReadableStream).text();
        return new Response(null, { status: 201 });
      }) as unknown as typeof fetch;
      await assert.rejects(transferEvidence({ caseId: c.id, uploadUrl: "https://upload.example.test/put", recipient: "NCMEC", reason: "r", actor: ACTOR }, failing, f), EvidenceTransferError);
      const rows = await transferRows(c.id);
      assert.deepEqual(rows.map((r) => r.action), ["evidence_transfer_started", "evidence_transferred"]);
      assert.notEqual((rows[1]!.afterState as { outcome: string }).outcome, "delivered");
    });

    it("a refused upload is recorded as refused", async () => {
      const c = await caseRow({ filedDaysAgo: 1 });
      const f = (async (_url: URL, init: RequestInit) => { await new Response(init.body as ReadableStream).text(); return new Response(null, { status: 403 }); }) as unknown as typeof fetch;
      await assert.rejects(transferEvidence({ caseId: c.id, uploadUrl: "https://upload.example.test/put", recipient: "NCMEC", reason: "r", actor: ACTOR }, opener, f), /refused/);
      const rows = await transferRows(c.id);
      assert.equal((rows[1]!.afterState as { outcome: string; status: number }).outcome, "refused");
    });

    it("streams the bytes to the recipient and audits the host, size and fingerprint, never the address", async () => {
      const c = await caseRow({ filedDaysAgo: 1 });
      let received = "";
      const f = (async (_url: URL, init: RequestInit) => {
        received = await new Response(init.body as ReadableStream).text();
        return new Response(null, { status: 201 });
      }) as unknown as typeof fetch;
      const result = await transferEvidence({ caseId: c.id, uploadUrl: "https://upload.example.test/put?token=secret", recipient: "NCMEC", reason: "NCMEC asked for case file", actor: ACTOR }, opener, f);
      assert.equal(received, "evidence-bytes");
      assert.equal(result.bytes, 14);
      const [a] = await db.select().from(ncmecSafetyAuditLogTable).where(and(eq(ncmecSafetyAuditLogTable.reportId, c.id), eq(ncmecSafetyAuditLogTable.action, "evidence_transferred")));
      assert.ok(a);
      const after = a.afterState as { host: string; sha256: string; bytes: number; outcome: string };
      assert.equal(after.outcome, "delivered");
      assert.equal(after.host, "upload.example.test");
      assert.equal(after.bytes, 14);
      assert.ok(!JSON.stringify(a).includes("token=secret"));
    });
  });
  });
});
