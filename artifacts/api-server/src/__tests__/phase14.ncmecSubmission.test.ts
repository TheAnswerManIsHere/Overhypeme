/**
 * @purpose Proves launch Phase 14 increment 7b.1's automated NCMEC filing invariants (plan PLAN_PHASE14_7B_NCMEC_API.md, Testing Plan) against a fake ISPWS: a case is filed once, end to end, with its retention set from the filing; the dev process and the switch refuse real filing; an open report is retracted before another is opened, and one NCMEC says is finished is recorded, not filed again (5102), with retention from the confirmation; a lost /submit answer never leads to an upload; evidence never leaves without its transfer row, and an interrupted upload is recorded uncertain; a refusal or exhausted retries make the case failed with its alert; manual handling stops automation and is refused while a job holds the case; a test send never makes a case final or failed; the reconciler queues, finalises and alerts as its passes say; an older observation never overwrites a newer one; the "filed" predicate serves the purge for automated filings.
 * @subsystem legal-safety
 */
import { describe, it as nodeIt, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

import { db } from "@workspace/db";
import {
  adminConfigTable,
  asyncJobsTable,
  ncmecReportsTable,
  ncmecSafetyAuditLogTable,
  quarantinedMemesTable,
} from "@workspace/db/schema";
import { and, asc, eq, inArray, like, sql } from "drizzle-orm";

import { NcmecClient } from "../lib/moderation/ncmecClient.js";
import {
  _setSubmissionDepsForTests,
  enqueueSubmission,
  coverFailureAlert,
  finaliseFiled,
  ncmecSubmitHandler,
  readReportingIdentity,
  reconcileSubmissions,
  submitCase,
} from "../lib/moderation/ncmecSubmission.js";
import { _setSubmissionConfigForTests, readSubmissionConfig, runInSubmissionTestContext, submitDedupeKey } from "../lib/moderation/ncmecJobs.js";
import { classifyWaitingState } from "../lib/moderation/ncmecWorker.js";
import {
  purgeChildSafetyEvidence,
  recordFiling,
  recoverChildSafetyCases,
  resumeAutomatic,
  SafetyCaseError,
  takeManualHandling,
} from "../lib/moderation/safetyCases.js";
import { countClaimableJobs, getRetryConfig, registerJobHandler } from "../lib/asyncJobs.js";
import { EMAIL_RECOVERY_PROTOCOL, registerEmailHandler } from "../lib/email.js";
import {
  acknowledgeTestFiling,
  caseAutomation,
  filingPanel,
  resolveHeldReport,
  resolveHeldReportByPortal,
  resolveTestAttempt,
  markNotReportable,
  reopenCase,
  retryCase,
  sendToTest,
  setFilingSwitches,
  _pauseSafetyScreenForTests,
  safetyScreen,
} from "../lib/moderation/safetyFiling.js";

const EVIDENCE_PREFIX = "/objects/restricted/quarantine/test-7b/";
const ACTOR = { userId: "t-p14-7b-actor", label: "ncmec-7b-test-admin@test.local" };
const BYTES = Buffer.from("a harmless placeholder picture, not evidence");
const MD5 = createHash("md5").update(BYTES).digest("hex");
const PUBLISHED = { REPLIT_DEPLOYMENT: "1", NCMEC_REPORTING_CONTACT_EMAIL: "reporting@test.local" } as NodeJS.ProcessEnv;
const DEV = { NCMEC_REPORTING_CONTACT_EMAIL: "reporting@test.local" } as NodeJS.ProcessEnv;
const ON = { submissionEnabled: true, environment: "production" as const };
const OFF = { submissionEnabled: false, environment: "test" as const };

// ─── The fake ISPWS ─────────────────────────────────────────────────────────

const ok = (body: string) => new Response(`<?xml version="1.0"?>${body}`, { status: 200 });
const resp = (code: number, extra = "") => ok(`<reportResponse><responseCode>${code}</responseCode>${extra}</reportResponse>`);

type Route = "submit" | "upload" | "fileinfo" | "finish" | "retract" | "status";
type Script = Partial<Record<Route, (n: number) => Response | Promise<Response>>>;

interface Fake {
  calls: { host: string; route: Route }[];
  count(route: Route): number;
}

/** A fake NCMEC: each route answers per its script, or with success by default. Report ids count up. */
function fakeIspws(script: Script = {}, env: NodeJS.ProcessEnv = PUBLISHED, readEvidence?: () => Promise<{ bytes: Buffer; contentType: string }>): Fake {
  const calls: Fake["calls"] = [];
  let nextId = 9000 + Math.floor(Math.random() * 1000) * 100;
  const counts = new Map<Route, number>();
  const defaults: Record<Route, () => Response> = {
    submit: () => resp(0, `<reportId>${++nextId}</reportId>`),
    upload: () => resp(0, `<fileId>f-${nextId}</fileId><hash>${MD5}</hash>`),
    fileinfo: () => resp(0, `<reportId>${nextId}</reportId>`),
    finish: () => ok(`<reportDoneResponse><responseCode>0</responseCode><reportId>${nextId}</reportId><files><fileId>f-${nextId}</fileId></files></reportDoneResponse>`),
    retract: () => resp(0),
    status: () => resp(0),
  };
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const route = u.pathname.split("/").pop() as Route;
    const n = (counts.get(route) ?? 0) + 1;
    counts.set(route, n);
    calls.push({ host: u.host, route });
    // Every report-keyed call answers about the report it was sent.
    const body = init?.body;
    const sentId = body instanceof FormData ? body.get("id") : typeof body === "string" ? /<reportId>([^<]*)<\/reportId>/.exec(body)?.[1] : null;
    if (typeof sentId === "string" && /^\d+$/.test(sentId)) nextId = Number(sentId);
    const handler = script[route];
    return handler ? handler(n) : defaults[route]();
  }) as typeof fetch;
  _setSubmissionDepsForTests({
    client: (environment) => new NcmecClient({
      fetchImpl,
      credentials: { username: "u", password: "p" },
      baseUrl: environment === "production" ? "https://report.example.test/ispws" : "https://exttest.example.test/ispws",
    }),
    readEvidence: readEvidence ?? (async () => ({ bytes: BYTES, contentType: "image/jpeg" })),
    env,
  });
  return { calls, count: (route) => calls.filter((c) => c.route === route).length };
}

// ─── Cases ──────────────────────────────────────────────────────────────────

async function newCase(fields: Partial<typeof ncmecReportsTable.$inferInsert> = {}): Promise<number> {
  const path = `${EVIDENCE_PREFIX}${randomUUID()}.jpg`;
  const [q] = await db.insert(quarantinedMemesTable).values({
    evidenceObjectPath: path, source: "arachnid", reportIntent: true, contentOrigin: "user_upload",
    requestMetadata: { ip: "203.0.113.9", userAgent: "TestBrowser/1.0" },
  }).returning({ id: quarantinedMemesTable.id });
  const [r] = await db.insert(ncmecReportsTable).values({
    matchSource: "arachnid", evidenceUri: path, quarantineId: q!.id, submissionStatus: "pending",
    contentOrigin: "user_upload", requestMetadata: { ip: "203.0.113.9" },
    lastAlertedAt: new Date(), ...fields,
  }).returning({ id: ncmecReportsTable.id });
  return r!.id;
}

async function getCase(id: number) {
  const [r] = await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, id));
  return r!;
}

async function auditOf(id: number) {
  return db.select().from(ncmecSafetyAuditLogTable).where(eq(ncmecSafetyAuditLogTable.reportId, id)).orderBy(asc(ncmecSafetyAuditLogTable.id));
}

/** The email jobs a failure alert enqueued, by its reference. */
async function alertJobs(caseId: number, failedAt: Date) {
  return db.select().from(asyncJobsTable).where(and(eq(asyncJobsTable.queue, "email"), sql`${asyncJobsTable.payload}->>'ref' = ${`ncmec-failure:${caseId}:${failedAt.getTime()}`}`));
}

/** Days between two instants. */
const days = (a: Date, b: Date) => (a.getTime() - b.getTime()) / 86_400_000;

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("filing with NCMEC", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("phase14.ncmecSubmission", () => {
  before(() => registerJobHandler("ncmec_submit", ncmecSubmitHandler));

  /**
   * Each test runs in its own context, filing switched on for it alone: the
   * runner shares one process across files, and a switch pinned for the whole
   * process would reach the suites beside this one.
   */
  function it(name: string, fn: () => Promise<void>): void {
    nodeIt(name, () => runInSubmissionTestContext(async () => {
      _setSubmissionConfigForTests(ON);
      await fn();
    }));
  }

  after(async () => {
    // Retire every case this suite planted (the audit ledger forbids deleting
    // them), and its jobs, so no suite sharing the database files or alerts them.
    const ids = (await db.select({ id: ncmecReportsTable.id }).from(ncmecReportsTable).where(like(ncmecReportsTable.evidenceUri, `${EVIDENCE_PREFIX}%`))).map((r) => r.id);
    await db.execute(sql`UPDATE ncmec_reports SET evidence_deleted_at = now(), submission_status = 'not_reportable', manual_handling_since = NULL
    WHERE evidence_uri LIKE ${`${EVIDENCE_PREFIX}%`}`);
    await db.execute(sql`UPDATE quarantined_memes SET report_intent = false WHERE evidence_object_path LIKE ${`${EVIDENCE_PREFIX}%`}`);
    for (const id of ids) await db.delete(asyncJobsTable).where(eq(asyncJobsTable.dedupeKey, submitDedupeKey(id)));
    await db.execute(sql`DELETE FROM async_jobs WHERE queue = 'email' AND payload->>'ref' LIKE 'ncmec-failure:%'`);
    // The reconciler tests queue every owed case in the shared database, other
    // suites' included; no suite but this one makes filing jobs, so remove them all.
    await db.delete(asyncJobsTable).where(eq(asyncJobsTable.queue, "ncmec_submit"));
  });

  // ─── The sequence ───────────────────────────────────────────────────────────

  describe("an automated filing", () => {
    it("files a case once, end to end, and sets retention from the filing", async () => {
      const fake = fakeIspws();
      const id = await newCase();
      const step = await submitCase({ caseId: id, mode: "production" });
      assert.equal(step.kind, "done");
      assert.deepEqual(fake.calls.map((c) => c.route), ["submit", "upload", "fileinfo", "finish"]);
      assert.ok(fake.calls.every((c) => c.host === "report.example.test"));
      const row = await getCase(id);
      assert.equal(row.submissionStatus, "submitted");
      assert.equal(row.filingTimeBasis, "finish");
      assert.ok(row.reportId && row.finishedAt && row.evidenceRetentionUntil);
      assert.equal(row.finishStartedAt, null);
      const span = days(row.evidenceRetentionUntil!, row.finishedAt!);
      assert.ok(span >= 394 && span <= 397, `retention is filing + 1 year 30 days (got ${span} days)`);
      const actions = (await auditOf(id)).map((a) => a.action);
      assert.deepEqual(actions, ["evidence_transfer_started", "evidence_transferred", "submission_finished"]);
      const transferred = (await auditOf(id)).find((a) => a.action === "evidence_transferred")!;
      assert.equal((transferred.afterState as { outcome: string }).outcome, "delivered");
      // A second run finds it final and does nothing.
      const again = await submitCase({ caseId: id, mode: "production" });
      assert.equal(again.kind, "done");
      assert.equal(fake.count("submit"), 1);
    });

    it("is refused outside the published app, whatever the switch says (A17)", async () => {
      const fake = fakeIspws({}, DEV);
      const id = await newCase();
      const step = await submitCase({ caseId: id, mode: "production" });
      assert.equal(step.kind, "done");
      assert.equal(fake.calls.length, 0, "no call reaches NCMEC");
      assert.equal((await getCase(id)).submissionStatus, "pending");
    });

    it("is refused while the switch is off, or the environment is test", async () => {
      const fake = fakeIspws();
      const id = await newCase();
      _setSubmissionConfigForTests(OFF);
      await submitCase({ caseId: id, mode: "production" });
      _setSubmissionConfigForTests({ submissionEnabled: true, environment: "test" });
      await submitCase({ caseId: id, mode: "production" });
      assert.equal(fake.calls.length, 0);
      assert.equal((await getCase(id)).submissionStatus, "pending");
    });

    it("refuses to build a report without the registered reporting contact (A15)", async () => {
      assert.equal(readReportingIdentity({} as NodeJS.ProcessEnv), null);
      const fake = fakeIspws({}, { REPLIT_DEPLOYMENT: "1" } as NodeJS.ProcessEnv);
      const id = await newCase();
      const step = await submitCase({ caseId: id, mode: "production" });
      assert.equal(step.kind, "fail");
      assert.equal(fake.calls.length, 0, "nothing is opened with NCMEC");
    });
  });

  describe("recovery (A13)", () => {
    it("records a report NCMEC already finished (5102) instead of filing again, retention from the confirmation", async () => {
      const fake = fakeIspws({ retract: () => resp(5102) });
      const id = await newCase({ reportId: "777001", submissionStatus: "in_progress" });
      const step = await submitCase({ caseId: id, mode: "production" });
      assert.equal(step.kind, "done");
      assert.deepEqual(fake.calls.map((c) => c.route), ["retract"]);
      const row = await getCase(id);
      assert.equal(row.submissionStatus, "submitted");
      assert.equal(row.reportId, "777001");
      assert.equal(row.filingTimeBasis, "confirmed");
      const span = days(row.evidenceRetentionUntil!, row.finishedAt!);
      assert.ok(span >= 394 && span <= 397);
    });

    for (const [label, answer] of [["a retracted report", () => resp(0)], ["a lost retract answer (5101)", () => resp(5101)], ["a report that is gone (5001)", () => resp(5001)]] as const) {
      it(`restarts cleanly after ${label}, and finishes exactly one report`, async () => {
        const fake = fakeIspws({ retract: answer });
        const id = await newCase({ reportId: "777002", submissionStatus: "in_progress", uploadedFiles: [{ fileId: "old" }] });
        const step = await submitCase({ caseId: id, mode: "production" });
        assert.equal(step.kind, "done");
        assert.deepEqual(fake.calls.map((c) => c.route), ["retract", "submit", "upload", "fileinfo", "finish"]);
        const row = await getCase(id);
        assert.equal(row.submissionStatus, "submitted");
        assert.notEqual(row.reportId, "777002");
        assert.equal(fake.count("finish"), 1);
      });
    }

    // A success answer the client rejects is an error carrying no verdict, never a
    // confirmed retraction: the open report must stay until NCMEC settles it.
    for (const [label, answer] of [
      ["a retract echoing a different report", () => resp(0, "<reportId>123456</reportId>")],
      ["a retract answered on the wrong root", () => ok("<reportDoneResponse><responseCode>0</responseCode></reportDoneResponse>")],
    ] as const) {
      it(`keeps the open report after ${label}, and opens no second one`, async () => {
        const fake = fakeIspws({ retract: answer });
        const id = await newCase({ reportId: "777003", submissionStatus: "in_progress" });
        const step = await submitCase({ caseId: id, mode: "production" });
        assert.equal(step.kind, "retry");
        assert.deepEqual(fake.calls.map((c) => c.route), ["retract"]);
        assert.equal((await getCase(id)).reportId, "777003");
      });
    }

    it("keeps the outstanding-finish marker when /finish's success answer is rejected", async () => {
      fakeIspws({ finish: () => resp(0, "<reportId>1</reportId>") });
      const id = await newCase();
      await submitCase({ caseId: id, mode: "production" });
      const row = await getCase(id);
      assert.ok(row.reportId);
      assert.ok(row.finishStartedAt, "an unconfirmed /finish is not a refusal");
    });

    it("abandons a draft whose /submit answer was lost: nothing is uploaded, and the next attempt opens a new one", async () => {
      const fake = fakeIspws({ submit: (n) => (n === 1 ? Promise.reject(new TypeError("socket hang up")) : resp(0, "<reportId>888001</reportId>")) });
      const id = await newCase();
      const first = await submitCase({ caseId: id, mode: "production" });
      assert.equal(first.kind, "retry", "a lost answer is a restart, not a stop for a person");
      let row = await getCase(id);
      assert.equal(row.reportId, null);
      assert.equal(fake.count("upload"), 0);
      assert.ok(row.lastError, "the attempt's error is recorded");
      const second = await submitCase({ caseId: id, mode: "production" });
      assert.equal(second.kind, "done");
      row = await getCase(id);
      assert.equal(row.reportId, "888001");
      assert.equal(fake.count("finish"), 1);
    });

    it("records an interrupted upload as uncertain, and the next attempt retracts that report", async () => {
      const fake = fakeIspws({ upload: (n) => (n === 1 ? Promise.reject(new TypeError("connection reset")) : resp(0, `<fileId>f2</fileId><hash>${MD5}</hash>`)) });
      const id = await newCase();
      const first = await submitCase({ caseId: id, mode: "production" });
      assert.equal(first.kind, "retry");
      const openId = (await getCase(id)).reportId;
      assert.ok(openId, "the report id was persisted before the upload");
      const outcomes = (await auditOf(id)).filter((a) => a.action === "evidence_transferred").map((a) => (a.afterState as { outcome: string }).outcome);
      assert.deepEqual(outcomes, ["uncertain"]);
      await submitCase({ caseId: id, mode: "production" });
      assert.deepEqual(fake.calls.map((c) => c.route), ["submit", "upload", "retract", "submit", "upload", "fileinfo", "finish"]);
      assert.equal((await getCase(id)).submissionStatus, "submitted");
    });

    it("never sends the evidence before its transfer row is committed (A16)", async () => {
      let rowsAtUpload = -1;
      let caseId = 0;
      fakeIspws({
        upload: async () => {
          rowsAtUpload = (await auditOf(caseId)).filter((a) => a.action === "evidence_transfer_started").length;
          return resp(0, `<fileId>f3</fileId><hash>${MD5}</hash>`);
        },
      });
      caseId = await newCase();
      await submitCase({ caseId, mode: "production" });
      assert.equal(rowsAtUpload, 1);
    });
  });

  describe("failure", () => {
    it("makes a case NCMEC refuses failed, with its audit row and its alert, in one step", async () => {
      fakeIspws({ submit: () => resp(4100, "<responseDescription>Validation failed</responseDescription>") });
      const id = await newCase();
      const result = await ncmecSubmitHandler.run({ caseId: id, mode: "production" }, { attempts: 0, maxAttempts: 8 } as never);
      assert.equal(result.ok, false);
      assert.equal((result as { retryable?: boolean }).retryable, false);
      const row = await getCase(id);
      assert.equal(row.submissionStatus, "failed");
      assert.equal(row.lastErrorCode, 4100);
      assert.ok(row.failedAt, "failed");
      assert.ok((await alertJobs(id, row.failedAt!)).length > 0, "its alert scheduled with it");
      assert.equal(row.alertNotifiedAt, null, "not marked sent before it was");
      assert.ok((await auditOf(id)).some((a) => a.action === "submission_failed"));
    });

    it("makes a case failed when its last attempt fails, not before", async () => {
      fakeIspws({ submit: () => resp(1000) });
      const id = await newCase();
      const early = await ncmecSubmitHandler.run({ caseId: id, mode: "production" }, { attempts: 3, maxAttempts: 8 } as never);
      assert.equal(early.ok, false);
      assert.notEqual((early as { retryable?: boolean }).retryable, false, "still retrying");
      let row = await getCase(id);
      assert.equal(row.submissionStatus, "in_progress");
      assert.equal(row.lastErrorCode, 1000, "a failure while retrying is visible");
      const last = await ncmecSubmitHandler.run({ caseId: id, mode: "production" }, { attempts: 7, maxAttempts: 8 } as never);
      assert.equal((last as { retryable?: boolean }).retryable, false);
      row = await getCase(id);
      assert.equal(row.submissionStatus, "failed");
      assert.ok((await alertJobs(id, row.failedAt!)).length > 0);
    });

    it("never lets an older attempt's observation overwrite a newer one (G10)", async () => {
      const id = await newCase();
      await db.update(ncmecReportsTable).set({ lastError: "newer", lastErrorCode: 1000, lastErrorGeneration: 5 }).where(eq(ncmecReportsTable.id, id));
      // An attempt of generation 3 reporting late.
      await db.execute(sql`UPDATE ncmec_reports SET last_error = 'older', last_error_generation = 3
      WHERE id = ${id} AND (last_error_generation IS NULL OR last_error_generation <= 3)`);
      // The worker's own write path, through a real attempt.
      fakeIspws({ submit: () => resp(1000) });
      await submitCase({ caseId: id, mode: "production" });
      const row = await getCase(id);
      assert.notEqual(row.lastError, "older");
      assert.ok((row.lastErrorGeneration ?? 0) >= 5);
    });
  });

  describe("manual handling (A4)", () => {
    it("stops automation, and is refused while a job holds the case", async () => {
      const fake = fakeIspws();
      const id = await newCase();
      await enqueueSubmission(id, "production");
      await assert.rejects(takeManualHandling(id, "NCMEC is down", ACTOR), (e: unknown) => e instanceof SafetyCaseError && e.status === 409);
      await db.delete(asyncJobsTable).where(eq(asyncJobsTable.dedupeKey, submitDedupeKey(id)));
      await takeManualHandling(id, "NCMEC is down", ACTOR);
      const step = await submitCase({ caseId: id, mode: "production" });
      assert.equal(step.kind, "done");
      assert.equal(fake.calls.length, 0, "automation does not touch a case in manual handling");
      const row = await getCase(id);
      assert.equal(classifyWaitingState(row, null, ON), "manual_handling");
      await recordFiling(id, { ncmecReportId: "555001", ncmecReportIdConfirm: "555001" }, ACTOR);
      assert.equal((await getCase(id)).submissionStatus, "filed_manually");
      const actions = (await auditOf(id)).map((a) => a.action);
      assert.ok(actions.includes("take_manual_handling") && actions.includes("mark_manually_filed"));
    });

    it("refuses to record a filing for a case due to be filed automatically, and allows it while filing is off", async () => {
      const id = await newCase();
      await assert.rejects(
        recordFiling(id, { ncmecReportId: "555002", ncmecReportIdConfirm: "555002" }, ACTOR),
        (e: unknown) => e instanceof SafetyCaseError && e.status === 409 && /manual handling/.test(e.message),
      );
      _setSubmissionConfigForTests(OFF);
      await recordFiling(id, { ncmecReportId: "555002", ncmecReportIdConfirm: "555002" }, ACTOR);
      assert.equal((await getCase(id)).submissionStatus, "filed_manually");
    });

    it("refuses to record a filing over one NCMEC issued automatically", async () => {
      const id = await newCase({ reportId: "777100", submissionStatus: "in_progress" });
      assert.equal(await finaliseFiled(id, "777100", "finish"), true);
      _setSubmissionConfigForTests(OFF);
      await assert.rejects(recordFiling(id, { ncmecReportId: "555003", ncmecReportIdConfirm: "555003" }, ACTOR), /already filed with NCMEC automatically/);
    });

    it("resumes a failed case it took, back to failed, and nothing is sent again (round 2)", async () => {
      fakeIspws();
      const failedAt = new Date();
      const id = await newCase({ submissionStatus: "failed", failedAt, lastError: "refused", alertNotifiedAt: new Date() });
      await takeManualHandling(id, "filing it by hand", ACTOR);
      await resumeAutomatic(id, "changed my mind", ACTOR);
      const row = await getCase(id);
      assert.equal(row.manualHandlingSince, null);
      assert.equal(row.submissionStatus, "failed", "sending it again is Retry's job");
      assert.ok((await auditOf(id)).some((a) => a.action === "resume_automatic"));
      await reconcileSubmissions();
      const jobs = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.dedupeKey, submitDedupeKey(id)));
      assert.equal(jobs.length, 0, "a resume never files as a side effect");
    });

    it("resumes automatic handling, audited", async () => {
      const id = await newCase();
      await takeManualHandling(id, "checking with NCMEC", ACTOR);
      await resumeAutomatic(id, "NCMEC is back", ACTOR);
      assert.equal((await getCase(id)).manualHandlingSince, null);
      assert.ok((await auditOf(id)).some((a) => a.action === "resume_automatic"));
    });
  });

  describe("a test send (A14)", () => {
    it("goes to the test host and never makes the case filed", async () => {
      const fake = fakeIspws();
      const id = await newCase();
      _setSubmissionConfigForTests(OFF);
      const step = await submitCase({ caseId: id, mode: "test" });
      assert.equal(step.kind, "done");
      assert.ok(fake.calls.every((c) => c.host === "exttest.example.test"));
      const row = await getCase(id);
      assert.equal(row.submissionStatus, "pending");
      assert.ok(row.testReportId && row.testSubmittedAt);
      assert.equal(row.reportId, null);
      assert.equal(row.evidenceRetentionUntil, null, "a test submission is not a filing");
    });

    it("never makes the case failed when it fails", async () => {
      fakeIspws({ submit: () => resp(4100) });
      const id = await newCase();
      const result = await ncmecSubmitHandler.run({ caseId: id, mode: "test" }, { attempts: 0, maxAttempts: 1 } as never);
      assert.equal(result.ok, false);
      assert.equal((await getCase(id)).submissionStatus, "pending");
      assert.equal((await getCase(id)).testSubmissionStartedAt, null, "NCMEC's refusal opened nothing: not left waiting on a portal check (7b.3)");
    });

    it("a success answer the client rejects still leaves the test send for a portal check (PR 1465 review)", async () => {
      for (const body of [
        '<?xml version="1.0"?><reportResponse><responseCode>0</responseCode></reportResponse>',
        '<?xml version="1.0"?><reportDoneResponse><responseCode>0</responseCode><reportId>4564654</reportId></reportDoneResponse>',
      ]) {
        fakeIspws({ submit: () => new Response(body, { status: 200, headers: { "content-type": "application/xml" } }) });
        const id = await newCase();
        await ncmecSubmitHandler.run({ caseId: id, mode: "test" }, { attempts: 0, maxAttempts: 1 } as never);
        assert.ok((await getCase(id)).testSubmissionStartedAt, "NCMEC said it succeeded: it may hold a draft");
      }
    });

    it("an unanswered /submit still leaves the test send for a portal check", async () => {
      fakeIspws({ submit: () => { throw Object.assign(new Error("connection reset"), { code: "ECONNRESET" }); } });
      const id = await newCase();
      await ncmecSubmitHandler.run({ caseId: id, mode: "test" }, { attempts: 0, maxAttempts: 1 } as never);
      assert.ok((await getCase(id)).testSubmissionStartedAt, "no verdict: NCMEC may hold a draft");
    });
  });

  describe("the reconciler", () => {
    it("queues a case with no live job only when filing is on, in production, in the published app", async () => {
      fakeIspws({}, DEV);
      const id = await newCase();
      await reconcileSubmissions();
      const jobs = () => db.select().from(asyncJobsTable).where(eq(asyncJobsTable.dedupeKey, submitDedupeKey(id)));
      assert.equal((await jobs()).length, 0, "not from the dev app");
      fakeIspws();
      _setSubmissionConfigForTests(OFF);
      await reconcileSubmissions();
      assert.equal((await jobs()).length, 0, "not while the switch is off");
      _setSubmissionConfigForTests(ON);
      await reconcileSubmissions();
      await reconcileSubmissions();
      const queued = await jobs();
      assert.equal(queued.length, 1, "one job, however often it runs");
      assert.equal((queued[0]!.payload as { mode: string }).mode, "production");
    });

    it("records a case whose production job failed without being recorded, and alerts it", async () => {
      fakeIspws({}, DEV);
      const id = await newCase({ lastError: "1000 Server error", lastErrorCode: 1000 });
      await db.insert(asyncJobsTable).values({ queue: "ncmec_submit", payload: { caseId: id, mode: "production" }, dedupeKey: submitDedupeKey(id), status: "failed", maxAttempts: 8, nextAttemptAt: new Date() });
      const out = await reconcileSubmissions();
      assert.ok(out.finalisedFailed >= 1);
      const row = await getCase(id);
      assert.equal(row.submissionStatus, "failed");
      assert.equal(row.lastErrorCode, 1000, "the observed code is kept");
      assert.ok((await alertJobs(id, row.failedAt!)).length > 0, "its alert scheduled");
    });

    it("schedules the alert of a failed case nobody was told about, once however often it runs", async () => {
      fakeIspws({}, DEV);
      const failedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
      const id = await newCase({ submissionStatus: "failed", failedAt, lastError: "refused" });
      await Promise.all([reconcileSubmissions(), reconcileSubmissions(), coverFailureAlert(id, failedAt, "refused")]);
      const jobs = await alertJobs(id, failedAt);
      const recipients = new Set(jobs.map((j) => (j.payload as { to: string }).to));
      assert.ok(jobs.length > 0);
      assert.equal(jobs.length, recipients.size, "one email per recipient, not one per pass (F3)");
      assert.equal((await getCase(id)).alertNotifiedAt, null);
    });
  });

  describe("a failure alert is marked sent only when it was (A0; F3)", () => {
    it("marks it sent once every recipient's email is delivered, resends one that failed, and alerts a later failure again", async () => {
      fakeIspws({}, DEV);
      const failedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
      const id = await newCase({ submissionStatus: "failed", failedAt, lastError: "refused" });
      assert.equal(await coverFailureAlert(id, failedAt, "refused"), "scheduled");
      assert.equal(await coverFailureAlert(id, failedAt, "refused"), "waiting", "still being delivered");
      const jobs = await alertJobs(id, failedAt);
      // One recipient's email fails for good; the rest are delivered.
      const [first, ...rest] = jobs;
      await db.update(asyncJobsTable).set({ status: "failed" }).where(eq(asyncJobsTable.id, first!.id));
      for (const j of rest) await db.update(asyncJobsTable).set({ status: "done" }).where(eq(asyncJobsTable.id, j.id));
      assert.equal(await coverFailureAlert(id, failedAt, "refused"), "scheduled", "the failed recipient's email is sent again");
      assert.equal((await getCase(id)).alertNotifiedAt, null);
      const again = (await alertJobs(id, failedAt)).filter((j) => j.status === "pending");
      assert.equal(again.length, 1);
      assert.equal((again[0]!.payload as { to: string }).to, (first!.payload as { to: string }).to);
      await db.update(asyncJobsTable).set({ status: "done" }).where(eq(asyncJobsTable.id, again[0]!.id));
      assert.equal(await coverFailureAlert(id, failedAt, "refused"), "alerted");
      assert.ok((await getCase(id)).alertNotifiedAt);
      // Failed again later: a new failure, its own alert.
      const later = new Date(failedAt.getTime() + 60_000);
      await db.update(ncmecReportsTable).set({ failedAt: later, alertNotifiedAt: null }).where(eq(ncmecReportsTable.id, id));
      assert.equal(await coverFailureAlert(id, later, "refused again"), "scheduled");
      assert.equal(await coverFailureAlert(id, failedAt, "refused"), "moved_on", "the old failure's pass does nothing");
    });
  });

  describe("a report NCMEC may already hold blocks a filing by hand (F1)", () => {
    const recordBlocked = async (id: number) => {
      _setSubmissionConfigForTests(OFF);
      await assert.rejects(recordFiling(id, { ncmecReportId: "555900", ncmecReportIdConfirm: "555900" }, ACTOR), /may already be filed/);
      await assert.rejects(takeManualHandling(id, "NCMEC is down", ACTOR), /may already be filed/);
    };

    it("after the last attempt loses /finish's answer", async () => {
      fakeIspws({ finish: () => Promise.reject(new TypeError("socket hang up")) });
      const id = await newCase();
      const result = await ncmecSubmitHandler.run({ caseId: id, mode: "production" }, { attempts: 7, maxAttempts: 8 } as never);
      assert.equal((result as { retryable?: boolean }).retryable, false);
      const row = await getCase(id);
      assert.equal(row.submissionStatus, "failed");
      assert.ok(row.reportId, "the report id stays");
      await recordBlocked(id);
      // Settling it: NCMEC had finished it, so it is recorded as filed, with retention.
      assert.equal(await finaliseFiled(id, row.reportId!, "confirmed"), true);
      const filed = await getCase(id);
      assert.equal(filed.submissionStatus, "submitted");
      assert.ok(filed.evidenceRetentionUntil);
    });

    it("after a lost /finish answer and then a retract NCMEC refuses", async () => {
      fakeIspws({ finish: () => Promise.reject(new TypeError("socket hang up")), retract: () => resp(2000) });
      const id = await newCase();
      await ncmecSubmitHandler.run({ caseId: id, mode: "production" }, { attempts: 0, maxAttempts: 8 } as never);
      await ncmecSubmitHandler.run({ caseId: id, mode: "production" }, { attempts: 1, maxAttempts: 8 } as never);
      const row = await getCase(id);
      assert.equal(row.submissionStatus, "failed");
      assert.ok(row.reportId);
      await recordBlocked(id);
    });

    it("after the reconciler records a dead job", async () => {
      fakeIspws({}, DEV);
      const id = await newCase({ submissionStatus: "in_progress", reportId: "777300", finishStartedAt: new Date() });
      await db.insert(asyncJobsTable).values({ queue: "ncmec_submit", payload: { caseId: id, mode: "production" }, dedupeKey: submitDedupeKey(id), status: "failed", maxAttempts: 8, nextAttemptAt: new Date() });
      await reconcileSubmissions();
      assert.equal((await getCase(id)).submissionStatus, "failed");
      await recordBlocked(id);
    });

    it("but not a case that failed before NCMEC gave it a report id", async () => {
      fakeIspws({ submit: () => resp(4100) });
      const id = await newCase();
      await ncmecSubmitHandler.run({ caseId: id, mode: "production" }, { attempts: 0, maxAttempts: 8 } as never);
      assert.equal((await getCase(id)).reportId, null);
      _setSubmissionConfigForTests(OFF);
      await recordFiling(id, { ncmecReportId: "555901", ncmecReportIdConfirm: "555901" }, ACTOR);
      assert.equal((await getCase(id)).submissionStatus, "filed_manually");
    });
  });

  describe("every failed attempt is recorded on its case (F2)", () => {
    it("an unreadable evidence file, and the daily re-alert then names the case while its job is queued", async () => {
      fakeIspws({}, PUBLISHED, async () => { throw Object.assign(new Error("storage down"), { code: "ECONNRESET" }); });
      const id = await newCase({ lastAlertedAt: null });
      const step = await submitCase({ caseId: id, mode: "production" });
      assert.equal(step.kind, "retry");
      const row = await getCase(id);
      assert.ok(row.lastError && row.lastAttemptFailedAt, "recorded on the case");
      await enqueueSubmission(id, "production");
      await recoverChildSafetyCases();
      assert.ok((await getCase(id)).lastAlertedAt, "re-alerted although its job is queued");
    });

    it("an error thrown mid-sequence", async () => {
      fakeIspws();
      _setSubmissionDepsForTests({ client: () => { throw new Error("client could not be built"); }, readEvidence: async () => ({ bytes: BYTES, contentType: "image/jpeg" }), env: PUBLISHED });
      const id = await newCase();
      const step = await submitCase({ caseId: id, mode: "production" });
      assert.equal(step.kind, "retry");
      assert.match((await getCase(id)).lastError ?? "", /client could not be built/);
    });
  });

  describe("one meaning of filed (A12)", () => {
    it("purges an automated filing past its date, and never a case not yet final", async () => {
      const filed = await newCase({ reportId: "777200", submissionStatus: "in_progress" });
      await finaliseFiled(filed, "777200", "finish");
      await db.update(ncmecReportsTable).set({ evidenceRetentionUntil: new Date(Date.now() - 86_400_000) }).where(eq(ncmecReportsTable.id, filed));
      const open = await newCase({ reportId: "777201", submissionStatus: "in_progress", evidenceRetentionUntil: new Date(Date.now() - 86_400_000) });
      const deleted: string[] = [];
      await purgeChildSafetyEvidence(async (uri) => { deleted.push(uri); });
      assert.ok(deleted.includes((await getCase(filed)).evidenceUri));
      assert.ok(!deleted.includes((await getCase(open)).evidenceUri));
    });

    it("refuses a 'submitted' case without a complete filing, in the database", async () => {
      const id = await newCase();
      await assert.rejects(
        db.update(ncmecReportsTable).set({ submissionStatus: "submitted" }).where(eq(ncmecReportsTable.id, id)),
        (e: unknown) => /submitted_is_filed/.test(String((e as { cause?: { message?: string } }).cause?.message ?? (e as Error).message)),
      );
    });
  });

  describe("the daily run's due work (round 2)", () => {
    it("counts an email retry waiting in recovery as due, by the queue's own claim rule", async () => {
      registerEmailHandler();
      const before = await countClaimableJobs(db, ["email"]);
      const [job] = await db.insert(asyncJobsTable).values({
        queue: "email", status: "recovering", recoveryProtocol: EMAIL_RECOVERY_PROTOCOL, maxAttempts: 5, nextAttemptAt: new Date(Date.now() - 60_000),
        payload: { to: "nobody@test.local", subject: "t", text: "t", ref: "ncmec-failure:test-recovering" },
      }).returning({ id: asyncJobsTable.id });
      try {
        assert.equal(await countClaimableJobs(db, ["email"]), before + 1);
        // Not yet due: not counted.
        await db.update(asyncJobsTable).set({ nextAttemptAt: new Date(Date.now() + 3_600_000) }).where(eq(asyncJobsTable.id, job!.id));
        assert.equal(await countClaimableJobs(db, ["email"]), before);
      } finally {
        await db.delete(asyncJobsTable).where(eq(asyncJobsTable.id, job!.id));
      }
    });
  });

  describe("the retry budget (G4)", () => {
    it("falls back to 8 attempts and a 24-hour fourth delay when the queue's config is absent", async () => {
      registerJobHandler("t_retry_defaults_7b", { run: async () => ({ ok: true }) }, {
        retryDefaults: { maxAttempts: 8, delaysMs: [1, 2, 3, 86_400_000] },
      });
      const cfg = await getRetryConfig("t_retry_defaults_7b");
      assert.equal(cfg.maxAttempts, 8);
      assert.equal(cfg.retryDelays[4], 86_400_000);
    });
  });


  // ─── 7b.2: the Safety screen's actions ──────────────────────────────────────

  const rowOf = async (id: number) => (await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, id)))[0]!;
  const liveJobsOf = (id: number) => db.select().from(asyncJobsTable).where(and(eq(asyncJobsTable.dedupeKey, submitDedupeKey(id)), sql`${asyncJobsTable.status} IN ('pending','recovering','processing')`));

  describe("each case's filing state in words (7b.2)", () => {
    it("names failed, queued, retrying, held and manual handling", async () => {
      fakeIspws();
      const failed = await newCase({ submissionStatus: "failed", failedAt: new Date(), lastError: "refused" });
      const queued = await newCase();
      await enqueueSubmission(queued, "production");
      const retrying = await newCase({ lastError: "1000", lastAttemptFailedAt: new Date() });
      await enqueueSubmission(retrying, "production");
      const held = await newCase({ submissionStatus: "failed", failedAt: new Date(), reportId: "777500" });
      const manual = await newCase({ manualHandlingSince: new Date() });
      const map = await caseAutomation(await Promise.all([failed, queued, retrying, held, manual].map(rowOf)));
      assert.equal(map.get(failed)!.state, "failed");
      assert.equal(map.get(queued)!.state, "in_flight");
      assert.equal(map.get(queued)!.liveJob, "queued");
      assert.equal(map.get(retrying)!.retrying, true);
      assert.equal(map.get(held)!.heldReportId, "777500");
      assert.equal(map.get(manual)!.state, "manual_handling");
    });

    it("shows a case a job holds as being sent, never as waiting on a person (round 1)", async () => {
      fakeIspws();
      // A production attempt past /submit (id persisted), and one waiting out a retry with that id.
      const sending = await newCase({ submissionStatus: "in_progress", reportId: "777510" });
      await enqueueSubmission(sending, "production");
      const backingOff = await newCase({ submissionStatus: "in_progress", reportId: "777511", lastError: "1000", lastAttemptFailedAt: new Date() });
      await enqueueSubmission(backingOff, "production");
      // A test send waiting on /submit.
      const testing = await newCase({ testSubmissionStartedAt: new Date() });
      await enqueueSubmission(testing, "test", undefined, { attemptId: randomUUID(), actorUserId: ACTOR.userId, actorLabel: ACTOR.label });
      // The same test send once its job has stopped.
      const stopped = await newCase({ testSubmissionStartedAt: new Date() });
      const map = await caseAutomation(await Promise.all([sending, backingOff, testing, stopped].map(rowOf)), { submissionEnabled: false, environment: "test" });
      for (const id of [sending, backingOff]) {
        assert.equal(map.get(id)!.state, "in_flight");
        assert.equal(map.get(id)!.heldReportId, null, "no settlement offered while its own attempt may finish it");
        assert.equal(map.get(id)!.liveJobMode, "production");
      }
      assert.equal(map.get(backingOff)!.retrying, true);
      assert.equal(map.get(testing)!.state, "in_flight");
      assert.equal(map.get(testing)!.liveJobMode, "test");
      assert.equal(map.get(testing)!.test.uncertain, false);
      assert.equal(map.get(stopped)!.state, "test_attempt_uncertain");
      assert.equal(map.get(stopped)!.test.uncertain, true);
    });
  });

  describe("a test send's outcome is on the screen, never in the production fields (round 2)", () => {
    it("names a completed, failed, refused, not-sent and purged send, and a newer send supersedes an older failure", async () => {
      const job = (id: number, status: "done" | "failed", extra: Partial<typeof asyncJobsTable.$inferInsert> = {}) =>
        db.insert(asyncJobsTable).values({ queue: "ncmec_submit", payload: { caseId: id, mode: "test" }, dedupeKey: submitDedupeKey(id), status, maxAttempts: 1, nextAttemptAt: new Date(), ...extra });
      const started = new Date(Date.now() - 60_000);
      const afterNumber = await newCase({ testSubmissionStartedAt: started, testReportId: "T-801" });
      await job(afterNumber, "failed", { lastError: "4100 the upload was refused" });
      const beforeNumber = await newCase({ testSubmissionStartedAt: started });
      await job(beforeNumber, "failed", { lastError: "4100 Validation failed" });
      const notSent = await newCase();
      await job(notSent, "done", { result: { skipped: "the reporting contact is not configured" } });
      const completed = await newCase({ testSubmissionStartedAt: started, testReportId: "T-802", testSubmittedAt: new Date() });
      await job(completed, "failed", { lastError: "an older failure" });
      await job(completed, "done", { result: { ncmecReportId: "T-802" } });
      const purged = await newCase({ testSubmissionStartedAt: started, testReportId: "T-803" });
      try {
        const ids = [afterNumber, beforeNumber, notSent, completed, purged];
        const map = await caseAutomation(await Promise.all(ids.map(rowOf)), { submissionEnabled: false, environment: "test" });
        assert.deepEqual(pick(map.get(afterNumber)!.test.lastSend), { outcome: "failed", reason: "4100 the upload was refused" });
        assert.deepEqual(pick(map.get(beforeNumber)!.test.lastSend), { outcome: "failed", reason: "4100 Validation failed" });
        assert.equal(map.get(beforeNumber)!.test.uncertain, true, "still asks for the portal check, now with NCMEC's reason beside it");
        assert.deepEqual(pick(map.get(notSent)!.test.lastSend), { outcome: "not_sent", reason: "the reporting contact is not configured" });
        assert.deepEqual(pick(map.get(completed)!.test.lastSend), { outcome: "completed", reason: null });
        assert.deepEqual(pick(map.get(purged)!.test.lastSend), { outcome: "not_completed", reason: null });
        for (const id of ids) {
          const row = await getCase(id);
          assert.equal(row.submissionStatus, "pending");
          assert.equal(row.lastError, null);
          assert.equal(row.attemptCount, 0);
          assert.equal(row.evidenceRetentionUntil, null);
        }
      } finally {
        for (const id of [afterNumber, beforeNumber, notSent, completed]) await db.delete(asyncJobsTable).where(eq(asyncJobsTable.dedupeKey, submitDedupeKey(id)));
      }
    });

    it("a test send NCMEC refuses leaves its reason on the job, and the case's production fields untouched", async () => {
      fakeIspws({ submit: () => resp(4100) });
      const id = await newCase();
      const result = await ncmecSubmitHandler.run({ caseId: id, mode: "test" }, { attempts: 0, maxAttempts: 1 } as never);
      assert.equal(result.ok, false);
      assert.match(String((result as { error?: unknown }).error ?? ""), /4100|refused|Validation/i);
      const row = await getCase(id);
      assert.equal(row.lastError, null);
      assert.equal(row.attemptCount, 0);
    });
  });

  function pick(t: { outcome: string; reason: string | null } | null) {
    return t ? { outcome: t.outcome, reason: t.reason } : null;
  }

  describe("the switches are read as one decision (round 1)", () => {
    it("reads both rows from one snapshot: a reader during a switch write sees the old pair, after it the new", async () => {
      _setSubmissionConfigForTests(); // the database's switches
      const keys = ["ncmec_submission_enabled", "ncmec_ispws_environment"];
      const saved = await db.select().from(adminConfigTable).where(inArray(adminConfigTable.key, keys));
      // A test database may lack a row (a missing row reads as off / test); make both exist.
      for (const key of keys) {
        await db.insert(adminConfigTable).values({ key, value: key === keys[0] ? "false" : "test", label: key, dataType: "string" }).onConflictDoNothing();
      }
      let release: () => void = () => {};
      let writer: Promise<unknown> = Promise.resolve();
      const set = (enabled: string, env: string) => db.transaction(async (tx) => {
        await tx.update(adminConfigTable).set({ value: enabled }).where(eq(adminConfigTable.key, keys[0]!));
        await tx.update(adminConfigTable).set({ value: env }).where(eq(adminConfigTable.key, keys[1]!));
      });
      try {
        await set("false", "production");
        const held = new Promise<void>((r) => { release = r; });
        let written!: () => void;
        const wrote = new Promise<void>((r) => { written = r; });
        writer = db.transaction(async (tx) => {
          await tx.update(adminConfigTable).set({ value: "true" }).where(eq(adminConfigTable.key, keys[0]!));
          await tx.update(adminConfigTable).set({ value: "test" }).where(eq(adminConfigTable.key, keys[1]!));
          written();
          await held;
        });
        await wrote;
        assert.deepEqual(await readSubmissionConfig(), { submissionEnabled: false, environment: "production" });
        release();
        await writer;
        assert.deepEqual(await readSubmissionConfig(), { submissionEnabled: true, environment: "test" });
      } finally {
        release();
        await writer.catch(() => {});
        await db.delete(adminConfigTable).where(inArray(adminConfigTable.key, keys.filter((k) => !saved.some((r) => r.key === k))));
        for (const r of saved) await db.update(adminConfigTable).set({ value: r.value }).where(eq(adminConfigTable.key, r.key));
      }
    });
  });

  describe("the Safety screen reads one moment (PR #1450's recorded gap, before the switch)", () => {
    it("a filing that completes between its reads is shown wholly before, then wholly after", async () => {
      fakeIspws();
      const id = await newCase({ submissionStatus: "in_progress", reportId: "777520" });
      await enqueueSubmission(id, "production");
      _pauseSafetyScreenForTests(async () => {
        // Another connection completes the filing after the case rows are read.
        assert.equal(await finaliseFiled(id, "777520", "finish"), true);
        await db.update(asyncJobsTable).set({ status: "done" }).where(eq(asyncJobsTable.dedupeKey, submitDedupeKey(id)));
      });
      try {
        const during = await safetyScreen(PUBLISHED);
        const c = during.cases.find((x) => x.id === id)!;
        assert.equal(c.filingStatus, "needs_filing");
        assert.equal(c.automation!.state, "in_flight", "its job is still live in the same moment");
        assert.equal(during.summary.needsFiling, during.cases.filter((x) => x.filingStatus === "needs_filing").length, "the count is the list's");
      } finally {
        _pauseSafetyScreenForTests(null);
      }
      const after = await safetyScreen(PUBLISHED);
      const c = after.cases.find((x) => x.id === id)!;
      assert.equal(c.filingStatus, "filed");
      assert.equal(c.automation!.state, "filed");
      assert.equal(c.automation!.liveJob, null);
      assert.equal(after.summary.needsFiling, after.cases.filter((x) => x.filingStatus === "needs_filing").length);
    });
  });

  describe("retry (7b.2)", () => {
    it("sends a failed case again with a fresh job and a reset budget, audited, and the reconciler leaves it alone", async () => {
      fakeIspws({}, DEV);
      const id = await newCase({ submissionStatus: "failed", failedAt: new Date(), lastError: "refused", attemptCount: 8, alertNotifiedAt: new Date() });
      await db.insert(asyncJobsTable).values({ queue: "ncmec_submit", payload: { caseId: id, mode: "production" }, dedupeKey: submitDedupeKey(id), status: "failed", maxAttempts: 8, nextAttemptAt: new Date() });
      const out = await retryCase(id, "NCMEC's outage is over now", ACTOR);
      assert.equal(out.enqueued, true);
      const row = await getCase(id);
      assert.equal(row.submissionStatus, "pending");
      assert.equal(row.attemptCount, 0);
      assert.equal(row.alertNotifiedAt, null);
      assert.ok((await auditOf(id)).some((a) => a.action === "retry"));
      await reconcileSubmissions();
      assert.equal((await getCase(id)).submissionStatus, "pending", "the old failed job does not fail it again");
      await assert.rejects(retryCase(id, "pressed it twice by mistake", ACTOR), /queued or being sent/, "a live job: nothing new, nothing reset");
    });

    it("is refused for a case NCMEC may already hold, and in manual handling", async () => {
      const held = await newCase({ submissionStatus: "failed", failedAt: new Date(), reportId: "777501" });
      await assert.rejects(retryCase(held, "send it once more please", ACTOR), /may already be filed/);
      const manual = await newCase({ submissionStatus: "failed", failedAt: new Date(), manualHandlingSince: new Date() });
      await assert.rejects(retryCase(manual, "send it once more please", ACTOR), /manual handling/);
    });
  });

  describe("send to NCMEC's test system (7b.2; July G8)", () => {
    it("queues a test send with two audit rows sharing an attempt, and never files the case", async () => {
      _setSubmissionConfigForTests(OFF);
      fakeIspws();
      const id = await newCase();
      const out = await sendToTest(id, "checking the whole sequence", ACTOR);
      assert.equal(out.enqueued, true);
      const [job] = await liveJobsOf(id);
      assert.equal((job!.payload as { mode: string }).mode, "test");
      await ncmecSubmitHandler.run(job!.payload, { attempts: 0, maxAttempts: 1 } as never);
      const rows = (await auditOf(id)).filter((a) => a.action.startsWith("send_to_test"));
      assert.deepEqual(rows.map((a) => a.action), ["send_to_test_started", "send_to_test_completed"]);
      assert.equal(rows[0]!.attemptId, rows[1]!.attemptId);
      const row = await getCase(id);
      assert.ok(row.testReportId && row.testSubmittedAt);
      assert.equal(row.submissionStatus, "pending");
    });

    it("is refused while the environment is production", async () => {
      _setSubmissionConfigForTests(ON);
      const id = await newCase();
      await assert.rejects(sendToTest(id, "checking the whole sequence", ACTOR), /production/);
    });
  });

  describe("settling a report NCMEC may already hold (7b.2; July G6, G7)", () => {
    it("records it filed when NCMEC says it is finished, from the confirmation", async () => {
      fakeIspws({ retract: () => resp(5102) });
      const id = await newCase({ submissionStatus: "failed", failedAt: new Date(), reportId: "777600" });
      assert.deepEqual(await resolveHeldReport(id, "777600", "settling the unfinished attempt", ACTOR), { outcome: "already_filed" });
      const row = await getCase(id);
      assert.equal(row.submissionStatus, "submitted");
      assert.equal(row.filingTimeBasis, "confirmed");
      assert.ok((await auditOf(id)).some((a) => a.action === "resolve_automated_id"));
    });

    it("clears it when NCMEC says nothing is filed under it, and the case can then be filed by hand", async () => {
      fakeIspws({ retract: () => resp(5001) });
      const id = await newCase({ submissionStatus: "failed", failedAt: new Date(), reportId: "777601" });
      assert.deepEqual(await resolveHeldReport(id, "777601", "settling the unfinished attempt", ACTOR), { outcome: "cleared" });
      assert.equal((await getCase(id)).reportId, null);
      _setSubmissionConfigForTests(OFF);
      await recordFiling(id, { ncmecReportId: "555700", ncmecReportIdConfirm: "555700" }, ACTOR);
    });

    it("does not clear it when NCMEC's success answer names another report", async () => {
      fakeIspws({ retract: () => resp(0, "<reportId>123456</reportId>") });
      const id = await newCase({ submissionStatus: "failed", failedAt: new Date(), reportId: "777602" });
      await assert.rejects(resolveHeldReport(id, "777602", "settling the unfinished attempt", ACTOR), (e: { status?: number }) => e.status === 409);
      assert.equal((await getCase(id)).reportId, "777602");
    });

    it("refuses an id the case no longer holds, and while a job holds the case", async () => {
      fakeIspws();
      const id = await newCase({ submissionStatus: "in_progress", reportId: "777602" });
      await assert.rejects(resolveHeldReport(id, "999999", "settling the unfinished attempt", ACTOR), /changed since you looked/);
      await enqueueSubmission(id, "production");
      await assert.rejects(resolveHeldReport(id, "777602", "settling the unfinished attempt", ACTOR), /filing job holds/);
    });

    it("records what NCMEC's portal shows when its service cannot answer", async () => {
      const filed = await newCase({ submissionStatus: "failed", failedAt: new Date(), reportId: "777603" });
      await resolveHeldReportByPortal(filed, "777603", "already_filed", "the portal lists it as finished", ACTOR);
      assert.equal((await getCase(filed)).submissionStatus, "submitted");
      const notFiled = await newCase({ submissionStatus: "failed", failedAt: new Date(), reportId: "777604" });
      await resolveHeldReportByPortal(notFiled, "777604", "not_filed", "the portal does not list it", ACTOR);
      assert.equal((await getCase(notFiled)).reportId, null);
    });

    it("settles a test send that did not report back", async () => {
      const startedAt = new Date();
      const found = await newCase({ testSubmissionStartedAt: startedAt });
      await resolveTestAttempt(found, "found", "T-123", startedAt.toISOString(), "the test portal lists it", ACTOR);
      assert.equal((await getCase(found)).testReportId, "T-123");
      assert.equal((await getCase(found)).testSubmittedAt, null, "a recovered number is not a completed test filing (round 3)");
      const missing = await newCase({ testSubmissionStartedAt: startedAt });
      await resolveTestAttempt(missing, "not_found", undefined, startedAt.toISOString(), "the test portal does not list it", ACTOR);
      assert.equal((await getCase(missing)).testSubmissionStartedAt, null);
      await assert.rejects(resolveTestAttempt(missing, "not_found", undefined, startedAt.toISOString(), "the test portal does not list it", ACTOR), /no unsettled test send/);
    });

    it("refuses to settle a test send while its job runs, or one other than the operator saw (round 1; G6)", async () => {
      const startedAt = new Date();
      const running = await newCase({ testSubmissionStartedAt: startedAt });
      await enqueueSubmission(running, "test", undefined, { attemptId: randomUUID(), actorUserId: ACTOR.userId, actorLabel: ACTOR.label });
      await assert.rejects(resolveTestAttempt(running, "found", "T-124", startedAt.toISOString(), "the test portal lists it", ACTOR), /filing job holds/);
      const row = await getCase(running);
      assert.equal(row.testReportId, null, "the running attempt's fields untouched");
      const stale = await newCase({ testSubmissionStartedAt: startedAt });
      await assert.rejects(resolveTestAttempt(stale, "not_found", undefined, new Date(startedAt.getTime() - 60_000).toISOString(), "the test portal does not list it", ACTOR), /different test send/);
      assert.ok((await getCase(stale)).testSubmissionStartedAt, "nothing changed");
    });

    it("records a filing from the portal with its determination, or not at all (round 1)", async () => {
      const id = await newCase({ submissionStatus: "failed", failedAt: new Date(), reportId: "777605" });
      // A reason the database cannot store fails the determination's own audit row.
      await assert.rejects(resolveHeldReportByPortal(id, "777605", "already_filed", "the portal lists it\u0000 as finished", ACTOR));
      const row = await getCase(id);
      assert.equal(row.submissionStatus, "failed", "no partial finalisation");
      assert.equal(row.reportId, "777605", "still held, so it can be settled again");
      await resolveHeldReportByPortal(id, "777605", "already_filed", "the portal lists it as finished", ACTOR);
      assert.equal((await getCase(id)).submissionStatus, "submitted");
      const actions = (await auditOf(id)).map((a) => a.action);
      assert.ok(actions.includes("submission_finished") && actions.includes("resolve_automated_id"));
    });
  });

  describe("not reportable, and back (round 3; A8)", () => {
    it("closes a waiting, failed or manually handled case with an audited reason, and reopening lands it in manual handling", async () => {
      const waiting = await newCase();
      const failed = await newCase({ submissionStatus: "failed", failedAt: new Date() });
      const manual = await newCase({ manualHandlingSince: new Date() });
      for (const id of [waiting, failed, manual]) {
        await markNotReportable(id, "a test upload from the dev account, not a real case", ACTOR);
        const row = await getCase(id);
        assert.equal(row.submissionStatus, "not_reportable");
        assert.equal(row.manualHandlingSince, null);
        assert.equal(row.evidenceDeletedAt, null, "evidence untouched");
        assert.ok((await auditOf(id)).some((a) => a.action === "mark_not_reportable" && a.reason?.startsWith("a test upload")));
      }
      // Excluded from the reconciler and the re-alert, like any not-reportable case.
      assert.equal((await caseAutomation([await rowOf(waiting)], { submissionEnabled: true, environment: "production" })).get(waiting)!.state, "not_reportable");
      await reopenCase(waiting, "marked by mistake, it is a real case", ACTOR);
      const back = await getCase(waiting);
      assert.equal(back.submissionStatus, "pending");
      assert.ok(back.manualHandlingSince, "a mistaken reopen cannot file by itself");
      assert.ok((await auditOf(waiting)).some((a) => a.action === "reopen"));
      await assert.rejects(reopenCase(waiting, "reopening again for no reason", ACTOR), /Only a case recorded as not reportable/);
    });

    it("is refused on a filed case and while automation could still change it", async () => {
      fakeIspws();
      _setSubmissionConfigForTests(OFF);
      const filed = await newCase();
      await recordFiling(filed, { ncmecReportId: "555900", ncmecReportIdConfirm: "555900" }, ACTOR);
      await assert.rejects(markNotReportable(filed, "not a real case after all", ACTOR), /already filed/);
      const live = await newCase();
      await enqueueSubmission(live, "production");
      await assert.rejects(markNotReportable(live, "not a real case after all", ACTOR), /queued or being sent/);
      const held = await newCase({ submissionStatus: "failed", failedAt: new Date(), reportId: "777700" });
      await assert.rejects(markNotReportable(held, "not a real case after all", ACTOR), /NCMEC holds report/);
      const uncertain = await newCase({ testSubmissionStartedAt: new Date() });
      await assert.rejects(markNotReportable(uncertain, "not a real case after all", ACTOR), /did not report back/);
      await assert.rejects(markNotReportable(await newCase(), "short", ACTOR), /in a sentence/);
      for (const id of [live, held, uncertain]) assert.notEqual((await getCase(id)).submissionStatus, "not_reportable");
    });
  });

  describe("the filing switches (7b.2; A8, A17, July G9)", () => {
    it("refuses real filing outside the published app and before a test filing is acknowledged, naming each reason", async () => {
      await assert.rejects(
        setFilingSwitches({ submissionEnabled: true, environment: "production" }, "switching on real filing", ACTOR, DEV),
        (e: unknown) => e instanceof SafetyCaseError && e.status === 409 && /published app/.test(e.message),
      );
      const panel = await filingPanel(DEV);
      assert.equal(panel.publishedApp, false);
      assert.ok(panel.productionBlockers.length >= 1);
    });

    it("records an acknowledgement of the test filing, and the panel shows it", async () => {
      await acknowledgeTestFiling("T-7b2-ack", "saw it filed end to end in the test system", ACTOR);
      const panel = await filingPanel(PUBLISHED);
      assert.equal(panel.testAcknowledged?.testReportId, "T-7b2-ack");
    });

    it("writes the switches with an audit row, and counts only production filings in flight", async () => {
      _setSubmissionConfigForTests(); // the database's switches, which this test writes
      const before = await filingPanel();
      const id = await newCase();
      await db.insert(asyncJobsTable).values({ queue: "ncmec_submit", payload: { caseId: id, mode: "test" }, dedupeKey: submitDedupeKey(id), status: "processing", maxAttempts: 1, nextAttemptAt: new Date() });
      try {
        const { panel } = await setFilingSwitches({ submissionEnabled: false, environment: "test" }, "keeping automatic filing off", ACTOR);
        assert.equal(panel.submissionEnabled, false);
        assert.equal(panel.inFlight, before.inFlight, "a test send is not a filing that may complete");
        const [row] = await db.select().from(ncmecSafetyAuditLogTable).where(eq(ncmecSafetyAuditLogTable.action, "config_write")).orderBy(sql`id DESC`).limit(1);
        assert.equal(row!.reason, "keeping automatic filing off");
      } finally {
        await db.delete(asyncJobsTable).where(eq(asyncJobsTable.dedupeKey, submitDedupeKey(id)));
      }
    });
  });
  });
});
