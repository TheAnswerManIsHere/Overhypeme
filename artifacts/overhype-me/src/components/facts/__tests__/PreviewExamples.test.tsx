/** Walk item W30 (Issue #1566): no grammar check for a fact with nothing but a name in it. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
vi.mock("@/components/help/HelpTip", () => ({ HelpTip: () => null }));
import { PreviewExamples, PreviewIntro, exampleNameFor } from "../PreviewExamples";

afterEach(cleanup);
const show = (template: string, writtenText: string) =>
  render(<><PreviewIntro template={template} /><PreviewExamples template={template} writtenText={writtenText} /></>);

describe("the Submit page's preview", () => {
  it("a fact whose words don't change shows one example, with another name, and no word about grammar or pronouns", () => {
    show("{NAME} tells Simon what to do.", "David tells Simon what to do.");
    const examples = screen.getAllByTestId("submit-preview-example");
    expect(examples).toHaveLength(1);
    expect(examples[0]!.textContent).toContain("Raena Franklin tells Simon what to do.");
    expect(document.body.textContent).not.toMatch(/grammar|pronoun|three|he\/him|she\/her|they\/them/i);
  });

  it.each([
    ["a pronoun", "{NAME} lost {POSS} keys once."],
    ["only a verb", "{NAME} {doesn't|don't} sleep."],
  ])("a fact with %s still shows three people and asks for the check", (_label, template) => {
    show(template, "x");
    expect(screen.getAllByTestId("submit-preview-example")).toHaveLength(3);
    expect(screen.getByTestId("submit-preview-intro").textContent).toMatch(/grammar.*three examples/);
  });

  it("the one example is about somebody the member didn't name", () => {
    expect(exampleNameFor("Chuck counts to infinity.")).toBe("David Franklin");
    expect(exampleNameFor("DAVID's dog")).toBe("Raena Franklin");
    expect(exampleNameFor("David and Raena race.")).toBe("Alex Franklin");
    expect(exampleNameFor("")).toBe("David Franklin");
  });
});
