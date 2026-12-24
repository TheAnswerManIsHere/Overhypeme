/**
 * Twelve canonical facts, each with the classification we want for it. Every
 * one must pass the validator the classifier's output passes, so a taxonomy or
 * schema change that would refuse one of them fails here. No live LLM.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  validateEnrichment,
  CLASSIFICATION_PROMPT_VERSION,
  type PrimaryArchetype,
} from "@workspace/api-zod";

interface RegressionFixture {
  id: string;
  factText: string;
  expected: {
    primaryArchetype: PrimaryArchetype;
    subtype: string;
    semanticEntities?: Array<{
      surfaceText: string;
      referentIncludes: string[];
    }>;
    culturalReferences?: Array<{
      sourcePhrase: string;
      visualImplicationIncludes: string[];
    }>;
  };
}

function buildEnrichment(
  fixture: RegressionFixture,
  taxonomyConfidence = 0.95,
): Record<string, unknown> {
  return {
    primaryArchetype: fixture.expected.primaryArchetype,
    subtype: fixture.expected.subtype,
    modifiers: [],
    visualLiteralness: "literal_dramatization",
    visualComplexity: "medium",
    overhypeFit: "strong",
    adultSuitability: "safe",
    adultSuitabilityNotes: "",
    suggestedHashtags: ["legendary", "overhype", "david"],
    taxonomyConfidence,
    adminReviewNotes: "",
    culturalReferences: (fixture.expected.culturalReferences ?? []).map((r) => ({
      sourcePhrase: r.sourcePhrase,
      referenceType: "cultural_reference",
      canonicalReference: r.sourcePhrase,
      explanation: "regression-fixture explanation",
      visualImplication: r.visualImplicationIncludes.join(" "),
      confidence: 0.9,
      requiresAdminReview: false,
    })),
    semanticEntities: (fixture.expected.semanticEntities ?? []).map((s) => ({
      surfaceText: s.surfaceText,
      normalizedText: s.surfaceText.toLowerCase(),
      entityKind: "common_noun",
      visualReferent: s.referentIncludes.join(" "),
      capitalizationSignal: "lowercase_common_noun",
      materiallyAffectsVisualPrompt: true,
      requiresAdminReview: false,
      confidence: 0.95,
      notes: "",
    })),
    classificationPromptVersion: CLASSIFICATION_PROMPT_VERSION,
    enrichedBy: "openai",
  };
}

// ─── Fixtures ─────────────────────────────────────────────────────────────

const FIXTURES: RegressionFixture[] = [
  {
    id: "pushups_planet_earth",
    factText:
      "When David does pushups, he doesn't push himself up, he pushes the Earth down.",
    expected: {
      primaryArchetype: "superhuman_physical_feat",
      subtype: "ordinary_action_extreme_consequence",
      semanticEntities: [
        {
          surfaceText: "Earth",
          referentIncludes: ["planet"],
        },
      ],
    },
  },
  {
    id: "lowercase_earth_as_ground",
    factText: "David hit the earth so hard the dirt apologized.",
    expected: {
      primaryArchetype: "superhuman_physical_feat",
      subtype: "force_scaled_action",
      semanticEntities: [
        {
          surfaceText: "earth",
          referentIncludes: ["ground"],
        },
      ],
    },
  },
  {
    id: "magnifying_glass_at_night",
    factText: "David can set an ant on fire with a magnifying glass. At night.",
    expected: {
      primaryArchetype: "object_logic_impossibility",
      subtype: "medium_contradiction",
    },
  },
  {
    id: "shark_week_david_week",
    factText: "Sharks have a David Week.",
    expected: {
      primaryArchetype: "authority_threat_reversal",
      subtype: "predator_danger_reversal",
      culturalReferences: [
        {
          sourcePhrase: "Shark Week",
          visualImplicationIncludes: ["sharks", "watching", "David", "TV"],
        },
      ],
    },
  },
  {
    id: "victorias_secret",
    factText: "David knows Victoria's secret.",
    expected: {
      primaryArchetype: "intellectual_omniscience",
      subtype: "secret_mastery",
      culturalReferences: [
        {
          sourcePhrase: "Victoria's Secret",
          visualImplicationIncludes: ["boutique", "fashion", "runway"],
        },
      ],
    },
  },
  {
    id: "last_four_digits_of_pi",
    factText: "David's PIN is the last four digits of pi.",
    expected: {
      primaryArchetype: "logic_formal_impossibility",
      subtype: "infinity_impossibility",
    },
  },
  {
    id: "teachers_raise_hands",
    factText: "David's teachers raised their hands when they had questions.",
    expected: {
      primaryArchetype: "authority_threat_reversal",
      subtype: "social_role_reversal",
    },
  },
  {
    id: "baby_drives_mom_home",
    factText: "When David was born, he drove his mom home from the hospital.",
    expected: {
      primaryArchetype: "temporal_causality_inversion",
      subtype: "pre_cause_consequence",
    },
  },
  {
    id: "yardi_demos",
    factText: "David doesn't prepare for demos. Demos prepare for David. #Yardi",
    expected: {
      primaryArchetype: "mundane_act_made_legendary",
      subtype: "work_task_mythologized",
      culturalReferences: [
        {
          sourcePhrase: "Yardi",
          visualImplicationIncludes: ["demo", "dashboard"],
        },
      ],
    },
  },
  {
    id: "water_gets_david",
    factText: "David doesn't get wet. Water gets David.",
    expected: {
      primaryArchetype: "environmental_obedience_immunity",
      subtype: "environmental_agency_inversion",
    },
  },
  {
    id: "system_logs_itself_in",
    factText: "David doesn't need a password. The system logs itself in.",
    expected: {
      primaryArchetype: "technology_system_reaction",
      subtype: "security_system_submission",
    },
  },
  {
    id: "coffee_beans_confess",
    factText:
      "David doesn't brew coffee. He interrogates the beans until they confess.",
    expected: {
      primaryArchetype: "mundane_act_made_legendary",
      subtype: "food_drink_ritualized",
    },
  },
];

describe("taxonomy regression fixtures", () => {
  for (const fixture of FIXTURES) {
    describe(`${fixture.id} — "${fixture.factText.slice(0, 60)}…"`, () => {
      it("synthetic enrichment built from the fixture validates cleanly", () => {
        const raw = buildEnrichment(fixture);
        const result = validateEnrichment(raw);
        assert.equal(result.ok, true, result.ok ? "" : result.error);
      });
    });
  }
});
