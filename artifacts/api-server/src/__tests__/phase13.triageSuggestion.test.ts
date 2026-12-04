/**
 * The AI's triage suggestion (launch Phase 13, increment 3; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, *Testing Plan*, triage suggestion):
 *  - a duplicate check's result asks for a suggestion of that wording, and the
 *    job stores the model's verdict and reason;
 *  - a wording edit while a suggestion is running discards the stale result;
 *  - a review that leaves triage first gets no suggestion installed;
 *  - the same wording and evidence is not asked about twice, nor again when a
 *    stopped run resumes after storing its answer;
 *  - an answer that is not a verdict with a reason is not stored;
 *  - a pause is the queue's to defer: the handler never swallows it;
 *  - while paid AI is paused, a pending suggestion stays pending and says why;
 *  - the queue's cost kind is "triage_suggestion";
 *  - the agreement count compares David's triage decision with the suggestion;
 *  - no route acts on it: routes only read it for display;
 *  - the AI Settings page shows its parameters as the call sends them;
 *  - the open-report counts behind the dashboard's two report rows and the
 *    Reports menu split urgent from the rest and leave closed ones out.
 */
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { db } from "@workspace/db";
import { adminActionsTable, asyncJobsTable, contentReportsTable, pendingReviewsTable, usersTable } from "@workspace/db/schema";
import { eq, inArray, like } from "drizzle-orm";

import {
  TRIAGE_SUGGESTION_QUEUE,
  __setTriageSuggestionAskerForTest,
  parseSuggestion,
  requestSuggestionFor,
  runTriageSuggestion,
  duplicateDisagreement,
  getTriageSuggestionSystem,
  suggestionAgreement,
  suggestionInput,
  triageSuggestionJobHandler,
  triageSuggestionView,
} from "../lib/triageSuggestion.js";
import { editTriageWording } from "../lib/reviewWording.js";
import { AiPausedError } from "../lib/costLedger/pause.js";
import { QUEUE_COST_KIND } from "../lib/costLedger/context.js";
import { openReportCounts } from "../lib/reports/counts.js";
import { __setUtilityLLMClientForTest } from "../lib/utilityLLM.js";
import { aiSettingsView } from "../lib/aiSettingsView.js";

const PREFIX = "ttriage-";
let adminId = "";
const reviewIds: number[] = [];

async function review(text: string, over: Partial<typeof pendingReviewsTable.$inferInsert> = {}): Promise<number> {
  const [r] = await db.insert(pendingReviewsTable).values({
    submittedText: text, status: "pending", workflowStage: "triage", duplicateOutcome: "distinct", ...over,
  }).returning({ id: pendingReviewsTable.id });
  reviewIds.push(r!.id);
  return r!.id;
}
const row = async (id: number) => (await db.select().from(pendingReviewsTable).where(eq(pendingReviewsTable.id, id)))[0]!;
const jobsFor = async (id: number) => (await db.select({ payload: asyncJobsTable.payload }).from(asyncJobsTable).where(eq(asyncJobsTable.queue, TRIAGE_SUGGESTION_QUEUE)))
  .filter((j) => (j.payload as { reviewId?: number }).reviewId === id).length;

before(async () => {
  adminId = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id: adminId, email: `${adminId}@test.local`, isAdmin: true });
});
beforeEach(() => { __setTriageSuggestionAskerForTest(async () => ({ raw: JSON.stringify({ verdict: "lame", reason: "A boast, but a flat one." }), model: "test-model" })); });
after(async () => {
  __setTriageSuggestionAskerForTest(null);
  if (reviewIds.length) {
    await db.delete(adminActionsTable).where(inArray(adminActionsTable.reviewId, reviewIds));
    await db.delete(pendingReviewsTable).where(inArray(pendingReviewsTable.id, reviewIds));
  }
  await db.delete(asyncJobsTable).where(eq(asyncJobsTable.queue, TRIAGE_SUGGESTION_QUEUE));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
});

describe("the triage suggestion", () => {
  it("is asked for the wording as it stands, once, and stores the verdict and reason", async () => {
    const id = await review(`{NAME} out-stares the sun ${randomUUID()}.`);
    await requestSuggestionFor(id);
    const asked = await row(id);
    assert.equal(asked.aiSuggestionStatus, "pending");
    assert.equal(asked.aiSuggestionInput, suggestionInput(asked));
    await requestSuggestionFor(id);
    assert.equal(await jobsFor(id), 1, "the same wording and evidence is asked about once");

    assert.equal(await runTriageSuggestion({ reviewId: id, input: asked.aiSuggestionInput! }), "stored");
    const done = await row(id);
    assert.equal(done.aiSuggestionStatus, "ok");
    assert.equal(done.aiSuggestion, "lame");
    assert.equal(done.aiSuggestionReason, "A boast, but a flat one.");
    assert.equal(done.status, "pending");
    assert.equal(done.workflowStage, "triage", "a suggestion never changes the review's state");
    const view = await triageSuggestionView(done, false);
    assert.equal(view.status, "ok");
    assert.equal(view.suggestion, "lame");
  });

  it("does not ask again when resumed after its answer was stored", async () => {
    const id = await review(`{NAME} resumes politely ${randomUUID()}.`);
    await requestSuggestionFor(id);
    const input = (await row(id)).aiSuggestionInput!;
    let asked = 0;
    __setTriageSuggestionAskerForTest(async () => { asked += 1; return { raw: JSON.stringify({ verdict: "accept", reason: "Big and specific." }), model: "test-model" }; });
    assert.equal(await runTriageSuggestion({ reviewId: id, input }), "stored");
    assert.equal(await runTriageSuggestion({ reviewId: id, input }), "stored", "a resumed run finds the stored answer");
    assert.equal(asked, 1, "the paid call is not repeated");
  });

  it("discards a result whose wording was edited while it ran", async () => {
    const id = await review(`{NAME} folds time ${randomUUID()}.`);
    await requestSuggestionFor(id);
    const stale = (await row(id)).aiSuggestionInput!;
    await editTriageWording(id, `{NAME} folds time twice ${randomUUID()}.`, adminId, async () => ({ outcome: "distinct", confidence: 0 }) as never);
    const edited = await row(id);
    assert.notEqual(edited.aiSuggestionInput, stale, "the edit asked for a suggestion of the new wording");
    assert.equal(edited.aiSuggestionStatus, "pending");
    assert.equal(await runTriageSuggestion({ reviewId: id, input: stale }), "superseded");
    const after = await row(id);
    assert.equal(after.aiSuggestion, null, "the stale result is not installed");
    assert.equal(after.aiSuggestionInput, edited.aiSuggestionInput);
  });

  it("installs nothing on a review that left triage first", async () => {
    const id = await review(`{NAME} hums thunder ${randomUUID()}.`);
    await requestSuggestionFor(id);
    const input = (await row(id)).aiSuggestionInput!;
    await db.update(pendingReviewsTable).set({ workflowStage: "reading" }).where(eq(pendingReviewsTable.id, id));
    assert.equal(await runTriageSuggestion({ reviewId: id, input }), "superseded");
    assert.equal((await row(id)).aiSuggestion, null);
  });

  it("stores nothing for an answer that is not a verdict with a reason", async () => {
    assert.equal(parseSuggestion(JSON.stringify({ verdict: "approve", reason: "x" })), null);
    assert.equal(parseSuggestion(JSON.stringify({ verdict: "spam", reason: "" })), null);
    assert.equal(parseSuggestion("not json"), null);
    const id = await review(`{NAME} runs on ${randomUUID()}.`);
    await requestSuggestionFor(id);
    __setTriageSuggestionAskerForTest(async () => ({ raw: "{}", model: "test-model" }));
    const result = await triageSuggestionJobHandler.run({ reviewId: id, input: (await row(id)).aiSuggestionInput }, {} as never);
    assert.equal(result.ok, false);
    assert.equal((await row(id)).aiSuggestion, null);
  });

  it("leaves a pause to the queue, and reads as waiting for it", async () => {
    const id = await review(`{NAME} waits out the pause ${randomUUID()}.`);
    await requestSuggestionFor(id);
    __setTriageSuggestionAskerForTest(async () => { throw new AiPausedError("admin" as never); });
    await assert.rejects(triageSuggestionJobHandler.run({ reviewId: id, input: (await row(id)).aiSuggestionInput }, {} as never), AiPausedError);
    const view = await triageSuggestionView(await row(id), true);
    assert.equal(view.status, "pending", "still pending, so the screen keeps watching it until paid AI resumes");
    assert.match(view.note ?? "", /paused/i);
    assert.equal(QUEUE_COST_KIND[TRIAGE_SUGGESTION_QUEUE], "triage_suggestion");
  });

  it("never contradicts the duplicate check silently (#1593)", async () => {
    // Review #6900's shape: the check found no duplicate, the model said "duplicate"
    // with a reason that did not mention the check.
    const id = await review(`Mistakes learn from {NAME} ${randomUUID()}.`, { duplicateOutcome: "distinct" });
    await requestSuggestionFor(id);
    let sent = "";
    __setTriageSuggestionAskerForTest(async (_system, user) => { sent = user; return { raw: JSON.stringify({ verdict: "duplicate", reason: "It repeats the existing joke that {NAME} is flawless." }), model: "test-model" }; });
    assert.equal(await runTriageSuggestion({ reviewId: id, input: (await row(id)).aiSuggestionInput! }), "stored");
    assert.match(sent, /Duplicate check: not a duplicate/, "the check's verdict is an input");
    const view = await triageSuggestionView(await row(id), false, "distinct");
    assert.equal(view.suggestion, "duplicate");
    assert.equal(view.differsFromDuplicateCheck, "distinct", "the view names the check it disagrees with");
    // Agreement, and a check with no verdict, flag nothing.
    assert.equal((await triageSuggestionView(await row(id), false, "duplicate")).differsFromDuplicateCheck, null);
    assert.equal((await triageSuggestionView(await row(id), false, "not_checked")).differsFromDuplicateCheck, null);
    assert.equal((await triageSuggestionView(await row(id), false, "unavailable")).differsFromDuplicateCheck, null);
  });

  it("counts every verdict against the check's, both ways", () => {
    for (const v of ["accept", "spam", "offensive", "lame"] as const) {
      assert.equal(duplicateDisagreement(v, "distinct"), null, `${v} agrees with "not a duplicate"`);
      assert.equal(duplicateDisagreement(v, "duplicate"), "duplicate", `${v} disagrees with "a duplicate"`);
    }
    assert.equal(duplicateDisagreement("duplicate", "distinct"), "distinct");
    assert.equal(duplicateDisagreement("duplicate", "duplicate"), null);
    assert.equal(duplicateDisagreement(null, "distinct"), null);
  });

  it("tells the model what to do with either verdict, and to say when it disagrees", async () => {
    const system = await getTriageSuggestionSystem();
    assert.match(system, /If the check says it is a duplicate/);
    assert.match(system, /If the check says it is not a duplicate, do not say "duplicate"/);
    assert.match(system, /disagrees with the check, your reason must open by saying so/);
  });

  it("reads a review from before suggestions as having none", async () => {
    const view = await triageSuggestionView({ aiSuggestion: null, aiSuggestionReason: null, aiSuggestionModel: null, aiSuggestionStatus: null, aiSuggestionNote: null, aiSuggestedAt: null }, false);
    assert.equal(view.status, "none");
  });
});

describe("the suggestion's agreement with David", () => {
  it("counts triage decisions that matched the suggestion", async () => {
    const before = await suggestionAgreement();
    const ok = { aiSuggestionStatus: "ok" as const };
    const accepted = await review(`{NAME} accepted ${randomUUID()}.`, { ...ok, aiSuggestion: "accept", workflowStage: "reading" });
    await db.insert(adminActionsTable).values({ reviewId: accepted, actorId: adminId, action: "provisional_approval" });
    await review(`{NAME} rejected as suggested ${randomUUID()}.`, { ...ok, aiSuggestion: "spam", status: "rejected", workflowStage: "rejected", reason: "spam" });
    await review(`{NAME} rejected otherwise ${randomUUID()}.`, { ...ok, aiSuggestion: "accept", status: "rejected", workflowStage: "rejected", reason: "lame" });
    await review(`{NAME} still waiting ${randomUUID()}.`, { ...ok, aiSuggestion: "lame" });
    const after = await suggestionAgreement();
    assert.equal(after.decided - before.decided, 3);
    assert.equal(after.matched - before.matched, 2);
  });
});

describe("no route acts on the suggestion", () => {
  it("routes only read it for display", () => {
    const dir = join(import.meta.dirname, "..", "routes");
    // Reading it for display: the detail view's field and the agreement count.
    const READS = new Set(["triageSuggestionView", "suggestionAgreement", "triageSuggestion"]);
    const uses: string[] = [];
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts"))) {
      // The review's suggestion by its table, its SQL columns and its module's
      // names; comments carry an unrelated commentsTable.aiSuggestion.
      const text = readFileSync(join(dir, f), "utf8");
      for (const m of text.matchAll(/\b(pendingReviewsTable\.aiSuggestion\w*|ai_suggestion\w*|\w*[Tt]riageSuggestion\w*|requestSuggestionFor|runTriageSuggestion|suggestionAgreement)\b/g)) {
        if (!READS.has(m[1]!)) uses.push(`${f}: ${m[1]}`);
      }
    }
    assert.deepEqual(uses, [], "a route names the suggestion other than to show it");
  });
});

describe("open reports, urgent and otherwise", () => {
  const ids: number[] = [];
  after(async () => { if (ids.length) await db.delete(contentReportsTable).where(inArray(contentReportsTable.id, ids)); });

  it("counts a minor or an intimate picture as urgent, the rest as other, and leaves closed ones out", async () => {
    const before = await openReportCounts();
    const add = async (category: "minor" | "about_me" | "spam", intimate: boolean, status: "open" | "closed" = "open") => {
      const [r] = await db.insert(contentReportsTable).values({
        targetKind: "fact", targetKey: `ttriage-${randomUUID()}`, category, intimate, intake: category === "spam" ? "member" : "legal", status,
      }).returning({ id: contentReportsTable.id });
      ids.push(r!.id);
    };
    await add("minor", false);
    await add("about_me", true);
    await add("about_me", false);
    await add("spam", false);
    await add("spam", false, "closed");
    const after = await openReportCounts();
    assert.equal(after.urgent.count - before.urgent.count, 2);
    assert.equal(after.other.count - before.other.count, 2);
    assert.ok(after.urgent.oldest && after.other.oldest);
  });
});

describe("the AI Settings row", () => {
  after(() => { __setUtilityLLMClientForTest(null); __setTriageSuggestionAskerForTest(null); });

  it("shows the parameters the triage call actually sends", async () => {
    const id = await review(`{NAME} is shown as sent ${randomUUID()}.`);
    await requestSuggestionFor(id);
    let sent: Record<string, unknown> | null = null;
    __setTriageSuggestionAskerForTest(null);
    __setUtilityLLMClientForTest({
      chat: { completions: { create: async (body: Record<string, unknown>) => {
        sent = body;
        return { model: String(body.model), choices: [{ message: { content: JSON.stringify({ verdict: "accept", reason: "Specific." }) } }] };
      } } },
    } as never);
    assert.equal(await runTriageSuggestion({ reviewId: id, input: (await row(id)).aiSuggestionInput! }), "stored");
    assert.ok(sent, "the call was made");
    const req = sent as Record<string, unknown>;
    const shown = (await aiSettingsView()).steps.find((s) => s.step.startsWith("Triage suggestion"))!;
    const value = (name: string) => shown.parameters.find((p) => p.name === name)?.value;
    const asShown = (v: unknown) => (v === undefined ? "not sent" : String(v));
    assert.equal(shown.model, req.model);
    assert.equal(value("Reasoning effort"), asShown(req.reasoning_effort));
    assert.equal(value("Token limit"), asShown(req.max_completion_tokens ?? req.max_tokens));
    assert.equal(value("Temperature"), asShown(req.temperature));
  });
});
