/**
 * Phase-4 validator unit tests.
 *
 * Pure (no DB, no canvas) coverage of:
 *   - Pronoun allowlist enforcement
 *   - Name length, character class, control-char rejection
 *   - Mode derivation from imageSource
 *   - SaveOverhypeBody / RenderRequestBody round-trips
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  PRONOUN_ALLOWLIST,
  PronounsSchema,
  NameSchema,
  RenderRequestBody,
  SaveOverhypeBody,
  StoredTextOptionsSchema,
  deriveRenderMode,
} from "../lib/validators/overhypeBuilder.js";
import { CAPTION_FONT_SIZE_MAX, CAPTION_FONT_SIZE_SLIDER_MIN } from "@workspace/api-zod";

describe("Phase 4 — PronounsSchema", () => {
  for (const allowed of PRONOUN_ALLOWLIST) {
    it(`accepts ${allowed}`, () => {
      const r = PronounsSchema.safeParse(allowed);
      assert.equal(r.success, true);
      if (r.success) assert.equal(r.data, allowed);
    });
  }

  it("normalises a slash form's case", () => {
    const r = PronounsSchema.safeParse("She/Her");
    assert.equal(r.success, true);
    if (r.success) assert.equal(r.data, "she/her");
  });

  // The account's own pronoun rule (identity-flow Phase 2): any slash form
  // and any six-part custom set an account can store.
  it("accepts any slash form an account accepts", () => {
    const r = PronounsSchema.safeParse("fae/faer");
    assert.equal(r.success, true);
    if (r.success) assert.equal(r.data, "fae/faer");
  });

  it("accepts a custom six-part set, keeping its forms", () => {
    const r = PronounsSchema.safeParse("Xe|xem|xyr|xyrs|xemself|s");
    assert.equal(r.success, true);
    if (r.success) assert.equal(r.data, "Xe|xem|xyr|xyrs|xemself|s");
  });

  it("rejects a malformed custom set", () => {
    assert.equal(PronounsSchema.safeParse("xe|xem|xyr").success, false);
    assert.equal(PronounsSchema.safeParse("xe|xem|xyr|xyrs|xemself|q").success, false);
  });

  it("rejects empty input", () => {
    assert.equal(PronounsSchema.safeParse("").success, false);
  });

  it("rejects oversized input", () => {
    assert.equal(PronounsSchema.safeParse("a".repeat(100)).success, false);
  });
});

describe("Phase 4 — NameSchema", () => {
  it("accepts a normal name", () => {
    const r = NameSchema.safeParse("Alex");
    assert.equal(r.success, true);
    if (r.success) assert.equal(r.data, "Alex");
  });

  it("accepts a name with spaces, apostrophes, hyphens, periods", () => {
    // Kept under David's Q27 (Issue #983): the hyphen, apostrophe and suffix are what the validator accepts.
    const r = NameSchema.safeParse("Mary-Anne O'Neill Jr.");
    assert.equal(r.success, true);
  });

  it("collapses internal whitespace runs", () => {
    const r = NameSchema.safeParse("Alex   Franklin");
    assert.equal(r.success, true);
    if (r.success) assert.equal(r.data, "Alex Franklin");
  });

  // The shared name rule turns any whitespace run into one space, so a line
  // break or tab never reaches a prompt or a caption (identity-flow Phase 2;
  // before, this schema refused them).
  it("turns newlines, carriage returns and tabs into a single space", () => {
    for (const raw of ["Alex\nFranklin", "Alex\rFranklin", "Alex\tFranklin", "Alex\r\n Franklin"]) {
      const r = NameSchema.safeParse(raw);
      assert.equal(r.success, true, JSON.stringify(raw));
      assert.equal(r.success && r.data, "Alex Franklin");
    }
  });

  it("rejects names of 51 chars or longer", () => {
    assert.equal(NameSchema.safeParse("A".repeat(51)).success, false);
  });

  it("rejects empty input", () => {
    assert.equal(NameSchema.safeParse("").success, false);
  });

  it("rejects whitespace-only input", () => {
    // Whitespace-only fails because the regex requires at least one
    // letter / digit / punctuation character before the trim collapses it.
    assert.equal(NameSchema.safeParse("   ").success, false);
  });

  it("rejects HTML angle brackets and shell metacharacters", () => {
    assert.equal(NameSchema.safeParse("<script>").success, false);
    assert.equal(NameSchema.safeParse("Alex; rm -rf").success, false);
  });

  it("accepts non-ASCII letters", () => {
    // Kept under David's Q27 (Issue #983): the accents are what the validator accepts.
    const r = NameSchema.safeParse("José Núñez");
    assert.equal(r.success, true);
  });
});

describe("Phase 4 — deriveRenderMode", () => {
  it("returns self-upload for upload imageSource", () => {
    assert.equal(deriveRenderMode({ type: "upload", uploadKey: "/objects/foo" }), "self-upload");
  });
  it("returns self-upload for identity imageSource", () => {
    assert.equal(deriveRenderMode({ type: "identity" }), "self-upload");
  });
});

describe("Phase 4 — RenderRequestBody", () => {
  it("accepts a minimal upload request", () => {
    const r = RenderRequestBody.safeParse({
      factId: 1,
      imageSource: { type: "upload", uploadKey: "/objects/uploads/x.jpg" },
      name: "Alex",
      pronouns: "they/them",
    });
    assert.equal(r.success, true);
  });

  it("rejects a body missing name", () => {
    const r = RenderRequestBody.safeParse({
      factId: 1,
      imageSource: { type: "upload", uploadKey: "/objects/uploads/x.jpg" },
      pronouns: "they/them",
    });
    assert.equal(r.success, false);
  });

  it("rejects a body with disallowed pronouns", () => {
    const r = RenderRequestBody.safeParse({
      factId: 1,
      imageSource: { type: "upload", uploadKey: "/objects/uploads/x.jpg" },
      name: "Alex",
      pronouns: "xe|xem",
    });
    assert.equal(r.success, false);
  });

  it("rejects a body with malformed imageSource", () => {
    const r = RenderRequestBody.safeParse({
      factId: 1,
      imageSource: { type: "upload" }, // missing uploadKey
      name: "Alex",
      pronouns: "they/them",
    });
    assert.equal(r.success, false);
  });

  it("rejects an uploadKey that doesn't begin with /objects/", () => {
    const r = RenderRequestBody.safeParse({
      factId: 1,
      imageSource: { type: "upload", uploadKey: "foo/bar" },
      name: "Alex",
      pronouns: "they/them",
    });
    assert.equal(r.success, false);
  });
});

describe("Phase 4 — SaveOverhypeBody", () => {
  it("makes name and pronouns optional (server falls back to req.user)", () => {
    const r = SaveOverhypeBody.safeParse({
      factId: 1,
      imageSource: { type: "upload", uploadKey: "/objects/uploads/x.jpg" },
    });
    assert.equal(r.success, true);
  });

  it("still validates pronouns when provided", () => {
    const r = SaveOverhypeBody.safeParse({
      factId: 1,
      imageSource: { type: "upload", uploadKey: "/objects/uploads/x.jpg" },
      pronouns: "one two three four five",
    });
    assert.equal(r.success, false);
  });

  it("strips a stale imageTransform: no save writes a PuLID label since removal 3", () => {
    const r = SaveOverhypeBody.safeParse({
      factId: 1,
      imageSource: { type: "upload", uploadKey: "/objects/foo" },
      imageTransform: "pulid",
    });
    assert.equal(r.success, true);
    assert.equal(r.success && "imageTransform" in r.data, false);
  });
});

// Issue #1387: the builder's font-size slider offered sizes the save refused
// ("Invalid input" on Make my Overhype above 100 px). Every size the slider can
// set is a size the save and the render endpoints accept, and the bound is
// one constant both sides read.
describe("Issue #1387 — the caption font size the builder offers", () => {
  const body = (fontSize: number) => ({
    factId: 1,
    imageSource: { type: "upload", uploadKey: "/objects/uploads/x.jpg" },
    name: "David",
    pronouns: "he/him",
    textOptions: { fontSize },
  });

  it("accepts every whole size the slider offers, on save and on render", () => {
    for (let size = CAPTION_FONT_SIZE_SLIDER_MIN; size <= CAPTION_FONT_SIZE_MAX; size++) {
      assert.equal(SaveOverhypeBody.safeParse(body(size)).success, true, `save refused ${size}px`);
      assert.equal(RenderRequestBody.safeParse(body(size)).success, true, `render refused ${size}px`);
    }
  });

  it("still refuses a size past the largest the slider offers", () => {
    assert.equal(SaveOverhypeBody.safeParse(body(CAPTION_FONT_SIZE_MAX + 1)).success, false);
    assert.equal(RenderRequestBody.safeParse(body(CAPTION_FONT_SIZE_MAX + 1)).success, false);
  });

  it("still reads a stored recipe's smaller size", () => {
    assert.equal(StoredTextOptionsSchema.safeParse({ fontSize: 14 }).success, true);
    assert.equal(StoredTextOptionsSchema.safeParse({ fontSize: CAPTION_FONT_SIZE_MAX }).success, true);
  });
});

// Issue #1391: the builder sends the caption colour as `textColor`, and the
// save and render schemas named only `color`, so `z.object` stripped it and
// the saved Overhype drew the server's default. The general invariant: every
// field the builder's text options carry (`OverhypeTextOptions` in the
// frontend's overhype-builder/types.ts) survives both request schemas unchanged.
describe("Issue #1391 — the builder's text options survive save and render", () => {
  const builderTextOptions = {
    topText: "David can",
    bottomText: "divide by zero",
    fontFamily: "block",
    fontSize: 48,
    textColor: "#ff0000",
    outlineColor: "#00ff00",
    textEffect: "outline" as const,
    allCaps: true,
    bold: true,
    italic: false,
    topY: 20,
    bottomY: 80,
  };
  const body = {
    factId: 1,
    imageSource: { type: "upload", uploadKey: "/objects/uploads/x.jpg" },
    name: "David",
    pronouns: "he/him",
    textOptions: builderTextOptions,
  };

  it("keeps every builder field, the colour included, on save and on render", () => {
    for (const [label, schema] of [["save", SaveOverhypeBody], ["render", RenderRequestBody]] as const) {
      const r = schema.safeParse(body);
      assert.equal(r.success, true, `${label} refused the builder's options`);
      assert.deepEqual(r.success && r.data.textOptions, builderTextOptions, `${label} dropped a field`);
    }
  });

  it("refuses a caption colour that is not a hex colour", () => {
    const bad = { ...body, textOptions: { textColor: "red; background:url(x)" } };
    assert.equal(SaveOverhypeBody.safeParse(bad).success, false);
    assert.equal(RenderRequestBody.safeParse(bad).success, false);
  });

  it("still reads a stored recipe's colour under either spelling", () => {
    assert.deepEqual(StoredTextOptionsSchema.parse({ color: "#123456" }), { color: "#123456" });
    assert.deepEqual(StoredTextOptionsSchema.parse({ textColor: "#123456" }), { textColor: "#123456" });
  });
});
