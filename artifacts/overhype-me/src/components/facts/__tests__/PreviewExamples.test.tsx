/** Submit's preview says plainly what was swapped and why (Issue #2190; walk item W30, Issue #1566). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
vi.mock("@/components/help/HelpTip", () => ({ HelpTip: () => null }));
import { PreviewExamples, PreviewIntro } from "../PreviewExamples";

afterEach(cleanup);
const show = (template: string, wrote: string | null = null) =>
  render(<><PreviewIntro template={template} /><PreviewExamples template={template} wrote={wrote} /></>);
const says = () => screen.getByTestId("submit-preview-intro").textContent;
const examples = () => screen.getAllByTestId("submit-preview-example");
const marks = (el: Element) => [...el.querySelectorAll("mark")].map((m) => m.textContent);

describe("the Submit page's preview", () => {
  it("only a name: one example, David Franklin, even for a fact written about a David", () => {
    show("{NAME} tells Simon what to do.", "David tells Simon what to do.");
    expect(examples()).toHaveLength(1);
    expect(examples()[0]!.textContent).toBe('"David Franklin tells Simon what to do."');
    expect(marks(examples()[0]!)).toEqual(["David Franklin"]);
    expect(says()).toContain("As a test, we swapped it for David Franklin.");
    expect(screen.getByText("David tells Simon what to do.")).toBeTruthy();
  });

  it.each([
    ["{NAME} says {SUBJ} {doesn't|don't} sleep, {SUBJ} {is|are} fine.", 'words like "he" and "doesn\'t"'],
    ["{NAME} lost {POSS} keys once.", 'the word "his"'],
    ["Meet an {NAME} and {POSS} dog.", 'the word "his"'],
    ["{NAME} {doesn't|don't} sleep.", 'the word "doesn\'t"'],
  ])("other words too, %s: three people, and the step names this fact's own words", (template, named) => {
    show(template);
    expect(examples()).toHaveLength(3);
    expect(says()).toContain(`We also swapped ${named} to fit each person.`);
  });

  it("no name but other words: says both, and claims no name swap", () => {
    show("{Subj} out-ran a train.");
    expect(says()).toContain("We didn't find a name.");
    expect(says()).not.toContain("found the name");
    expect(examples().map(marks)).toEqual([["He"], ["She"], ["They"]]);
  });

  it("nothing swapped: the fact once, unmarked, and how to put a name in it", () => {
    show("The moon is afraid of the dark.", "the moon is afraid of the dark");
    expect(says()).toContain("We didn't find a name");
    expect(examples().map((e) => e.textContent)).toEqual(['"The moon is afraid of the dark."']);
    expect(document.querySelector("mark")).toBeNull();
    expect(screen.queryByText("You wrote")).toBeNull();
  });

  it("wording that may not have made this preview is not shown", () => {
    show("{NAME} counted to infinity.", null);
    expect(screen.queryByText("You wrote")).toBeNull();
  });
});
