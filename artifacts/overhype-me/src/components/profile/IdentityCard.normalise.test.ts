import { describe, expect, it } from "vitest";
import { PERSONAL_NAME_ACCEPTED } from "../../../../../lib/api-zod/src/personalNameRule.fixtures";
import { changed, settle, typed } from "@/lib/fieldDrafts";
import { normaliseProfileField, type Field } from "./IdentityCard";

// The card's own rule, not a test-local stand-in (PR #1584 round 3): a save
// the server confirms must leave the field clean, whatever tidying the server did.
describe("normaliseProfileField", () => {
  it.each(PERSONAL_NAME_ACCEPTED)("a name is compared as the server stores it: $why", ({ input, value }) => {
    for (const field of ["displayName", "firstName", "lastName"] as const) {
      expect(normaliseProfileField(field, input)).toBe(value);
    }
  });

  it("trims each form of a custom pronoun set, as the server stores it", () => {
    expect(normaliseProfileField("pronouns", "xe |xem| xyr|xyrs|xemself|s")).toBe("xe|xem|xyr|xyrs|xemself|s");
  });

  it("keeps preset pronouns as chosen", () => {
    expect(normaliseProfileField("pronouns", "she/her")).toBe("she/her");
  });
});

describe("a confirmed save leaves the field clean", () => {
  const saved: Record<Field, string> = { displayName: "Mary", pronouns: "they/them", firstName: "", lastName: "" };
  const cases: [Field, string, string][] = [
    ["displayName", "Mary  Jane", "Mary Jane"],
    ["firstName", "Mary\t Jane ", "Mary Jane"],
    ["lastName", "O’Brien", "O'Brien"],
    ["pronouns", "xe |xem|xyr|xyrs|xemself|s", "xe|xem|xyr|xyrs|xemself|s"],
  ];
  it.each(cases)("%s typed as %j and stored as %j", (field, input, stored) => {
    const drafts = typed({}, saved, field, input);
    expect(changed(drafts, saved, normaliseProfileField)).toEqual([field]);
    const nowSaved = { ...saved, [field]: stored };
    const after = settle(drafts, { [field]: input }, nowSaved, normaliseProfileField);
    expect(after).toEqual({});
    expect(changed(after, nowSaved, normaliseProfileField)).toEqual([]);
  });

  it("typing after Save was pressed still stays as typed", () => {
    const drafts = typed({}, saved, "displayName", "Mary  Jane Smith");
    const after = settle(drafts, { displayName: "Mary  Jane" }, { ...saved, displayName: "Mary Jane" }, normaliseProfileField);
    expect(after).toEqual({ displayName: "Mary  Jane Smith" });
  });
});
