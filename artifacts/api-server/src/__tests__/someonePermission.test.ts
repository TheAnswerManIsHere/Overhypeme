/**
 * The Someone Else tick's wording lock (plan
 * docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 2, product intent 5;
 * Q49: 1).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { SOMEONE_TICK } from "../lib/photoConfirmationWording.js";

describe("the Someone Else tick (intent 5)", () => {
  /** The digest of each version's two texts. A text change keeps an old digest only by changing the version. */
  const LOCK: Record<string, string> = {
    "2026-12-03": "e69b00bccfd6e304902d3034e76ecfe4c1927788b94615b5187b796474ac2d8e",
  };
  it("each version names exactly one text", () => {
    const digest = createHash("sha256").update(JSON.stringify([SOMEONE_TICK.person, SOMEONE_TICK.pet])).digest("hex");
    assert.equal(LOCK[SOMEONE_TICK.version], digest,
      "the tick's text changed: give it a new version in lib/photoConfirmationWording.ts and add that version's digest here");
  });
  it("reads as David chose (Q49: 1); the pet-owner wording is unchanged", () => {
    assert.equal(SOMEONE_TICK.person, "I know them personally, I have their permission, and they're 18 or older.");
    assert.equal(SOMEONE_TICK.pet, "I have permission from their owner to use this photo.");
  });
});
