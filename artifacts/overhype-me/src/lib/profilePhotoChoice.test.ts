/**
 * #1836: a refusal by the AI Image photo check is told apart from every other
 * failure, because only a refusal means the same photo will never be accepted.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROFILE_PHOTO_FAILED, ProfilePhotoRefusedError, chooseProfilePhoto } from "./profilePhotoChoice";
import { failureCopy } from "./failure-copy";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function answer(status: number, body: unknown) {
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
}

describe("chooseProfilePhoto", () => {
  it("throws ProfilePhotoRefusedError carrying the check's member-facing reason on a photo_unusable refusal", async () => {
    answer(422, { error: "dev text", memberMessage: "Sorry, we can't use this.", code: "photo_unusable" });
    const err = await chooseProfilePhoto("/objects/uploads/a").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProfilePhotoRefusedError);
    expect(failureCopy(err, PROFILE_PHOTO_FAILED)).toBe("Sorry, we can't use this.");
  });

  it.each([
    ["a server failure", 500, { error: "Could not save your photo." }],
    ["a 422 that is not the photo check", 422, { error: "Please confirm this photo first.", code: "photo_unconfirmed" }],
    ["a missing upload", 404, { error: "Upload not found" }],
  ])("throws a failure that is not a refusal, and never words it with the server's text, on %s (Phase 17, increment 1)", async (_what, status, body) => {
    answer(status, body);
    const err = await chooseProfilePhoto("/objects/uploads/a").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ProfilePhotoRefusedError);
    expect(failureCopy(err, PROFILE_PHOTO_FAILED)).not.toContain(body.error);
  });
});
