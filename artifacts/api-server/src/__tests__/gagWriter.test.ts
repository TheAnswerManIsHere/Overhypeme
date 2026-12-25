/**
 * The gag writer's settled pieces (plan docs/plans/PLAN_GAG_GENERATOR.md):
 * the system prompt is the text David locked, byte for byte, and the
 * generation resolves to GPT-6 Astra at medium effort (the engine and its
 * settings are set in code since 2026-11-14).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { FACT_VISUAL_CONCEPTS_SYSTEM_DEFAULT } from "../lib/visualConceptsConfig.js";
import { resolveVisualConceptsLLMSettings } from "../lib/visualConcepts/generator.js";
import { engineById } from "../lib/engineInterpreter.js";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../../..");
const LOCKED_SHA256 = "4371ba548419e8bc8f0e9adebb1d46980a0de733409cd888d2a9e54fc4fdc7bf";

describe("the gag writer's system prompt", () => {
  it("is the locked text, byte for byte", () => {
    assert.equal(createHash("sha256").update(FACT_VISUAL_CONCEPTS_SYSTEM_DEFAULT).digest("hex"), LOCKED_SHA256);
    assert.equal(FACT_VISUAL_CONCEPTS_SYSTEM_DEFAULT, readFileSync(resolve(repo, "docs/plans/gag-prompt-LOCKED.md"), "utf8"));
  });
});

describe("the gag generator's engine", () => {
  it("resolves to gpt-6-astra, at the code's effort", async () => {
    const settings = await resolveVisualConceptsLLMSettings();
    assert.equal(settings.unusableReason, null);
    assert.equal(settings.model, "gpt-6-astra");
    // The effort is the code's (decisions.md 2026-11-14).
    assert.equal(settings.reasoningEffort, "medium");
    // The render planner's engine left the catalogue with the planner (PLAN_GAG_DIRECT_RENDER.md, D).
    assert.equal(engineById("openai-visual-planner"), null, "the render planner's engine is gone");
  });
});
