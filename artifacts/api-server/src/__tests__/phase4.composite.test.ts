/**
 * Phase-4 composite module tests.
 *
 * Exercises `composeOverhype` end-to-end with an upload imageSource held by the
 * local storage double (no network, no GCS), so the test is self-contained. Confirms the byte-identity
 * invariant the verification checklist requires: identical inputs produce
 * identical bytes across multiple invocations.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { composeOverhype } from "../lib/overhypeComposite.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";

function sha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

describe("Phase 4 — composeOverhype", () => {
  const photos = photoBackgrounds();
  let photo: { type: "upload"; uploadKey: string };
  before(async () => {
    photos.setUp();
    photo = { type: "upload", uploadKey: await photos.seed(null) };
  });
  after(photos.tearDown);

  it("produces a JPEG buffer for an upload imageSource", async () => {
    const result = await composeOverhype({
      factTextTemplate: "{NAME} {singular|plural} a fact.",
      name: "Alex",
      pronouns: "they/them",
      imageSource: photo,
      aspectRatio: "landscape",
    });
    assert.equal(result.mime, "image/jpeg");
    assert.ok(result.buffer.length > 0, "buffer must be non-empty");
    // Magic bytes for JPEG: FF D8 FF.
    assert.equal(result.buffer[0], 0xff);
    assert.equal(result.buffer[1], 0xd8);
    assert.equal(result.buffer[2], 0xff);
  });

  it("produces byte-identical output for identical inputs across invocations", async () => {
    const input = {
      factTextTemplate: "{NAME} {singular|plural} push.",
      name: "Alex",
      pronouns: "they/them" as const,
      imageSource: photo,
      aspectRatio: "square" as const,
    };
    const a = await composeOverhype(input);
    const b = await composeOverhype(input);
    assert.equal(sha256(a.buffer), sha256(b.buffer), "two identical compose calls must hash equal");
  });

  it("produces different output when name changes (token substitution active)", async () => {
    const base = {
      factTextTemplate: "{NAME} pushes a fact.",
      pronouns: "they/them",
      imageSource: photo,
      aspectRatio: "landscape" as const,
    };
    const a = await composeOverhype({ ...base, name: "David" });
    const b = await composeOverhype({ ...base, name: "Alex" });
    assert.notEqual(sha256(a.buffer), sha256(b.buffer));
  });

  it("token substitution conjugates singular for he/him and plural for they/them", async () => {
    // The composite must call renderPersonalized — verify by observing that
    // a fact template with {singular|plural} substitution produces different
    // bytes for he/him vs they/them (the verb form differs).
    const base = {
      factTextTemplate: "{NAME} {pushes|push} the boundary.",
      name: "Alex",
      imageSource: photo,
      aspectRatio: "landscape" as const,
    };
    const heRender = await composeOverhype({ ...base, pronouns: "he/him" });
    const theyRender = await composeOverhype({ ...base, pronouns: "they/them" });
    assert.notEqual(sha256(heRender.buffer), sha256(theyRender.buffer));
  });
});
