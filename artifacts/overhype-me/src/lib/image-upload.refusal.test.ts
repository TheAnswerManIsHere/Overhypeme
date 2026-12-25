/**
 * An upload refusal is recognised by its code and worded from the failure-copy
 * table, never by the server's own text (PR #1530, round 1; Phase 17, increment 1):
 * Someone Else switched off or out of the country, and a photo confirmation,
 * read as their codes; a refusal's declared member-facing text is used as given.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadUserImage } from "./image-upload";
import { failureCopy, PHOTO_UPLOAD_FAILED } from "./failure-copy";
// jsdom decodes no image: every picked photo here reads as one that meets the minimum photo size (plan PLAN_MIN_PHOTO_SIZE.md).
vi.mock("@/lib/photo-size", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/photo-size")>()),
  readPhotoSize: vi.fn(async () => ({ width: 1200, height: 900 })),
  assertPhotoMeetsMinimum: vi.fn(async () => ({ width: 1200, height: 900 })),
}));


const file = () => new File(["x"], "f.jpg", { type: "image/jpeg" });
const refuse = (status: number, body: unknown) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
const wordsFor = async (opts: Parameters<typeof uploadUserImage>[1]) =>
  failureCopy(await uploadUserImage(file(), opts).catch((e: unknown) => e), { fallback: PHOTO_UPLOAD_FAILED });

afterEach(() => vi.unstubAllGlobals());

describe("uploadUserImage's refusals", () => {
  it.each([
    [{ error: "someone_else_off", message: "server words" }, "Overhyping someone else isn't available right now."],
    [{ error: "someone_else_location", message: "server words" }, "Overhyping someone else is available in the United States only for now."],
    [{ error: "photo_confirmation_required", message: "server words" }, "Confirm this photo before using it."],
  ])("words a coded refusal from the table, never the code or the server's text: %o", async (body, words) => {
    refuse(403, body);
    expect(await wordsFor({ kind: "overhype", purpose: "friend", preprocess: "none" })).toBe(words);
  });

  it("uses a refusal's member-facing text, never its error, and a plain line when it carries nothing", async () => {
    refuse(413, { error: "File too large. Maximum upload size is 15MB.", memberMessage: "File too large. Maximum upload size is 15MB." });
    expect(await wordsFor({ kind: "overhype", preprocess: "none" })).toBe("File too large. Maximum upload size is 15MB.");
    refuse(422, { error: "Upload failed for a developer reason" });
    expect(await wordsFor({ kind: "overhype", preprocess: "none" })).toBe(PHOTO_UPLOAD_FAILED);
    refuse(500, {});
    expect(await wordsFor({ kind: "overhype", preprocess: "none" })).not.toMatch(/500|Upload failed/);
  });
});
