/**
 * Every admin mutation of a fact, a review or a member writes the admin-action
 * record (plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md 1I: "every mutation
 * this plan introduces writes to it as it is built"; PLAN_ADMIN_USERS_SUPPORT.md:
 * "every admin change to a member is recorded durably, in the change's own
 * transaction"). This reads the route files and finds every admin
 * POST/PUT/PATCH/DELETE on a fact, a review, a gag or a member; each handler
 * either calls recordAdminAction(s) or recordMemberAction, or is named below
 * with the reason it records nothing here. A new route fails here until it
 * does one or the other.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROUTES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../routes");
const FILES = [
  "reviews.ts", "admin.ts", "gags.ts", "adminReferenceResearch.ts",
  "accountDeletion.ts", "accountSuspension.ts", "adminCredits.ts", "adminMemberBilling.ts", "adminMemberSupport.ts", "ageCorrection.ts", "handles.ts", "adminSomeoneElse.ts",
];
const IN_SCOPE = /^\/admin\/(reviews|facts|references|users)\b/;
const RECORDS = /record(AdminActions?|MemberAction)\(/;

/** Route → why it writes no record. */
const EXEMPT: Record<string, string> = {
  "POST /admin/reviews/:id/approve-for-production": "delegates to approveForProduction, which records in its transaction",
  "POST /admin/reviews/:id/approve": "the same approveForProduction, under its old name",
  "POST /admin/reviews/publish-batch": "runs approveForProduction once per fact, which records in its transaction",
  "PATCH /admin/reviews/:id": "a draft autosave of the review's note and reason; the decision that uses them records",
  "POST /admin/facts/:factId/gags/cast": "reads who is in a draft's scene and stores nothing",
  "POST /admin/facts/backfill-embeddings": "a system maintenance run over every fact, not an action on one",
  "POST /admin/facts/bulk/estimate": "works out what a bulk run would do and cost, and changes nothing",
  "POST /admin/facts/bulk": "each fact's job records its own action when it runs (lib/factBulk.ts)",
  "POST /admin/references/research": "researches text it is given and changes no fact",
  "PUT /admin/facts/:id/hashtags": "saveFactHashtags records in its transaction (lib/factSheet.ts)",
  "PUT /admin/facts/:id/humor-note": "saveFactHumorNote records in its transaction (lib/factSheet.ts)",
  "POST /admin/facts/:factId/gag-ideas": "enqueueFactSheetVisualConcepts records in its transaction, with the claim and the job (lib/visualConceptJobs.ts)",
  "POST /admin/facts/:id/publish": "publishFactChanges records in its transaction (lib/factLifecycle.ts)",
  "POST /admin/facts/:id/discard": "discardFactChanges records in its transaction (lib/factLifecycle.ts)",
  "POST /admin/facts/:id/deactivate": "deactivateFact records in its transaction (lib/factLifecycle.ts)",
  "POST /admin/facts/:id/reactivate": "reactivateFact records in its transaction (lib/factLifecycle.ts)",
  "DELETE /admin/facts/:id": "deleteFact records in its transaction, before the row goes (lib/factLifecycle.ts)",
  "POST /admin/facts/:factId/gags/:gagId/approve": "approveGagRender records in its transaction (lib/gags/gagStore.ts; PLAN_RENDER_HISTORY.md D8)",
  "POST /admin/facts/:factId/gags/:gagId/renders/:attemptId/delete": "deleteGagRender records in its transaction (lib/gags/gagStore.ts; PLAN_RENDER_HISTORY.md D6)",
  // Members (PLAN_ADMIN_USERS_SUPPORT.md, "History recording"): a domain
  // history that names the operation, the actor, the time and the change is
  // the record (lib/memberAudit.ts), or the domain function records in its
  // transaction.
  "DELETE /admin/users/:id": "adminPurgeNow records the purge, with its actor, in its transaction (lib/accountDeletion.ts)",
  "POST /admin/users/:id/deletion/purge-now": "adminPurgeNow records the purge, with its actor, in its transaction (lib/accountDeletion.ts)",
  "POST /admin/users/:id/deletion/cancel": "cancelAccountDeletion records with its audit actor, in its transaction (lib/accountDeletion.ts)",
  "POST /admin/users/:id/suspend": "suspendAccount records in its transaction (lib/accountSuspension.ts)",
  "POST /admin/users/:id/unsuspend": "unsuspendAccount records in its transaction (lib/accountSuspension.ts)",
  "POST /admin/users/:id/someone-else/restore": "restoreSomeoneElse records in its transaction (lib/reports/someoneElse.ts)",
  "POST /admin/users/:id/grant-lifetime": "membership_history's admin_grant event, with performedByAdminId, is the record (lib/membershipSources.ts)",
  "POST /admin/users/:id/revoke-lifetime": "membership_history's admin_revoke event, with performedByAdminId, is the record",
  "POST /admin/users/:id/credits": "the credit ledger entry, with its admin actor, is the record (lib/credits)",
  "POST /admin/users/:id/handle/reassign": "handle_history, with the admin who reassigned it, is the record (lib/handles.ts)",
  "POST /admin/users/:id/stripe-recheck": "queues the re-check and changes nothing itself; each repair it applies writes member_stripe_repair, naming this admin, in the repair's own transaction (lib/stripeCheck/repair.ts, attribution)",
  "POST /admin/users/:id/support-access": "the support_access_grants row, naming the admin who asked, is the record; History reads it (lib/supportViewing.ts, lib/adminMemberSupport.ts)",
  "POST /admin/users/:id/viewings": "the support_viewings row, naming the operator, is the record of its start and end; History reads it (lib/supportViewing.ts, lib/adminMemberSupport.ts)",
  "POST /admin/users/enable-notifications": "turns on alert email for every administrator: a setting of the console's own staff, not a change to one member",
};

interface Handler { key: string; body: string }

function handlers(file: string): Handler[] {
  const src = readFileSync(path.join(ROUTES, file), "utf8");
  const out: Handler[] = [];
  const re = /router\.(post|put|patch|delete)\(\s*"([^"]+)"/g;
  const starts: Array<{ at: number; key: string }> = [];
  for (let m = re.exec(src); m; m = re.exec(src)) starts.push({ at: m.index, key: `${m[1]!.toUpperCase()} ${m[2]}` });
  starts.forEach((s, i) => {
    // A handler runs to the next mutating route (or the end of the file).
    const end = i + 1 < starts.length ? starts[i + 1]!.at : src.length;
    out.push({ key: s.key, body: src.slice(s.at, end) });
  });
  return out.filter((h) => IN_SCOPE.test(h.key.split(" ")[1]!));
}

describe("admin-action record coverage", () => {
  const all = FILES.flatMap(handlers);

  it("finds the routes it guards", () => {
    assert.ok(all.length >= 25, `found only ${all.length} routes; the parser has fallen behind the route files`);
  });

  it("every admin mutation of a fact, a review or a member records, or says why not", () => {
    const missing = all.filter((h) => !RECORDS.test(h.body) && !(h.key in EXEMPT)).map((h) => h.key);
    assert.deepEqual(missing, []);
  });

  it("names no exempt route that no longer exists or now records", () => {
    const keys = new Set(all.map((h) => h.key));
    const stale = Object.keys(EXEMPT).filter((k) => !keys.has(k) || RECORDS.test(all.find((h) => h.key === k)!.body));
    assert.deepEqual(stale, []);
  });
});
