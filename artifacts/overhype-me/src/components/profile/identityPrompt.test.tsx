/** Walk item W6 (Issue #1566): the card asked for a name from members who had one. */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { IdentityPromptLine, identityPromptHeading } from "./identityPrompt";

afterEach(cleanup);
const words = (photo: boolean, name: boolean) => render(<IdentityPromptLine missing={{ photo, name }} />).container.textContent;

describe("the Complete your identity card asks only for what is missing", () => {
  it.each([
    ["only the photo", true, false, /^Add a photo of you — /, /your name/],
    ["only the name", false, true, /^Add your name, /, /photo/],
    ["both", true, true, /^Add your name and a photo of you — /, /^$/],
  ] as const)("%s", (_label, photo, name, says, never) => {
    expect(words(photo, name)).toMatch(says);
    expect(words(photo, name)).not.toMatch(never);
  });

  it("the heading is about the face only while the photo is missing", () => {
    expect(identityPromptHeading({ photo: true, name: false })).toBe("Your face is the Overhype");
    expect(identityPromptHeading({ photo: false, name: true })).not.toMatch(/face/);
  });
});
