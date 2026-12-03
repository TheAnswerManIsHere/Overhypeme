/**
 * An upload refusal that carries a code and a sentence shows the sentence
 * (PR #1530, round 1): Someone Else switched off or out of the country, and a
 * photo confirmation, never their codes; a refusal with only `error` shows it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadUserImage } from "./image-upload";

const file = () => new File(["x"], "f.jpg", { type: "image/jpeg" });
const refuse = (status: number, body: unknown) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

afterEach(() => vi.unstubAllGlobals());

describe("uploadUserImage's refusals", () => {
  it.each([
    [{ error: "someone_else_off", message: "Overhyping someone else isn't available right now." }],
    [{ error: "someone_else_location", message: "Overhyping someone else is available in the United States only for now" }],
    [{ error: "photo_confirmation_required", message: "Confirm this photo before using it." }],
  ])("shows the sentence, never the code: %o", async (body) => {
    refuse(403, body);
    await expect(uploadUserImage(file(), { kind: "meme", purpose: "friend", preprocess: "none" })).rejects.toThrow(body.message);
  });

  it("shows `error` when the refusal carries only that, and a fallback when it carries nothing", async () => {
    refuse(413, { error: "File too large. Maximum upload size is 15MB." });
    await expect(uploadUserImage(file(), { kind: "meme", preprocess: "none" })).rejects.toThrow("File too large. Maximum upload size is 15MB.");
    refuse(500, {});
    await expect(uploadUserImage(file(), { kind: "meme", preprocess: "none" })).rejects.toThrow("Upload failed (500)");
  });
});
