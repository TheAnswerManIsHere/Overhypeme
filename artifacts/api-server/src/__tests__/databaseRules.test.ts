/**
 * Rules the database itself holds, whatever the code above it does: which
 * values a column admits, what may exist once, what goes when its owner goes.
 * Each case writes to the schema as it stands, inside a transaction that is
 * rolled back.
 *
 * These came from the tests of the migrations that added the rules. The part
 * of those tests that replayed a migration's one-time data step is gone
 * (Issue #1971): a merged migration never changes and never runs again. The
 * gag rules are `factGags.dbRules.test.ts`'s.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "@workspace/db";
import { NCMEC_AUDIT_ACTIONS } from "@workspace/db/schema";

interface Db {
  run(sql: string, params?: unknown[]): Promise<Array<Record<string, unknown>>>;
  /** Runs a write that returns its id. */
  id(sql: string, params?: unknown[]): Promise<string>;
  /** The write is refused, by the rule named. */
  refused(rule: RegExp, sql: string, params?: unknown[]): Promise<void>;
  user(): Promise<string>;
  fact(): Promise<string>;
}

function on(c: PoolClient): Db {
  const db: Db = {
    run: async (sql, params = []) => (await c.query(sql, params)).rows,
    id: async (sql, params) => String((await db.run(`${sql} RETURNING id`, params))[0]!.id),
    refused: async (rule, sql, params = []) => {
      await c.query("SAVEPOINT refused");
      await assert.rejects(c.query(sql, params), rule, sql);
      await c.query("ROLLBACK TO SAVEPOINT refused");
    },
    user: async () => {
      const id = `t-dbrules-${randomUUID()}`;
      await c.query("INSERT INTO users (id, email) VALUES ($1, $2)", [id, `${id}@test.local`]);
      return id;
    },
    fact: () => db.id("INSERT INTO facts (text, is_active) VALUES ($1, false)", [`{NAME} ${randomUUID()}`]),
  };
  return db;
}

function rule(name: string, check: (db: Db) => Promise<void>): void {
  it(name, async () => {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await check(on(c));
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
  });
}

const EVIDENCE = "/objects/restricted/quarantine/t/x.jpg";
const REPORT = "INSERT INTO content_reports (target_kind, target_key, category, intake, reporter_user_id) VALUES ($1, '42', $2, $3, $4)";

describe("child-safety records", () => {
  const CASE = "INSERT INTO ncmec_reports (match_source, evidence_uri) VALUES ('arachnid', $1)";

  rule("evidence has no deletion date until the case is filed, and a filed case always has one", async (db) => {
    const id = await db.id(CASE, [EVIDENCE]);
    assert.deepEqual(await db.run("SELECT evidence_retention_until AS at FROM ncmec_reports WHERE id = $1", [id]), [{ at: null }]);
    await db.refused(/filed_has_retention/, "UPDATE ncmec_reports SET manually_filed_at = now() WHERE id = $1", [id]);
    await db.run("UPDATE ncmec_reports SET manually_filed_at = now(), evidence_retention_until = now() + interval '1 year 30 days' WHERE id = $1", [id]);
  });

  rule("a case is submitted only with its report number, finish time, basis and deletion date", async (db) => {
    const id = await db.id(CASE, [EVIDENCE]);
    const whole = { report_id: "'1'", finished_at: "now()", filing_time_basis: "'confirmed'", evidence_retention_until: "now()" };
    for (const missing of Object.keys(whole)) {
      const set = Object.entries(whole).filter(([k]) => k !== missing).map(([k, v]) => `${k} = ${v}`).join(", ");
      await db.refused(/submitted_is_filed/, `UPDATE ncmec_reports SET submission_status = 'submitted', ${set} WHERE id = $1`, [id]);
    }
    await db.refused(/filing_time_basis/, "UPDATE ncmec_reports SET filing_time_basis = 'guess' WHERE id = $1", [id]);
    await db.run(`UPDATE ncmec_reports SET submission_status = 'submitted', ${Object.entries(whole).map(([k, v]) => `${k} = ${v}`).join(", ")} WHERE id = $1`, [id]);
  });

  rule("a case comes from a known source, and only a member's report carries a list of evidence", async (db) => {
    const picture = "INSERT INTO quarantined_overhypes (evidence_object_path, source, evidence_versions) VALUES ($1, $2, $3)";
    await db.run(picture, [EVIDENCE, "human_report", '[{"path":"/x"}]']);
    await db.refused(/evidence_versions/, picture, [EVIDENCE, "arachnid", '[{"path":"/x"}]']);
    await db.refused(/quarantined_overhypes_source/, picture, [EVIDENCE, "rumour", null]);
    await db.run("INSERT INTO ncmec_reports (match_source, evidence_uri) VALUES ('human_report', $1)", [EVIDENCE]);
    await db.refused(/match_source/, "INSERT INTO ncmec_reports (match_source, evidence_uri) VALUES ('rumour', $1)", [EVIDENCE]);
  });

  rule("a report names a preserved picture that exists, each has one report, and both record only a known origin", async (db) => {
    const picture = await db.id("INSERT INTO quarantined_overhypes (evidence_object_path, source, content_origin) VALUES ($1, 'arachnid', 'generated')", [EVIDENCE]);
    const report = "INSERT INTO ncmec_reports (match_source, evidence_uri, quarantine_id, content_origin) VALUES ('arachnid', $1, $2, $3)";
    await db.run(report, [EVIDENCE, picture, "user_upload"]);
    await db.refused(/UQ_ncmec_reports_quarantine/, report, [EVIDENCE, picture, null]);
    await db.refused(/ncmec_reports_quarantine_id_fk/, report, [EVIDENCE, "2147483646", null]);
    await db.refused(/ncmec_reports_content_origin/, report, [EVIDENCE, null, "guess"]);
    await db.refused(/quarantined_overhypes_content_origin/, "UPDATE quarantined_overhypes SET content_origin = 'guess' WHERE id = $1", [picture]);
  });

  rule("the audit ledger admits every action the code can write, and no other", async (db) => {
    const entry = "INSERT INTO ncmec_safety_audit_log (actor_label, action) VALUES ('t', $1)";
    for (const action of NCMEC_AUDIT_ACTIONS) await db.run(entry, [action]);
    await db.refused(/action_check/, entry, ["not_an_action"]);
    const [{ def }] = await db.run("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ncmec_safety_audit_log_action_check'") as [{ def: string }];
    assert.deepEqual([...def.matchAll(/'([a-z_]+)'::/g)].map((m) => m[1]!).sort(), [...NCMEC_AUDIT_ACTIONS].sort());
  });
});

describe("reports and restrictions", () => {
  rule("a member reports an item once per reason; a legal report may repeat; kinds and reasons are the known ones", async (db) => {
    const member = await db.user();
    await db.run(REPORT, ["overhype", "spam", "member", member]);
    await db.run(REPORT, ["overhype", "harassment", "member", member]);
    await db.refused(/uq_content_reports_member_once/, REPORT, ["overhype", "spam", "member", member]);
    await db.run(REPORT, ["overhype", "minor", "legal", null]);
    await db.run(REPORT, ["overhype", "minor", "legal", null]);
    await db.refused(/target_kind/, REPORT, ["video", "spam", "member", null]);
    await db.refused(/category/, REPORT, ["overhype", "rude", "member", null]);
  });

  rule("an item is restricted once per report until that is lifted, for a known cause", async (db) => {
    const restrict = "INSERT INTO content_restrictions (target_kind, target_key, cause, report_id) VALUES ('overhype', '42', $1, $2)";
    const report = await db.id(REPORT, ["overhype", "spam", "legal", null]);
    const first = await db.id(restrict, ["report", report]);
    await db.refused(/uq_content_restrictions_active/, restrict, ["report", report]);
    await db.run("UPDATE content_restrictions SET lifted_at = now() WHERE id = $1", [first]);
    await db.run(restrict, ["report", report]);
    await db.run(restrict, ["same_photo", null]);
    await db.refused(/cause/, restrict, ["vibes", null]);
  });

  rule("a copy kept for handling holds something, under a known kind of claim", async (db) => {
    const claim = await db.id("INSERT INTO preservation_claims (target_kind, target_key, kind) VALUES ('overhype', '42', 'copy')");
    await db.refused(/has_material/, "INSERT INTO handling_copies (claim_id, target_kind, target_key) VALUES ($1, 'overhype', '42')", [claim]);
    await db.run("INSERT INTO handling_copies (claim_id, target_kind, target_key, text_content) VALUES ($1, 'comment', '7', 'the words')", [claim]);
    await db.refused(/preservation_claims_kind/, "INSERT INTO preservation_claims (target_kind, target_key, kind) VALUES ('overhype', '42', 'maybe')");
  });

  rule("a report's match hashes and refused photos go with it, once each, and its hashing state is a known one", async (db) => {
    const report = await db.id(REPORT, ["photo", "about_me", "legal", null]);
    const sha = "a".repeat(64);
    for (const table of ["report_match_hashes", "someone_else_refused_photos"]) {
      await db.run(`INSERT INTO ${table} (report_id, sha256) VALUES ($1, $2)`, [report, sha]);
      await db.refused(/duplicate key/, `INSERT INTO ${table} (report_id, sha256) VALUES ($1, $2)`, [report, sha]);
    }
    await db.refused(/hash_state/, "UPDATE content_reports SET hash_state = 'maybe' WHERE id = $1", [report]);
    await db.run("DELETE FROM content_reports WHERE id = $1", [report]);
    for (const table of ["report_match_hashes", "someone_else_refused_photos"]) {
      assert.deepEqual(await db.run(`SELECT 1 FROM ${table} WHERE report_id = $1`, [report]), [], table);
    }
  });

  rule("an account has one unlifted Someone Else restriction, and it goes with the account", async (db) => {
    const member = await db.user();
    const restrict = "INSERT INTO someone_else_account_restrictions (user_id) VALUES ($1)";
    await db.run(restrict, [member]);
    await db.refused(/uq_someone_else_account_restrictions_active/, restrict, [member]);
    await db.run("UPDATE someone_else_account_restrictions SET lifted_at = now() WHERE user_id = $1", [member]);
    await db.run(restrict, [member]);
    await db.run("DELETE FROM users WHERE id = $1", [member]);
    assert.deepEqual(await db.run("SELECT 1 FROM someone_else_account_restrictions WHERE user_id = $1", [member]), []);
  });

  rule("a copyright report has one notice, one strike and one accepted counter-notice, which carries its restore dates", async (db) => {
    const report = await db.id(REPORT, ["overhype", "copyright", "legal", null]);
    const notice = "INSERT INTO copyright_notices (report_id, received_at, channel) VALUES ($1, now(), 'form')";
    const id = await db.id(notice, [report]);
    await db.refused(/uq_copyright_notices_report/, notice, [report]);
    await db.run("INSERT INTO copyright_strikes (notice_id) VALUES ($1)", [id]);
    await db.refused(/uq_copyright_strikes_notice/, "INSERT INTO copyright_strikes (notice_id) VALUES ($1)", [id]);

    const counter = "INSERT INTO copyright_counter_notices (notice_id, received_at, channel, status, restore_after, restore_by) VALUES ($1, now(), $2, $3, $4, $5)";
    await db.refused(/window_chk/, counter, [id, "form", "accepted", null, null]);
    await db.refused(/channel_chk/, counter, [id, "fax", "received", null, null]);
    await db.run(counter, [id, "form", "accepted", "2027-01-10", "2027-01-14"]);
    await db.refused(/uq_copyright_counter_notices_accepted/, counter, [id, "form", "accepted", "2027-01-10", "2027-01-14"]);
    await db.run(counter, [id, "email", "rejected", null, null]);
  });
});

describe("what members do", () => {
  rule("a share names one item of its own kind and a known way, and goes with the item", async (db) => {
    const [member, fact] = [await db.user(), await db.fact()];
    const overhype = await db.id("INSERT INTO overhypes (fact_id, template_id, image_url, permalink_slug) VALUES ($1, 'classic', '/x.png', $2)", [fact, randomUUID().replace(/-/g, "").slice(0, 16)]);
    const aiImage = await db.id("INSERT INTO user_ai_images (user_id, fact_id, gender, storage_path) VALUES ($1, $2, 'male', '/o.png')", [member, fact]);
    const share = "INSERT INTO share_intents (item_kind, overhype_id, ai_image_id, fact_id, user_id, platform) VALUES ($1, $2, $3, $4, $5, $6)";
    await db.run(share, ["overhype", overhype, null, null, member, "copy_link"]);
    await db.run(share, ["ai_image", null, aiImage, null, member, "whatsapp"]);
    await db.run(share, ["fact", null, null, fact, member, "linkedin"]);
    await db.refused(/target_check/, share, ["fact", overhype, null, null, member, "twitter"]);
    await db.refused(/target_check/, share, ["fact", overhype, null, fact, member, "twitter"]);
    await db.refused(/platform_check/, share, ["fact", null, null, fact, member, "myspace"]);
    await db.run("DELETE FROM user_ai_images WHERE id = $1", [aiImage]);
    assert.deepEqual(await db.run("SELECT 1 FROM share_intents WHERE ai_image_id = $1", [aiImage]), []);
  });

  rule("a person has one reaction row per item, of known reactions, and a dislike stands alone", async (db) => {
    const [member, fact] = [await db.user(), await db.fact()];
    const react = "INSERT INTO reactions (user_id, target_type, target_id, reaction_types) VALUES ($1, $2, $3, $4)";
    await db.run(react, [member, "fact", fact, "{like,fire}"]);
    await db.refused(/UQ_reactions_user_target/, react, [member, "fact", fact, "{love}"]);
    await db.refused(/dislike_exclusive/, react, [member, "overhype", fact, "{like,dislike}"]);
    await db.refused(/vocabulary/, react, [member, "overhype", fact, "{heart}"]);
    await db.refused(/target_type/, react, [member, "video", fact, "{like}"]);
  });

  rule("an email choice records where it came from, in both tables", async (db) => {
    const member = await db.user();
    for (const table of ["email_list_choices", "email_list_choice_history"]) {
      const choose = `INSERT INTO ${table} (user_id, topic, subscribed, source) VALUES ($1, $2, true, $3)`;
      await db.run(choose, [member, "fact_of_the_day", "admin"]);
      await db.refused(new RegExp(`${table}_source_check`), choose, [member, "product_news", "nonsense"]);
    }
  });

  rule("a new account has no test-purchase choice, sign-up page or password sign-in recorded", async (db) => {
    const member = await db.user();
    assert.deepEqual(await db.run("SELECT may_test_purchase, signup_return_to, last_password_sign_in_at FROM users WHERE id = $1", [member]),
      [{ may_test_purchase: null, signup_return_to: null, last_password_sign_in_at: null }]);
  });

  rule("an admin action keeps its record when the member it was about is deleted", async (db) => {
    const member = await db.user();
    const action = await db.id("INSERT INTO admin_actions (action, subject_member_id) VALUES ('member_edit', $1)", [member]);
    await db.run("DELETE FROM users WHERE id = $1", [member]);
    assert.deepEqual(await db.run("SELECT subject_member_id FROM admin_actions WHERE id = $1", [action]), [{ subject_member_id: null }]);
  });

  rule("a fact's approval is recorded whole, and no gag is kept in its enrichment", async (db) => {
    const fact = await db.fact();
    await db.refused(/approval_recorded_whole/, "UPDATE facts SET approved_at = now() WHERE id = $1", [fact]);
    await db.refused(/approval_recorded_whole/, "UPDATE facts SET approved_at = now(), approval_source = 'rumour' WHERE id = $1", [fact]);
    await db.run("UPDATE facts SET approved_at = now(), approval_source = 'moderator' WHERE id = $1", [fact]);
    for (const column of ["enrichment", "enrichment_ai_derived"]) {
      await db.refused(/holds_no_gag/, `UPDATE facts SET ${column} = '{"visualPromptStrategyOverride": {}}' WHERE id = $1`, [fact]);
    }
  });
});
