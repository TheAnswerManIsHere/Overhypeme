/**
 * Launch Phase 3, plan amendment 1, Part B (docs/plans/PLAN_PHASE3_AMENDMENT_1.md):
 * the six AI system prompts are set in code. Every reader returns the code text
 * even when an older database still holds a different row; boot seeding writes
 * none of them; and the two wordings David chose are the ones in the code.
 *
 * Since 2026-11-14 (docs/plans/PLAN_AI_SETTINGS_IN_CODE.md) the same holds for
 * the retired engine-choice keys, and the admin API neither saves nor lists any
 * AI setting: David retired every admin surface for them.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

import request from "supertest";
import { db } from "@workspace/db";
import { adminConfigTable, usersTable } from "@workspace/db/schema";
import { eq, inArray } from "drizzle-orm";

import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { bustConfigCache } from "../lib/adminConfig.js";
import { isCodeOwnedAiConfigKey, isCodeOwnedPromptKey, RETIRED_AI_ENGINE_CONFIG_KEYS } from "../lib/codeOwnedPrompts.js";
import {
  FACT_ENRICHMENT_SYSTEM_DEFAULT,
  getFactEnrichmentSystem,
  resolveFactEnrichmentSystemPrompt,
} from "../lib/factEnrichmentConfig.js";
import {
  FACT_SOURCE_CLASSIFIER_SYSTEM_DEFAULT,
  getFactSourceClassifierSystem,
  seedImagePromptConfig,
} from "../lib/imagePromptConfig.js";
import { REFERENCE_RESEARCH_SYSTEM_DEFAULT, getReferenceResearchSystem } from "../lib/referenceResearchConfig.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";

import {
  FACT_VISUAL_CONCEPTS_SYSTEM_DEFAULT,
  getVisualConceptsSystem,
} from "../lib/visualConceptsConfig.js";

const md5 = (s: string) => createHash("md5").update(s).digest("hex");
const READERS: Array<[string, () => Promise<string>, string]> = [
  ["fact_enrichment_system", getFactEnrichmentSystem, FACT_ENRICHMENT_SYSTEM_DEFAULT],
  ["fact_source_classifier_system", getFactSourceClassifierSystem, FACT_SOURCE_CLASSIFIER_SYSTEM_DEFAULT],
  ["fact_visual_concepts_system", getVisualConceptsSystem, FACT_VISUAL_CONCEPTS_SYSTEM_DEFAULT],
  ["reference_research_system", getReferenceResearchSystem, REFERENCE_RESEARCH_SYSTEM_DEFAULT],
];
const KEYS = READERS.map(([key]) => key);
const ENGINE_KEYS = [...RETIRED_AI_ENGINE_CONFIG_KEYS];
const ALL_AI_KEYS = [...KEYS, ...ENGINE_KEYS];

let saved: Array<typeof adminConfigTable.$inferSelect> = [];
let adminId = "";
let adminSid = "";

describe("AI settings are set in code and have no admin surface", () => {
  before(async () => {
    saved = await db.select().from(adminConfigTable).where(inArray(adminConfigTable.key, ALL_AI_KEYS));
    adminId = `t_cop_${randomUUID()}`;
    await db.insert(usersTable).values({ id: adminId, email: `${adminId}@test.local`, isAdmin: true, membershipTier: "legendary", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date() });
    await acceptCurrentLegal(adminId);
    const data: SessionData = {
      user: { id: adminId, membershipTier: "legendary" } as unknown as SessionData["user"],
      access_token: "test-token",
      isAdmin: true,
    };
    adminSid = await createSession(data, adminId);
  });

  after(async () => {
    await db.delete(adminConfigTable).where(inArray(adminConfigTable.key, ALL_AI_KEYS));
    if (saved.length > 0) await db.insert(adminConfigTable).values(saved);
    await db.delete(usersTable).where(eq(usersTable.id, adminId));
    bustConfigCache();
  });

  it("covers exactly the four prompt keys, and every AI setting with the eleven retired keys", () => {
    for (const key of KEYS) assert.ok(isCodeOwnedPromptKey(key), key);
    assert.equal(isCodeOwnedPromptKey("fact_enrichment_engine_id"), false);
    // The render planner's system prompt retired with the planner
    // (PLAN_GAG_DIRECT_RENDER.md, D): no longer a prompt, still refused and hidden.
    assert.equal(isCodeOwnedPromptKey("fact_image_prompt_system"), false);
    assert.ok(ENGINE_KEYS.includes("fact_image_prompt_system"));
    // The triage suggestion's prompt retired with the suggestion (Issue #1607).
    assert.equal(isCodeOwnedPromptKey("triage_suggestion_system"), false);
    assert.ok(ENGINE_KEYS.includes("triage_suggestion_system"));
    assert.equal(ENGINE_KEYS.length, 11);
    for (const key of ALL_AI_KEYS) assert.ok(isCodeOwnedAiConfigKey(key), key);
    assert.equal(isCodeOwnedAiConfigKey("review_duplicate_threshold"), false);
  });

  it("every reader returns the code text, even when a stale row says otherwise", async () => {
    await db.delete(adminConfigTable).where(inArray(adminConfigTable.key, ALL_AI_KEYS));
    await db.insert(adminConfigTable).values(KEYS.map((key) => ({ key, value: "stale stored prompt", dataType: "text", label: key })));
    bustConfigCache();
    for (const [key, read, text] of READERS) assert.equal(await read(), text, key);
    const resolution = await resolveFactEnrichmentSystemPrompt();
    assert.equal(resolution.source, "code_default");
    assert.equal(resolution.matchesCodeDefault, true);
  });

  it("boot seeding writes none of the four prompt rows or the eleven retired rows", async () => {
    await db.delete(adminConfigTable).where(inArray(adminConfigTable.key, ALL_AI_KEYS));
    await seedImagePromptConfig();
    const rows = await db.select().from(adminConfigTable).where(inArray(adminConfigTable.key, ALL_AI_KEYS));
    assert.deepEqual(rows, []);
  });

  it("the admin API refuses to save any AI setting", async () => {
    const app = createApp();
    for (const key of ALL_AI_KEYS) {
      const res = await request(app).patch(`/api/admin/config/${key}`).set("Authorization", `Bearer ${adminSid}`).send({ value: "edited" });
      assert.equal(res.status, 403, key);
      assert.match(res.body.error, /set in code/);
    }
  });

  it("the admin API lists no AI setting, even when stale rows exist, and removes the reset and provenance routes", async () => {
    await db.delete(adminConfigTable).where(inArray(adminConfigTable.key, ALL_AI_KEYS));
    await db.insert(adminConfigTable).values(ALL_AI_KEYS.map((key) => ({ key, value: "stale stored value", dataType: "text", label: key })));
    // A non-AI setting of the test's own, so the check does not depend on which
    // settings the migrations happen to seed.
    const NON_AI = "t_code_owned_non_ai_setting";
    await db.insert(adminConfigTable).values({ key: NON_AI, value: "1", dataType: "integer", label: NON_AI }).onConflictDoNothing();
    bustConfigCache();
    const app = createApp();
    const res = await request(app).get("/api/admin/config").set("Authorization", `Bearer ${adminSid}`);
    await db.delete(adminConfigTable).where(eq(adminConfigTable.key, NON_AI));
    assert.equal(res.status, 200);
    const listed = (res.body as Array<{ key: string }>).map((r) => r.key);
    assert.ok(listed.includes(NON_AI), "the list still carries the non-AI settings");
    for (const key of ALL_AI_KEYS) assert.ok(!listed.includes(key), key);
    const reset = await request(app).post("/api/admin/config/fact-enrichment-system/reset-to-default").set("Authorization", `Bearer ${adminSid}`);
    assert.equal(reset.status, 404);
    const provenance = await request(app).get("/api/admin/config/fact-enrichment-system/provenance").set("Authorization", `Bearer ${adminSid}`);
    assert.equal(provenance.status, 404);
  });

  // The enrichment prompt's hash moved once since: its hashtag rules were cut
  // (David, 2026-11-24 — hashtags are generated once, on the submit form).
  it("holds the wording David chose (2026-10-29): the code's enrichment prompt, the tuned reference-research prompt with web_search", () => {
    assert.equal(md5(FACT_ENRICHMENT_SYSTEM_DEFAULT), "263e526ce49d23adfa6c7fac09728189");
    assert.doesNotMatch(FACT_ENRICHMENT_SYSTEM_DEFAULT, /suggestedHashtags|Hashtag rules/);
    assert.equal(md5(REFERENCE_RESEARCH_SYSTEM_DEFAULT), "79b131309730218b6b1899ba2f6ea3c4");
    assert.doesNotMatch(REFERENCE_RESEARCH_SYSTEM_DEFAULT, /web_search_preview/);
    assert.match(REFERENCE_RESEARCH_SYSTEM_DEFAULT, /capture the JOKE MECHANISM/);
  });
});
