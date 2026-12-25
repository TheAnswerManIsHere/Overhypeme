/**
 * Redundant-mechanism taxonomy regression suite.
 *
 * Locks in the fix for "then"/result-before-mechanism jokes (the grenade bug):
 * facts where the subject's impossible power makes a tool's/weapon's normal
 * mechanism unnecessary must classify as a SUPERHUMAN PHYSICAL FEAT carrying the
 * `normal_function_rendered_unnecessary` modifier — NOT temporal causality
 * inversion. Legitimate temporal jokes must still classify as temporal.
 *
 * No live LLM: these hold the modifiers, the deterministic repair and the
 * classifier's instructions. That such a classification validates is
 * `taxonomyRegressionFixtures.test.ts`'s.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  validateEnrichment,
  isKnownModifier,
  KNOWN_FACT_MODIFIERS,
  CLASSIFICATION_PROMPT_VERSION,
  type PrimaryArchetype,
} from "@workspace/api-zod";
import { repairRedundantMechanismMisclassification } from "../lib/factEnrichment.js";
import { FACT_ENRICHMENT_SYSTEM_DEFAULT } from "../lib/factEnrichmentConfig.js";

function buildEnrichment(over: {
  primaryArchetype: PrimaryArchetype;
  subtype: string;
  modifiers: string[];
}): Record<string, unknown> {
  return {
    primaryArchetype: over.primaryArchetype,
    subtype: over.subtype,
    modifiers: over.modifiers,
    visualLiteralness: "literal_dramatization",
    visualComplexity: "medium",
    overhypeFit: "strong",
    adultSuitability: "safe",
    adultSuitabilityNotes: "",
    suggestedHashtags: ["legendary", "overhype", "strength"],
    taxonomyConfidence: 0.95,
    adminReviewNotes: "",
    culturalReferences: [],
    semanticEntities: [],
    classificationPromptVersion: CLASSIFICATION_PROMPT_VERSION,
    enrichedBy: "openai",
  };
}

// ─── Part 1: the new modifier exists and is "known" ───────────────────────

describe("redundant-mechanism modifier catalog", () => {
  it("normal_function_rendered_unnecessary is a known modifier", () => {
    assert.ok(isKnownModifier("normal_function_rendered_unnecessary"));
    assert.ok(
      (KNOWN_FACT_MODIFIERS as readonly string[]).includes("normal_function_rendered_unnecessary"),
    );
  });

  it("projectile_impact_power is a known modifier", () => {
    assert.ok(isKnownModifier("projectile_impact_power"));
  });
});

// ─── The repair ─────────────────────────────────────────────────────────────

describe("the redundant-mechanism repair", () => {
  it("reclassifies a low-confidence misread, and no longer forces the retired softening modifiers", () => {
    const base = validateEnrichment(
      buildEnrichment({
        primaryArchetype: "temporal_causality_inversion",
        subtype: "pre_cause_consequence",
        modifiers: [],
      }),
    );
    assert.ok(base.ok, base.ok ? "" : base.error);
    // Confidence < 0.5 so the deterministic repair actually fires.
    const out = repairRedundantMechanismMisclassification(
      "David once threw a grenade and killed 50 people - then it exploded.",
      { ...base.data, taxonomyConfidence: 0.3 },
    );
    assert.equal(out.primaryArchetype, "superhuman_physical_feat");
    assert.equal(out.modifiers.includes("avoid_gore"), false);
    assert.equal(out.modifiers.includes("non_graphic_action"), false);
    assert.ok(out.modifiers.includes("projectile_impact_power"));
    assert.ok(out.modifiers.includes("normal_function_rendered_unnecessary"));
  });
});

// ─── Classifier prompt content regression ──────────────────────────────────

describe("classifier system prompt encodes the redundant-mechanism rule", () => {
  it("teaches that \"then\" does not automatically mean temporal inversion", () => {
    assert.match(
      FACT_ENRICHMENT_SYSTEM_DEFAULT,
      /"then" does not automatically mean temporal causality inversion/i,
    );
  });

  it("carries the grenade canonical example pointing at superhuman_physical_feat", () => {
    // The example's own line: another rule of the prompt also mentions the grenade.
    assert.match(FACT_ENRICHMENT_SYSTEM_DEFAULT, /^Canonical example: .*threw a grenade.* → primaryArchetype superhuman_physical_feat,.*normal_function_rendered_unnecessary/m);
  });
});
