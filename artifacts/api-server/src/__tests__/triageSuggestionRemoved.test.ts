/**
 * What stays after the AI's triage suggestion went (plan
 * docs/plans/PLAN_REMOVE_TRIAGE_SUGGESTION.md, Issue #1607; David, Q2: 1): a
 * leftover prompt row is never shown or writable, and past costs still read
 * under their kind. The open-report counts behind the dashboard's report rows
 * (launch Phase 13, increment 3) are here too.
 */
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { db } from "@workspace/db";
import { contentReportsTable } from "@workspace/db/schema";
import { inArray } from "drizzle-orm";

import { COST_KINDS, QUEUE_COST_KIND } from "../lib/costLedger/context.js";
import { openReportCounts } from "../lib/reports/counts.js";
import { aiSettingsView } from "../lib/aiSettingsView.js";
import { isCodeOwnedAiConfigKey, isCodeOwnedPromptKey } from "../lib/codeOwnedPrompts.js";

const PREFIX = "tnosugg-";

describe("nothing serves the suggestion", () => {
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
