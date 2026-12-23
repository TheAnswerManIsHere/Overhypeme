/** `markSwapped` tells which words a template swaps, and never changes the text (Issue #2190). */
import { describe, expect, it } from "vitest";
import { renderFact, renderFactSegments } from "./render-fact";

const PRONOUNS = ["he/him", "she/her", "they/them", "ze/hir", "xe|xem|xyr|xyrs|xemself|s", "co|cos|cos|cos|coself|p"];
const TEMPLATES = [
  "{NAME} {doesn't|don't} sleep.",
  "{Subj} {does|do}n't blink, and {NAME_POSSESSIVE} dog {can|can} fly.",
  "{Subj}'s got it, and {SUBJ}'s fast.",
  "Meet a {NAME}, then an {NAME}: {Obj} {OBJ} {Poss} {POSS} {Poss_Pro} {POSS_PRO} {Refl} {REFL}.",
  "{He} saw {him} and {his} {himself}; {He's} been, {he's} fine. {Him} {His} {Himself} {he}.",
  "Nothing here changes.",
];
const swapped = (t: string, name: string, p: string) =>
  renderFactSegments(t, name, p, { markSwapped: true }).filter((s) => s.isSwapped).map((s) => s.text);

describe("renderFactSegments with markSwapped", () => {
  it.each(TEMPLATES)("reads the same with and without the marks: %s", (t) => {
    for (const p of PRONOUNS) for (const name of ["David Franklin", "Alex", ""]) {
      const plain = renderFactSegments(t, name, p);
      const marked = renderFactSegments(t, name, p, { markSwapped: true });
      expect(marked.map((s) => s.text).join("")).toBe(renderFact(t, name, p));
      expect(plain.map((s) => s.text).join("")).toBe(renderFact(t, name, p));
      expect(plain.every((s) => !("isSwapped" in s)), "nobody else is told").toBe(true);
      expect(marked.filter((s) => s.isName)).toEqual(plain.filter((s) => s.isName));
    }
  });

  it("marks whole words, contractions included", () => {
    expect(swapped("{Subj} {does|do}n't blink.", "Alex", "they/them")).toEqual(["They", "don't"]);
    expect(swapped("{Subj}'s got it.", "Alex", "they/them")).toEqual(["They have"]);
  });

  it("does not mark a pair that never changes, or a literal word that matches a swapped one", () => {
    expect(swapped("When he is late, {NAME} {can|can} wait for {OBJ}.", "Alex", "he/him")).toEqual(["him"]);
  });

  it("marks an a/an only where the name changed it", () => {
    expect(swapped("Sharks have a {NAME} Week.", "Alex", "he/him")).toEqual(["an"]);
    expect(swapped("Sharks have a {NAME} Week.", "David", "he/him")).toEqual([]);
  });
});
