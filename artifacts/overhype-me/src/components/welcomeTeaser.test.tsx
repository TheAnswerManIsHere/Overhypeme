/**
 * The identity sheet's billboard (Issue #1731): the live #1 G.O.A.T fact, read
 * as "Your Name" until a name is typed, then with the typed name; the retired
 * "The universe doesn't expand" placeholder never appears.
 */
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { HighlightedFactText } from "./facts/HighlightedFactText";
import { teaserFor } from "./welcomeTeaser";

function renderTeaser(draftName: string, top: string | null, pronouns = "he/him") {
  const { template, name, isFallback } = teaserFor(draftName, top);
  const { container } = render(<HighlightedFactText template={template} name={name} pronouns={pronouns} nameIsFallback={isFallback} />);
  return container.textContent;
}

describe("the identity sheet's billboard", () => {
  it("reads the #1 fact as Your Name before a name is typed", () => {
    for (const draft of ["", "   "]) expect(renderTeaser(draft, "{NAME} can slam a door open.")).toBe("Your Name can slam a door open.");
  });
  it("reads it with the typed name once there is one", () => {
    expect(renderTeaser("Raena", "{NAME} can slam a door open.", "she/her")).toBe("Raena can slam a door open.");
  });
  it("shows nothing while the #1 fact has not loaded, never the old placeholder", () => {
    expect(renderTeaser("", null)).toBe("");
    expect(renderTeaser("Raena", undefined as unknown as null)).not.toMatch(/universe/i);
  });
});
