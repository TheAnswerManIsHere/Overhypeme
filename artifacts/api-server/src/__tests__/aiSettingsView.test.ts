/**
 * The read-only AI settings view (David, 2026-11-14: a page that SHOWS the
 * values). It reads code only, and shows each OpenAI step's parameters as the
 * request actually carries them.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";

import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

import { aiSettingsView } from "../lib/aiSettingsView.js";
import { CODE_OWNED_PROMPT_DEFS } from "../lib/codeOwnedPrompts.js";
import adminAiSettingsRouter from "../routes/adminAiSettings.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const param = (row: { parameters: Array<{ name: string; value: string }> }, name: string) =>
  row.parameters.find((p) => p.name === name)?.value;

describe("aiSettingsView", () => {
  it("shows the gag writer as sent: GPT-6 Astra at medium effort, temperature not sent", async () => {
    const { steps } = await aiSettingsView();
    const gag = steps.find((s) => s.step.startsWith("Gag writer"))!;
    assert.equal(gag.model, "gpt-6-astra");
    assert.equal(param(gag, "Reasoning effort"), "medium");
    assert.equal(param(gag, "Temperature"), "not sent");
    assert.equal(param(gag, "Token limit"), String(4000 + 8000), "reasoning headroom is added, as the call does");
  });

  it("shows a temperature only where the model accepts one (the helper model at effort none)", async () => {
    const { steps } = await aiSettingsView();
    const helper = steps.find((s) => s.step.startsWith("General helper model (defaults"))!;
    assert.equal(param(helper, "Reasoning effort"), "none");
    assert.equal(param(helper, "Temperature"), "0.7");
    for (const s of steps.filter((r) => r.model.startsWith("gpt-5") && param(r, "Temperature") !== undefined)) {
      assert.equal(param(s, "Temperature"), "not sent", `${s.step}: gpt-5.x reasoning models take no temperature`);
    }
  });

  it("shows the picture engine for each render mode", async () => {
    const { steps } = await aiSettingsView();
    assert.equal(steps.find((s) => s.step === "Picture engine: photoreal, from a reference photo")!.model, "openai/gpt-image-2.6/sunburst/edit");
    assert.equal(steps.find((s) => s.step === "Picture engine: photoreal, text to image")!.model, "openai/gpt-image-2.6/sunburst/text-to-image");
    assert.equal(steps.find((s) => s.step === "Picture engine: a chosen look, from a reference photo")!.model, "google/nano-banana-2.1/edit");
    assert.equal(steps.find((s) => s.step === "Picture engine: a chosen look, text to image")!.model, "google/nano-banana-2.1");
  });

  it("shows every system prompt set in code, with its text, and names only prompts it shows", async () => {
    const { steps, prompts } = await aiSettingsView();
    assert.deepEqual(prompts.map((p) => p.key).sort(), CODE_OWNED_PROMPT_DEFS.map((d) => d.key).sort());
    for (const p of prompts) assert.ok(p.text.trim().length > 50, `${p.key}: prompt text shown`);
    const keys = new Set(prompts.map((p) => p.key));
    for (const s of steps) if (s.promptKey) assert.ok(keys.has(s.promptKey), `${s.step}: names a shown prompt`);
  });

  it("names each prompt against the step that sends it, with that call's own settings (codex-4574712258)", async () => {
    const { steps, prompts } = await aiSettingsView();
    assert.equal(steps.find((s) => s.step === "Source-photo detector"), undefined, "the fal detector is gone (Q9, Issue #945)");
    const fallback = steps.find((s) => s.step === "Source-photo check (AI vision)")!;
    assert.equal(fallback.promptKey, "fact_source_classifier_system");
    assert.equal(fallback.model, "gpt-6-luna");
    assert.equal(param(fallback, "Reasoning effort"), "low");
    assert.equal(param(fallback, "Token limit"), String(400 + 8000), "the call's 400, plus reasoning headroom");
    assert.equal(param(fallback, "Temperature"), "not sent");

    const research = steps.find((s) => s.step.startsWith("Reference research"))!;
    assert.equal(research.promptKey, "reference_research_system");
    assert.equal(research.model, "gpt-6.1-sol");
    assert.equal(param(research, "Reasoning effort"), "low");
    assert.equal(param(research, "Token limit"), String(1500 + 25_000));
    assert.equal(param(research, "Temperature"), "not sent");

  });

  it("lists no picture planner: the planner is retired, so neither its step nor its prompt is shown (PLAN_GAG_DIRECT_RENDER.md, D)", async () => {
    const { steps, prompts } = await aiSettingsView();
    assert.equal(steps.find((s) => /planner/i.test(s.step)), undefined);
    assert.equal(prompts.find((p) => p.key === "fact_image_prompt_system"), undefined);
  });
});

describe("GET /admin/ai-settings", () => {
  const adminId = `tai-${randomUUID()}`;
  before(async () => { await db.insert(usersTable).values({ id: adminId, isAdmin: true }); });
  after(async () => { await db.delete(usersTable).where(eq(usersTable.id, adminId)); });

  it("answers an admin with the whole view, as the page reads it", async () => {
    const res = await request(buildTestApp({ kind: "authenticated", userId: adminId }, adminAiSettingsRouter)).get("/api/admin/ai-settings");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, JSON.parse(JSON.stringify(await aiSettingsView())));
  });
});
