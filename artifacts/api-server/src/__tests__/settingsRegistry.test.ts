/**
 * The settings registry (launch Phase 13, increment 6): every production key is
 * classified, each moved setting holds production's value, and a lever's value
 * is held to its bounds the way its reader parses it.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MOVED_SETTINGS,
  MOVED_SETTINGS_0224,
  SETTINGS_LEVERS,
  type SettingsLever,
  classifySettingKey,
  leverFor,
  validateLeverValue,
} from "../lib/settingsRegistry.js";
import { getGridRevision } from "../lib/featureAccess.js";
import { MEMBERSHIP_CONFIG, validateMembershipConfigSet } from "../lib/membershipTiming.js";
import { PRODUCTION_CONFIG } from "./fixtures/productionConfig.js";

describe("every production key is classified, and the moved ones equal production", () => {
  it("classifies each of production's 57 rows", () => {
    for (const key of Object.keys(PRODUCTION_CONFIG)) {
      assert.notEqual(classifySettingKey(key), "unknown", `${key} is classified`);
    }
  });

  it("holds every moved key at the value production stored (before equals after)", () => {
    for (const [key, codeValue] of Object.entries({ ...MOVED_SETTINGS, ...MOVED_SETTINGS_0224 })) {
      assert.equal(codeValue, PRODUCTION_CONFIG[key], key);
    }
  });

  it("keeps each lever's production value within its bounds", () => {
    for (const lever of SETTINGS_LEVERS) {
      assert.deepEqual(validateLeverValue(lever, PRODUCTION_CONFIG[lever.key]), { ok: true, value: PRODUCTION_CONFIG[lever.key] }, lever.key);
    }
  });

  it("lists the two incident levers, both set on Billing: the Stripe check's brake (Phase 10 Q5: 1) and Stripe live mode (Issue #1707)", () => {
    assert.deepEqual(SETTINGS_LEVERS.map((l) => l.key), ["stripe_check_removal_brake", "stripe_live_mode"]);
  });

  it("classifies the Configuration page's three former levers as moved into code (Issue #1707)", () => {
    for (const key of Object.keys(MOVED_SETTINGS_0224)) {
      assert.equal(classifySettingKey(key), "moved", key);
      assert.equal(leverFor(key), undefined, `${key} is no longer a lever`);
    }
  });
});

describe("a lever's value is validated the way its reader parses it", () => {
  // An integer and a float lever with the bounds the upload cap and the spend
  // ceiling carried, so both numeric forms stay covered now that the only
  // numeric lever left is the brake (Issue #1707).
  const cap: SettingsLever = { key: "integer_example", dataType: "integer", min: 1, max: 1000, fallback: "20", label: "", description: "" };
  const ceiling: SettingsLever = { key: "float_example", dataType: "float", min: 0, max: 100, fallback: "0.30", label: "", description: "" };
  const live = leverFor("stripe_live_mode")!;
  const brake = leverFor("stripe_check_removal_brake")!;

  it("accepts canonical values inside the bounds", () => {
    assert.deepEqual(validateLeverValue(cap, "1000"), { ok: true, value: "1000" });
    assert.deepEqual(validateLeverValue(cap, 1), { ok: true, value: "1" });
    assert.deepEqual(validateLeverValue(ceiling, "0.5"), { ok: true, value: "0.5" });
    assert.deepEqual(validateLeverValue(live, "true"), { ok: true, value: "true" });
    assert.deepEqual(validateLeverValue(brake, "0"), { ok: true, value: "0" });
  });

  it("refuses out-of-bounds, non-canonical, oversized and missing values", () => {
    for (const [lever, raw] of [
      [cap, "0"], [cap, "1001"], [cap, "1e3"], [cap, "2.5"], [cap, " "], [cap, undefined], [cap, null], [cap, {}],
      [cap, "9".repeat(40)], [ceiling, "-0.1"], [ceiling, "100.01"], [ceiling, "NaN"], [ceiling, "Infinity"],
      [live, "yes"], [live, "1"], [brake, "-1"], [brake, "1001"], [brake, "2.5"],
    ] as const) {
      assert.equal(validateLeverValue(lever, raw).ok, false, `${lever.key} refuses ${JSON.stringify(raw)}`);
    }
  });
});

describe("the values in code are coherent", () => {
  it("the membership timings satisfy their own cross-key rules", () => {
    assert.equal(validateMembershipConfigSet({ ...MEMBERSHIP_CONFIG }), null);
  });

  it("the grid revision is derived from the grid, a positive 31-bit integer", async () => {
    const revision = await getGridRevision();
    assert.ok(Number.isInteger(revision) && revision > 0 && revision < 2 ** 31);
  });
});
