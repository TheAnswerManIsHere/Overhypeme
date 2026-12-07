/**
 * The settings registry (launch Phase 13, increment 6): migration 0222's
 * lists are the registry's, the grid it compares is `ENTITLEMENT_GRID`, every
 * production key is classified, and a lever's value is held to its bounds the
 * way its reader parses it.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MOVED_SETTINGS,
  RETIRED_SETTING_KEYS,
  RUNNING_STATE_KEYS,
  SETTINGS_LEVERS,
  classifySettingKey,
  leverFor,
  validateLeverValue,
} from "../lib/settingsRegistry.js";
import { ENTITLEMENT_GRID, FEATURE_KEYS, GRID_TIERS, getGridRevision } from "../lib/featureAccess.js";
import { MEMBERSHIP_CONFIG, validateMembershipConfigSet } from "../lib/membershipTiming.js";
import { PRODUCTION_CONFIG } from "./migration0222.settingsIntoCode.test.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SQL = readFileSync(path.resolve(__dirname, "../../../../lib/db/migrations/0222_settings_into_code.sql"), "utf8");

/** Reads a Postgres string literal list out of the migration ('a', E'b\n', ...). */
function literals(fragment: string): string[] {
  const out: string[] = [];
  const re = /(E?)'((?:[^']|'')*)'/g;
  for (let m = re.exec(fragment); m; m = re.exec(fragment)) {
    let v = m[2]!.replace(/''/g, "'");
    if (m[1] === "E") v = v.replace(/\\n/g, "\n").replace(/\\\\/g, "\\");
    out.push(v);
  }
  return out;
}

function between(start: string, end: string): string {
  const a = SQL.indexOf(start);
  const b = SQL.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `the migration has ${start}`);
  return SQL.slice(a + start.length, b);
}

describe("migration 0222's lists are the registry's", () => {
  it("moves exactly the registry's moved keys, at the values code holds", () => {
    const vals = literals(between("INSERT INTO _moved (key, code_value) VALUES", ";\n"));
    const pairs: Record<string, string> = {};
    for (let i = 0; i < vals.length; i += 2) pairs[vals[i]!] = vals[i + 1]!;
    assert.deepEqual(pairs, { ...MOVED_SETTINGS });
  });

  it("retires exactly the registry's retired keys", () => {
    assert.deepEqual(literals(between("INSERT INTO _retired (key)", ";\n")), [...RETIRED_SETTING_KEYS]);
  });

  it("keeps exactly the levers and the running state", () => {
    assert.deepEqual(literals(between("INSERT INTO _kept (key)", ";\n")), [
      ...SETTINGS_LEVERS.map((l) => l.key),
      ...RUNNING_STATE_KEYS,
    ]);
  });

  it("compares the stored grid with ENTITLEMENT_GRID, cell for cell", () => {
    const body = between("INSERT INTO _grid (tier, feature_key, enabled) VALUES", ";\n");
    const cells = [...body.matchAll(/\('(\w+)', '(\w+)', (true|false)\)/g)].map((m) => `${m[1]}/${m[2]}=${m[3]}`).sort();
    const expected = GRID_TIERS.flatMap((tier) =>
      FEATURE_KEYS.map((f) => `${tier}/${f}=${ENTITLEMENT_GRID[tier].includes(f)}`),
    ).sort();
    assert.deepEqual(cells, expected);
  });
});

describe("every production key is classified, and the moved ones equal production", () => {
  it("classifies each of production's 57 rows", () => {
    for (const key of Object.keys(PRODUCTION_CONFIG)) {
      assert.notEqual(classifySettingKey(key), "unknown", `${key} is classified`);
    }
  });

  it("holds every moved key at the value production stored (before equals after)", () => {
    for (const [key, codeValue] of Object.entries(MOVED_SETTINGS)) {
      assert.equal(codeValue, PRODUCTION_CONFIG[key], key);
    }
  });

  it("keeps each lever's production value within its bounds", () => {
    for (const lever of SETTINGS_LEVERS) {
      assert.deepEqual(validateLeverValue(lever, PRODUCTION_CONFIG[lever.key]), { ok: true, value: PRODUCTION_CONFIG[lever.key] }, lever.key);
    }
  });

  it("lists the five incident levers, the Stripe check's brake among them (Phase 10 Q5: 1)", () => {
    assert.deepEqual(SETTINGS_LEVERS.map((l) => l.key), [
      "upload_rate_limit_registered_per_day",
      "upload_rate_limit_legendary_per_day",
      "budget_per_credit_ceiling_usd",
      "stripe_check_removal_brake",
      "stripe_live_mode",
    ]);
  });
});

describe("a lever's value is validated the way its reader parses it", () => {
  const cap = leverFor("upload_rate_limit_registered_per_day")!;
  const ceiling = leverFor("budget_per_credit_ceiling_usd")!;
  const live = leverFor("stripe_live_mode")!;

  it("accepts canonical values inside the bounds", () => {
    assert.deepEqual(validateLeverValue(cap, "1000"), { ok: true, value: "1000" });
    assert.deepEqual(validateLeverValue(cap, 1), { ok: true, value: "1" });
    assert.deepEqual(validateLeverValue(ceiling, "0.5"), { ok: true, value: "0.5" });
    assert.deepEqual(validateLeverValue(live, "true"), { ok: true, value: "true" });
  });

  it("refuses out-of-bounds, non-canonical, oversized and missing values", () => {
    for (const [lever, raw] of [
      [cap, "0"], [cap, "1001"], [cap, "1e3"], [cap, "2.5"], [cap, " "], [cap, undefined], [cap, null], [cap, {}],
      [cap, "9".repeat(40)], [ceiling, "-0.1"], [ceiling, "100.01"], [ceiling, "NaN"], [ceiling, "Infinity"],
      [live, "yes"], [live, "1"],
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
