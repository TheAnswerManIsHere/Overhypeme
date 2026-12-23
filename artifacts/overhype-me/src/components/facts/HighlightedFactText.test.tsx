/**
 * HighlightedFactText — the shared name-highlighting renderer for fact text
 * (fact card headlines, Home pronoun previews, cold hero). Regression for the
 * PR188 UAT Part A item 4 bug: the possessive "James's" must be highlighted
 * whole — splitting the rendered sentence on the bare name left the "'s"
 * unhighlighted.
 */
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { HighlightedFactText } from "./HighlightedFactText";

function highlightedSpans(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("span.text-primary")).map(
    (el) => el.textContent ?? "",
  );
}

describe("HighlightedFactText", () => {
  it("highlights the whole possessive — name plus 's — as one segment", () => {
    const { container } = render(
      <HighlightedFactText
        template="{NAME_POSSESSIVE} PIN is the last four digits of pi."
        name="David James"
        pronouns="they/them"
      />,
    );
    expect(highlightedSpans(container)).toEqual(["David James's"]);
    expect(container.textContent).toBe(
      "David James's PIN is the last four digits of pi.",
    );
  });

  it("highlights a plain {NAME} substitution", () => {
    const { container } = render(
      <HighlightedFactText template="{NAME} once punched a shark" name="Alex" pronouns="she/her" />,
    );
    expect(highlightedSpans(container)).toEqual(["Alex"]);
    expect(container.textContent).toBe("Alex once punched a shark");
  });

  it("highlights both a name and its possessive in the same fact", () => {
    const { container } = render(
      <HighlightedFactText
        template="{NAME} says {NAME_POSSESSIVE} dog barks"
        name="Alex"
        pronouns="he/him"
      />,
    );
    expect(highlightedSpans(container)).toEqual(["Alex", "Alex's"]);
  });

  it("does not highlight literal text that happens to match the name", () => {
    const { container } = render(
      <HighlightedFactText template="Sharks fear {NAME}" name="Sharks" pronouns="he/him" />,
    );
    // Only the token-derived segment is highlighted, not the literal "Sharks".
    expect(highlightedSpans(container)).toEqual(["Sharks"]);
    expect(container.textContent).toBe("Sharks fear Sharks");
  });

  it("renders the ___ placeholder unhighlighted when no name is set", () => {
    const { container } = render(
      <HighlightedFactText template="{NAME_POSSESSIVE} legend grows" name="" pronouns="they/them" />,
    );
    expect(highlightedSpans(container)).toEqual([]);
    expect(container.textContent).toBe("___'s legend grows");
  });

  /**
   * Product decision (David, 2026-07-26): a cold visitor is never shown the
   * bare "___" slot — the hero renders the demo persona "David Franklin" so a
   * first-time visitor immediately sees what personalization looks like. Both
   * cold heroes therefore pass DEMO_NAME rather than an empty name, and the
   * empty-name case above is only a defensive fallback.
   */
  it("highlights the demo persona in the cold-visitor teaser", () => {
    const { container } = render(
      <HighlightedFactText
        template="The universe doesn't expand. {NAME} pushes it."
        name="David Franklin"
        pronouns="he/him"
      />,
    );
    expect(highlightedSpans(container)).toEqual(["David Franklin"]);
    expect(container.textContent).toBe(
      "The universe doesn't expand. David Franklin pushes it.",
    );
  });

  /**
   * the name ask (IdentityAsk) falls back to the second-person "You" while the name field is
   * still empty — it is asking for *your* name, so the demo persona would be
   * confusing there — with its own second-person template, so the verb agrees
   * with "You" (#731). That fallback must still highlight.
   */
  it("highlights the 'You' fallback used before a name is typed", () => {
    const { container } = render(
      <HighlightedFactText
        template="The universe doesn't expand. {NAME} push it."
        name="You"
        pronouns="they/them"
      />,
    );
    expect(highlightedSpans(container)).toEqual(["You"]);
    expect(container.textContent).toBe("The universe doesn't expand. You push it.");
  });
});
