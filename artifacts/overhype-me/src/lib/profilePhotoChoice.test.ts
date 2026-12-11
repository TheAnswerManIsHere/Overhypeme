/**
 * #1836: a refusal by the Overhype photo check is told apart from every other
 * failure, because only a refusal means the same photo will never be accepted.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProfilePhotoRefusedError, chooseProfilePhoto } from "./profilePhotoChoice";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function answer(status: number, body: unknown) {
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
}

describe("chooseProfilePhoto", () => {
  it("throws ProfilePhotoRefusedError with the server's words on a photo_unusable refusal", async () => {
    answer(422, { error: "Sorry, we can't use this.", code: "photo_unusable" });
    const err = await chooseProfilePhoto("/objects/uploads/a").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProfilePhotoRefusedError);
    expect((err as Error).message).toBe("Sorry, we can't use this.");
  });

  it.each([
    ["a server failure", 500, { error: "Could not save your photo." }],
    ["a 422 that is not the photo check", 422, { error: "Please confirm this photo first.", code: "photo_unconfirmed" }],
    ["a missing upload", 404, { error: "Upload not found" }],
  ])("throws a plain Error on %s", async (_what, status, body) => {
    answer(status, body);
    const err = await chooseProfilePhoto("/objects/uploads/a").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ProfilePhotoRefusedError);
    expect((err as Error).message).toBe(body.error);
  });
});
