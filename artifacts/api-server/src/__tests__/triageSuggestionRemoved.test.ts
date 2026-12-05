/**
 * The AI's triage suggestion is removed (plan
 * docs/plans/PLAN_REMOVE_TRIAGE_SUGGESTION.md, Issue #1607; David, Q2: 1):
 *  - a duplicate result and a wording edit at triage queue no suggestion job,
 *    and still store the duplicate verdict as before;
 *  - no route names the suggestion, and the agreement endpoint is gone;
 *  - the AI Settings page shows no suggestion row and its prompt is not
 *    catalogued;
 *  - the cost kind stays for past records, and no queue maps to it.
 * The open-report counts behind the dashboard's report rows (launch Phase 13,
 * increment 3, which stay) moved here from the suggestion's own test file.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { db } from "@workspace/db";
import { asyncJobsTable, contentReportsTable, pendingReviewsTable, usersTable } from "@workspace/db/schema";
import { eq, inArray, like, sql } from "drizzle-orm";

import { checkReviewDuplicate } from "../lib/duplicateVerdict.js";
import { editTriageWording } from "../lib/reviewWording.js";
import { COST_KINDS, QUEUE_COST_KIND } from "../lib/costLedger/context.js";
import { openReportCounts } from "../lib/reports/counts.js";
import { aiSettingsView } from "../lib/aiSettingsView.js";
import { isCodeOwnedAiConfigKey, isCodeOwnedPromptKey } from "../lib/codeOwnedPrompts.js";

const PREFIX = "tnosugg-";
let adminId = "";
const reviewIds: number[] = [];

async function review(text: string): Promise<number> {
  const [r] = await db.insert(pendingReviewsTable).values({
    submittedText: text, status: "pending", workflowStage: "triage",
  }).returning({ id: pendingReviewsTable.id });
  reviewIds.push(r!.id);
  return r!.id;
}
const suggestionJobs = async () =>
  Number((await db.select({ n: sql<number>`count(*)` }).from(asyncJobsTable).where(eq(asyncJobsTable.queue, "triage_suggestion")))[0]!.n);

before(async () => {
  adminId = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id: adminId, email: `${adminId}@test.local`, isAdmin: true });
});
after(async () => {
  if (reviewIds.length) await db.delete(pendingReviewsTable).where(inArray(pendingReviewsTable.id, reviewIds));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
});

describe("no triage suggestion is requested", () => {
  it("a duplicate result stores its verdict and queues no suggestion", async () => {
    const jobsBefore = await suggestionJobs();
    const id = await review(`{NAME} outruns the echo ${randomUUID()}.`);
    const row = await checkReviewDuplicate(id, async () => ({ outcome: "distinct", confidence: 12 }));
    assert.equal(row?.duplicateOutcome, "distinct", "the duplicate verdict is still stored");
    assert.equal(await suggestionJobs(), jobsBefore, "no suggestion job was queued");
  });

  it("a wording edit at triage stores the new verdict and queues no suggestion", async () => {
    const jobsBefore = await suggestionJobs();
    const id = await review(`{NAME} folds maps ${randomUUID()}.`);
    const edited = await editTriageWording(id, `{NAME} folds maps twice ${randomUUID()}.`, adminId, async () => ({ outcome: "distinct", confidence: 0 }));
    assert.equal(edited.duplicateOutcome, "distinct");
    assert.equal(await suggestionJobs(), jobsBefore, "no suggestion job was queued");
  });

  it("the review table holds no suggestion field", async () => {
    const cols = (await db.execute<{ column_name: string }>(sql`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'pending_reviews'
        AND (column_name LIKE 'ai_suggest%')`)).rows;
    assert.deepEqual(cols, []);
  });
});

describe("nothing serves the suggestion", () => {
  it("no route names it, and the agreement endpoint is gone", () => {
    const dir = join(import.meta.dirname, "..", "routes");
    const uses: string[] = [];
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts"))) {
      const text = readFileSync(join(dir, f), "utf8");
      // Comments keep their own commentsTable.aiSuggestion; this looks only
      // for the review's suggestion and its module.
      for (const m of text.matchAll(/\b(pendingReviewsTable\.aiSuggestion\w*|\w*[Tt]riageSuggestion\w*|suggestion-agreement|suggestionAgreement)\b/g)) {
        uses.push(`${f}: ${m[1]}`);
      }
    }
    assert.deepEqual(uses, []);
  });

  it("the AI Settings page shows no suggestion row, and its retired prompt key stays hidden", async () => {
    const view = await aiSettingsView();
    assert.equal(view.steps.find((s) => /triage suggestion/i.test(s.step)), undefined);
    assert.equal(isCodeOwnedPromptKey("triage_suggestion_system"), false, "no longer a catalogued prompt");
    assert.equal(isCodeOwnedAiConfigKey("triage_suggestion_system"), true, "a leftover row is never shown or writable");
  });

  it("keeps the cost kind for past records, with no queue mapped to it", () => {
    assert.ok((COST_KINDS as readonly string[]).includes("triage_suggestion"), "past records still read under their kind");
    assert.equal("triage_suggestion" in QUEUE_COST_KIND, false);
  });
});

describe("open reports, urgent and otherwise", () => {
  const ids: number[] = [];
  after(async () => { if (ids.length) await db.delete(contentReportsTable).where(inArray(contentReportsTable.id, ids)); });

  it("counts a minor or an intimate picture as urgent, the rest as other, and leaves closed ones out", async () => {
    const before = await openReportCounts();
    const add = async (category: "minor" | "about_me" | "spam", intimate: boolean, status: "open" | "closed" = "open") => {
      const [r] = await db.insert(contentReportsTable).values({
        targetKind: "fact", targetKey: `${PREFIX}${randomUUID()}`, category, intimate, intake: category === "spam" ? "member" : "legal", status,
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
