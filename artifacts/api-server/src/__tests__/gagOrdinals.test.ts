/**
 * #1669 (plan PLAN_GAG_ORDINAL_NAMES.md): a gag's name to an admin is its place
 * in the fact's current list, never its stored slot or its id.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { gagName, ordinalsOf } from "../lib/gags/ordinals.js";
import { describeGoLive } from "../lib/gags/goLive.js";
import { nameStoredGagRefs } from "../lib/factBulk.js";

describe("gag names are places in the current list (#1669)", () => {
  it("numbers by slot order, closing gaps, whatever order the rows arrive in", () => {
    assert.deepEqual([...ordinalsOf([{ id: 30, slot: 3 }, { id: 20, slot: 2 }])], [[20, 1], [30, 2]]);
    assert.deepEqual([...ordinalsOf([{ id: 7, slot: 2 }])], [[7, 1]]);
    assert.equal(ordinalsOf([]).size, 0);
  });

  it("a gag no longer in the list has no number", () => {
    assert.equal(gagName(2), "Gag 2");
    assert.equal(gagName(undefined), "a removed gag");
    assert.equal(gagName(null, { sentenceStart: true }), "A removed gag");
  });

  it("Approve's lock reason names the gag by its place, not its slot", () => {
    const reason = describeGoLive({ ok: false, gagCount: 1, gaps: [{ slot: 2, ordinal: 1, missing: ["male"], outdated: [] }] });
    assert.equal(reason, "Gag 1 needs male render approved.");
  });

  it("a stored bulk failure naming a gag by id reads with its current name, or none when it is gone", () => {
    const stored = "No picture was started; these gags could not be: gag 412: refused; gag 9: no content.";
    assert.equal(nameStoredGagRefs(stored, new Map([[412, 2]])), "No picture was started; these gags could not be: Gag 2: refused; a removed gag: no content.");
  });
});
