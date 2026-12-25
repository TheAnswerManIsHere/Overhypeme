/**
 * @purpose Proves a failed Overhype save is shown to the member in our words, never as a raw code or the server's own error text (#1357; Phase 17, increment 1): the refusal's declared member-facing text when it sends one, the copy table's line for a known code, and a plain sentence otherwise.
 * @subsystem studio
 */
import { describe, expect, it } from "vitest";
import { saveErrorText } from "../../util/saveErrorText";

const FALLBACK = "We couldn't save your Overhype. Try saving again.";

describe("a failed save's words (#1357)", () => {
  it("shows the refusal's member-facing text when it sends one", () => {
    expect(saveErrorText({ error: "render_failed", message: "x", memberMessage: "This picture couldn't be made into an Overhype. Try another photo or AI Image." }, 422))
      .toBe("This picture couldn't be made into an Overhype. Try another photo or AI Image.");
  });

  it("never shows a bare code", () => {
    for (const code of ["render_failed", "upload_not_owned", "ai_picture_not_owned", "slug_alloc_failed", "profile_photo_required"]) {
      expect(saveErrorText({ error: code }, 500)).not.toContain(code);
      expect(saveErrorText({ error: "x", code }, 403)).not.toContain(code);
    }
    expect(saveErrorText({ error: "slug_alloc_failed" }, 500)).toBe(FALLBACK);
  });

  it("never shows the server's own error sentence", () => {
    expect(saveErrorText({ error: "Fact not found" }, 404)).toBe(FALLBACK);
    expect(saveErrorText({ error: "Add a profile photo to create an identity Overhype.", code: "profile_photo_required" }, 400)).toBe("Add a profile photo to make an Overhype of yourself.");
  });

  it("says something when the body has nothing to say", () => {
    expect(saveErrorText({}, 502)).toBe(FALLBACK);
    expect(saveErrorText(null, 502)).toBe(FALLBACK);
  });
});
