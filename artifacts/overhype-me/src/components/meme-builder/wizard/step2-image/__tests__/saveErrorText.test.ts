/**
 * @purpose Proves a failed meme save is shown to the member in words, never as a raw code (#1357): the server's `message` when it sends one, its `error` when that is already a sentence, and a plain sentence for a bare code such as `render_failed`.
 * @subsystem studio
 */
import { describe, expect, it } from "vitest";
import { saveErrorText } from "../../util/saveErrorText";

describe("a failed save's words (#1357)", () => {
  it("shows the server's message when it sends one", () => {
    expect(saveErrorText({ error: "render_failed", message: "This picture couldn't be made into a meme. Try another photo or Overhype." }, 422))
      .toBe("This picture couldn't be made into a meme. Try another photo or Overhype.");
  });

  it("never shows a bare code", () => {
    for (const code of ["render_failed", "upload_not_owned", "ai_picture_not_owned", "slug_alloc_failed"]) {
      const text = saveErrorText({ error: code }, 500);
      expect(text).not.toContain(code);
      expect(text).toBe("We couldn't save your meme. Try saving again.");
    }
  });

  it("shows an error that is already a sentence", () => {
    expect(saveErrorText({ error: "Add a profile photo to create an identity meme." }, 400)).toBe("Add a profile photo to create an identity meme.");
  });

  it("says something when the body has nothing to say", () => {
    expect(saveErrorText({}, 502)).toBe("We couldn't save your meme. Try saving again.");
    expect(saveErrorText(null, 502)).toBe("We couldn't save your meme. Try saving again.");
  });
});
